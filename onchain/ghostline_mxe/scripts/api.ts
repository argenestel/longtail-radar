// Shroud devnet indexer + HTTP API (market data and starter SOL).
//
// Follows the venue program's events (Fill, Liquidation, MarkUpdated) over a websocket, backfills
// gaps from transaction history, keeps them on disk, and serves what a trading UI needs:
//   GET /api/markets  every listed market: mark, 24h change and volume, open interest
//   GET /api/stats    ?market=SYM  24h change/high/low/volume, open interest by side, trader counts, service health
//   GET /api/candles  ?market=SYM&tf=60|300|900|3600|14400&limit=N  OHLC from on-chain marks, volume from on-chain fills
//   GET /api/trades   ?trader=WALLET&market=SYM|all&limit=N  fills (without trader: selected market's public tape)
//   GET /api/bots     the labelled bot accounts
//   GET /api/hidden   ?limit=N&kind=all|order|open|deposit|withdraw|claim  Shroud Dark activity, newest first: when
//                     encrypted orders etc. happened (nothing else is public). `kind=order` for an order tape.
//   GET /api/analytics  protocol totals: volume, estimated fees, liquidations, open interest, hidden-venue usage.
//                     Every `*7d` total covers the same window as `daily`: the last 7 UTC days, today included.
//                     `openInterestUsd` is long plus short notional at each market's mark (the venue is the
//                     counterparty of both sides), as in /api/stats `openInterest.long + short`.
//   GET /api/health   mark ages and degraded services
//   POST /api/event   browser usage and error events
//   GET /api/funnel   ?days=14  anonymous daily counts and top browser errors
// `market` is the venue symbol from app/src/markets.json (default SOL-PERP). Candles older than the first indexed mark
// are the Phoenix mark candles the relayer follows, flagged `ref: true` with zero devnet volume.
import * as anchor from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DEFAULT_SYMBOL, getGhostlineProgram, getGhostStops, getMarketAddress, getPaperPerpsProgram, getTraderAddress, MARKETS, phoenixCandles } from "./client";
import { createReferrals, createStopLedger, parseWeek, pointsTable, ranked, referralCode, referralStats, resolveCode, seasonRows, topReferrers, weekLabel, weekStart, type Position } from "./growth";
import { starterWallet, type Funding } from "./funding";
import { createAnalytics, EventBodyError, eventIp, eventLimiter, parseEvent, readEvent } from "./analytics";
import { aggregateHourly, fillStart, FOUR_HOURS, marketHealth, notional, tradeRows, traderKey, type Candle, type FillRec } from "./apiData";
import { clientIp, readStarterWallet, StarterBodyTimeout } from "./starter";
import { createHiddenIndex, HIDDEN_KINDS, type HiddenKind } from "./hiddenIndex";
import { darkAccountAddress } from "../../shroud_dark/scripts/dark";

const DARK_IDL = require("../../shroud_dark/target/idl/shroud_dark.json") as anchor.Idl & { accounts: { name: string; discriminator: number[] }[] };

/** `m` is the market symbol; records written before multi-market support have none and belong to SOL-PERP. */
export type MarkRec = { t: number; price: number; m?: string };
type LiqRec = { t: number; sig: string; trader: string; badDebt: number; m?: string };

/** Written by the other operator roles so /api/stats can report whether the devnet services are alive. */
export const health = { relayer: 0, keeper: 0, bots: 0, botCount: 0, keeperChecks: 0, dark: 0, darkChecks: 0, darkBotOrders: 0 };

const DAY = 86_400_000;
const PAUSED_AFTER_MS = 10 * 60_000;
const LOTS_PER_SOL = 1_000;
const log = (...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), "api    ", ...args);

