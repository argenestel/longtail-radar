// Shroud Dark activity for the public API: when encrypted orders, account openings, deposits and withdrawals
// happened. That is all the chain shows: order market, side and size are ciphertext. Deposit and claim amounts are
// public token transfers (the program's events carry them); the vault balance (hidden TVL) and the number of hidden
// accounts are read directly.
//
// Kept for 7 days (a moving window, pruned as it advances). Every transaction inspected is remembered in
// hidden-seen.txt, including keeper checks and callbacks that record nothing, so none is fetched twice. Records hold
// no wallet: only whether the action came from a registered hidden bot, decided when it is recorded.
import * as anchor from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const HIDDEN_KINDS = ["order", "open", "deposit", "withdraw", "claim"] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];
/**
 * One public Shroud Dark action. `id` is unique per action (`<sig>:<n>`: one transaction can batch several, such as
 * open + deposit + order); `bot` marks the registered hidden bots; `usd` is the amount moved, for deposits and claims.
 */
export type HiddenRec = { t: number; id: string; sig: string; kind: HiddenKind; bot: boolean; usd?: number };
/** One action decoded from a transaction: the dark account it touched (and the owner, for openings). */
export type DarkAction = { kind: HiddenKind; account: string; owner?: string; usd?: number };

const DAY = 86_400_000;
export const RETENTION_MS = 7 * DAY;
/** `DarkRequest.kind`: 1 = execute (an order), 2 = keeper check (not recorded), 3 = withdrawal request. */
const REQUEST_KIND: Record<number, HiddenKind | undefined> = { 1: "order", 3: "withdraw" };

export const darkEventParser = (darkId: PublicKey, idl: anchor.Idl) => new anchor.EventParser(darkId, new anchor.BorshCoder(idl));

/**
 * The public actions in a Shroud Dark transaction, from the events the program emitted. The parser follows the
 * invoke stack, so only event data logged inside a shroud_dark frame counts (another program in the transaction
 * cannot forge one by logging "Instruction: Execute"), and every action of a batched transaction is returned.
 * Keeper checks, callbacks and admin calls emit none of these, so they return [].
 */
export function classifyDark(parser: anchor.EventParser, logs: string[]): DarkAction[] {
  const out: DarkAction[] = [];
  try {
    for (const event of parser.parseLogs(logs)) {
      const d = event.data as Record<string, any>;
      const account = d.account instanceof PublicKey ? d.account.toBase58() : undefined;
      if (!account) continue;
      const usd = () => Number(d.amount.toString()) / 1e6;
      switch (event.name.toLowerCase()) {
        case "darkopened": out.push({ kind: "open", account, owner: d.owner.toBase58() }); break;
        case "darkdeposit": out.push({ kind: "deposit", account, usd: usd() }); break;
        case "darkwithdrawal": out.push({ kind: "claim", account, usd: usd() }); break;
        case "darkrequest": {
          const kind = REQUEST_KIND[Number(d.kind)];
          if (kind) out.push({ kind, account });
          break;
        }
      }
    }
  } catch { /* malformed or truncated logs: keep what decoded */ }
  return out;
}

/**
 * Counts by kind and the daily order chart. The `*7d` totals cover the same window as `daily`: the last `days` UTC
 * days, today included (so between 6 and 7 days of history). `orders24h` is the rolling last 24 hours.
 */
export function hiddenSummary(recs: HiddenRec[], now: number, days = 7) {
  const today = Math.floor(now / DAY) * DAY;
  const from = today - (days - 1) * DAY;
  const daily = Array.from({ length: days }, (_, i) => ({ day: from + i * DAY, orders: 0 }));
  const count: Record<HiddenKind, number> = { order: 0, open: 0, deposit: 0, withdraw: 0, claim: 0 };
  let depositedUsd7d = 0, claimedUsd7d = 0, orders24h = 0;
  for (const r of recs) {
    if (r.kind === "order" && r.t >= now - DAY && r.t <= now) orders24h++;
    if (r.t < from || r.t >= today + DAY) continue;
    count[r.kind]++;
    if (r.kind === "order") daily[Math.floor((r.t - from) / DAY)].orders++;
    else if (r.kind === "deposit") depositedUsd7d += Math.abs(r.usd ?? 0);
    else if (r.kind === "claim") claimedUsd7d += Math.abs(r.usd ?? 0);
  }
  return {
    depositedUsd7d, claimedUsd7d, orders24h, orders7d: count.order, opens7d: count.open, deposits7d: count.deposit,
    withdrawals7d: count.withdraw, claims7d: count.claim, daily,
  };
}

/**
 * Records and inspected signatures on disk (hidden.jsonl, hidden-seen.txt), pruned to the retention window.
 * `isBot` gets an action's dark account and owner (or a legacy record's signer) and says whether it is a bot's.
 */
