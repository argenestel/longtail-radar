import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { classifyDark, createHiddenStore, darkEventParser, hiddenSummary, RETENTION_MS, type DarkAction, type HiddenRec } from "./hiddenIndex";
import { DARK_BOT_ORDERS_PER_HOUR_MAX, DARK_BOTS_MAX, needsDeposit, nextOrder, positiveInt } from "./dark-bots";

const IDL = require("../../shroud_dark/target/idl/shroud_dark.json");
const darkId = new PublicKey(IDL.address);
const parser = darkEventParser(darkId, IDL);
const arcium = Keypair.generate().publicKey.toBase58();
const account = Keypair.generate().publicKey;
const owner = Keypair.generate().publicKey;

const u64 = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const event = (name: string, ...parts: Buffer[]) => {
  const disc = Buffer.from(IDL.events.find((e: { name: string }) => e.name === name).discriminator);
  return `Program data: ${Buffer.concat([disc, ...parts]).toString("base64")}`;
};
const request = (kind: number) => event("DarkRequest", account.toBuffer(), Buffer.from([kind]), u64(123));
const opened = event("DarkOpened", account.toBuffer(), owner.toBuffer(), Buffer.from([0]));
const deposited = event("DarkDeposit", account.toBuffer(), u64(2_000_000_000n));
const claimed = event("DarkWithdrawal", account.toBuffer(), u64(150_500_000n));
/** One top-level instruction of `program`, its logs inside its invoke frame. */
const frame = (program: string, ...lines: string[]) =>
  [`Program ${program} invoke [1]`, ...lines, `Program ${program} consumed 1000 of 200000 compute units`, `Program ${program} success`];
const ix = (name: string) => `Program log: Instruction: ${name}`;
const kinds = (logs: string[]) => classifyDark(parser, logs).map((a) => a.kind);
const dark = darkId.toBase58();

test("classifies Shroud Dark transactions from the program's own events", () => {
  // An order queues an Arcium computation (a CPI) and then emits DarkRequest(execute).
  const queue = [`Program ${arcium} invoke [2]`, `Program log: Instruction: QueueComputation`, `Program ${arcium} success`];
  assert.deepEqual(kinds(frame(dark, ix("Execute"), ...queue, request(1))), ["order"]);
  assert.deepEqual(kinds(frame(dark, ix("ExecuteSession"), ...queue, request(1))), ["order"]);
  assert.deepEqual(kinds(frame(dark, ix("Check"), ...queue, request(2))), [], "keeper checks are not recorded");
  assert.deepEqual(kinds(frame(dark, ix("Withdraw"), ...queue, request(3))), ["withdraw"]);
  assert.deepEqual(kinds(frame(dark, ix("DarkExecuteV2Callback"))), []);
  assert.deepEqual(kinds(frame(dark, ix("ClearPending"))), []);
  assert.deepEqual(kinds(frame(dark, ix("OpenAccount"), opened)), ["open"]);
  const [claim] = classifyDark(parser, frame(dark, ix("Claim"), claimed));
  assert.deepEqual(claim, { kind: "claim", account: account.toBase58(), usd: 150.5 });
});

test("only events inside the shroud_dark invoke frame count", () => {
  // Another program logging the instruction name and even a well-formed event, next to a harmless dark call.
  const spoof = [...frame(arcium, ix("Execute"), request(1), deposited), ...frame(dark, ix("Faucet"))];
  assert.deepEqual(kinds(spoof), []);
  // A program called by shroud_dark (CPI) cannot emit on its behalf either.
  const cpi = frame(dark, ix("Execute"), `Program ${arcium} invoke [2]`, request(1), `Program ${arcium} success`);
  assert.deepEqual(kinds(cpi), []);
  // Truncated or malformed logs return what decoded, without throwing.
  assert.deepEqual(kinds(["Log truncated"]), []);
  assert.deepEqual(kinds([]), []);
});

test("a batched transaction yields every action", () => {
  const logs = [...frame(dark, ix("OpenAccount"), opened), ...frame(dark, ix("Faucet")), ...frame(dark, ix("Deposit"), deposited), ...frame(dark, ix("Execute"), request(1))];
  const actions = classifyDark(parser, logs);
  assert.deepEqual(actions.map((a) => a.kind), ["open", "deposit", "order"]);
  assert.equal(actions[0].owner, owner.toBase58());
  assert.equal(actions[1].usd, 2_000);
});

