import { marketSession } from "../../../app/src/marketHours";
import { PublicKey } from "@solana/web3.js";

export function traderKey(input: unknown): PublicKey | null {
  if (typeof input !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input)) return null;
  try { return new PublicKey(input); } catch { return null; }
}

/** `m` is the market symbol when known at indexing time. Fill events do not carry the market. */
export type FillRec = {
  t: number; sig: string; trader: string; side: 0 | 1; lots: number; price: number; remaining: number;
  pnl?: number | null; fee?: number; via: "order" | "private-stop" | "public-stop" | "liquidation"; m?: string;
};

const sizeOf = (fill: FillRec) => fill.lots / 1_000;
export const notional = (fill: FillRec) => sizeOf(fill) * (fill.price / 1e6);

/** Smallest index whose timestamp is at or after `from`, for a time-sorted fill journal. */
export function fillStart(fills: FillRec[], from: number) {
  let left = 0, right = fills.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (fills[middle].t < from) left = middle + 1;
    else right = middle;
  }
  return left;
}

type FillQuery = {
  market: string;
  limit: number;
  wallet?: string;
  walletMarkets: ReadonlyMap<string, string>;
  owners: ReadonlyMap<string, string>;
  bots: ReadonlyMap<string, string>;
  marketOf: (fill: FillRec) => string | undefined;
};

export function tradeRows(fills: FillRec[], query: FillQuery) {
  const { market, limit, wallet, walletMarkets, owners, bots, marketOf } = query;
  const rows = [];
  for (let i = fills.length - 1; i >= 0 && rows.length < limit; i--) {
    const fill = fills[i];
    const walletMarket = walletMarkets.get(fill.trader);
    const owner = owners.get(fill.trader) ?? (walletMarket ? wallet ?? null : null);
    if (wallet && wallet !== fill.trader && wallet !== owner) continue;
    const symbol = walletMarket ?? marketOf(fill) ?? null;
    if (market !== "all" && market !== symbol) continue;
    // A fill realizes PnL whenever it opposes the prior position, including a position flip.
    const previous = fill.remaining - (fill.side === 0 ? fill.lots : -fill.lots);
    const closes = fill.side === 0 ? previous < 0 : previous > 0;
    rows.push({
      id: fill.sig, t: fill.t, sig: fill.sig.split(":")[0], market: symbol, trader: fill.trader, owner,
      bot: bots.get(fill.trader) ?? null, side: fill.side === 0 ? "buy" : "sell", size: sizeOf(fill),
      price: fill.price, notional: notional(fill), pnl: fill.pnl ?? null, via: fill.via, closes,
      // On a flip, only the prior position's size closes (and carries the realized PnL).
      closedSize: closes ? Math.min(fill.lots, Math.abs(previous)) / 1_000 : 0,
      // Non-liquidation fills have no separate fee. Older liquidations did not retain the collected penalty.
      fee: fill.fee ?? (fill.via === "liquidation" ? null : 0),
    });
  }
  return rows;
}

export const FOUR_HOURS = 14_400;
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number; vb: number; vs: number; n: number; first?: number; ref?: true };

/**
 * Hours are ascending, including when they mix reference and indexed marks. A 4h bar is reference data when it has a
 * reference hour and no observed devnet hour; unobserved carry-forward hours (no `first`, no `ref`) count for neither.
 */
export function aggregateHourly(hours: Candle[], limit: number): Candle[] {
  const buckets = new Map<number, { bar: Candle; ref: boolean; devnet: boolean }>();
  for (const hour of hours) {
    const t = Math.floor(hour.t / FOUR_HOURS) * FOUR_HOURS;
    const isRef = !!hour.ref, isDevnet = !hour.ref && hour.first !== undefined;
    const entry = buckets.get(t);
    if (!entry) {
      const bar = { ...hour, t };
      delete bar.ref;
      buckets.set(t, { bar, ref: isRef, devnet: isDevnet });
      continue;
    }
    const { bar } = entry;
    bar.h = Math.max(bar.h, hour.h);
    bar.l = Math.min(bar.l, hour.l);
    bar.c = hour.c;
    bar.v += hour.v; bar.vb += hour.vb; bar.vs += hour.vs; bar.n += hour.n;
    if (bar.first === undefined && hour.first !== undefined) bar.first = hour.first;
    entry.ref ||= isRef;
    entry.devnet ||= isDevnet;
  }
  return [...buckets.values()].map(({ bar, ref, devnet }) => (ref && !devnet ? { ...bar, ref: true as const } : bar)).slice(-limit);
}

export type Degraded = { component: "feed" | "keeper" | "indexer" | "rpc"; market?: string; reason: string };
export type IndexerState = { startedAt: number; liveAt: number; backfillDone: boolean };
const FEED_STALE_MS = 60_000;
const LIVE_SILENT_MS = 5 * 60_000;
const BACKFILL_GRACE_MS = 15 * 60_000;

/**
 * Problems worth a banner. A market closed by its trading hours is not a problem (the app shows when it reopens).
 * The relayer re-posts an open market's mark at least every 20 s, so a mark older than a minute means the feed is stuck.
 * The live log subscription also carries those mark updates, so it going quiet for 5 minutes while marks are fresh
 * means fills are not being indexed; a slow backfill round alone is not.
 */
export function marketHealth(now: number, markets: { symbol: string; kind: string; markAt?: number; listed: boolean }[],
  keeperAt: number, rpcHealthy: boolean, indexer: IndexerState) {
  const degraded: Degraded[] = [];
  if (!rpcHealthy) degraded.push({ component: "rpc", reason: "Chain connection is retrying" });
  if (!keeperAt || now - keeperAt > 60_000) degraded.push({ component: "keeper", reason: "No recent keeper heartbeat" });
  const markAgeMs: Record<string, number | null> = {};
  let freshMarks = false;
  for (const { symbol, kind, markAt, listed } of markets) {
    const age = markAt ? Math.max(0, now - markAt) : null;
    markAgeMs[symbol] = age;
    if (age !== null && age <= FEED_STALE_MS) freshMarks = true;
    if (!listed || marketSession(kind, now).closed) continue;
    if (age === null || age > FEED_STALE_MS) degraded.push({ component: "feed", market: symbol, reason: "No recent price update" });
  }
  const silentSince = indexer.liveAt || indexer.startedAt;
  if ((!indexer.backfillDone && now - indexer.startedAt > BACKFILL_GRACE_MS) || (freshMarks && now - silentSince > LIVE_SILENT_MS)) {
    degraded.push({ component: "indexer", reason: "Trade history is catching up" });
  }
  return { markAgeMs, degraded };
}
