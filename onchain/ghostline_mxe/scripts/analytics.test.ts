import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import { createAnalytics, EventBodyError, eventIp, eventLimiter, parseEvent, readEvent } from "./analytics";

const wallet = () => Keypair.generate().publicKey.toBase58();
const request = (headers: IncomingMessage["headers"] = {}) => Object.assign(new PassThrough(), { headers });
const input = (stream: PassThrough) => stream as unknown as IncomingMessage;
const bodyStatus = (status: number) => (error: unknown) => error instanceof EventBodyError && error.status === status;

test("event ingestion enforces the byte limit and validates the JSON envelope", async () => {
  const json = '{"name":"visit"}';
  const valid = request({ "content-length": "2048" });
  const allowed = readEvent(input(valid));
  valid.end(json.padEnd(2048));
  assert.deepEqual(await allowed, { name: "visit" });

  const oversized = request({ "content-length": "2049" });
  await assert.rejects(readEvent(input(oversized)), bodyStatus(413));
  oversized.destroy();
  const chunked = request();
  const tooBig = readEvent(input(chunked));
  chunked.write("a".repeat(2047));
  chunked.end("é");
  await assert.rejects(tooBig, bodyStatus(413));

  const invalid = request();
  const invalidRead = readEvent(input(invalid));
  invalid.end("{oops");
  await assert.rejects(invalidRead, bodyStatus(400));
  const slow = request();
  await assert.rejects(readEvent(input(slow), 10), bodyStatus(408));
  slow.destroy();

  for (const body of [null, [], { name: "logout" }, { name: "trade", market: "?" }, { name: "connect", wallet: "bad" },
    { name: "visit", props: [] }, { name: "error", props: { message: " " } }]) assert.equal(parseEvent(body), undefined);
  const key = wallet();
  assert.deepEqual(parseEvent({ name: "trade", market: "SOL-PERP", wallet: key, props: { ignored: true } }), { name: "trade", wallet: key });
});

test("event limits are shared by equivalent addresses and enforce both buckets", () => {
  const TOKEN = "proxy-secret";
  const peer = (client?: string, token?: string, forwarded = "203.0.113.9") => ({
    headers: { "x-forwarded-for": forwarded, ...(client ? { "x-shroud-client-ip": client } : {}), ...(token ? { "x-shroud-starter-proxy": token } : {}) },
    socket: { remoteAddress: "::ffff:127.0.0.1" },
  }) as unknown as IncomingMessage;
  // Through the Vercel proxy: its client-IP header wins over a rewritten X-Forwarded-For.
  assert.deepEqual(eventIp(peer("192.0.2.1", TOKEN), TOKEN), { key: "192.0.2.1", trusted: true });
  assert.deepEqual(eventIp(peer("::ffff:c000:201", TOKEN), TOKEN), { key: "192.0.2.1", trusted: true });
  assert.equal(eventIp(peer("2001:db8::1", TOKEN), TOKEN).key, eventIp(peer("2001:db8::ffff", TOKEN), TOKEN).key);
  // Forged headers without the secret (or with a wrong one) are keyed by the connection.
  assert.deepEqual(eventIp(peer("192.0.2.1"), TOKEN), { key: "direct:127.0.0.1", trusted: false });
  assert.deepEqual(eventIp(peer("192.0.2.1", "wrong-secret!"), TOKEN), { key: "direct:127.0.0.1", trusted: false });
  assert.deepEqual(eventIp(peer("192.0.2.1", TOKEN), undefined), { key: "direct:127.0.0.1", trusted: false });

  let now = 0;
  const perIp = eventLimiter(() => now);
  for (let i = 0; i < 30; i++) assert.equal(perIp("192.0.2.1"), true);
  assert.equal(perIp("192.0.2.1"), false);
  assert.equal(perIp("192.0.2.2"), true);
  now = 2_000;
  assert.equal(perIp("192.0.2.1"), true);
  assert.equal(perIp("192.0.2.1"), false);
  for (let i = 0; i < 5; i++) assert.equal(perIp("direct:198.51.100.1", 5), true);
  assert.equal(perIp("direct:198.51.100.1", 5), false);

  const allIps = eventLimiter(() => now);
  for (let i = 0; i < 600; i++) assert.equal(allIps(`2001:db8::${i.toString(16)}`), true);
  assert.equal(allIps("192.0.2.1"), false);
  now += 100;
  assert.equal(allIps("192.0.2.1"), true);
  assert.equal(allIps("192.0.2.2"), false);
});