test("summarizes hidden activity over the UTC days of the chart", () => {
  const day = 86_400_000;
  const now = 10 * day + 3_600_000;
  const rec = (t: number, kind: HiddenRec["kind"], usd?: number): HiddenRec => ({ t, id: `${t}${kind}`, sig: `${t}${kind}`, kind, bot: false, ...(usd ? { usd } : {}) });
  const s = hiddenSummary([
    rec(now - 8 * day, "order"), rec(now - 6.5 * day, "order"), rec(now - 2 * day, "order"), rec(now - 1000, "order"),
    rec(now - 1000, "deposit", 2_000), rec(now - 1000, "claim", 150.5), rec(now - 6.5 * day, "claim", 99),
  ], now);
  assert.equal(s.orders24h, 1);
  // 6.5 days ago is inside a rolling week but before the first of the 7 UTC days the chart shows.
  assert.equal(s.orders7d, 2);
  assert.equal(s.daily.length, 7);
  assert.equal(s.daily[0].day, 4 * day);
  assert.equal(s.daily.at(-1)!.orders, 1);
  assert.equal(s.daily.reduce((n, d) => n + d.orders, 0), s.orders7d);
  assert.equal(s.deposits7d, 1);
  assert.equal(s.depositedUsd7d, 2_000);
  assert.equal(s.claims7d, 1);
  assert.equal(s.claimedUsd7d, 150.5);
});

