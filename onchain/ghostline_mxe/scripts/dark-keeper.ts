// Shroud Dark keeper: runs `dark_check` (Arcium MPC) on funded dark accounts so hidden stops, take-profits and
// liquidations fire without the owner online. Checks reveal nothing, so the keeper cannot tell which accounts hold a
// position: it checks every active account, oldest update first, within an hourly budget. It also clears
// computations left pending past the program's timeout and pays out approved withdrawals the owner has not claimed.
// Everything it calls is permissionless.
import * as anchor from "@anchor-lang/core";
import {
  getArciumSignerAccAddress,
  getClusterAccAddress,
  getCompDefAccAddress,
  getCompDefAccOffset,
  getComputationAccAddress,
  getExecutingPoolAccAddress,
  getMempoolAccAddress,
  getMXEAccAddress,
} from "@arcium-hq/client";
import { Keypair, PublicKey } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ShroudDark } from "../../shroud_dark/target/types/shroud_dark";

const DARK_IDL = require("../../shroud_dark/target/idl/shroud_dark.json") as ShroudDark;
export const getDarkProgram = (provider: anchor.AnchorProvider) => new anchor.Program<ShroudDark>(DARK_IDL, provider);
export const darkConfigAddress = (programId: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("dark_config")], programId)[0];

export type DarkSummary = {
  address: PublicKey;
  initialized: boolean;
  uncredited: bigint;
  pending: number;
  pendingSince: number;
  lastUpdateSlot: number;
};

/**
 * Which accounts to check now (oldest update first, at most `limit`) and which pending computations to clear.
 * An account is worth checking once it has ever been credited or has a deposit waiting.
 */
export function pickDue(accounts: DarkSummary[], now: number, cooldown: number, timeout: number, limit: number) {
  const clear = accounts.filter((a) => a.pending !== 0 && now >= a.pendingSince + timeout).map((a) => a.address);
  const check = accounts
    .filter((a) => a.pending === 0 && (a.initialized || a.uncredited > 0n) && now >= a.lastUpdateSlot + cooldown)
    .sort((a, b) => a.lastUpdateSlot - b.lastUpdateSlot)
    .slice(0, Math.max(0, limit))
    .map((a) => a.address);
  return { check, clear };
}

/** Spends at most `perHour` checks per rolling hour. */
export class HourlyBudget {
  private spent: number[] = [];
  constructor(private readonly perHour: number) {}
  available(now = Date.now()) {
    this.spent = this.spent.filter((t) => now - t < 3_600_000);
    return Math.max(0, this.perHour - this.spent.length);
  }
  spend(now = Date.now()) {
    this.spent.push(now);
  }
}

type Log = (...args: unknown[]) => void;

export async function darkKeeper(opts: {
  provider: anchor.AnchorProvider;
  keeper: Keypair;
  clusterOffset: number;
  checksPerHour: number;
  /** At least this many slots between keeper checks of one account (on top of the program's cooldown). */
  minIntervalSlots: number;
  intervalMs: number;
  log: Log;
  errText: (e: unknown) => string;
  onCheck: () => void;
  onPoll: () => void;
}) {
  const { provider, keeper, clusterOffset, log, errText } = opts;
  const program = getDarkProgram(provider);
  const config = darkConfigAddress(program.programId);
  const budget = new HourlyBudget(opts.checksPerHour);
  const compDef = getCompDefAccAddress(program.programId, Buffer.from(getCompDefAccOffset("dark_check_v2")).readUInt32LE());
  for (;;) {
    try {
      const settings = await program.account.darkConfig.fetchNullable(config);
      if (!settings) {
        await delay(5 * 60_000);
        continue;
      }
      const markets = settings.markets.slice(0, settings.marketCount)
        .map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }));
      const [slot, rows] = await Promise.all([
        provider.connection.getSlot("confirmed"),
        // Only the current layout (an account from an older program version would not decode).
        program.account.darkAccount.all([{ dataSize: program.account.darkAccount.size }]),
      ]);
      const accounts: DarkSummary[] = rows.map(({ publicKey, account }) => ({
        address: publicKey,
        initialized: account.initialized,
        uncredited: BigInt(account.uncredited.toString()),
        pending: account.pending,
        pendingSince: account.pendingSince.toNumber(),
        lastUpdateSlot: account.lastUpdateSlot.toNumber(),
      }));
      for (const { publicKey, account } of rows.filter((r) => r.account.payout.gtn(0))) {
        try {
          await program.methods.claim()
            .accountsPartial({ config, account: publicKey, vault: settings.vault, destination: account.payoutDestination })
            .rpc({ commitment: "confirmed" });
          log("dark", "paid out a claim", publicKey.toBase58().slice(0, 8));
        } catch (e) {
          log("dark", "claim failed", publicKey.toBase58().slice(0, 8), errText(e));
        }
      }
      const spacing = Math.max(settings.checkCooldownSlots.toNumber(), opts.minIntervalSlots);
      const due = pickDue(accounts, slot, spacing, settings.pendingTimeoutSlots.toNumber(), budget.available());
      for (const account of due.clear) {
        try {
          await program.methods.clearPending().accountsPartial({ config, account }).rpc({ commitment: "confirmed" });
          log("dark", "cleared stale pending", account.toBase58().slice(0, 8));
        } catch (e) {
          log("dark", "clear failed", account.toBase58().slice(0, 8), errText(e));
        }
      }
      for (const account of due.check) {
        const offset = new anchor.BN(randomBytes(8), "le");
        try {
          await program.methods
            .check(offset)
            .accountsPartial({
              payer: keeper.publicKey,
              config,
              account,
              signPdaAccount: getArciumSignerAccAddress(program.programId),
              mxeAccount: getMXEAccAddress(program.programId),
              mempoolAccount: getMempoolAccAddress(clusterOffset),
              executingPool: getExecutingPoolAccAddress(clusterOffset),
              computationAccount: getComputationAccAddress(clusterOffset, offset),
              compDefAccount: compDef,
              clusterAccount: getClusterAccAddress(clusterOffset),
            })
            .remainingAccounts(markets)
            .rpc({ commitment: "confirmed" });
          // Only checks that were queued count against the budget.
          budget.spend();
          opts.onCheck();
        } catch (e) {
          // Another request may have landed first (Pending) or the cooldown restarted: try again next round.
          log("dark", "check failed", account.toBase58().slice(0, 8), errText(e));
        }
      }
      if (due.check.length) log("dark", `queued ${due.check.length} check(s); ${accounts.length} account(s)`);
      opts.onPoll();
    } catch (e) {
      log("dark", "poll error", errText(e));
    }
    await delay(opts.intervalMs);
  }
}