test("UTC aggregation survives restart, dedupes wallets and counts later-day returns without exposing keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "shroud-analytics-"));
  try {
    const path = join(dir, "analytics");
    const first = wallet(), second = wallet();
    const ip = "192.0.2.5";
    let now = Date.parse("2026-12-04T23:59:59.999Z");
    let analytics = createAnalytics(dir, () => now);
    const record = (name: string, key?: string) => {
      const parsed = parseEvent({ name, wallet: key, props: { ip, key } });
      assert.ok(parsed);
      analytics.record(parsed);
    };
    record("visit"); record("visit");
    record("connect", first); record("connect", first); record("connect", second);
    record("starter", first); record("funded", first);
    record("first_trade", first); record("first_trade", first); record("trade", first);
    const salt = readFileSync(join(path, "salt"));
    const hash = createHash("sha256").update(salt).update(first).digest("hex").slice(0, 32);
    assert.equal(salt.byteLength, 32);
    const firstDate = JSON.parse(readFileSync(join(path, "2026-12-04.json"), "utf8"));
    assert.deepEqual(firstDate.counts, { visit: 2, connect: 3, starter: 1, funded: 1, first_trade: 1, trade: 1 });
    assert.deepEqual(firstDate.unique.funded, [hash]);
    assert.deepEqual(firstDate.unique.first_trade, [hash]);
    assert.deepEqual(firstDate.day2, []);

    now++;
    analytics = createAnalytics(dir, () => now);
    assert.deepEqual(readFileSync(join(path, "salt")), salt);
    record("connect", first); record("trade", first); record("first_trade", first);
    record("connect", second); record("first_trade", second);
    assert.deepEqual(JSON.parse(readFileSync(join(path, "2026-12-05.json"), "utf8")).day2, [hash]);
    const result = analytics.funnel(2);
    assert.deepEqual(result.funnel, [
      { date: "2026-12-04", visit: 2, connect: 2, funded: 1, first_trade: 1, day2: 0, day2Eligible: 0 },
      { date: "2026-12-05", visit: 0, connect: 2, funded: 0, first_trade: 1, day2: 1, day2Eligible: 1 },
    ]);
    record("visit");
    assert.equal(analytics.funnel(2), result);
    now += 29_999;
    assert.equal(analytics.funnel(2), result);
    now++;
    assert.equal(analytics.funnel(2).funnel[1].visit, 1);
    assert.equal(analytics.funnel(1).funnel[0].day2Eligible, 1);

    const disk = readdirSync(path).map((file) => readFileSync(join(path, file), "utf8")).join("\n");
    for (const value of [first, second, ip]) assert.equal(disk.includes(value), false);
    assert.equal(JSON.stringify(result).includes(hash), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("error reports omit arbitrary text, dedupe by diagnostic and source, and keep the newest groups", () => {
  const dir = mkdtempSync(join(tmpdir(), "shroud-errors-"));
  try {
    const path = join(dir, "analytics", "errors.json");
    const address = wallet(), ip = "192.0.2.5", secret = "137.323456";
    let now = Date.parse("2026-12-04T12:00:00Z");
    const start = new Date(now).toISOString();
    const analytics = createAnalytics(dir, () => now, 2);
    const record = (message: string, source: string) => {
      const parsed = parseEvent({ name: "error", wallet: address, props: { message, source } });
      assert.ok(parsed);
      analytics.record(parsed);
      now += 1_000;
    };
    record(`Failed to fetch https://${ip}/${address}?price=${secret}`, "TradeHistory.tsx:44");
    record("Network request failed", "TradeHistory.tsx:44");
    record("Network request failed", "TradeHistory.tsx:45");
    // Two groups at most: the least recently seen one is dropped, the others keep their counts.
    const reports = createAnalytics(dir, () => now, 2).funnel(1).errors;
    assert.deepEqual(reports.map(({ message, source, count }) => [message, source, count]), [
      ["Network request failed", "TradeHistory.tsx:44", 2], ["Network request failed", "TradeHistory.tsx:45", 1],
    ]);
    assert.equal(reports[0].firstSeen, start);
    assert.equal(reports[0].lastSeen, new Date(Date.parse(start) + 1_000).toISOString());
    assert.deepEqual(parseEvent({ name: "error", props: { message: "z".repeat(1_000), source: `https://${ip}/${address}` } }),
      { name: "error", error: { message: "Browser error", source: "unknown:0" } });
    const disk = readFileSync(path, "utf8");
    for (const value of [address, ip, secret]) assert.equal(disk.includes(value), false);
    assert.equal(existsSync(`${path}.tmp`), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the cached funnel returns the twenty most reported error groups", () => {
  const dir = mkdtempSync(join(tmpdir(), "shroud-errors-top-"));
  try {
    let now = Date.parse("2026-12-04T12:00:00Z");
    const analytics = createAnalytics(dir, () => now);
    for (let line = 1; line <= 22; line++) {
      const event = parseEvent({ name: "error", props: { message: "TypeError", source: `index.js:${line}` } });
      assert.ok(event);
      analytics.record(event);
      if (line === 1) analytics.record(event);
      now++;
    }
    const rows = analytics.funnel(1).errors;
    assert.equal(rows.length, 20);
    assert.equal(rows[0].source, "index.js:1");
    assert.equal(rows[1].source, "index.js:22");
    assert.equal(rows[19].source, "index.js:4");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