test("the store remembers every inspected transaction, labels bots without keeping wallets, and prunes", () => {
  const dir = mkdtempSync(join(tmpdir(), "hidden-store-"));
  try {
    const bot = Keypair.generate().publicKey.toBase58();
    const person = Keypair.generate().publicKey.toBase58();
    // The API knows each bot by owner and by its dark account.
    const isBot = (keys: string[]) => keys.includes(bot) || keys.includes("bot-account");
    const now = Date.now();
    // Records from the earlier format (signer kept), a partial line, and one past the window.
    writeFileSync(join(dir, "hidden.jsonl"), [
      JSON.stringify({ t: now - 60_000, sig: "old-bot", kind: "order", signer: bot }),
      JSON.stringify({ t: now - 50_000, sig: "old-person", kind: "deposit", signer: person, usd: 10 }),
      JSON.stringify({ t: now - RETENTION_MS - 1, sig: "expired", kind: "order", signer: person }),
      '{"t":17',
    ].join("\n") + "\n");
    let store = createHiddenStore(dir, isBot);
    assert.deepEqual(store.recs.map((r) => [r.sig, r.id, r.bot]), [["old-bot", "old-bot", true], ["old-person", "old-person", false]]);
    const onDisk = readFileSync(join(dir, "hidden.jsonl"), "utf8");
    assert.ok(!onDisk.includes("signer") && !onDisk.includes(person) && !onDisk.includes(bot) && onDisk.trim().split("\n").length === 2, onDisk);
    assert.ok(store.has("old-bot"));

    // One transaction, two actions: distinct ids. A check records nothing but is remembered.
    const actions: DarkAction[] = [{ kind: "open", account: "bot-account", owner: bot }, { kind: "deposit", account: "bot-account", usd: 2_000 }];
    store.record("batch", now - 10_000, actions);
    store.record("check", now - 5_000, []);
    store.record("batch", now - 10_000, actions); // seen: ignored
    assert.deepEqual(store.recs.filter((r) => r.sig === "batch").map((r) => [r.id, r.kind, r.bot]), [["batch:0", "open", true], ["batch:1", "deposit", true]]);
    assert.ok(store.has("check"));
    assert.equal(store.recs.length, 4);
    store.record("order", now - 1_000, [{ kind: "order", account: "other" }]);
    assert.deepEqual(store.recent(10, "order").map((r) => r.id), ["order:0", "old-bot"]);
    assert.deepEqual(store.recent(2).map((r) => r.id), ["order:0", "batch:1"]);

    // A restart keeps both: nothing is fetched again.
    store = createHiddenStore(dir, isBot);
    assert.equal(store.recs.length, 5);
    assert.ok(store.has("check") && store.has("batch"));

    // The window moves: everything older than 7 days goes, from memory and from disk.
    // Dropped: 4 records (old-bot, old-person, batch:0, batch:1) and 3 signatures (old-bot, old-person, batch).
    assert.equal(store.prune(now + RETENTION_MS - 7_500, true), 7);
    assert.deepEqual(store.recs.map((r) => r.sig), ["order"]);
    assert.ok(!store.has("batch") && store.has("check"));
    store = createHiddenStore(dir, isBot);
    assert.deepEqual(store.recs.map((r) => r.sig), ["order"]);
    assert.ok(!store.has("batch") && store.has("check"));
    assert.ok(!readFileSync(join(dir, "hidden-seen.txt"), "utf8").includes("batch"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hidden bots size orders from their collateral, close or reduce later, and hold on stale marks", () => {
  const USD = 1_000_000n;
  const marks = [58_000_000n, null, 3_000_000_000n];
  const seq = (...values: number[]) => { let i = 0; return () => values[i++ % values.length]; };
  const notional = (lots: bigint, mark = marks[0]!) => Number(lots * mark / 1000n) / 1e6;
  const open = nextOrder(null, marks, [0, 2], 2_000n * USD, seq(0.1, 0.9, 1, 0.1, 0.1, 0.1))!;
  assert.equal(open.kind, 0);
  assert.equal(open.market, 0);
  // At most 1.25x of $2,000: $2,500.
  assert.ok(notional(open.lots) >= 149.99 && notional(open.lots) <= 2_500, String(notional(open.lots)));
  assert.ok(open.stop > 0n && open.take > 0n);
  assert.ok(open.isLong ? open.stop < marks[0]! && open.take > marks[0]! : open.stop > marks[0]! && open.take < marks[0]!);
  // Less collateral, smaller orders: never above 1.25x of it.
  for (const r of [0, 0.5, 0.999]) {
    const small = nextOrder(null, marks, [0], 200n * USD, seq(0.1, 0.1, r))!;
    assert.ok(notional(small.lots) <= 250, String(notional(small.lots)));
  }
  // Too little to place even the smallest order within 1.25x: hold.
  assert.equal(nextOrder(null, marks, [0], 100n * USD, () => 0.1), null);
  assert.equal(nextOrder(null, marks, [], 2_000n * USD, Math.random), null);
  const view = { collateral: 2_000_000_000n, market: 0, isLong: true, lots: 500n, entry: 58_000_000n, stop: 0n, take: 0n, status: "filled", event: "nothing", fill: 0n } as const;
  assert.equal(nextOrder(view, marks, [0], 2_000n * USD, () => 0.1)!.kind, 2);
  const reduce = nextOrder(view, marks, [0], 2_000n * USD, () => 0.5)!;
  assert.equal(reduce.kind, 0);
  assert.equal(reduce.isLong, false);
  assert.equal(reduce.lots, 250n);
  assert.equal(nextOrder(view, marks, [0], 2_000n * USD, () => 0.9), null);
  assert.equal(nextOrder({ ...view, market: 1 }, marks, [0], 2_000n * USD, () => 0.1), null);
  // Re-deposit whenever flat and low, never while holding a position.
  assert.equal(needsDeposit(null, 0n), true);
  assert.equal(needsDeposit({ ...view, lots: 0n, status: "liquidated" }, 120n * USD), true);
  assert.equal(needsDeposit({ ...view, lots: 0n }, 2_000n * USD), false);
  assert.equal(needsDeposit({ ...view, collateral: 10n * USD }, 10n * USD), false);
});

test("hidden bot settings must be sane positive integers", () => {
  assert.equal(positiveInt("DARK_BOTS", undefined, 3, DARK_BOTS_MAX), 3);
  assert.equal(positiveInt("DARK_BOTS", " ", 3, DARK_BOTS_MAX), 3);
  assert.equal(positiveInt("DARK_BOT_ORDERS_PER_HOUR", "12", 8, DARK_BOT_ORDERS_PER_HOUR_MAX), 12);
  for (const bad of ["abc", "NaN", "0", "-1", "2.5", "Infinity", "61"]) {
    assert.throws(() => positiveInt("DARK_BOT_ORDERS_PER_HOUR", bad, 8, DARK_BOT_ORDERS_PER_HOUR_MAX), /Invalid DARK_BOT_ORDERS_PER_HOUR/, bad);
  }
  assert.throws(() => positiveInt("DARK_BOTS", 11, 3, DARK_BOTS_MAX), /Invalid DARK_BOTS/);
  assert.throws(() => positiveInt("DARK_BOTS", Number.NaN, 3, DARK_BOTS_MAX), /Invalid DARK_BOTS/);
});
