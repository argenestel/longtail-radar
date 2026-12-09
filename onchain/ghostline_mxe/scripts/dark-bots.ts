// Shroud Dark trading bots: a few devnet wallets that trade the hidden venue like people do (open, sometimes with a
// take-profit and stop-loss, adjust, close), so hidden mode has live activity. Like a person, each bot encrypts its
// orders with its own viewing key; nobody else, the operator's API included, learns their positions. Every order is
// an Arcium computation (~0.003 SOL), so the pace is set by a budget: `ordersPerHour` across all bots. Orders are
// sized from the bot's decrypted collateral (at most 1.25x of it), a flat bot low on funds re-deposits before trading,
// and a computation stuck past the program's timeout is cleared (permissionless) so the bot does not freeze.
import * as anchor from "@anchor-lang/core";
import { getMXEPublicKey, x25519 } from "@arcium-hq/client";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  ataAddress, configAddress, createAtaIx, darkAccountAddress, decryptView, encryptOrder, getDarkProgram, marketAccounts,
  mintAddress, ORDER, queueAccounts, randomOffset, vaultAddress, type Order, type View,
} from "../../shroud_dark/scripts/dark";

const USD = 1_000_000n;
const LOTS = 1_000n;
const DEPOSIT = 2_000n * USD;
/** Smallest order notional; a flat bot whose 1.25x cap is below it holds. */
const MIN_NOTIONAL = 150n * USD;
const MAX_NOTIONAL = 2_500n * USD;
/** Never more than 1.25x of the bot's funds in notional (initial margin is 10%). */
const MAX_LEVERAGE_NUM = 5n, MAX_LEVERAGE_DEN = 4n;
export const DARK_BOTS_MAX = 10;
export const DARK_BOT_ORDERS_PER_HOUR_MAX = 60;

