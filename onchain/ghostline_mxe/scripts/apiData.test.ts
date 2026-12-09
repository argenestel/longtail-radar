import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { aggregateHourly, fillStart, marketHealth, tradeRows, traderKey, type Candle, type FillRec } from "./apiData";
import { marketSession } from "../../../app/src/marketHours";

test("trade queries accept account and wallet keys, and use the full indexed history", () => {
  const owner = Keypair.generate().publicKey;
  const [trader] = PublicKey.findProgramAddressSync([Buffer.from("trader")], owner);
  assert.equal(traderKey(trader.toBase58())?.toBase58(), trader.toBase58());
  assert.equal(traderKey(owner.toBase58())?.toBase58(), owner.toBase58());
  assert.equal(traderKey("0".repeat(44)), null);
  assert.equal(traderKey("A".repeat(32)), null); // Base58 alphabet, but fewer than 32 decoded bytes.

  const row = (fill: Partial<FillRec>): FillRec => ({
    t: 0, sig: "transaction:0", trader: "btc-account", side: 0, lots: 2_000,
    price: 100_000_000, remaining: 2_000, via: "order", ...fill,
  });
  const fills = [
    row({ t: 1, trader: trader.toBase58() }),
    row({ t: 2, sig: "btc-open:0", m: "BTC", pnl: 0 }),
    row({ t: 3, sig: "btc-flip:1", m: "BTC", side: 1, lots: 8_000, remaining: -6_000, pnl: 12_000_000 }),
    row({ t: 4, sig: "other-wallet:0", trader: "other", m: "BTC" }),
  ];
  const query = {
    market: "all", limit: 3, wallet: owner.toBase58(), walletMarkets: new Map([[trader.toBase58(), "SOL-PERP"]]),
    owners: new Map([["btc-account", owner.toBase58()]]), bots: new Map<string, string>(), marketOf: (f: FillRec) => f.m,
  };
  const rows = tradeRows(fills, query);
  assert.deepEqual(rows.map(({ id, market, pnl, closes }) => [id, market, pnl, closes]), [
    ["btc-flip:1", "BTC", 12_000_000, true], ["btc-open:0", "BTC", 0, false], ["transaction:0", "SOL-PERP", null, false],
  ]);
  assert.deepEqual(rows[0], {
    id: "btc-flip:1", t: 3, sig: "btc-flip", market: "BTC", trader: "btc-account", owner: owner.toBase58(),
    bot: null, side: "sell", size: 8, price: 100_000_000, notional: 800, pnl: 12_000_000, via: "order", closes: true, closedSize: 2, fee: 0,
  });
  assert.deepEqual(tradeRows(fills, { ...query, market: "BTC", limit: 1 }).map(({ sig }) => sig), ["btc-flip"]);
  assert.deepEqual(tradeRows(fills, { ...query, wallet: "btc-account", walletMarkets: new Map() }).map(({ sig }) => sig), ["btc-flip", "btc-open"]);
  assert.deepEqual(tradeRows(fills, { ...query, market: "BTC", wallet: undefined, limit: 1 }).map(({ sig }) => sig), ["other-wallet"]);
  assert.equal(fillStart(fills, 1), 0);
  assert.equal(fillStart(fills, 2), 1);
  assert.equal(fillStart(fills, 5), 4);
  const liquidations = [row({ m: "BTC", via: "liquidation" }), row({ m: "BTC", via: "liquidation", fee: 200_000 })];
  assert.deepEqual(tradeRows(liquidations, query).map(({ fee }) => fee), [200_000, null]);
});

test("4h candles retain hourly OHLC, directional volume, real-mark metadata, and UTC boundaries", () => {
  const hour = (t: number, price: number, rest: Partial<Candle> = {}): Candle => ({
    t, o: price, h: price, l: price, c: price, v: 0, vb: 0, vs: 0, n: 0, ...rest,
  });
  const hours = [
    hour(3_600, 90, { h: 102, c: 92, ref: true }),
    hour(10_800, 92, { h: 96, l: 87, c: 94, v: 30, vb: 30, n: 1, first: 93 }),
    hour(14_400, 94),
    hour(18_000, 94, { h: 98, l: 89, c: 92, v: 55, vb: 10, vs: 45, n: 2, first: 96 }),
    hour(25_200, 92, { h: 99, c: 98, v: 110, vs: 110, n: 3 }),
    hour(28_800, 99, { ref: true }),
    hour(36_000, 98, { ref: true }),
  ];
  const bars = aggregateHourly(hours, 3);
  assert.deepEqual(bars, [
    { t: 0, o: 90, h: 102, l: 87, c: 94, v: 30, vb: 30, vs: 0, n: 1, first: 93 },
    { t: 14_400, o: 94, h: 99, l: 89, c: 98, v: 165, vb: 10, vs: 155, n: 5, first: 96 },
    { t: 28_800, o: 99, h: 99, l: 98, c: 98, v: 0, vb: 0, vs: 0, n: 0, ref: true },
  ]);
  assert.deepEqual(aggregateHourly(hours, 1), bars.slice(-1));
  assert.equal(hours[0].ref, true);
});

