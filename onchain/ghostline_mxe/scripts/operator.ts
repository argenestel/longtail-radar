// Shroud devnet operator: one process, one RPC budget.
//
//  - relayer: posts each listed market's Phoenix perps mark (app/src/markets.json) as its venue mark, all markets in
//             one transaction. A market whose Phoenix mark stops updating (stocks outside trading hours) is not
//             posted, so its mark goes stale and the venue stops trading it.
//  - keeper:  runs private-stop checks (Arcium MPC), executes fired stops (writing public proofs),
//             liquidates unhealthy traders and cranks public stops. All of these are permissionless.
//  - bots:    labelled trading bots (makers, scalpers, momentum/contrarian, swing, a whale) that trade
//             against the venue so devnet shows what a live market looks like. They are listed at
//             /api/bots and marked "Bot" in the app. Their volume and PnL are real on-chain fills.
//  - api:     indexer + HTTP API for candles, trades, stats and starter SOL (see api.ts).
//  - dark:    Shroud Dark keeper (opt-in): MPC checks of dark accounts so hidden stops and liquidations fire
//             (see dark-keeper.ts). Uses the keeper wallet.
//
// Usage (from onchain/ghostline_mxe):
//   RPC_URL=<dedicated devnet RPC> yarn ts-node scripts/operator.ts
// Env: ADMIN_KEYPAIR (funds starter grants, service wallets and bots), ORACLE_KEYPAIR, KEEPER_KEYPAIR, BOTS (default 16), CLUSTER_OFFSET (456),
//      ROLES (comma list of relayer,keeper,bots,api,dark,darkbots; default relayer,keeper,bots,api)
//      DARK_BOTS (3, at most 10), DARK_BOT_ORDERS_PER_HOUR (8, at most 60, across all hidden bots: each order is an
//      Arcium fee, ~0.003 SOL; checked at startup)
//      PORT (8787), DATA_DIR (../data),
//      KEYS_DIR (../../../.keys), BOT_CHECKS_PER_HOUR (90; MPC checks spent on bot stops, ~0.0018 SOL each),
//      DARK_CHECKS_PER_HOUR (12; MPC checks spent on dark accounts, ~0.0025 SOL each),
//      DARK_MIN_INTERVAL_SLOTS (750; ~5 min between keeper checks of one account).
import * as anchor from "@anchor-lang/core";
import { getMXEPublicKey } from "@arcium-hq/client";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { health, startApi } from "./api";
import {
  DEFAULT_SYMBOL,
  encryptStopTrigger,
  FIRE_TTL_SLOTS,
  getCheckStopAccounts,
  getConfigAddress,
  getDelegateAddress,
  getGhostlineProgram,
  getGhostStops,
  getMarketAddress,
  getMintAddress,
  getPaperPerpsProgram,
  getProofAddress,
  getStopAddress,
  getTraderAddress,
  STOP_SLOTS,
  getVaultAddress,
  MARKETS,
  PHOENIX_MAX_MARK_AGE_SLOTS,
  phoenixMark,
  USDC,
} from "./client";
import { connectionWithFallback } from "./rpc";
import { darkKeeper, getDarkProgram } from "./dark-keeper";
import { DARK_BOT_ORDERS_PER_HOUR_MAX, DARK_BOTS_MAX, darkBots, positiveInt } from "./dark-bots";
import { Funding, fundingConfig, SPL_TOKEN_ACCOUNT_SIZE } from "./funding";

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const CLUSTER_OFFSET = Number(process.env.CLUSTER_OFFSET ?? "456");
const PACE = Number(process.env.PACE ?? (RPC_URL.includes("api.devnet.solana.com") ? 3 : 1)); // >1 slows everything for the shared public RPC
const ROLES = new Set((process.env.ROLES || "relayer,keeper,bots,api").split(","));
const KEYS = process.env.KEYS_DIR || join(__dirname, "../../../.keys");
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "../data");
const BOT_CHECKS_PER_HOUR = Number(process.env.BOT_CHECKS_PER_HOUR ?? 90);
// Hidden bots spend SOL on every order: a bad value must stop startup rather than loop (NaN delays resolve at once).
const DARK_BOTS = ROLES.has("darkbots") ? positiveInt("DARK_BOTS", process.env.DARK_BOTS, 3, DARK_BOTS_MAX) : 0;
const DARK_BOT_ORDERS_PER_HOUR = ROLES.has("darkbots")
  ? positiveInt("DARK_BOT_ORDERS_PER_HOUR", process.env.DARK_BOT_ORDERS_PER_HOUR, 8, DARK_BOT_ORDERS_PER_HOUR_MAX) : 0;
const OPTS = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;
const ARMED = 1, PENDING = 2, FIRED = 3;
const INITIAL_STOP_RETRY_MS = 5_000;
const MAX_STOP_RETRY_MS = 5 * 60_000;
const REDUCE_ONLY = 128;
const LOTS_PER_SOL = 1_000;
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

const log = (role: string, ...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), role.padEnd(7), ...args);
const short = (k: PublicKey) => `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`;
const stopKey = (address: PublicKey, createdSlot: anchor.BN, ctHash: number[]) =>
  `stop:${address.toBase58()}:${createdSlot.toString()}:${Buffer.from(ctHash).toString("hex")}`;
