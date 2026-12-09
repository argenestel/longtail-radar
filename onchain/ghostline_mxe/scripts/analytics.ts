import { clientIp, fromTrustedProxy, ipBucket } from "./starter";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { isIP, SocketAddress } from "node:net";
import { join } from "node:path";
import { browserErrorMessage, browserErrorSource } from "../../../app/src/browserErrors";
import { traderKey } from "./apiData";

const names = ["visit", "connect", "starter", "funded", "first_trade", "trade", "error"] as const;
type Name = typeof names[number];
type ErrorReport = { message: string; source: string; count: number; firstSeen: string; lastSeen: string };
type Event = { name: Name; wallet?: string; error?: Pick<ErrorReport, "message" | "source"> };
type Day = { counts: Partial<Record<Name, number>>; unique: Partial<Record<Name, string[]>>; day2: string[] };
const DAY_MS = 86_400_000;
const MAX_BODY = 2048;
/** Error groups kept on disk; the least recently seen are dropped first. */
const MAX_ERROR_GROUPS = 500;
const dayAt = (now: number) => new Date(now).toISOString().slice(0, 10);
const emptyDay = (): Day => ({ counts: {}, unique: {}, day2: [] });
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function parseEvent(body: unknown): Event | undefined {
  const data = object(body);
  if (!data || !names.includes(data.name as Name)) return;
  const name = data.name as Name;
  const wallet = data.wallet === undefined ? undefined : traderKey(data.wallet)?.toBase58();
  if (data.wallet !== undefined && !wallet) return;
  if (data.market !== undefined && (typeof data.market !== "string" || !/^[A-Z0-9-]{1,16}$/.test(data.market))) return;
  const props = object(data.props);
  if (data.props !== undefined && !props) return;
  if (name !== "error") return { name, wallet };
  if (typeof props?.message !== "string" || !props.message.trim()) return;
  // Discard untrusted URLs, stack traces, and arbitrary exception text or props.
  return { name, error: { message: browserErrorMessage(props.message), source: browserErrorSource(props.source) } };
}

export class EventBodyError extends Error {
  constructor(readonly status: number) { super("Invalid event body"); }
}
export function readEvent(req: IncomingMessage, timeoutMs = 5_000): Promise<unknown> {
  if (Number(req.headers["content-length"]) > MAX_BODY) return Promise.reject(new EventBodyError(413));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (error?: EventBodyError, value?: unknown) => {
      clearTimeout(timer);
      req.off("data", data).off("end", end).off("close", close).off("error", close);
      if (error) reject(error); else resolve(value);
    };
    const close = () => finish(new EventBodyError(400));
    const end = () => {
      try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { finish(new EventBodyError(400)); }
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) finish(new EventBodyError(413));
      else chunks.push(chunk);
    };
    const timer = setTimeout(() => finish(new EventBodyError(408)), timeoutMs);
    req.on("data", data).once("end", end).once("close", close).once("error", close);
  });
}

/**
 * Rate-limit key for a browser event. Events relayed by the Vercel proxy (shared secret) are keyed by the client IP it
 * asserts (IPv6 by /64); anything else reaches the public Funnel directly and is keyed by the connection, with a
 * stricter limit, because its forwarding headers can be forged.
 */