export function createHiddenStore(dataDir: string, isBot: (keys: string[]) => boolean, log: (...args: unknown[]) => void = () => undefined) {
  const files = { recs: join(dataDir, "hidden.jsonl"), seen: join(dataDir, "hidden-seen.txt") };
  const lines = (path: string) => existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
  let cutoff = Date.now() - RETENTION_MS;
  let dirty = false; // files hold lines that compaction would drop or rewrite
  const recs: HiddenRec[] = [];
  const ids = new Set<string>();
  for (const line of lines(files.recs)) {
    try {
      const raw = JSON.parse(line) as Partial<HiddenRec> & { signer?: string };
      if (typeof raw.t !== "number" || typeof raw.sig !== "string" || !HIDDEN_KINDS.includes(raw.kind as HiddenKind)) throw new Error("bad record");
      // Records written before per-action ids kept the signer: label it now and drop it on compaction.
      if (raw.signer !== undefined || raw.id === undefined || raw.bot === undefined) dirty = true;
      const rec: HiddenRec = {
        t: raw.t, id: raw.id ?? raw.sig, sig: raw.sig, kind: raw.kind as HiddenKind,
        bot: raw.bot ?? (raw.signer ? isBot([raw.signer]) : false), ...(typeof raw.usd === "number" ? { usd: raw.usd } : {}),
      };
      if (rec.t <= cutoff || ids.has(rec.id)) { dirty = true; continue; }
      ids.add(rec.id);
      recs.push(rec);
    } catch { dirty = true; /* a partial line from an interrupted write */ }
  }
  recs.sort((a, b) => a.t - b.t);
  /** Signature -> block time (ms) of every transaction inspected. */
  const seen = new Map<string, number>(recs.map((r) => [r.sig, r.t]));
  for (const line of lines(files.seen)) {
    const [sig, t] = line.split(" ");
    if (!sig || !Number.isFinite(Number(t))) { dirty = true; continue; }
    if (Number(t) <= cutoff) { dirty = true; continue; }
    seen.set(sig, Math.max(seen.get(sig) ?? 0, Number(t)));
  }
  let compactedAt = 0;

  function compact() {
    const write = (path: string, body: string) => { writeFileSync(`${path}.tmp`, body); renameSync(`${path}.tmp`, path); };
    write(files.recs, recs.map((r) => JSON.stringify(r) + "\n").join(""));
    write(files.seen, [...seen].map(([sig, t]) => `${sig} ${t}\n`).join(""));
    compactedAt = Date.now();
    dirty = false;
  }
  if (dirty) compact();

  return {
    get recs(): readonly HiddenRec[] { return recs; },
    has: (sig: string) => seen.has(sig),
    /** Remembers an inspected transaction and records its actions (none for checks, callbacks and failed transactions). */
    record(sig: string, t: number, actions: DarkAction[]) {
      if (seen.has(sig)) return;
      seen.set(sig, t);
      appendFileSync(files.seen, `${sig} ${t}\n`);
      if (t <= cutoff) return;
      actions.forEach((a, n) => {
        const rec: HiddenRec = { t, id: `${sig}:${n}`, sig, kind: a.kind, bot: isBot(a.owner ? [a.account, a.owner] : [a.account]), ...(a.usd !== undefined ? { usd: a.usd } : {}) };
        if (ids.has(rec.id)) return;
        ids.add(rec.id);
        let i = recs.length;
        while (i > 0 && recs[i - 1].t > rec.t) i--;
        recs.splice(i, 0, rec);
        appendFileSync(files.recs, JSON.stringify(rec) + "\n");
      });
    },
    /** Drops what fell out of the window; rewrites the files at most hourly (or when `force`). */
    prune(now: number, force = false) {
      cutoff = now - RETENTION_MS;
      let dropped = 0;
      while (recs.length && recs[0].t <= cutoff) { ids.delete(recs.shift()!.id); dropped++; }
      for (const [sig, t] of seen) if (t <= cutoff) { seen.delete(sig); dropped++; }
      if (dropped) dirty = true;
      if (dirty && (force || now - compactedAt >= 3_600_000)) {
        try { compact(); } catch (e) { log("hidden compaction failed", String((e as Error).message ?? e).slice(0, 100)); }
      }
      return dropped;
    },
    /** Newest first, optionally one kind only. Amounts are left out: only times matter here. */
    recent(limit: number, kind?: HiddenKind) {
      const out: Omit<HiddenRec, "usd">[] = [];
      for (let i = recs.length - 1; i >= 0 && out.length < limit; i--) {
        const { t, id, sig, kind: k, bot } = recs[i];
        if (!kind || k === kind) out.push({ t, id, sig, kind: k, bot });
      }
      return out;
    },
  };
}

