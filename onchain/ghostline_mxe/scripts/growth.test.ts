import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FillRec } from "./apiData";
import { createReferrals, createStopLedger, parseWeek, pointsTable, ranked, referralStats, resolveCode, seasonRows, topReferrers, weekLabel, weekStart } from "./growth";

const fill = (f: Partial<FillRec>): FillRec => ({ t: 0, sig: "s:0", trader: "acct-a", side: 0, lots: 1_000, price: 100_000_000, remaining: 1_000, via: "order", ...f });

test("weeks run Monday 00:00 UTC to Monday, with ISO labels", () => {
  const saturday = Date.parse("2026-12-05T12:00:00Z");
  assert.equal(new Date(weekStart(saturday)).toISOString(), "2026-11-30T00:00:00.000Z");
  assert.equal(weekStart(Date.parse("2026-11-30T00:00:00Z")), Date.parse("2026-11-30T00:00:00Z"));
  assert.equal(weekStart(Date.parse("2026-11-29T23:59:59Z")), Date.parse("2026-11-23T00:00:00Z"));
  assert.equal(weekLabel(weekStart(saturday)), "2026-W49");
  assert.equal(weekLabel(weekStart(Date.parse("2027-01-01T00:00:00Z"))), "2026-W53");
  assert.equal(parseWeek("2026-W49"), Date.parse("2026-11-30T00:00:00Z"));
  assert.equal(parseWeek("2026-W53"), Date.parse("2026-12-28T00:00:00Z"));
  assert.equal(parseWeek("2025-W53"), null);
  assert.equal(parseWeek("2026-49"), null);
});

test("seasons rank people only, over the week's fills, with open PnL", () => {
  const owners = new Map([["acct-a", "alice"], ["acct-b", "bob"], ["acct-bot", "botwallet"]]);
  const bots = new Set(["botwallet"]);
  const fills = [
    fill({ t: 5, trader: "acct-a", lots: 2_000 }),                      // $200
    fill({ t: 6, trader: "acct-b", lots: 5_000, pnl: -3_000_000 }),     // $500, -$3
    fill({ t: 7, trader: "acct-bot", lots: 90_000 }),
    fill({ t: 50, trader: "acct-a", lots: 9_000 }),                     // outside the window
    fill({ t: 8, trader: "unknown", lots: 9_000 }),
  ];
  const rows = seasonRows(fills, 0, 10, owners, bots, new Map([["alice", 7]]), [
    { wallet: "alice", lots: 2_000, entry: 100_000_000, mark: 110_000_000 }, // +$20 open
    { wallet: "carol", lots: 1_000, entry: 1, mark: 2 },                      // no fills this week
  ]);
  assert.deepEqual(ranked(rows, "volume").map((r) => [r.wallet, r.volume, r.pnl, r.trades, r.points]),
    [["bob", 500, -3, 1, 0], ["alice", 200, 20, 1, 7]]);
  assert.deepEqual(ranked(rows, "pnl").map((r) => r.wallet), ["alice", "bob"]);
});

test("points: volume, armed and executed private stops, 10% of referees' points", () => {
  const owners = new Map([["acct-a", "alice"], ["acct-b", "bob"], ["acct-c", "carol"]]);
  const fills = [
    fill({ trader: "acct-a", lots: 25_000 }),                         // $2,500 → 25
    fill({ trader: "acct-b", lots: 10_000, via: "private-stop" }),   // $1,000 → 10 + 100
    fill({ trader: "acct-c", lots: 990 }),                            // $99 → 0
  ];
  const table = pointsTable(fills, owners, new Set(), new Map([["bob", "alice"], ["carol", "alice"], ["dave", "alice"]]), new Map([["bob", 2], ["erin", 1]]));
  assert.deepEqual(table.get("erin"), { volume: 0, privateStops: 25, referrals: 0, total: 25 }); // armed a stop, no fills yet
  assert.deepEqual(table.get("bob"), { volume: 10, privateStops: 150, referrals: 0, total: 160 });
  assert.deepEqual(table.get("alice"), { volume: 25, privateStops: 0, referrals: 16, total: 41 });
  assert.deepEqual(table.get("carol"), { volume: 0, privateStops: 0, referrals: 0, total: 0 });
  assert.equal(table.has("dave"), false);
});

test("referral codes resolve uniquely; first write wins; no self or bot referrals", () => {
  const wallets = ["AAAAbbbb1111", "AAAAbbbb2222x", "CCCCdddd3333"];
  assert.equal(resolveCode("CCCCdddd", wallets), "CCCCdddd3333");
  assert.equal(resolveCode("AAAAbbbb", wallets), null);
  assert.equal(resolveCode("ZZZZzzzz", wallets), null);
  assert.equal(resolveCode("0OIl0OIl", wallets), null);
  const dir = mkdtempSync(join(tmpdir(), "referrals-"));
  const referrals = createReferrals(dir, () => 42);
  const bots = new Set(["bot"]);
  assert.equal(referrals.record("bob", "alice", bots), null);
  assert.equal(referrals.record("bob", "carol", bots), "already_referred");
  assert.equal(referrals.record("alice", "alice", bots), "self");
  assert.equal(referrals.record("dave", "bot", bots), "bot");
  assert.equal(referrals.record("erin", null, bots), "unknown_code");
  assert.equal(referrals.record("frank", "alice", bots), null);
  assert.equal(createReferrals(dir, () => 1, 2).record("gina", "alice", bots), "full");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "referrals.json"), "utf8")), { bob: { referrer: "alice", at: 42 }, frank: { referrer: "alice", at: 42 } });
  const reloaded = createReferrals(dir).referrerOf();
  const volume = new Map([["bob", 300]]);
  assert.deepEqual(referralStats("alice", reloaded, volume), { code: "alice", referees: 2, tradedReferees: 1, refereeVolume: 300 });
  assert.deepEqual(topReferrers(reloaded, volume).map((r) => [r.wallet, r.tradedReferees]), [["alice", 1]]);
  assert.deepEqual(topReferrers(reloaded, new Map()), []);
});

test("the stop ledger keeps stops after their accounts close", () => {
  const dir = mkdtempSync(join(tmpdir(), "stops-"));
  const ledger = createStopLedger(dir);
  ledger.observe([{ address: "s1", owner: "alice" }, { address: "s2", owner: "alice" }]);
  ledger.observe([{ address: "s3", owner: "bob" }]);
  assert.deepEqual([...createStopLedger(dir).armedBy()], [["alice", 2], ["bob", 1]]);
});