export function eventIp(req: IncomingMessage, proxyToken: string | undefined): { key: string; trusted: boolean } {
  const trusted = clientIp(req, proxyToken);
  if (trusted && fromTrustedProxy(req, proxyToken)) return { key: trusted, trusted: true };
  return { key: `direct:${ipBucket(req.socket.remoteAddress)}`, trusted: false };
}
export function eventLimiter(clock = Date.now) {
  type Bucket = { tokens: number; at: number };
  const clients = new Map<string, Bucket>();
  const global = { tokens: 600, at: clock() };
  let swept = global.at;
  const refill = (bucket: Bucket, capacity: number, now: number) => {
    bucket.tokens = Math.min(capacity, bucket.tokens + Math.max(0, now - bucket.at) * capacity / 60_000);
    bucket.at = now;
  };
  return (ip: string, capacity = 30) => {
    const now = clock();
    refill(global, 600, now);
    if (now - swept >= 60_000) {
      for (const [key, bucket] of clients) if (now - bucket.at >= 60_000) clients.delete(key);
      swept = now;
    }
    if (global.tokens < 1) return false;
    const bucket = clients.get(ip) ?? { tokens: capacity, at: now };
    refill(bucket, capacity, now);
    clients.set(ip, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens--;
    global.tokens--;
    return true;
  };
}

export function createAnalytics(dataDir: string, clock = Date.now, maxErrorGroups = MAX_ERROR_GROUPS) {
  const dir = join(dataDir, "analytics");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const saltFile = join(dir, "salt");
  if (!existsSync(saltFile)) writeFileSync(saltFile, randomBytes(32), { mode: 0o600, flag: "wx" });
  const salt = readFileSync(saltFile);
  // Aggregated groups, rewritten atomically. errors.jsonl(.1) are read once to migrate older installs.
  const errorFile = join(dir, "errors.json");
  const legacyErrors = [join(dir, "errors.jsonl.1"), join(dir, "errors.jsonl")];
  const firstDays = new Map<string, string>();
  const reports = new Map<string, ErrorReport>();
  const dailyFile = (date: string) => join(dir, `${date}.json`);
  const readDay = (date: string): Day => existsSync(dailyFile(date)) ? JSON.parse(readFileSync(dailyFile(date), "utf8")) : emptyDay();
  for (const file of readdirSync(dir).filter((file) => /^\d{4}-\d\d-\d\d\.json$/.test(file)).sort()) {
    const date = file.slice(0, -5);
    for (const key of readDay(date).unique.first_trade ?? []) if (!firstDays.has(key)) firstDays.set(key, date);
  }
  const errorKey = (report: Pick<ErrorReport, "message" | "source">) => `${report.message}\n${report.source}`;
  const addReport = (value: unknown) => {
    try {
      const { message, source, count, firstSeen, lastSeen } = value as Record<string, unknown>;
      if (typeof message !== "string" || typeof count !== "number" || !Number.isSafeInteger(count) || count < 1
        || typeof firstSeen !== "string" || typeof lastSeen !== "string"
        || !Number.isFinite(Date.parse(firstSeen)) || !Number.isFinite(Date.parse(lastSeen))) return;
      const report = { message: browserErrorMessage(message), source: browserErrorSource(source as string), count,
        firstSeen: new Date(firstSeen).toISOString(), lastSeen: new Date(lastSeen).toISOString() };
      reports.set(errorKey(report), report);
    } catch { /* Skip a malformed row. */ }
  };
  const loadErrors = () => {
    reports.clear();
    if (existsSync(errorFile)) {
      try { for (const row of JSON.parse(readFileSync(errorFile, "utf8"))) addReport(row); } catch { /* Unreadable: start over. */ }
      return;
    }
    for (const path of legacyErrors) {
      if (!existsSync(path)) continue;
      for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean)) {
        try { addReport(JSON.parse(line)); } catch { /* Partial write on shutdown. */ }
      }
    }
  };
  loadErrors();
  const saveError = (error: NonNullable<Event["error"]>, now: number) => {
    const key = errorKey(error);
    const previous = reports.get(key);
    const stamp = new Date(now).toISOString();
    reports.delete(key);
    reports.set(key, { ...error, count: (previous?.count ?? 0) + 1, firstSeen: previous?.firstSeen ?? stamp, lastSeen: stamp });
    if (reports.size > maxErrorGroups) {
      const stale = [...reports.entries()].sort(([, a], [, b]) => a.lastSeen.localeCompare(b.lastSeen)).slice(0, reports.size - maxErrorGroups);
      for (const [old] of stale) reports.delete(old);
    }
    const tmp = `${errorFile}.tmp`;
    writeFileSync(tmp, JSON.stringify([...reports.values()]), { mode: 0o600 });
    renameSync(tmp, errorFile);
  };
  let activeDate = "", active = emptyDay();
  const cache = new Map<number, { at: number; date: string; result: ReturnType<typeof summarize> }>();
  function record(event: Event) {
    const now = clock(), date = dayAt(now);
    if (date !== activeDate) { active = readDay(date); activeDate = date; }
    const hash = event.wallet && createHash("sha256").update(salt).update(event.wallet).digest("hex").slice(0, 32);
    const first = hash ? firstDays.get(hash) : undefined;
    // Repeated first_trade beacons across tabs/reloads cannot establish a second first-trade day.
    const repeatFirst = event.name === "first_trade" && first !== undefined;
    const returned = hash && first && first < date && !active.day2.includes(hash) ? hash : undefined;
    if (repeatFirst && !returned) return;
    const next = { ...active };
    if (!repeatFirst) {
      const name = event.name;
      next.counts = { ...active.counts, [name]: (active.counts[name] ?? 0) + 1 };
      if (hash) {
        const keys = active.unique[name] ?? [];
        if (!keys.includes(hash)) next.unique = { ...active.unique, [name]: [...keys, hash] };
      }
    }
    if (returned) next.day2 = [...active.day2, returned];
    const target = dailyFile(date);
    writeFileSync(`${target}.tmp`, JSON.stringify(next), { mode: 0o600 });
    renameSync(`${target}.tmp`, target);
    active = next;
    if (hash && event.name === "first_trade" && !first) firstDays.set(hash, date);
    if (event.error) saveError(event.error, now);
  }
  function summarize(days: number, now: number) {
    const starts = new Map<string, number>();
    for (const date of firstDays.values()) starts.set(date, (starts.get(date) ?? 0) + 1);
    const firstDate = dayAt(now - (days - 1) * DAY_MS);
    let eligible = [...starts].reduce((sum, [date, count]) => sum + (date < firstDate ? count : 0), 0);
    const funnel = Array.from({ length: days }, (_, i) => {
      const date = dayAt(now - (days - 1 - i) * DAY_MS);
      const day = date === activeDate ? active : readDay(date);
      const row = { date, visit: day.counts.visit ?? 0, connect: day.unique.connect?.length ?? 0,
        funded: day.unique.funded?.length ?? 0, first_trade: day.unique.first_trade?.length ?? 0, day2: day.day2.length, day2Eligible: eligible };
      eligible += starts.get(date) ?? 0;
      return row;
    });
    const errors = [...reports.values()].sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen)).slice(0, 20);
    return { funnel, errors };
  }
  function funnel(days: number) {
    const now = clock(), date = dayAt(now);
    const entry = cache.get(days);
    if (entry?.date === date && now - entry.at < 30_000) return entry.result;
    const result = summarize(days, now);
    cache.set(days, { at: now, date, result });
    return result;
  }
  return { record, funnel };
}