export async function startApi(connection: Connection, opts: { port: number; dataDir: string; pace: number; funding: Funding }) {
  const { port, dataDir, pace, funding } = opts;
  mkdirSync(dataDir, { recursive: true });
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(anchor.web3.Keypair.generate()), { commitment: "confirmed" });
  const venue = getPaperPerpsProgram(provider);
  const ghostline = getGhostlineProgram(provider);
  const referrals = createReferrals(dataDir);
  const stopLedger = createStopLedger(dataDir);
  const symbolOf = new Map(MARKETS.map((m) => [getMarketAddress(venue.programId, m.symbol).toBase58(), m.symbol]));
  const addressOf = new Map(MARKETS.map((m) => [m.symbol, getMarketAddress(venue.programId, m.symbol)]));
  const parser = new anchor.EventParser(venue.programId, new anchor.BorshCoder(venue.idl));

  const files = { fills: join(dataDir, "fills.jsonl"), marks: join(dataDir, "marks.jsonl"), liqs: join(dataDir, "liquidations.jsonl"), done: join(dataDir, "processed.txt") };
  // One backfill cursor per market account; SOL-PERP keeps the original cursor.json.
  const cursorFile = (symbol: string) => join(dataDir, symbol === DEFAULT_SYMBOL ? "cursor.json" : `cursor-${symbol}.json`);
  const load = <T,>(path: string): T[] => existsSync(path)
    ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as T)
    : [];
  const horizon = Date.now() - 7 * DAY;
  // Files are in arrival order (live events interleave with backfilled history), so sort on load.
  const byTime = (a: { t: number }, b: { t: number }) => a.t - b.t;
  const fills = load<FillRec>(files.fills).sort(byTime);
  const marksBy = new Map<string, MarkRec[]>(MARKETS.map((m) => [m.symbol, []]));
  let multiMarketSince = Infinity;
  for (const rec of load<MarkRec>(files.marks)) {
    if (rec.m && rec.m !== DEFAULT_SYMBOL) multiMarketSince = Math.min(multiMarketSince, rec.t);
    if (rec.t > horizon) marksBy.get(rec.m ?? DEFAULT_SYMBOL)?.push(rec);
  }
  for (const [symbol, list] of marksBy) marksBy.set(symbol, [...new Map(list.map((m) => [m.t, m])).values()].sort(byTime));
  const liqs = load<LiqRec>(files.liqs).filter((l) => l.t > horizon).sort(byTime);
  const seen = new Set<string>([...fills.map((f) => f.sig), ...liqs.map((l) => l.sig)]);
  // Every transaction already read, so a restart mid-backfill does not fetch it again.
  const seenTx = new Set<string>(existsSync(files.done) ? readFileSync(files.done, "utf8").split("\n").filter(Boolean) : []);
  const markTimes = new Set([...marksBy].flatMap(([symbol, list]) => list.map((m) => `${symbol}:${m.t}`)));
  const newest = new Map<string, string | undefined>(MARKETS.map((m) => [m.symbol,
    existsSync(cursorFile(m.symbol)) ? JSON.parse(readFileSync(cursorFile(m.symbol), "utf8")).sig : undefined]));
  const startedAt = Date.now();
  // Indexer liveness for /api/health: last live log notification and whether the startup backfill finished.
  let liveAt = 0;
  let backfillDone = false;
  let analytics: ReturnType<typeof createAnalytics> | undefined;
  const getAnalytics = () => analytics ??= createAnalytics(dataDir);
  const allowEvent = eventLimiter();
  const allowReferral = eventLimiter();
  const backfilledAt = new Map<string, number>();
  let rpcAt = 0, rpcFailures = 0;
  log(`loaded ${fills.length} fills, ${[...marksBy.values()].reduce((n, l) => n + l.length, 0)} marks from ${dataDir}`);

  const insertSorted = <T extends { t: number }>(list: T[], rec: T) => {
    let i = list.length;
    while (i > 0 && list[i - 1].t > rec.t) i--;
    list.splice(i, 0, rec);
  };

  /** Turns one transaction's logs into records. Called for live websocket logs and for backfilled transactions. */
  function ingest(sig: string, logs: string[], t: number, hint?: string) {
    if (seenTx.has(sig)) return;
    seenTx.add(sig);
    appendFileSync(files.done, sig + "\n");
    const text = logs.join("\n");
    const via: FillRec["via"] = text.includes("Instruction: ExecuteFired") ? "private-stop"
      : text.includes("Instruction: CrankNativeStop") ? "public-stop"
      : text.includes("Instruction: Liquidate") ? "liquidation" : "order";
    let index = 0;
    const txFills: FillRec[] = [];
    for (const event of parser.parseLogs(logs)) {
      const d = event.data as Record<string, any>;
      const name = event.name.toLowerCase();
      if (name === "markupdated") {
        const symbol = symbolOf.get(d.market.toBase58());
        if (!symbol) continue;
        const rec: MarkRec = { t: Number(d.publishTs) * 1000, price: Number(d.newMark), m: symbol };
        if (symbol !== DEFAULT_SYMBOL) multiMarketSince = Math.min(multiMarketSince, rec.t);
        if (markTimes.has(`${symbol}:${rec.t}`)) continue;
        markTimes.add(`${symbol}:${rec.t}`);
        insertSorted(marksBy.get(symbol)!, rec);
        appendFileSync(files.marks, JSON.stringify(rec) + "\n");
      } else if (name === "fill") {
        const key = `${sig}:${index++}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const rec: FillRec = {
          t, sig: key, trader: d.trader.toBase58(), side: Number(d.side) as 0 | 1, lots: Number(d.lots), price: Number(d.price),
          remaining: Number(d.remainingBaseLots), pnl: Number(d.realizedPnl), via,
          m: traderMarket.get(d.trader.toBase58()) ?? hint,
        };
        txFills.push(rec);
      } else if (name === "liquidation") {
        const symbol = symbolOf.get(d.market.toBase58());
        const trader = d.trader.toBase58();
        // The program emits the collected penalty just after the corresponding Fill event.
        const fill = txFills.at(-1);
        if (fill?.trader === trader) {
          fill.via = "liquidation";
          fill.m = symbol ?? fill.m;
          if (d.penalty != null) fill.fee = Number(d.penalty);
        }
        if (!symbol || seen.has(sig)) continue;
        seen.add(sig);
        const rec: LiqRec = { t, sig, trader, badDebt: Number(d.badDebt), m: symbol };
        insertSorted(liqs, rec);
        appendFileSync(files.liqs, JSON.stringify(rec) + "\n");
      }
    }
    for (const rec of txFills) {
      insertSorted(fills, rec);
      appendFileSync(files.fills, JSON.stringify(rec) + "\n");
      if (!traderMarket.has(rec.trader)) refreshSoon();
    }
  }

  /** Pulls a market's signatures newer than its cursor (or the latest `cap` on first run) and ingests them oldest first. */
  async function backfill(symbol: string, cap: number) {
    const market = addressOf.get(symbol)!;
    const until = newest.get(symbol);
    const sigs: { signature: string; blockTime?: number | null; err: unknown }[] = [];
    let before: string | undefined;
    while (sigs.length < cap) {
      const page = await connection.getSignaturesForAddress(market, { before, until, limit: Math.min(1000, cap - sigs.length) }, "confirmed");
      sigs.push(...page);
      if (page.length < 1000) break;
      before = page[page.length - 1].signature;
    }
    const todo = sigs.filter((s) => !s.err && !seenTx.has(s.signature)).reverse();
    const done = new Set<string>();
    if (todo.length > 20) log(`backfilling ${todo.length} transactions`);
    for (const s of todo) {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const tx = await connection.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
          if (!tx) throw new Error("Transaction is not available yet");
          if (tx.meta?.logMessages && !tx.meta.err) ingest(s.signature, tx.meta.logMessages, (tx.blockTime ?? s.blockTime ?? Date.now() / 1000) * 1000, symbol);
          done.add(s.signature);
          break;
        } catch {
          await delay(1_500 * (attempt + 1));
        }
      }
      await delay(400 * pace);
    }
    // Keep the cursor where it was if any transaction could not be read, so the next round fetches it again.
    if (todo.some((s) => !done.has(s.signature))) {
      log(`backfill ${symbol}: ${todo.filter((s) => !done.has(s.signature)).length} transactions unread, retrying next round`);
      return;
    }
    if (sigs.length) {
      newest.set(symbol, sigs[0].signature);
      writeFileSync(cursorFile(symbol), JSON.stringify({ sig: sigs[0].signature }));
    }
    backfilledAt.set(symbol, Date.now());
  }

  // History before the first backfill: walks each market's signatures backwards, one page per call, down to the
  // retention horizon, keeping its place in history-<symbol>.json. The first run only read the newest 2,500
  // transactions per market, which busy bots fill within hours, so older trades were missing from profiles.
  const historyFile = (symbol: string) => join(dataDir, `history-${symbol}.json`);
  async function backfillOlder(symbol: string): Promise<boolean> {
    const file = historyFile(symbol);
    const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as { before?: string; done?: boolean } : {};
    if (state.done) return false;
    const page = await connection.getSignaturesForAddress(addressOf.get(symbol)!, { before: state.before, limit: 1000 }, "confirmed");
    const horizonSec = (Date.now() - 7 * DAY) / 1000;
    const inRange = page.filter((s) => (s.blockTime ?? Infinity) >= horizonSec);
    const todo = inRange.filter((s) => !s.err && !seenTx.has(s.signature));
    if (todo.length) log(`history ${symbol}: reading ${todo.length} older transactions`);
    for (const s of todo) {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const tx = await connection.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
          if (!tx) throw new Error("Transaction is not available yet");
          if (tx.meta?.logMessages && !tx.meta.err) ingest(s.signature, tx.meta.logMessages, (tx.blockTime ?? s.blockTime ?? Date.now() / 1000) * 1000, symbol);
          break;
        } catch {
          await delay(1_500 * (attempt + 1));
        }
      }
      await delay(400 * pace);
    }
    const done = page.length < 1000 || inRange.length < page.length;
    writeFileSync(file, JSON.stringify({ before: page.at(-1)?.signature ?? state.before, done }));
    if (done) log(`history ${symbol}: complete back to the ${7}-day horizon`);
    return !done;
  }

  // Trader accounts of every market: open interest by side, owner lookup and each fill's market, refreshed every 30s.
  type TraderRow = { address: string; authority: string; lots: number; entry: number; volume: number; m: string };
  let traders: TraderRow[] = [];
  const traderMarket = new Map<string, string>();
  const marketState = new Map<string, { mark: number; markAt: number; insurance: number; badDebt: number; halfSpreadBps: number }>();
  let refreshTimer: NodeJS.Timeout | undefined;
  /** A fill from a trader not seen yet: re-read trader accounts shortly so its market is known. */
  const refreshSoon = () => { refreshTimer ??= setTimeout(() => { refreshTimer = undefined; void refreshAccounts(); }, 3_000); };
  async function refreshAccounts() {
    try {
      const symbols = [...addressOf.keys()];
      const [ms, all] = await Promise.all([
        venue.account.market.fetchMultiple(symbols.map((s) => addressOf.get(s)!)),
        venue.account.trader.all([{ dataSize: venue.account.trader.size }]), // skips old-layout trader accounts
      ]);
      ms.forEach((m, i) => {
        if (m) marketState.set(symbols[i], { mark: m.markPrice.toNumber(), markAt: m.markPublishTs.toNumber() * 1000, insurance: m.insurance.toNumber(), badDebt: m.badDebt.toNumber(), halfSpreadBps: m.halfSpreadBps });
      });
      traders = all.flatMap(({ publicKey, account: a }) => {
        const m = symbolOf.get(a.market.toBase58());
        if (!m) return [];
        traderMarket.set(publicKey.toBase58(), m);
        return [{ address: publicKey.toBase58(), authority: a.authority.toBase58(), lots: a.baseLots.toNumber(), entry: a.entryPrice.toNumber(), volume: a.volumeQuote.toNumber(), m }];
      });
      rpcAt = Date.now();
      rpcFailures = 0;
    } catch (e) {
      rpcFailures++;
      log("account refresh failed", String((e as Error).message ?? e).slice(0, 100));
      return;
    }
    // Private stops seen on-chain earn points even after their accounts close.
    try {
      stopLedger.observe((await getGhostStops(ghostline)).map(({ publicKey, account }) => ({ address: `${publicKey.toBase58()}:${account.createdSlot.toString()}`, owner: account.owner.toBase58() })));
    } catch (e) {
      log("stop scan failed", String((e as Error).message ?? e).slice(0, 100));
    }
  }

  // Reference candles (Phoenix marks, which the relayer follows) for the period before indexed marks exist.
  const refCache = new Map<string, { at: number; candles: Candle[] }>();
  async function reference(symbol: string, tf: number): Promise<Candle[]> {
    const product = MARKETS.find((m) => m.symbol === symbol)?.phoenix;
    if (!product) return [];
    const cacheKey = `${symbol}:${tf}`;
    const cached = refCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 60_000) return cached.candles;
    try {
      const candles = (await phoenixCandles(product, tf)).map(({ t, o, h, l, c }) =>
        ({ t, o: Math.round(o * 1e6), h: Math.round(h * 1e6), l: Math.round(l * 1e6), c: Math.round(c * 1e6), v: 0, vb: 0, vs: 0, n: 0, ref: true as const }));
      refCache.set(cacheKey, { at: Date.now(), candles });
      return candles;
    } catch {
      return cached?.candles ?? [];
    }
  }

  // The trader account resolves a fill's market when available, then fall back to the indexer's market hint. Fills before multi-market
  // support whose (old-layout) trader is no longer readable were all SOL-PERP.
  const fillMarket = (f: FillRec) => traderMarket.get(f.trader) ?? f.m ?? (f.t < multiMarketSince ? DEFAULT_SYMBOL : undefined);

  async function candles(symbol: string, tf: number, limit: number): Promise<Candle[]> {
    // The Phoenix reference supplies at most 500 hourly bars (~125 4h bars); asking for more only adds empty hours.
    if (tf === FOUR_HOURS) {
      const cap = Math.min(limit * 4 + 3, 500);
      let hours = await candles(symbol, 3600, cap);
      // A capped window can start mid-bucket; skip to the first 4h boundary so the oldest candle is complete.
      if (hours.length === cap) hours = hours.slice(Math.max(0, hours.findIndex((hour) => hour.t % FOUR_HOURS === 0)));
      return aggregateHourly(hours, limit);
    }
    const marks = marksBy.get(symbol) ?? [];
    const ms = tf * 1000;
    // A market whose mark stopped (stock markets outside trading hours) ends at its last mark rather than padding
    // flat candles up to now, so the chart still shows the last session.
    const lastMark = marks.at(-1)?.t;
    const now = lastMark !== undefined && Date.now() - lastMark > PAUSED_AFTER_MS ? lastMark : Date.now();
    const from = Math.floor((now - limit * ms) / ms) * ms;
    const byBucket = new Map<number, Candle>();
    let prev: MarkRec | undefined;
    for (const m of marks) {
      if (m.t < from) { prev = m; continue; }
      const b = Math.floor(m.t / ms) * ms;
      const c = byBucket.get(b);
      if (!c) {
        const open = prev && m.t - prev.t <= 5 * ms ? prev.price : m.price;
        byBucket.set(b, { t: b / 1000, o: open, h: Math.max(open, m.price), l: Math.min(open, m.price), c: m.price, first: m.price, v: 0, vb: 0, vs: 0, n: 0 });
      }
      else { c.h = Math.max(c.h, m.price); c.l = Math.min(c.l, m.price); c.c = m.price; }
      prev = m;
    }
    // Continuous series: flat candles where no mark landed in a bucket.
    const firstIndexed = marks.find((m) => m.t >= from)?.t;
    const out: Candle[] = [];
    if (firstIndexed !== undefined) {
      let last: Candle | undefined;
      for (let b = Math.floor(firstIndexed / ms) * ms; b <= now; b += ms) {
        const c = byBucket.get(b) ?? (last ? { t: b / 1000, o: last.c, h: last.c, l: last.c, c: last.c, v: 0, vb: 0, vs: 0, n: 0 } : undefined);
        if (c) { out.push(c); last = c; }
      }
    }
    // Where no on-chain mark landed for over five minutes (relayer down, or history not yet backfilled), show the
    // reference candle rather than a flat line that pretends the price stood still.
    const referenceBars = await reference(symbol, tf);
    const refByT = new Map(referenceBars.map((c) => [c.t, c]));
    let lastMarkAt = -Infinity;
    for (let i = 0; i < out.length; i++) {
      if (byBucket.has(out[i].t * 1000)) { lastMarkAt = out[i].t * 1000; continue; }
      const ref = refByT.get(out[i].t);
      if (ref && out[i].t * 1000 - lastMarkAt > 5 * 60_000) out[i] = { ...ref };
    }
    const index = new Map(out.map((c) => [c.t, c]));
    for (let i = fillStart(fills, from); i < fills.length; i++) {
      const f = fills[i];
      if (fillMarket(f) !== symbol) continue;
      const c = index.get(Math.floor(f.t / ms) * ms / 1000);
      if (!c) continue;
      const v = notional(f);
      c.v += v; c.n += 1;
      if (f.side === 0) c.vb += v; else c.vs += v;
    }
    const firstT = out[0]?.t ?? Infinity;
    const refs = referenceBars.filter((c) => c.t < firstT && c.t * 1000 >= from);
    return [...refs, ...out].slice(-limit);
  }

  // Small JSON files in the data dir, re-read only when they change.
  const jsonCache = new Map<string, { mtimeMs: number; value: unknown }>();
  function readJson<T>(name: string, pick: (value: any) => T, empty: T): T {
    const path = join(dataDir, name);
    try {
      const { mtimeMs } = statSync(path);
      const cached = jsonCache.get(name);
      if (cached?.mtimeMs === mtimeMs) return cached.value as T;
      const value = pick(JSON.parse(readFileSync(path, "utf8"))) ?? empty;
      jsonCache.set(name, { mtimeMs, value });
      return value;
    } catch { return empty; }
  }
  const testWallets = () => new Set(readJson<string[]>("test-wallets.json", (v) => Array.isArray(v.wallets) ? v.wallets : [], []));
  /** Bot accounts, plus every account of the owners in test-wallets.json (the E2E wallet): labelled, and kept off
   * seasons, points and bot-free volume like the bots. */
  function botRegistry(): { owner: string; trader: string; name: string; strategy: string }[] {
    const bots = readJson<{ owner: string; trader: string; name: string; strategy: string }[]>("bots.json", (v) => v.bots, []);
    const tests = testWallets();
    if (!tests.size) return bots;
    return [...bots, ...traders.filter((t) => tests.has(t.authority))
      .map((t) => ({ owner: t.authority, trader: t.address, name: "E2E test", strategy: "test" }))];
  }

  // Shroud Dark: public activity (times and kinds only), hidden TVL and account count. Hidden bots (dark-bots.json)
  // are recognised by owner or by their dark account (index 0), at record time; records keep no wallet.
  const darkId = new PublicKey(DARK_IDL.address);
  let darkBotMemo: { owners: string[]; keys: Set<string> } | undefined;
  const darkBotKeys = () => {
    const owners = readJson<string[]>("dark-bots.json", (v) => (v.bots ?? []).map((b: { owner: string }) => b.owner), []);
    if (darkBotMemo?.owners !== owners) {
      const keys = new Set<string>();
      for (const owner of owners) {
        try { keys.add(owner); keys.add(darkAccountAddress(darkId, new PublicKey(owner), 0).toBase58()); } catch { /* not a key */ }
      }
      darkBotMemo = { owners, keys };
    }
    return darkBotMemo.keys;
  };
  const hidden = createHiddenIndex({
    connection, dataDir, darkId, idl: DARK_IDL, pace, log,
    accountDiscriminator: DARK_IDL.accounts.find((a) => a.name === "DarkAccount")!.discriminator,
    isBot: (keys) => { const bots = darkBotKeys(); return keys.some((k) => bots.has(k)); },
  });

  /**
   * Protocol totals for the analytics page, cached 15 s. Fees are estimated from each market's current half-spread.
   * `*7d` totals cover the 7 UTC days of `daily` (today included); `*24h` values are the rolling last 24 hours.
   * Bots are matched by trader account or owner (bots.json and test-wallets.json, like the rest of the API).
   */
  let analyticsCache: { at: number; body: ReturnType<typeof computeAnalytics> } | undefined;
  function protocolAnalytics() {
    if (analyticsCache && Date.now() - analyticsCache.at < 15_000) return analyticsCache.body;
    const body = computeAnalytics();
    analyticsCache = { at: Date.now(), body };
    return body;
  }
  function computeAnalytics() {
    const now = Date.now();
    const registry = botRegistry();
    const botTraders = new Set(registry.map((b) => b.trader));
    const botOwners = new Set([...registry.map((b) => b.owner), ...testWallets()]);
    const ownerOf = new Map(traders.map((t) => [t.address, t.authority]));
    const isBot = (trader: string) => botTraders.has(trader) || botOwners.has(ownerOf.get(trader) ?? "");
    const today = Math.floor(now / DAY) * DAY;
    const weekFrom = today - 6 * DAY;
    const week = fills.slice(fillStart(fills, weekFrom));
    const weekLiqs = liqs.filter((l) => l.t >= weekFrom);
    const spreadOf = (symbol?: string) => (symbol ? marketState.get(symbol)?.halfSpreadBps : undefined) ?? 0;
    const fee = (f: FillRec) => notional(f) * spreadOf(fillMarket(f)) / 10_000;
    const sum = (list: FillRec[], value: (f: FillRec) => number) => list.reduce((total, f) => total + value(f), 0);
    const day = fills.slice(fillStart(fills, now - DAY));
    const daily = Array.from({ length: 7 }, (_, i) => {
      const start = today - (6 - i) * DAY;
      const list = week.filter((f) => f.t >= start && f.t < start + DAY);
      return { day: start, volume: sum(list, notional), fees: sum(list, fee), trades: list.length, liquidations: liqs.filter((l) => l.t >= start && l.t < start + DAY).length };
    });
    const markets = MARKETS.map(({ symbol }) => {
      const list = day.filter((f) => fillMarket(f) === symbol);
      const state = marketState.get(symbol);
      const mine = traders.filter((t) => t.m === symbol);
      // Long plus short: the venue is the counterparty, so sides do not net (same as /api/stats and the market bar).
      const oiLots = mine.reduce((total, t) => total + Math.abs(t.lots), 0);
      return {
        symbol, listed: !!state, mark: state?.mark ?? null, halfSpreadBps: state?.halfSpreadBps ?? null,
        volume24h: sum(list, notional), fees24h: sum(list, fee), trades24h: list.length,
        openInterestUsd: state ? oiLots / LOTS_PER_SOL * state.mark / 1e6 : 0,
        insurance: state ? state.insurance / 1e6 : 0, badDebt: state ? state.badDebt / 1e6 : 0,
      };
    });
    return {
      generatedAt: now,
      standard: {
        volume24h: sum(day, notional), volume7d: sum(week, notional),
        fees24h: sum(day, fee), fees7d: sum(week, fee),
        liquidationPenalties7d: sum(week, (f) => (f.fee ?? 0) / 1e6),
        liquidations7d: weekLiqs.length,
        badDebt7d: weekLiqs.reduce((total, l) => total + l.badDebt / 1e6, 0),
        trades24h: day.length, privateStopFills24h: day.filter((f) => f.via === "private-stop").length,
        traders24h: new Set(day.map((f) => f.trader)).size,
        humanTraders24h: new Set(day.filter((f) => !isBot(f.trader)).map((f) => f.trader)).size,
        // null with no volume: there is no share to report.
        botVolumeShare24h: sum(day, notional) ? sum(day.filter((f) => isBot(f.trader)), notional) / sum(day, notional) : null,
        openInterestUsd: markets.reduce((total, m) => total + m.openInterestUsd, 0),
        insurance: markets.reduce((total, m) => total + m.insurance, 0),
        daily, markets,
      },
      hidden: { ...hidden.summary(now), keeperChecks: health.darkChecks },
    };
  }

  function stats(symbol: string) {
    const now = Date.now();
    const marks = marksBy.get(symbol) ?? [];
    const state = marketState.get(symbol);
    const mine = traders.filter((t) => t.m === symbol);
    const day = marks.filter((m) => m.t >= now - DAY);
    const dayFills = fills.slice(fillStart(fills, now - DAY)).filter((f) => fillMarket(f) === symbol);
    const bots = new Set(botRegistry().map((b) => b.trader));
    // Reference candles cover the part of the last 24 hours before the first indexed mark (new markets).
    const firstIndexed = day[0]?.t ?? Infinity;
    const refDay = (refCache.get(`${symbol}:900`)?.candles ?? []).filter((c) => c.t * 1000 >= now - DAY && c.t * 1000 < firstIndexed);
    const first = refDay[0]?.o ?? day[0]?.price ?? null;
    const mark = state?.mark ?? marks[marks.length - 1]?.price ?? null;
    const prices = [...day.map((m) => m.price), ...refDay.flatMap((c) => [c.h, c.l])];
    return {
      symbol,
      market: addressOf.get(symbol)!.toBase58(),
      listed: !!state,
      mark,
      open24h: first,
      change24h: first && mark ? (mark - first) / first : null,
      high24h: prices.length ? Math.max(...prices) : null,
      low24h: prices.length ? Math.min(...prices) : null,
      volume24h: dayFills.reduce((s, f) => s + notional(f), 0),
      botVolume24h: dayFills.filter((f) => bots.has(f.trader)).reduce((s, f) => s + notional(f), 0),
      trades24h: dayFills.length,
      privateStopFills24h: dayFills.filter((f) => f.via === "private-stop").length,
      liquidations24h: liqs.filter((l) => l.t >= now - DAY && (l.m ?? DEFAULT_SYMBOL) === symbol).length,
      openInterest: {
        long: mine.filter((t) => t.lots > 0).reduce((s, t) => s + t.lots, 0) / LOTS_PER_SOL,
        short: mine.filter((t) => t.lots < 0).reduce((s, t) => s - t.lots, 0) / LOTS_PER_SOL,
      },
      traders: mine.length,
      activeTraders24h: new Set(dayFills.map((f) => f.trader)).size,
      insurance: state?.insurance ?? null,
      badDebt: state?.badDebt ?? null,
      halfSpreadBps: state?.halfSpreadBps ?? null,
      indexedSince: marks[0]?.t ?? startedAt,
      services: { ...health, now, indexer: startedAt },
    };
  }

  /** One row per listed market for the market picker. */
  function markets() {
    return MARKETS.map((m) => {
      const s = stats(m.symbol);
      return {
        symbol: m.symbol, listed: s.listed, mark: s.mark, change24h: s.change24h, volume24h: s.volume24h,
        openInterest: s.openInterest, trades24h: s.trades24h, halfSpreadBps: s.halfSpreadBps,
      };
    });
  }

  // Seasons, points and referrals (devnet only; points have no value). Recomputed at most every 30 s.
  type Growth = { at: number; owners: Map<string, string>; bots: Set<string>; points: ReturnType<typeof pointsTable>; volume: Map<string, number>; positions: Position[] };
  let growthCache: Growth | undefined;
  function growth(): Growth {
    if (growthCache && Date.now() - growthCache.at < 30_000) return growthCache;
    // Until the first account read, owners are unknown: compute without caching so the first real read is used.
    const ready = rpcAt > 0;
    const owners = new Map(traders.map((t) => [t.address, t.authority]));
    // Test wallets count as bots even before they have an indexed trader account.
    const bots = new Set([...botRegistry().map((b) => b.owner), ...testWallets()]);
    const referrerOf = referrals.referrerOf();
    const points = pointsTable(fills, owners, bots, referrerOf, stopLedger.armedBy());
    const volume = new Map<string, number>();
    for (const f of fills) {
      const wallet = owners.get(f.trader);
      if (wallet && !bots.has(wallet)) volume.set(wallet, (volume.get(wallet) ?? 0) + notional(f));
    }
    const positions = traders.filter((t) => t.lots).map((t) => ({ wallet: t.authority, lots: t.lots, entry: t.entry, mark: marketState.get(t.m)?.mark ?? 0 }));
    const result = { at: Date.now(), owners, bots, points, volume, positions };
    if (ready) growthCache = result;
    return result;
  }
  const pointsOf = (g: Growth) => new Map([...g.points].map(([wallet, p]) => [wallet, p.total]));
  const seasonCache = new Map<number, { at: number; body: { current: boolean } & Record<string, unknown> }>();
  function season(start: number) {
    const cached = seasonCache.get(start);
    const end = start + 7 * 86_400_000;
    // A cached current week goes stale the moment it ends (winners appear).
    if (cached && Date.now() - cached.at < 30_000 && !(cached.body.current && Date.now() >= end)) return cached.body;
    const g = growth();
    const current = Date.now() < end;
    const rows = seasonRows(fills, start, end, g.owners, g.bots, pointsOf(g), current ? g.positions : []);
    const body = {
      week: weekLabel(start), start, end, current,
      traderCount: rows.length, totalVolume: rows.reduce((sum, row) => sum + row.volume, 0),
      volume: ranked(rows, "volume"), pnl: ranked(rows, "pnl"),
      winners: current ? null : { volume: ranked(rows, "volume", 3), pnl: ranked(rows, "pnl", 3) },
    };
    if (rpcAt === 0) return body;
    // Evict the least recently computed week when full.
    if (seasonCache.size >= 32) seasonCache.delete([...seasonCache].sort((a, b) => a[1].at - b[1].at)[0][0]);
    seasonCache.set(start, { at: Date.now(), body });
    return body;
  }
  function seasons() {
    const first = fills.length ? weekStart(fills[0].t) : weekStart(Date.now());
    const list = [];
    for (let start = weekStart(Date.now()) - 7 * 86_400_000; start >= first && list.length < 12; start -= 7 * 86_400_000) {
      const { week, winners } = season(start) as { week: string; winners: unknown };
      list.push({ week, start, winners });
    }
    return list;
  }
  function pointsFor(wallet: string) {
    const g = growth();
    const mine = g.points.get(wallet) ?? { volume: 0, privateStops: 0, referrals: 0, total: 0 };
    const rank = mine.total > 0 ? 1 + [...g.points.values()].filter((p) => p.total > mine.total).length : null;
    return { wallet, points: mine.total, breakdown: mine, rank, code: referralCode(wallet) };
  }

  function trades(symbol: string, limit: number, wallet?: PublicKey) {
    const owners = new Map(traders.map((t) => [t.address, t.authority]));
    const bots = new Map(botRegistry().map((b) => [b.trader, b.name]));
    // Derive index-zero accounts even when an older layout is excluded from the live account scan.
    const walletMarkets = new Map(wallet ? [...addressOf].map(([market, address]) =>
      [getTraderAddress(venue.programId, address, wallet).toBase58(), market] as const) : []);
    return tradeRows(fills, { market: symbol, limit, wallet: wallet?.toBase58(), walletMarkets, owners, bots, marketOf: fillMarket });
  }

  function healthReport() {
    const now = Date.now();
    const { markAgeMs, degraded } = marketHealth(now, MARKETS.map(({ symbol, kind }) => {
      const state = marketState.get(symbol);
      const indexed = marksBy.get(symbol)?.at(-1)?.t;
      return { symbol, kind, listed: !!state || !!indexed, markAt: Math.max(state?.markAt ?? 0, indexed ?? 0) };
    }), health.keeper, rpcFailures < 2 && now - (rpcAt || startedAt) < 90_000, { startedAt, liveAt, backfillDone });
    return { ok: true, ...health, ...funding.health(), now, markAgeMs, degraded };
  }

  // HTTP
  const proxyToken = process.env.STARTER_PROXY_TOKEN?.trim();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname.replace(/\/+$/, "");
    const starterRoute = path.startsWith("/api/starter");
    // Public, wallet-independent reads may also be cached by Vercel's CDN (only Vercel reads this header), so most
    // visitors skip the trip through the Tailscale tunnel; staleness stays bounded by max-age + stale-while-revalidate.
    const edgeCacheable = req.method === "GET" && !starterRoute && !url.searchParams.has("trader") && !url.searchParams.has("wallet");
    const send = (status: number, body: unknown, maxAge = 2) => {
      res.writeHead(status, {
        "content-type": "application/json", ...(!starterRoute && { "access-control-allow-origin": "*" }),
        "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
        // Not before the first account scan: early responses are empty and must not be pinned at the edge.
        ...(maxAge && status === 200 && edgeCacheable && rpcAt > 0 && {
          "vercel-cdn-cache-control": `max-age=${maxAge}, stale-while-revalidate=${Math.min(4 * maxAge, 60)}`,
        }),
      });
      res.end(JSON.stringify(body));
    };
    const int = (name: string, def: number, max: number) => Math.max(1, Math.min(max, Math.trunc(Number(url.searchParams.get(name) ?? def)) || def));
    const symbol = url.searchParams.get("market") ?? DEFAULT_SYMBOL;
    if (starterRoute) {
      const ip = clientIp(req, proxyToken);
      if (ip === null) return send(403, { eligible: false, reason: "forbidden" }, 0);
      if (path !== "/api/starter" && path !== "/api/starter/status") return send(404, { error: "not found" }, 0);
      const expected = path.endsWith("/status") ? "GET" : "POST";
      if (req.method !== expected) {
        res.setHeader("allow", expected);
        return send(405, { eligible: false, reason: "method_not_allowed" }, 0);
      }
      const deadlineHeader = req.headers["x-shroud-starter-deadline"];
      const forwardedDeadline = proxyToken && typeof deadlineHeader === "string" ? Number(deadlineHeader) : NaN;
      const deadline = Math.min(Date.now() + 20_000, Number.isSafeInteger(forwardedDeadline) ? forwardedDeadline : Infinity);
      const client = new AbortController();
      const disconnected = () => client.abort();
      res.once("close", disconnected);
      try {
        const claim = expected === "POST";
        if (claim && req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
          return send(415, { eligible: false, reason: "invalid_body" }, 0);
        }
        const wallet = starterWallet(claim ? await readStarterWallet(req) : url.searchParams.get("wallet"));
        if (res.destroyed) return;
        if (!wallet) return send(400, { eligible: false, reason: "invalid_wallet" }, 0);
        const result = await funding.starter(wallet, ip, claim, { deadline, signal: client.signal });
        if (res.destroyed) return;
        const code = claim && result.reason ? {
          already_funded: 409, already_claimed: 409, grant_unverified: 409, rate_limited: 429, daily_cap: 429,
          funder_low: 503, unavailable: 503, grant_pending: 202, starter_busy: 503,
        }[result.reason] : 200;
        return send(code, result, 0);
      } catch (error) {
        if (res.destroyed) return;
        if (error instanceof StarterBodyTimeout) {
          res.setHeader("connection", "close");
          return send(408, { eligible: false, reason: "invalid_body" }, 0);
        }
        log("starter request failed", String(error));
        return send(503, { eligible: false, reason: "unavailable" }, 0);
      } finally { res.off("close", disconnected); }
    }
    try {
      if (["/api/stats", "/api/candles"].includes(path) && !addressOf.has(symbol)) return send(404, { error: "unknown market" });
      switch (path) {
        case "/api/markets": return send(200, { markets: markets() });
        case "/api/stats": return send(200, stats(symbol));
        case "/api/candles": {
          const requested = Number(url.searchParams.get("tf"));
          const tf = [60, 300, 900, 3600, FOUR_HOURS].includes(requested) ? requested : 60;
          return send(200, { symbol, tf, candles: await candles(symbol, tf, int("limit", 300, 1000)) });
        }
        case "/api/trades": {
          const trader = url.searchParams.get("trader");
          const selected = url.searchParams.get("market") ?? (trader === null ? DEFAULT_SYMBOL : "all");
          const wallet = trader === null ? undefined : traderKey(trader) ?? undefined;
          if (trader !== null && !wallet) return send(400, { error: "invalid trader" }, 0);
          if (!addressOf.has(selected) && !(selected === "all" && wallet)) return send(404, { error: "unknown market" });
          return send(200, { symbol: selected, trades: trades(selected, int("limit", 60, 300), wallet) });
        }
        case "/api/event": {
          if (req.method !== "POST") { res.setHeader("allow", "POST"); return send(405, { error: "method not allowed" }, 0); }
          const source = eventIp(req, proxyToken);
          if (!allowEvent(source.key, source.trusted ? 30 : 5)) { res.setHeader("retry-after", "2"); return send(429, { error: "rate limited" }, 0); }
          try {
            const event = parseEvent(await readEvent(req));
            if (!event) return send(400, { error: "invalid event" }, 0);
            getAnalytics().record(event);
            res.writeHead(204, { "cache-control": "no-store", "access-control-allow-origin": "*" }).end();
            return;
          } catch (error) {
            if (res.destroyed) return;
            if (error instanceof EventBodyError) {
              if (error.status === 413 || error.status === 408) res.setHeader("connection", "close");
              return send(error.status, { error: "invalid event body" }, 0);
            }
            log("analytics storage unavailable");
            return send(503, { error: "analytics unavailable" }, 0);
          }
        }
        case "/api/season": {
          const week = url.searchParams.get("week") ?? "current";
          const start = week === "current" ? weekStart(Date.now()) : parseWeek(week);
          const first = weekStart(fills[0]?.t ?? Date.now());
          if (start === null || start > Date.now() || start < first) return send(400, { error: "invalid week" }, 0);
          return send(200, season(start), 15);
        }
        case "/api/seasons": return send(200, { seasons: seasons() }, 60);
        case "/api/points": {
          if (!url.searchParams.has("wallet")) {
            const table = [...growth().points].filter(([, p]) => p.total > 0).sort((x, y) => y[1].total - x[1].total).slice(0, 1000);
            return send(200, { points: table.map(([wallet, p]) => [wallet, p.total]) }, 30);
          }
          const wallet = traderKey(url.searchParams.get("wallet"));
          if (!wallet) return send(400, { error: "invalid wallet" }, 0);
          return send(200, pointsFor(wallet.toBase58()), 15);
        }
        case "/api/referrals": {
          const wallet = traderKey(url.searchParams.get("wallet"));
          if (!wallet) return send(400, { error: "invalid wallet" }, 0);
          const g = growth();
          return send(200, referralStats(wallet.toBase58(), referrals.referrerOf(), g.volume), 15);
        }
        case "/api/referrers": {
          const g = growth();
          return send(200, { referrers: topReferrers(referrals.referrerOf(), g.volume).map((r) => ({ ...r, points: g.points.get(r.wallet)?.total ?? 0 })) }, 30);
        }
        case "/api/referral": {
          if (req.method !== "POST") { res.setHeader("allow", "POST"); return send(405, { error: "method not allowed" }, 0); }
          const source = eventIp(req, proxyToken);
          if (!allowReferral(source.key, source.trusted ? 10 : 3)) { res.setHeader("retry-after", "20"); return send(429, { error: "rate limited" }, 0); }
          if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") return send(415, { error: "invalid body" }, 0);
          let input: unknown;
          try { input = await readEvent(req); }
          catch (error) {
            if (error instanceof EventBodyError) return send(error.status, { error: "invalid body" }, 0);
            throw error;
          }
          if (!input || typeof input !== "object" || Array.isArray(input)) return send(400, { error: "invalid referral" }, 0);
          const body = input as Record<string, unknown>;
          const wallet = traderKey(body.wallet)?.toBase58();
          if (!wallet || typeof body.ref !== "string") return send(400, { error: "invalid referral" }, 0);
          if (!rpcAt) { res.setHeader("retry-after", "30"); return send(503, { error: "starting" }, 0); }
          const g = growth();
          // Referrals are for new traders: a wallet with fills or any trader account keeps no referrer.
          if (g.volume.has(wallet) || traders.some((t) => t.authority === wallet && (t.volume > 0 || t.lots !== 0))) {
            return send(200, { stored: false, reason: "already_trading" }, 0);
          }
          const referrer = resolveCode(body.ref, new Set(g.owners.values()));
          const reason = referrals.record(wallet, referrer, g.bots);
          if (!reason) growthCache = undefined;
          return send(200, { stored: !reason, reason }, 0);
        }
        case "/api/funnel": {
          if (req.method !== "GET") { res.setHeader("allow", "GET"); return send(405, { error: "method not allowed" }, 0); }
          try { return send(200, getAnalytics().funnel(int("days", 14, 90)), 30); }
          catch { return send(503, { error: "analytics unavailable" }, 0); }
        }
        case "/api/hidden": {
          const kind = url.searchParams.get("kind") ?? "all";
          if (kind !== "all" && !HIDDEN_KINDS.includes(kind as HiddenKind)) return send(400, { error: "invalid kind" }, 0);
          return send(200, {
            note: "Times of encrypted Shroud Dark activity. Market, side and size are private.",
            kind, activity: hidden.recent(int("limit", 50, 200), kind === "all" ? undefined : kind as HiddenKind), ...hidden.summary(Date.now()),
          }, 5);
        }
        case "/api/analytics": return send(200, protocolAnalytics(), 15);
        case "/api/bots": return send(200, { note: "Shroud devnet trading bots. Activity is automated and labelled in the app.", bots: botRegistry() }, 30);
        case "/api/health": return send(200, healthReport(), 0);
        default: return send(404, { error: "not found" });
      }
    } catch (e) {
      return send(500, { error: String((e as Error).message ?? e) });
    }
  });
  server.listen(port, () => log(`listening on :${port}`));

  // Live events, then catch up, then keep filling websocket gaps.
  connection.onLogs(venue.programId, ({ signature, logs, err }) => {
    liveAt = Date.now();
    if (!err) ingest(signature, logs, Date.now());
  }, "confirmed");
  await refreshAccounts();
  void hidden.start().catch((e) => log("hidden index stopped", String(e).slice(0, 120)));
  void (async () => {
    for (const m of MARKETS) {
      try { await backfill(m.symbol, newest.get(m.symbol) ? 5_000 : 2_500); } catch (e) { log(`backfill ${m.symbol} failed`, String(e).slice(0, 120)); }
    }
    backfillDone = true;
    for (;;) {
      await delay(45_000);
      for (const m of MARKETS) {
        try { await backfill(m.symbol, 400); } catch { /* next round */ }
      }
      // Then a page of older history per market until each reaches the horizon.
      for (const m of MARKETS) {
        try { await backfillOlder(m.symbol); } catch (e) { log(`history ${m.symbol} failed`, String(e).slice(0, 120)); }
      }
    }
  })();
  const warmReference = async () => { for (const m of MARKETS) await reference(m.symbol, 900); };
  void warmReference();
  for (let round = 1; ; round++) {
    await delay(30_000);
    await refreshAccounts();
    if (round % 4 === 0) void warmReference();
  }
}