/** A positive integer at most `max`, from an env value (`fallback` when unset); throws otherwise. */
export function positiveInt(name: string, raw: string | number | undefined, fallback: number, max: number) {
  const value = raw === undefined || (typeof raw === "string" && !raw.trim()) ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${name}: expected an integer from 1 to ${max}`);
  return value;
}

export type DarkBotsOpts = {
  count: number;
  ordersPerHour: number;
  clusterOffset: number;
  keyFor: (index: number) => Keypair;
  provider: (key: Keypair) => anchor.AnchorProvider;
  /** Current marks of the dark config's markets (micro-USD), null where stale. */
  marks: (markets: PublicKey[]) => Promise<(bigint | null)[]>;
  topUp: (wallet: PublicKey) => Promise<unknown>;
  dataDir: string;
  log: (...args: unknown[]) => void;
  errText: (e: unknown) => string;
  onOrder: () => void;
};

/** The bot's viewing key, derived from its wallet so a restart can still read its account. */
export const viewingSecret = (key: Keypair) =>
  new Uint8Array(createHash("sha256").update(key.secretKey).update("shroud-dark-bot-viewing-key").digest());

const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
const between = (low: number, high: number) => low + Math.random() * (high - low);

/** A flat bot with less than this (collateral plus uncredited deposits) re-deposits before trading. */
export const needsDeposit = (view: View | null, funds: bigint) => (!view || view.lots === 0n) && funds < DEPOSIT / 4n;

/**
 * The bot's next order, or null to hold. Pure, for tests: `open` lists the indexes of markets with a fresh mark;
 * `funds` is the bot's collateral plus uncredited deposits (micro-USD), which the next order credits.
 */
export function nextOrder(view: View | null, marks: (bigint | null)[], open: number[], funds: bigint, random = Math.random): Order | null {
  const flat = !view || view.lots === 0n;
  if (flat) {
    if (!open.length) return null;
    // $150 up to 1.25x of the funds (at most $2,500) in notional; hold when even $150 would exceed that.
    const limit = funds * MAX_LEVERAGE_NUM / MAX_LEVERAGE_DEN;
    const cap = limit < MAX_NOTIONAL ? limit : MAX_NOTIONAL;
    if (cap < MIN_NOTIONAL) return null;
    // Mostly SOL (index 0), else any open market.
    const market = random() < 0.5 && open.includes(0) ? 0 : open[Math.floor(random() * open.length)];
    const mark = marks[market]!;
    const isLong = random() < 0.5;
    const notional = MIN_NOTIONAL + BigInt(Math.floor(random() * Number(cap - MIN_NOTIONAL)));
    const lots = notional * LOTS / mark;
    if (lots <= 0n) return null;
    let stop = 0n, take = 0n;
    if (random() < 0.6) {
      const away = (pct: number, up: boolean) => mark * BigInt(Math.round((up ? 100 + pct : 100 - pct) * 100)) / 10_000n;
      take = away(1.5 + random() * 4, isLong);
      stop = away(1 + random() * 2.5, !isLong);
    }
    return { kind: ORDER.trade, market, isLong, lots, stop, take };
  }
  if (!marks[view.market]) return null;
  const roll = random();
  if (roll < 0.45) return { kind: ORDER.close, market: view.market, isLong: view.isLong, lots: 0n, stop: 0n, take: 0n };
  if (roll < 0.6) {
    // Reduce by half, keeping the levels.
    const lots = view.lots / 2n;
    if (lots <= 0n) return null;
    return { kind: ORDER.trade, market: view.market, isLong: !view.isLong, lots, stop: view.stop, take: view.take };
  }
  return null;
}

export async function darkBots(opts: DarkBotsOpts) {
  const { log, errText } = opts;
  const count = positiveInt("DARK_BOTS", opts.count, 3, DARK_BOTS_MAX);
  const ordersPerHour = positiveInt("DARK_BOT_ORDERS_PER_HOUR", opts.ordersPerHour, 8, DARK_BOT_ORDERS_PER_HOUR_MAX);
  const admin = opts.provider(opts.keyFor(0));
  const programId = getDarkProgram(admin).programId;
  const config = configAddress(programId);
  const mint = mintAddress(programId);
  const vault = vaultAddress(programId);
  // The MXE key and config are needed before anything else: retry transient RPC failures with backoff.
  let startup: { mxeKey: Uint8Array; settings: Awaited<ReturnType<ReturnType<typeof getDarkProgram>["account"]["darkConfig"]["fetch"]>> } | undefined;
  for (let wait = 5_000; !startup; wait = Math.min(wait * 2, 5 * 60_000)) {
    try {
      const mxeKey = await getMXEPublicKey(admin, programId);
      if (!mxeKey) throw new Error("dark MXE key unavailable");
      startup = { mxeKey, settings: await getDarkProgram(admin).account.darkConfig.fetch(config) };
    } catch (e) {
      log("darkbot", `startup failed, retrying in ${wait / 1000}s: ${errText(e)}`);
      await delay(wait);
    }
  }
  const { mxeKey, settings } = startup;
  const markets = settings.markets.slice(0, settings.marketCount);
  const remaining = marketAccounts(settings.markets, settings.marketCount);
  const pendingTimeout = settings.pendingTimeoutSlots.toNumber();

  const crew = Array.from({ length: count }, (_, i) => {
    const key = opts.keyFor(i);
    const program = getDarkProgram(opts.provider(key));
    return { i, key, program, secret: viewingSecret(key), account: darkAccountAddress(programId, key.publicKey, 0), name: `Hidden ${i + 1}` };
  });
  // Bots from earlier runs (a larger DARK_BOTS) stay listed, so their past activity keeps its label.
  const file = join(opts.dataDir, "dark-bots.json");
  let prior: { owner: string; name: string }[] = [];
  try {
    if (existsSync(file)) prior = (JSON.parse(readFileSync(file, "utf8")).bots ?? []).filter((b: { owner?: unknown }) => typeof b?.owner === "string");
  } catch { prior = []; }
  const current = crew.map((b) => ({ owner: b.key.publicKey.toBase58(), name: b.name }));
  writeFileSync(file, JSON.stringify({
    note: "Shroud Dark devnet bots: wallets that trade the hidden venue. Their positions are encrypted like anyone's.",
    bots: [...current, ...prior.filter((p) => !current.some((c) => c.owner === p.owner))],
  }, null, 2) + "\n");
  log("darkbot", `${count} hidden bots, ${ordersPerHour} orders/hour`);

  const opts_ = { commitment: "confirmed" as const };
  type Bot = (typeof crew)[number];
  async function openIfMissing(bot: Bot) {
    if (await bot.program.account.darkAccount.fetchNullable(bot.account, "confirmed")) return;
    await bot.program.methods.openAccount(0, Array.from(x25519.getPublicKey(bot.secret))).accountsPartial({ owner: bot.key.publicKey, config, account: bot.account }).rpc(opts_);
    log("darkbot", `${bot.name} opened its hidden account`);
  }
  async function deposit(bot: Bot) {
    const owner = bot.key.publicKey;
    await bot.program.methods.deposit(new anchor.BN(DEPOSIT.toString()))
      .accountsPartial({ owner, config, account: bot.account, source: ataAddress(owner, mint), vault })
      .preInstructions([
        createAtaIx(owner, owner, mint),
        await bot.program.methods.faucet(new anchor.BN(DEPOSIT.toString())).accountsPartial({ payer: owner, config, mint, destination: ataAddress(owner, mint) }).instruction(),
      ])
      .rpc(opts_);
    log("darkbot", `${bot.name} deposited ${DEPOSIT / USD} dUSDC`);
  }

  const opened = new Set<number>();
  // Mean seconds between orders for the whole crew, so the budget holds whatever the count.
  const gapMs = 3_600_000 / ordersPerHour;
  for (let round = 0; ; round++) {
    const bot = crew[round % crew.length];
    try {
      // SOL for fees (a balance check unless low), then the account once.
      await opts.topUp(bot.key.publicKey);
      if (!opened.has(bot.i)) {
        await openIfMissing(bot);
        opened.add(bot.i);
      }
      const state = await bot.program.account.darkAccount.fetch(bot.account, "confirmed");
      if (state.pending !== 0) {
        // A computation that never came back: anyone may clear it after the program's timeout.
        const slot = await bot.program.provider.connection.getSlot("confirmed");
        if (slot >= state.pendingSince.toNumber() + pendingTimeout) {
          await bot.program.methods.clearPending().accountsPartial({ config, account: bot.account }).rpc(opts_);
          log("darkbot", `${bot.name} cleared a timed-out computation`);
        }
      } else {
        const view = decryptView(bot.secret, mxeKey, state);
        const funds = (view?.collateral ?? 0n) + BigInt(state.uncredited.toString());
        if (needsDeposit(view, funds)) {
          // Flat and low (new, or liquidated / lost it): fund now and trade next turn.
          await deposit(bot);
        } else {
          const marks = await opts.marks(markets);
          const open = marks.flatMap((m, i) => (m ? [i] : []));
          const order = nextOrder(view, marks, open, funds);
          if (order) {
            const offset = randomOffset();
            const enc = encryptOrder(bot.secret, mxeKey, order);
            await bot.program.methods.execute(offset, enc.nonce, enc.order)
              .accountsPartial({ owner: bot.key.publicKey, config, account: bot.account, ...queueAccounts(programId, opts.clusterOffset, offset, "dark_execute_v2") })
              .remainingAccounts(remaining).rpc(opts_);
            opts.onOrder();
            // Nothing about the order is logged: the operator's logs should not hold the bots' positions either.
            log("darkbot", `${bot.name} sent a hidden order`);
          }
        }
      }
    } catch (e) {
      log("darkbot", `${bot.name}: ${errText(e)}`);
    }
    await delay(between(0.5, 1.5) * gapMs);
  }
}