const errText = (e: unknown) => {
  const raw = (e as { message?: unknown })?.message ?? e;
  let s = typeof raw === "string" ? raw : String(raw);
  if (s === "[object Object]") try { s = JSON.stringify(raw); } catch { /* keep the default text */ }
  const m = s.match(/Error Message: ([^.]+)/);
  return m ? m[1] : s.split("\n")[0].slice(0, 160);
};

/** The whole error, logs included (errText keeps only the first line). */
const errDetail = (e: unknown) => {
  const x = e as { message?: unknown; transactionMessage?: unknown; logs?: unknown; transactionLogs?: unknown };
  return [x?.message, x?.transactionMessage, x?.logs, x?.transactionLogs]
    .flatMap((part) => Array.isArray(part) ? part : [part]).filter((part) => typeof part === "string").join("\n");
};

function loadKeypair(path: string, create = false): Keypair {
  const p = path.replace(/^~(?=\/)/, homedir());
  if (!existsSync(p)) {
    if (!create) throw new Error(`Missing keypair ${p}`);
    const kp = Keypair.generate();
    writeFileSync(p, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    return kp;
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}

const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

const connection = connectionWithFallback(RPC_URL, { commitment: "confirmed", disableRetryOnRateLimit: false });
const provider = (kp: Keypair) => new anchor.AnchorProvider(connection, new anchor.Wallet(kp), OPTS);

// ---------------------------------------------------------------- relayer
async function relayer(oracle: Keypair) {
  const venue = getPaperPerpsProgram(provider(oracle));
  const markets = MARKETS.map((m) => ({ ...m, address: getMarketAddress(venue.programId, m.symbol), lastPost: 0, phoenixSlot: 0 }));
  for (;;) {
    try {
      const [quotes, accounts] = await Promise.all([
        Promise.allSettled(markets.map((m) => phoenixMark(m.phoenix))),
        venue.account.market.fetchMultiple(markets.map((m) => m.address)),
      ]);
      const posts: { m: (typeof markets)[number]; ix: anchor.web3.TransactionInstruction; slot: number; next: number; moved: boolean }[] = [];
      const nowSecs = Math.floor(Date.now() / 1000);
      for (const [index, m] of markets.entries()) {
        const account = accounts[index];
        const result = quotes[index];
        const quote = result.status === "fulfilled" ? result.value : null;
        // Only a fresh Phoenix mark that changed since the last post is relayed. A closed or paused Phoenix market
        // stops updating its mark, so ours goes stale too (also right after an operator restart).
        if (!account || !quote || !(quote.price > 0) || quote.slot <= m.phoenixSlot) continue;
        if (quote.now - quote.slot > PHOENIX_MAX_MARK_AGE_SLOTS) continue;
        // The venue only requires publish times to increase.
        const publishTs = Math.max(nowSecs, account.markPublishTs.toNumber() + 1);
        const cur = account.markPrice.toNumber();
        // Stay inside the on-chain 10% per-update sanity bound.
        const bound = Math.floor(cur * 0.09);
        const next = Math.max(cur - bound, Math.min(cur + bound, Math.round(quote.price * 1e6)));
        const moved = Math.abs(next - cur) * 10_000 >= cur; // at least 1 bp
        if (!moved && Date.now() - m.lastPost < 20_000) continue;
        const ix = await venue.methods.updateMark(new anchor.BN(next), new anchor.BN(publishTs))
          .accountsPartial({ market: m.address, oracleAuthority: oracle.publicKey }).instruction();
        posts.push({ m, ix, slot: quote.slot, next, moved });
      }
      // Record a post only once it landed. One transaction for all markets; if it fails, one per market, so a
      // single bad update cannot hold back the others.
      const landed = (batch: typeof posts) => {
        for (const { m, slot, next, moved } of batch) {
          m.lastPost = Date.now();
          m.phoenixSlot = slot;
          if (moved && m.symbol === DEFAULT_SYMBOL) log("relayer", `mark $${(next / 1e6).toFixed(3)}`);
        }
        health.relayer = Date.now();
      };
      if (posts.length) {
        try {
          await provider(oracle).sendAndConfirm(new Transaction().add(...posts.map((p) => p.ix)), [], OPTS);
          landed(posts);
        } catch (e) {
          log("relayer", "batch failed, posting markets one by one:", errText(e));
          for (const post of posts) {
            try {
              await provider(oracle).sendAndConfirm(new Transaction().add(post.ix), [], OPTS);
              landed([post]);
            } catch (err) {
              log("relayer", post.m.symbol, "error", errText(err));
            }
          }
        }
      }
    } catch (e) {
      log("relayer", "error", errText(e));
    }
    await delay(4_000 * Math.min(PACE, 2));
  }
}

// ---------------------------------------------------------------- keeper
async function keeper(keeperKp: Keypair) {
  const p = provider(keeperKp);
  const ghost = getGhostlineProgram(p);
  const venue = getPaperPerpsProgram(p);
  const marketAddresses = MARKETS.map((m) => getMarketAddress(venue.programId, m.symbol));
  const config = getConfigAddress(ghost.programId);
  let settings = await ghost.account.config.fetch(config);
  const inflight = new Set<string>();
  const heartbeat = new Map<string, number>();
  const stopRetries = new Map<string, { action: string; delayMs: number; retryAt: number }>();
  const observedStops = new Map<string, {
    status: number;
    checks: number;
    lastCheckSlot: anchor.BN;
    pendingOffset: string;
    failedOffset?: string;
  }>();
  const botTraders = () => {
    try { return new Set<string>(JSON.parse(readFileSync(join(DATA_DIR, "bots.json"), "utf8")).bots.map((b: { trader: string }) => b.trader)); }
    catch { return new Set<string>(); }
  };
  const botChecks: number[] = [];
  let tick = 0;
  let executing = false;

  const recordStopFailure = (key: string, action: string) => {
    const retry = stopRetries.get(key);
    const delayMs = retry?.action === action
      ? Math.min(MAX_STOP_RETRY_MS, retry.delayMs * 2)
      : INITIAL_STOP_RETRY_MS;
    stopRetries.set(key, { action, delayMs, retryAt: Date.now() + delayMs });
  };

  // `fn` resolves to null when the action turned out to be unnecessary (nothing sent, nothing logged).
  const run = (key: string, label: string, fn: () => Promise<string | null>, retryStop = false) => {
    if (inflight.has(key)) return;
    const retry = stopRetries.get(key);
    if (retry?.action === label && Date.now() < retry.retryAt) return;
    inflight.add(key);
    const address = short(new PublicKey(key.split(":")[1]));
    return Promise.resolve().then(fn)
      .then((sig) => {
        if (sig === null) return;
        // A check is successful once the computation returns a decision.
        if (label !== "check") stopRetries.delete(key);
        log("keeper", label, address, sig.slice(0, 12));
      })
      .catch((e) => {
        if (retryStop) recordStopFailure(key, label);
        log("keeper", label, address, "failed", errText(e));
      })
      .finally(() => inflight.delete(key));
  };

  for (;;) {
    tick++;
    try {
      // Cooldown and timeouts can be changed by the admin: refresh them about every 5 minutes.
      if (tick % 100 === 0) settings = await ghost.account.config.fetch(config);
      const [marketAccounts, stops, slotNum] = await Promise.all([
        venue.account.market.fetchMultiple(marketAddresses),
        getGhostStops(ghost),
        connection.getSlot("confirmed"),
      ]);
      const slot = new anchor.BN(slotNum);
      type MarketAccount = NonNullable<(typeof marketAccounts)[number]>;
      const marketsByKey = new Map<string, MarketAccount>();
      marketAccounts.forEach((account, i) => { if (account) marketsByKey.set(marketAddresses[i].toBase58(), account); });
      const isFresh = (m: MarketAccount) => !m.markPrice.isZero() && slot.gte(m.markUpdatedSlot)
        && slot.sub(m.markUpdatedSlot).lte(m.maxStalenessSlots);
      const active = stops
        .filter(({ account: s }) => [ARMED, PENDING, FIRED].includes(s.status))
        .map(({ publicKey, account: stop }) => ({ publicKey, stop, key: stopKey(publicKey, stop.createdSlot, stop.ctHash) }));
      const activeKeys = new Set(active.map(({ key }) => key));
      for (const key of stopRetries.keys()) if (!activeKeys.has(key)) stopRetries.delete(key);
      for (const key of heartbeat.keys()) if (!activeKeys.has(key)) heartbeat.delete(key);
      for (const key of observedStops.keys()) if (!activeKeys.has(key)) observedStops.delete(key);
      for (const { publicKey, stop, key } of active) {
        const previous = observedStops.get(key);
        let failedOffset = previous?.failedOffset;
        const returnedFromPending = previous?.status === PENDING && previous.pendingOffset !== failedOffset;
        // A verification failure can advance the cooldown even when both polls see ARMED.
        if (previous && stop.status === ARMED && stop.checks === previous.checks
          && (returnedFromPending || stop.lastCheckSlot.gt(previous.lastCheckSlot))) {
          if (previous.status === PENDING) failedOffset = previous.pendingOffset;
          recordStopFailure(key, "check");
          log("keeper", "check", short(publicKey), "failed", "returned to armed without a decision");
        } else if (stopRetries.get(key)?.action === "check"
          && (stop.status === FIRED || (previous && stop.checks > previous.checks))) {
          stopRetries.delete(key);
        }
        observedStops.set(key, {
          status: stop.status, checks: stop.checks, lastCheckSlot: stop.lastCheckSlot,
          pendingOffset: stop.pendingOffset.toString(), failedOffset,
        });
      }
      const eligible = active.filter(({ stop: s, key }) =>
        !inflight.has(key)
        && (s.status !== PENDING || slot.gt(s.pendingSinceSlot.add(settings.pendingTimeoutSlots)))
      );
      const traders = eligible.length
        ? await venue.account.trader.fetchMultiple(eligible.map(({ stop }) => stop.trader))
        : [];
      const bots = botTraders();
      while (botChecks.length && botChecks[0] < Date.now() - 3_600_000) botChecks.shift();
      for (const [index, { publicKey, stop: s, key }] of eligible.entries()) {
        const trader = traders[index];
        const market = s.market;
        const m = marketsByKey.get(market.toBase58());
        const freshMark = !!m && isFresh(m);
        const delegate = getDelegateAddress(ghost.programId, s.trader);
        const fireExpired = s.status === FIRED && slot.gt(s.lastCheckSlot.addn(FIRE_TTL_SLOTS));
        if (fireExpired || (trader && (
          trader.baseLots.isZero()
          || trader.baseLots.gtn(0) !== s.armedIsLong
          || !trader.positionEpoch.eq(s.armedEpoch)
          || !trader.positionAuthority.equals(delegate)
        ))) {
          // The owner may have canceled the stop while closing (same transaction) after the stop list was read.
          run(key, "retire", async () => {
            const now = await ghost.account.ghostStop.fetchNullable(publicKey);
            if (!now || ![ARMED, PENDING, FIRED].includes(now.status) || !now.createdSlot.eq(s.createdSlot)) return null;
            return ghost.methods.retireStop()
              .accountsPartial({ config, trader: s.trader, delegate, stop: publicKey })
              .rpc(OPTS);
          }, true);
          continue;
        }
        if (!trader || !freshMark || !m) continue;
        if (s.status === FIRED) {
          // Proofs share a counter, so serialize this keeper's writes to it.
          if (executing) continue;
          const execution = run(key, "execute", async () => {
            // Another keeper (or a browser) can take the same proof index first: retry once with a fresh count.
            for (let attempt = 0; ; attempt++) {
              const cfg = await ghost.account.config.fetch(config);
              try {
                return await ghost.methods.executeFired()
                  .accountsPartial({
                    payer: keeperKp.publicKey, config, market, trader: s.trader, stop: publicKey,
                    delegate, proof: getProofAddress(ghost.programId, cfg.proofCount),
                    venueProgram: venue.programId,
                  })
                  .rpc(OPTS);
              } catch (e) {
                const now = await ghost.account.ghostStop.fetchNullable(publicKey);
                if (!now || now.status !== FIRED) return null; // someone else executed or retired it
                if (attempt > 0 || !/already in use|custom program error: 0x0\b/i.test(errDetail(e))) throw e;
              }
            }
          }, true);
          if (execution) {
            executing = true;
            void execution.finally(() => { executing = false; });
          }
          continue;
        }
        const expired = s.status === PENDING;
        if (slot.lt(s.lastCheckSlot.add(settings.checkCooldownSlots))) continue;
        const mark = m.markPrice.toNumber();
        const low = s.lowCheckedMark.toNumber(), high = s.highCheckedMark.toNumber();
        const beyondBps = s.checks === 0 ? Infinity : Math.max(0, (low - mark) / low, (mark - high) / high) * 10_000;
        // After a restart, age the heartbeat from the last on-chain check (~400 ms a slot), so every armed stop isn't
        // checked at once.
        const last = heartbeat.get(key) ?? Date.now() - Math.max(0, slot.sub(s.lastCheckSlot).toNumber()) * 400;
        const since = Date.now() - last;
        // A check only matters once the mark leaves the range already proven safe. Small new extremes wait up to a
        // minute (each check costs ~0.0018 SOL), so a trigger can be confirmed up to ~8 bps late; heartbeat is a backstop.
        const due = expired || beyondBps >= 8 || (beyondBps > 0 && since > 60_000) || since > 900_000;
        if (!due || since < 12_000) continue;
        const isBot = bots.has(s.trader.toBase58());
        if (isBot && !expired && botChecks.length >= BOT_CHECKS_PER_HOUR) continue;
        run(key, "check", () => {
          if (isBot) botChecks.push(Date.now());
          heartbeat.set(key, Date.now());
          health.keeperChecks++;
          const offset = new anchor.BN(randomBytes(8), "le");
          return ghost.methods.checkStopReveal(offset)
            .accountsPartial({ ...getCheckStopAccounts(ghost.programId, CLUSTER_OFFSET, offset, s.trader, market, publicKey), payer: keeperKp.publicKey })
            .rpc(OPTS);
        }, true);
      }

      // Liquidations and public stops every ~4th tick, across all markets.
      if (tick % 4 === 1) {
        const [traders, natives] = await Promise.all([
          venue.account.trader.all([{ dataSize: venue.account.trader.size }]), // skips old-layout trader accounts
          venue.account.nativeStop.all(),
        ]);
        const byKey = new Map(traders.map((t) => [t.publicKey.toBase58(), t.account]));
        for (const { publicKey, account: t } of traders) {
          const lots = BigInt(t.baseLots.toString());
          const market = t.market;
          const m = marketsByKey.get(market.toBase58());
          if (lots === 0n || !m || !isFresh(m)) continue;
          const mark = BigInt(m.markPrice.toString());
          const equity = BigInt(t.collateral.toString()) * 1000n + lots * (mark - BigInt(t.entryPrice.toString()));
          const required = (lots < 0n ? -lots : lots) * mark * BigInt(m.maintenanceMarginBps) / 10_000n;
          if (equity < required) {
            run(`liq:${publicKey.toBase58()}`, "liquidate", () =>
              venue.methods.liquidate().accountsPartial({ market, trader: publicKey }).rpc(OPTS));
          }
        }
        for (const { publicKey, account: n } of natives) {
          const t = byKey.get(n.trader.toBase58());
          if (!n.active || !t || t.baseLots.isZero()) continue;
          const market = t.market;
          const m = marketsByKey.get(market.toBase58());
          if (!m || !isFresh(m)) continue;
          const long = t.baseLots.gtn(0);
          const below = (long && n.kind === 1) || (!long && n.kind === 2);
          const hit = below ? m.markPrice.lte(n.triggerPrice) : m.markPrice.gte(n.triggerPrice);
          // The crank fills at the touch and rejects fills worse than trigger ± slippage, so a gapped stop can never fill.
          const touch = m.markPrice.toNumber() * (below ? 1 - m.halfSpreadBps / 10_000 : 1 + m.halfSpreadBps / 10_000);
          const adverseBps = (Math.abs(touch - n.triggerPrice.toNumber()) / n.triggerPrice.toNumber()) * 10_000;
          if (hit && adverseBps <= n.slippageBps) {
            run(`crank:${publicKey.toBase58()}`, "crank", () =>
              venue.methods.crankNativeStop().accountsPartial({ market, trader: n.trader, nativeStop: publicKey }).rpc(OPTS));
          }
        }
      }
      health.keeper = Date.now();
    } catch (e) {
      log("keeper", "poll error", errText(e));
    }
    await delay(3_000 * PACE);
  }
}

// ---------------------------------------------------------------- bots
type Strategy = "maker" | "momentum" | "contrarian" | "scalper" | "swing" | "whale";
// Order matters: bot-N.json keeps its name across restarts (the first eight predate the rest).
const PERSONAS: { name: string; strategy: Strategy }[] = [
  { name: "Momentum 1", strategy: "momentum" },
  { name: "Contrarian 1", strategy: "contrarian" },
  { name: "Scalper 1", strategy: "scalper" },
  { name: "Swing 1", strategy: "swing" },
  { name: "Momentum 2", strategy: "momentum" },
  { name: "Contrarian 2", strategy: "contrarian" },
  { name: "Scalper 2", strategy: "scalper" },
  { name: "Swing 2", strategy: "swing" },
  { name: "Maker 1", strategy: "maker" },
  { name: "Maker 2", strategy: "maker" },
  { name: "Maker 3", strategy: "maker" },
  { name: "Momentum 3", strategy: "momentum" },
  { name: "Scalper 3", strategy: "scalper" },
  { name: "Contrarian 3", strategy: "contrarian" },
  { name: "Swing 3", strategy: "swing" },
  { name: "Whale 1", strategy: "whale" },
];

/** Per-strategy behaviour: seconds between decisions, minutes held, leverage range, stop mix. */
const PROFILE: Record<Strategy, { every: [number, number]; hold: [number, number]; lev: [number, number]; privateStop: number; publicStop: number; stopDist: [number, number] }> = {
  maker:      { every: [8, 22],   hold: [0.4, 1.6], lev: [0.15, 0.5], privateStop: 0,    publicStop: 0,   stopDist: [0, 0] },
  scalper:    { every: [20, 50],  hold: [1.5, 5],   lev: [1, 3],      privateStop: 0.6,  publicStop: 0.1, stopDist: [0.003, 0.008] },
  momentum:   { every: [30, 90],  hold: [5, 20],    lev: [1, 4],      privateStop: 0.6,  publicStop: 0.2, stopDist: [0.006, 0.02] },
  contrarian: { every: [30, 90],  hold: [5, 20],    lev: [1, 3],      privateStop: 0.6,  publicStop: 0.2, stopDist: [0.006, 0.02] },
  swing:      { every: [60, 180], hold: [15, 60],   lev: [1, 3],      privateStop: 0.75, publicStop: 0.1, stopDist: [0.01, 0.025] },
  whale:      { every: [180, 600], hold: [10, 40],  lev: [3, 6],      privateStop: 0.85, publicStop: 0,   stopDist: [0.01, 0.02] },
};
const between = ([a, b]: [number, number]) => a + Math.random() * (b - a);
/** Log-normal size noise: mostly near 1x, occasionally 2-3x, like real order flow. */
const sizeNoise = () => Math.min(3, Math.exp(0.5 * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())));

/** Bots 0..SOL_OPENERS-1 keep opening on SOL-PERP; the rest only close what they still hold there. */
const SOL_OPENERS = 6;

async function bots(admin: Keypair, count: number, funding: Funding) {
  mkdirSync(join(KEYS, "bots"), { recursive: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const adminVenue = getPaperPerpsProgram(provider(admin));
  const mxeKey = await getMXEPublicKey(provider(admin), getGhostlineProgram(provider(admin)).programId);
  if (!mxeKey) throw new Error("MXE key unavailable");
  const marketInfo = MARKETS.map((def) => {
    const market = getMarketAddress(adminVenue.programId, def.symbol);
    return { def, market, mint: getMintAddress(adminVenue.programId, market), vault: getVaultAddress(adminVenue.programId, market), history: [] as { t: number; mark: number }[] };
  });
  const others = marketInfo.filter((m) => m.def.symbol !== DEFAULT_SYMBOL);
  const sol = marketInfo.find((m) => m.def.symbol === DEFAULT_SYMBOL)!;

  // One entry per (bot, market): every bot trades a home market, and SOL-PERP as before.
  const wallets = PERSONAS.slice(0, count).map((persona, i) => {
    const kp = loadKeypair(join(KEYS, "bots", `bot-${i}.json`), true);
    const p = provider(kp);
    return { ...persona, i, kp, venue: getPaperPerpsProgram(p), ghost: getGhostlineProgram(p), solCheckedAt: 0 };
  });
  const crew = wallets.flatMap((w) => [sol, others[w.i % others.length]].map((info) => ({
    ...w, wallet: w, info, opens: info !== sol || w.i < SOL_OPENERS,
    trader: getTraderAddress(w.venue.programId, info.market, w.kp.publicKey),
    nextAt: Date.now() + (w.i * 2 + (info === sol ? 0 : 1)) * 1_500 * PACE, closeAt: 0,
  })));

  // Public registry so the app can label bot accounts on the leaderboard, trades and proofs.
  const registry = {
    note: "Shroud devnet trading bots. Activity is automated and labelled in the app.",
    bots: crew.map((b) => ({ owner: b.kp.publicKey.toBase58(), trader: b.trader.toBase58(), name: b.name, strategy: b.strategy, market: b.info.def.symbol })),
  };
  writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(registry, null, 2) + "\n");
  const appRegistry = join(__dirname, "../../../app/public");
  if (existsSync(appRegistry)) writeFileSync(join(appRegistry, "bots.json"), JSON.stringify(registry, null, 2) + "\n");
  health.botCount = wallets.length;
  log("bots", `registry written (${wallets.length} bots, ${crew.length} accounts)`);

  for (;;) {
    try {
      const [accounts, slot] = await Promise.all([
        adminVenue.account.market.fetchMultiple(marketInfo.map((m) => m.market)),
        connection.getSlot("confirmed"),
      ]);
      const live = new Map<string, { mark: number; move2m: number; trend: number }>();
      for (const [k, info] of marketInfo.entries()) {
        const m = accounts[k];
        // Unlisted, or a stale mark (stock markets outside US hours): the venue would reject orders.
        if (!m || m.markPrice.isZero() || slot - m.markUpdatedSlot.toNumber() > m.maxStalenessSlots.toNumber()) continue;
        const mark = m.markPrice.toNumber();
        const history = info.history;
        history.push({ t: Date.now(), mark });
        while (history.length && history[0].t < Date.now() - 10 * 60_000) history.shift();
        const ago = (ms: number) => history.find((h) => h.t >= Date.now() - ms)?.mark ?? mark;
        const move2m = (mark - ago(120_000)) / mark;
        live.set(info.def.symbol, { mark, move2m, trend: Math.sign(mark - ago(600_000)) });
        // Real markets trade more when price moves: a sharp 2-minute move pulls the next decisions forward.
        if (Math.abs(move2m) > 0.002) {
          for (const b of crew) if (b.info === info && b.nextAt !== Infinity) b.nextAt = Math.min(b.nextAt, Date.now() + Math.random() * 15_000);
        }
      }

      for (const b of crew) {
        const state = live.get(b.info.def.symbol);
        if (!state || Date.now() < b.nextAt) continue;
        const { mark, move2m, trend } = state;
        const { market, mint, vault, def } = b.info;
        const prof = PROFILE[b.strategy];
        b.nextAt = Date.now() + between(prof.every) * 1_000 * PACE;
        try {
          if (Date.now() - b.wallet.solCheckedAt > 10 * 60_000) {
            b.wallet.solCheckedAt = Date.now();
            const topUp = await funding.topUpBot(b.kp.publicKey);
            if (topUp?.reason) log("bots", b.name, "top-up", topUp.reason);
          }
          let t = await b.venue.account.trader.fetchNullable(b.trader);
          if (!t) {
            if (!b.opens) continue;
            await b.venue.methods.registerTrader(0).accountsPartial({ market, trader: b.trader, authority: b.kp.publicKey }).rpc(OPTS);
            t = await b.venue.account.trader.fetch(b.trader);
          }
          if (!b.opens && t.baseLots.isZero()) {
            b.nextAt = Infinity; // retired from this market
            continue;
          }
          if (b.opens && t.collateral.lt(new anchor.BN(2_000 * USDC)) && t.baseLots.isZero()) {
            try {
              const amount = new anchor.BN(10_000 * USDC);
              const faucet = await b.venue.methods.faucet(amount).accountsPartial({ market, collateralMint: mint, ata: ata(b.kp.publicKey, mint), wallet: b.kp.publicKey }).instruction();
              await b.venue.methods.deposit(amount)
                .accountsPartial({ market, trader: b.trader, authority: b.kp.publicKey, collateralMint: mint, vault, ata: ata(b.kp.publicKey, mint) })
                .preInstructions([faucet]).rpc(OPTS);
              log("bots", b.name, def.ticker, "faucet + deposit 10,000 dUSDC");
            } catch (e) {
              b.nextAt = Date.now() + 30 * 60_000; // faucet cooldown: sit out instead of retrying every tick
              log("bots", b.name, def.ticker, "faucet skipped:", errText(e));
            }
            continue;
          }

          // Bots arm one private stop (slot 0), but a close or flip cancels whatever is live in either slot.
          const stop = getStopAddress(b.ghost.programId, b.trader);
          const stopSlots = STOP_SLOTS.map((slot) => getStopAddress(b.ghost.programId, b.trader, slot));
          const delegate = getDelegateAddress(b.ghost.programId, b.trader);
          const nativeStop = PublicKey.findProgramAddressSync([Buffer.from("stop"), b.trader.toBuffer()], b.venue.programId)[0];
          const currentLots = t.baseLots;
          const tradeInstructions = async (side: 0 | 1, lots: anchor.BN, limit: anchor.BN, flags: number) => {
            const nextLots = side === 0 ? currentLots.add(lots) : currentLots.sub(lots);
            const ixs = [];
            if (nextLots.cmpn(0) !== currentLots.cmpn(0)) {
              const [n, ...privateStops] = await Promise.all([
                b.venue.account.nativeStop.fetchNullable(nativeStop),
                ...stopSlots.map((address) => b.ghost.account.ghostStop.fetchNullable(address)),
              ]);
              if (n?.active) {
                ixs.push(await b.venue.methods.cancelNativeStop()
                  .accountsPartial({ trader: b.trader, nativeStop, signer: b.kp.publicKey }).instruction());
              }
              for (const [slot, s] of privateStops.entries()) {
                if (!s || ![ARMED, PENDING, FIRED].includes(s.status)) continue;
                ixs.push(await b.ghost.methods.cancelStop()
                  .accountsPartial({ owner: b.kp.publicKey, stop: stopSlots[slot] }).instruction());
              }
            }
            ixs.push(await b.venue.methods.placeMarketOrder(side, lots, limit, flags)
              .accountsPartial({ market, trader: b.trader, signer: b.kp.publicKey }).instruction());
            return ixs;
          };
          if (t.baseLots.isZero()) {
            // Open.
            const long = b.strategy === "momentum" ? (trend === 0 ? Math.random() < 0.5 : trend > 0)
              : b.strategy === "contrarian" ? (trend === 0 ? Math.random() < 0.5 : trend < 0)
              : b.strategy === "maker" ? (move2m === 0 ? Math.random() < 0.5 : move2m < 0) // leans against the last move
              : Math.random() < 0.5;
            const equity = t.collateral.toNumber() / 1e6;
            const lev = between(prof.lev) * sizeNoise();
            // Size in whole steps of the market's display precision, at least $500 of notional.
            const step = 10 ** Math.max(0, 3 - def.sizeDecimals);
            const lotsFor = (usd: number) => Math.floor(usd / (mark / 1e6) * LOTS_PER_SOL / step) * step;
            const lots = Math.max(lotsFor(500) || step, lotsFor(equity * Math.min(lev, 8)));
            const limit = Math.floor(mark * (long ? 1.02 : 0.98));
            const roll = Math.random();
            const ixs = await tradeInstructions(long ? 0 : 1, new anchor.BN(lots), new anchor.BN(limit), 0);
            let note = "";
            if (roll < prof.privateStop) {
              const tp = Math.random() < 0.3;
              const dist = between(prof.stopDist);
              const below = long !== tp;
              const level = Math.round(mark * (below ? 1 - dist : 1 + dist));
              const { ctPrice, ctIsTp, ctIsLong, ctBind, clientPubkey, nonce, expectedIsLong } = encryptStopTrigger(mxeKey, stop, BigInt(level), tp, long);
              ixs.push(await b.venue.methods.delegateTrader().accountsPartial({ authority: b.kp.publicKey, trader: b.trader, newPositionAuthority: delegate }).instruction());
              ixs.push(await b.ghost.methods.createStop(ctPrice, ctIsTp, ctIsLong, ctBind, clientPubkey, nonce, 150, expectedIsLong, null)
                .accountsPartial({ owner: b.kp.publicKey, config: getConfigAddress(b.ghost.programId), market, trader: b.trader, delegate, stop }).instruction());
              note = "private stop";
            } else if (roll < prof.privateStop + prof.publicStop) {
              const dist = between(prof.stopDist);
              const level = Math.round(mark * (long ? 1 - dist : 1 + dist));
              ixs.push(await b.venue.methods.placeNativeStop(new anchor.BN(level), 1, 200)
                .accountsPartial({ market, trader: b.trader, signer: b.kp.publicKey }).instruction());
              note = `public SL $${(level / 1e6).toFixed(def.priceDecimals)}`;
            }
            await provider(b.kp).sendAndConfirm(new Transaction().add(...ixs), [], OPTS);
            b.closeAt = Date.now() + between(prof.hold) * 60_000;
            health.bots = Date.now();
            log("bots", b.name, `${long ? "long" : "short"} ${(lots / LOTS_PER_SOL).toFixed(def.sizeDecimals)} ${def.ticker} ${note}`);
          } else if (!b.opens || Date.now() > b.closeAt) {
            // Close (cancelling any live stop in the same transaction).
            const long = t.baseLots.gtn(0);
            const limit = new anchor.BN(Math.floor(mark * (long ? 0.98 : 1.02)));
            const ixs = await tradeInstructions(long ? 1 : 0, t.baseLots.abs(), limit, REDUCE_ONLY);
            await provider(b.kp).sendAndConfirm(new Transaction().add(...ixs), [], OPTS);
            health.bots = Date.now();
            log("bots", b.name, def.ticker, "closed");
          } else {
            // Holding: check again around the planned exit instead of polling.
            b.nextAt = Math.max(b.nextAt, Math.min(b.closeAt, Date.now() + 5 * 60_000));
          }
        } catch (e) {
          log("bots", b.name, def.ticker, "error", errText(e));
        }
      }
    } catch (e) {
      log("bots", "loop error", errText(e));
    }
    await delay(2_000 * PACE);
  }
}

// A shared public RPC throws 429s from places no caller awaits (confirmation polling). Log them and keep running.
process.on("unhandledRejection", (e) => log("operator", "unhandled", errText(e)));
process.on("uncaughtException", (e) => log("operator", "uncaught", errText(e)));

async function main() {
  const tasks: Promise<void>[] = [];
  const oracle = ROLES.has("relayer") ? loadKeypair(process.env.ORACLE_KEYPAIR || join(KEYS, "oracle.json")) : undefined;
  const keeperKey = ROLES.has("keeper") || ROLES.has("dark") ? loadKeypair(process.env.KEEPER_KEYPAIR || join(KEYS, "keeper.json")) : undefined;
  const api = ROLES.has("api");
  const runBots = ROLES.has("bots");
  const runDarkBots = ROLES.has("darkbots");
  if (api || runBots || keeperKey || oracle || runDarkBots) {
    const admin = loadKeypair(process.env.ADMIN_KEYPAIR || "~/.config/solana/id.json");
    const funding = new Funding(connection, admin, DATA_DIR, fundingConfig(), (...args) => log("funding", ...args), {
      oracle: oracle?.publicKey, keeper: keeperKey?.publicKey,
    });
    if (api) {
      const venue = getPaperPerpsProgram(provider(admin));
      const ghost = getGhostlineProgram(provider(admin));
      // Standard setup (trader, faucet claim, token accounts, a private stop) plus the hidden path, which new visitors
      // see first: a hidden account, its dUSDC token account and a few encrypted orders (budgeted at ~0.003 SOL each).
      const darkAccountSize = getDarkProgram(provider(admin)).account.darkAccount.size;
      const stopSize = ghost.account.ghostStop.size; // two slots: take-profit and stop-loss
      await funding.init([venue.account.trader.size, venue.account.faucetClaim.size,
        SPL_TOKEN_ACCOUNT_SIZE, SPL_TOKEN_ACCOUNT_SIZE, stopSize, stopSize, 0, // 0: the wallet minimum
        darkAccountSize, SPL_TOKEN_ACCOUNT_SIZE], 3 * 3_000_000);
      tasks.push(startApi(connection, { port: Number(process.env.PORT ?? 8787), dataDir: DATA_DIR, pace: PACE, funding }));
    }
    tasks.push((async () => {
      for (;;) {
        try { await funding.checkRoles(); } catch (error) { log("funding", "balance maintenance failed", errText(error)); }
        await delay(3 * 60_000);
      }
    })());
    if (runBots) tasks.push(bots(admin, Number(process.env.BOTS ?? "16"), funding));
    if (runDarkBots) {
      // Keys live in KEYS/dark-bots (read-only in Docker: create them on the host first).
      const venue = getPaperPerpsProgram(provider(admin));
      tasks.push(darkBots({
        count: DARK_BOTS,
        ordersPerHour: DARK_BOT_ORDERS_PER_HOUR,
        clusterOffset: CLUSTER_OFFSET,
        keyFor: (i) => loadKeypair(join(KEYS, "dark-bots", `dark-${i}.json`)),
        provider,
        marks: async (markets) => {
          const [states, slot] = await Promise.all([venue.account.market.fetchMultiple(markets), connection.getSlot("confirmed")]);
          return states.map((m) => m && !m.markPrice.isZero() && slot - m.markUpdatedSlot.toNumber() <= m.maxStalenessSlots.toNumber()
            ? BigInt(m.markPrice.toString()) : null);
        },
        topUp: (wallet) => funding.topUpBot(wallet),
        dataDir: DATA_DIR, log, errText, onOrder: () => { health.darkBotOrders++; },
      }).catch((e) => log("darkbot", "stopped", errText(e))));
    }
  }
  if (oracle) tasks.push(relayer(oracle));
  if (keeperKey && ROLES.has("keeper")) tasks.push(keeper(keeperKey));
  if (keeperKey && ROLES.has("dark")) {
    tasks.push(darkKeeper({
      provider: provider(keeperKey), keeper: keeperKey, clusterOffset: CLUSTER_OFFSET,
      checksPerHour: Number(process.env.DARK_CHECKS_PER_HOUR ?? 12), intervalMs: 20_000 * PACE,
      minIntervalSlots: Number(process.env.DARK_MIN_INTERVAL_SLOTS ?? 750),
      log, errText, onCheck: () => { health.darkChecks++; }, onPoll: () => { health.dark = Date.now(); },
    }));
  }
  log("operator", `rpc ${new URL(RPC_URL).host}${process.env.RPC_FALLBACK_URL ? ` (fallback ${new URL(process.env.RPC_FALLBACK_URL).host})` : ""}; roles ${[...ROLES].join(",")}`);
  await Promise.all(tasks);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