type Opts = {
  connection: Connection; dataDir: string; darkId: PublicKey; idl: anchor.Idl; accountDiscriminator: number[]; pace: number;
  log: (...args: unknown[]) => void;
  isBot: (keys: string[]) => boolean;
};

export function createHiddenIndex({ connection, dataDir, darkId, idl, accountDiscriminator, pace, log, isBot }: Opts) {
  const parser = darkEventParser(darkId, idl);
  const store = createHiddenStore(dataDir, isBot, log);
  const vault = PublicKey.findProgramAddressSync([Buffer.from("dark_vault")], darkId)[0];
  const state = { tvl: null as number | null, accounts: null as number | null, at: 0 };
  // Newest signature with everything at or before it inspected: backfill pages stop there.
  const cursorFile = join(dataDir, "hidden-cursor.json");
  let newest: string | undefined;
  try { newest = existsSync(cursorFile) ? JSON.parse(readFileSync(cursorFile, "utf8")).sig : undefined; } catch { newest = undefined; }
  const failures = new Map<string, number>();

  async function refresh() {
    store.prune(Date.now());
    try {
      const [balance, accounts] = await Promise.all([
        connection.getTokenAccountBalance(vault, "confirmed").then((r) => Number(r.value.amount) / 1e6, () => null),
        connection.getProgramAccounts(darkId, {
          commitment: "confirmed", dataSlice: { offset: 0, length: 0 },
          filters: [{ memcmp: { offset: 0, bytes: anchor.utils.bytes.bs58.encode(Buffer.from(accountDiscriminator)) } }],
        }).then((list) => list.length, () => null),
      ]);
      if (balance !== null) state.tvl = balance;
      if (accounts !== null) state.accounts = accounts;
      state.at = Date.now();
    } catch (e) {
      log("hidden refresh failed", String((e as Error).message ?? e).slice(0, 100));
    }
  }

  /** Reads one transaction; false if it could not be read (tried again next round, up to 5 rounds). */
  async function read(sig: string, fallbackT: number) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        if (tx) {
          const t = (tx.blockTime ?? fallbackT / 1000) * 1000;
          store.record(sig, t, !tx.meta?.err && tx.meta?.logMessages ? classifyDark(parser, tx.meta.logMessages) : []);
          return true;
        }
      } catch { /* retry */ }
      await delay(1_500 * (attempt + 1));
    }
    const n = (failures.get(sig) ?? 0) + 1;
    failures.set(sig, n);
    if (n < 5) return false;
    log("hidden: giving up on an unreadable transaction", sig.slice(0, 12));
    failures.delete(sig);
    store.record(sig, fallbackT, []);
    return true;
  }

  /** Everything since the cursor (on the first run, back to the retention horizon), oldest first. */
  async function backfill() {
    const horizonSec = (Date.now() - RETENTION_MS) / 1000;
    const sigs: { signature: string; blockTime?: number | null; err: unknown }[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await connection.getSignaturesForAddress(darkId, { before, until: newest, limit: 1000 }, "confirmed");
      const inRange = page.filter((s) => (s.blockTime ?? Infinity) >= horizonSec);
      sigs.push(...inRange);
      if (page.length < 1000 || inRange.length < page.length) break;
      before = page[page.length - 1].signature;
      await delay(300 * pace);
    }
    const ordered = sigs.reverse();
    const todo = ordered.filter((s) => !s.err && !store.has(s.signature)).length;
    if (todo > 20) log(`hidden: reading ${todo} transactions`);
    let cursor: string | undefined;
    let complete = true;
    for (const s of ordered) {
      if (!s.err && !store.has(s.signature)) {
        if (!(await read(s.signature, (s.blockTime ?? Date.now() / 1000) * 1000))) complete = false;
        await delay(300 * pace);
      }
      if (complete) cursor = s.signature;
    }
    if (cursor && cursor !== newest) {
      newest = cursor;
      writeFileSync(cursorFile, JSON.stringify({ sig: cursor }));
    }
  }

  async function start() {
    // Live: the logs carry the events, so nothing more needs fetching.
    connection.onLogs(darkId, ({ signature, logs, err }) => {
      if (!store.has(signature)) store.record(signature, Date.now(), err ? [] : classifyDark(parser, logs));
    }, "confirmed");
    void (async () => {
      for (;;) {
        try { await backfill(); } catch (e) { log("hidden backfill failed", String(e).slice(0, 100)); }
        await delay(10 * 60_000);
      }
    })();
    for (;;) {
      await refresh();
      await delay(60_000);
    }
  }

  return {
    start,
    /** Newest first; `kind` limits it to one kind (the tape asks for orders only). */
    recent: (limit: number, kind?: HiddenKind) => store.recent(limit, kind),
    summary(now: number) {
      return { tvl: state.tvl, accounts: state.accounts, ...hiddenSummary(store.recs as HiddenRec[], now) };
    },
  };
}