test("health reports stuck feeds, not closed markets, and a silent indexer", () => {
  const now = Date.parse("2026-12-05T12:00:00Z"); // Saturday: US equities, gold and FX are closed.
  const live = { startedAt: now - 3_600_000, liveAt: now - 5_000, backfillDone: true };
  const healthy = { symbol: "SOL-PERP", kind: "crypto", listed: true, markAt: now - 10_000 };
  assert.deepEqual(marketHealth(now, [healthy], now - 2_000, true, live), { markAgeMs: { "SOL-PERP": 10_000 }, degraded: [] });
  assert.deepEqual(marketHealth(now, [
    healthy,
    { symbol: "NVDA", kind: "stock", listed: true, markAt: now - 120_000 },
    { symbol: "GOLD", kind: "commodity", listed: true, markAt: now - 120_000 },
    { symbol: "BTC", kind: "crypto", listed: true },
    { symbol: "SPY", kind: "etf", listed: false },
  ], now - 90_000, false, { ...live, liveAt: now - 6 * 60_000 }), {
    markAgeMs: { "SOL-PERP": 10_000, NVDA: 120_000, GOLD: 120_000, BTC: null, SPY: null },
    degraded: [
      { component: "rpc", reason: "Chain connection is retrying" },
      { component: "keeper", reason: "No recent keeper heartbeat" },
      { component: "feed", market: "BTC", reason: "No recent price update" },
      { component: "indexer", reason: "Trade history is catching up" },
    ],
  });
  // A slow first backfill is fine for 15 minutes.
  const starting = { startedAt: now - 10 * 60_000, liveAt: now - 1_000, backfillDone: false };
  assert.deepEqual(marketHealth(now, [healthy], now, true, starting).degraded, []);
  assert.deepEqual(marketHealth(now, [healthy], now, true, { ...starting, startedAt: now - 16 * 60_000 }).degraded,
    [{ component: "indexer", reason: "Trade history is catching up" }]);
});

test("market sessions follow US equity, holiday, gold and FX hours", () => {
  const at = (iso: string) => Date.parse(iso);
  assert.equal(marketSession("stock", at("2026-12-04T19:59:00-05:00")).closed, false);
  assert.deepEqual(marketSession("stock", at("2026-12-04T20:00:00-05:00")), { closed: true, reopensAt: at("2026-12-06T20:00:00-05:00") });
  assert.equal(marketSession("etf", at("2026-06-07T19:59:00-04:00")).closed, true);
  assert.equal(marketSession("etf", at("2026-06-07T20:00:00-04:00")).closed, false);
  // Thanksgiving 2026: closed from 8 PM the evening before until 8 PM on the day.
  assert.equal(marketSession("stock", at("2026-11-25T19:59:00-05:00")).closed, false);
  assert.deepEqual(marketSession("stock", at("2026-11-25T21:00:00-05:00")), { closed: true, reopensAt: at("2026-11-26T20:00:00-05:00") });
  assert.equal(marketSession("crypto", at("2026-11-26T12:00:00-05:00")).closed, false);
  // Gold and FX: weekend from Friday 5 PM to Sunday 6 PM; gold's daily 5-6 PM break.
  assert.deepEqual(marketSession("fx", at("2026-12-04T17:00:00-05:00")), { closed: true, reopensAt: at("2026-12-06T18:00:00-05:00") });
  assert.equal(marketSession("fx", at("2026-12-07T17:30:00-05:00")).closed, false);
  assert.deepEqual(marketSession("commodity", at("2026-12-07T17:30:00-05:00")), { closed: true, reopensAt: at("2026-12-07T18:00:00-05:00") });
});

test("4h bars stay reference data across unobserved carry-forward hours", () => {
  const H = 3_600;
  const hour = (t: number, extra: Partial<Candle>): Candle => ({ t, o: 1, h: 1, l: 1, c: 1, v: 0, vb: 0, vs: 0, n: 0, ...extra });
  const bars = aggregateHourly([hour(0, { ref: true }), hour(H, {}), hour(2 * H, {}), hour(4 * H, { ref: true }), hour(5 * H, { first: 1 })], 10);
  assert.equal(bars[0].ref, true);
  assert.equal(bars[1].ref, undefined);
  assert.equal(bars[1].first, 1);
});
