import { utils } from "@anchor-lang/core";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SendTransactionError, SolanaJSONRPCError, SolanaJSONRPCErrorCode, SystemProgram, Transaction } from "@solana/web3.js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SOL = LAMPORTS_PER_SOL;
const DAY = 86_400_000;
const STARTER_FALLBACK = 0.02 * SOL;
const DEVNET_GENESIS_PREFIX = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const SPL_TOKEN_ACCOUNT_SIZE = 165;

function numberEnv(name: string, fallback: number, scale = 1, allowZero = false) {
  const raw = process.env[name];
  const val = raw?.trim() ? Number(raw) * scale : fallback;
  const n = scale === 1 ? val : Math.round(val);
  if (!Number.isSafeInteger(n) || n < (allowZero ? 0 : 1)) throw new Error(`Invalid ${name}`);
  return n;
}

export function fundingConfig() {
  const config = {
    starterOverride: numberEnv("STARTER_SOL", STARTER_FALLBACK, SOL),
    perDay: numberEnv("STARTER_PER_DAY", 40, 1, true),
    reserve: numberEnv("FUNDER_RESERVE_SOL", SOL, SOL, true),
    keeper: { min: numberEnv("KEEPER_MIN_SOL", 2 * SOL, SOL), target: numberEnv("KEEPER_TARGET_SOL", 5 * SOL, SOL) },
    oracle: { min: numberEnv("ORACLE_MIN_SOL", 0.3 * SOL, SOL), target: numberEnv("ORACLE_TARGET_SOL", SOL, SOL) },
  };
  if (config.keeper.target < config.keeper.min || config.oracle.target < config.oracle.min) throw new Error("Funding target must be at least its minimum");
  return config;
}

type Settings = ReturnType<typeof fundingConfig>;
type Role = "keeper" | "oracle";
type Starter = { wallet: string; ip: string; day: number };
type Transfer = { to: string; signature: string; lastValidBlockHeight: number; cost: number; starter?: Starter };
type Grant = Starter & { signature: string };
type Ledger = { pending: Transfer[]; grants: Grant[]; attempted: Grant[] };
type Reason = "already_claimed" | "already_funded" | "rate_limited" | "daily_cap" | "funder_low" | "grant_pending" | "grant_unverified" | "starter_busy" | "unavailable";
type RequestWindow = { signal?: AbortSignal; deadline: number };
const expired = (request?: RequestWindow) => request && (request.signal?.aborted || Date.now() >= request.deadline);

export function starterWallet(input: unknown): PublicKey | null {
  if (typeof input !== "string" || input.length < 32 || input.length > 44) return null;
  try {
    const pubkey = new PublicKey(input);
    return PublicKey.isOnCurve(pubkey.toBytes()) && pubkey.toBase58() !== PublicKey.default.toBase58() ? pubkey : null;
  } catch { return null; }
}

export class Funding {
  private readonly path: string;
  private ledger: Ledger;
  private readonly lock: number;
  private readonly claimJobs: (() => Promise<void>)[] = [];
  private readonly maintenanceJobs: (() => Promise<void>)[] = [];
  private draining?: Promise<void>;
  private closed = false;
  private queued = 0;
  private contextSlot = 0;
  private devnet = false;
  private balances = { funder: null, keeper: null, oracle: null } as Record<"funder" | Role, number | null>;
  private checkedAt: number | null = null;
  private funderBalanceSlot = 0;
  amount = STARTER_FALLBACK;

  constructor(
    private readonly connection: Connection,
    private readonly funder: Keypair,
    dataDir: string,
    private readonly settings: Settings,
    private readonly log: (...args: unknown[]) => void,
    private readonly roles: Partial<Record<Role, PublicKey>> = {},
  ) {
    mkdirSync(dataDir, { recursive: true });
    this.path = join(dataDir, "funding.json");
    const lockPath = `${this.path}.lock`;
    this.lock = openSync(lockPath, "a", 0o600);
    try {
      // flock locks the inherited open file description; it remains held by this fd until close or process exit.
      const locked = spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "inherit", this.lock] });
      if (locked.error) throw new Error(`Could not lock ${lockPath}; ensure flock is installed (${locked.error.message})`);
      if (locked.status !== 0) throw new Error(`Could not lock ${lockPath}; another operator may be running`);
      // Fail closed if the journal is unreadable; starting empty could pay the same wallet twice.
      const data = existsSync(this.path) ? JSON.parse(readFileSync(this.path, "utf8")) : { pending: [], grants: [] };
      this.ledger = { ...data, attempted: data.attempted === undefined ? [] : data.attempted };
      if (![this.ledger.pending, this.ledger.grants, this.ledger.attempted].every(Array.isArray)) throw new Error("Invalid funding journal");
    } catch (error) {
      closeSync(this.lock);
      throw error;
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    await this.draining;
    closeSync(this.lock);
  }

  /** `extraLamports` covers costs that aren't rent, such as Arcium computation fees for the first hidden orders. */
  async init(accountSizes: number[], extraLamports = 0) {
    if (process.env.STARTER_SOL?.trim()) {
      this.amount = this.settings.starterOverride;
      this.log(`Starter amount: ${this.amount / SOL} SOL (override)`);
      return;
    }
    this.quote = { accountSizes, extraLamports };
    if (!await this.requote()) this.log(`Starter rent quote unavailable; using ${STARTER_FALLBACK / SOL} SOL until it is`);
  }

  private quote: { accountSizes: number[]; extraLamports: number } | null = null;
  private quoted = false;
  private requoteAfter = 0;
  private requoting: Promise<boolean> | null = null;

  /** Prices the starter grant from current rent. Retried (at most once a minute) on later starter requests until it
   *  works; concurrent requests share one attempt. */
  private requote() {
    if (this.quoted || !this.quote || Date.now() < this.requoteAfter) return Promise.resolve(this.quoted);
    const { accountSizes, extraLamports } = this.quote;
    this.requoting ??= (async () => {
      try {
        const rent = await Promise.all(accountSizes.map((size) => this.connection.getMinimumBalanceForRentExemption(size, "confirmed")));
        if (rent.some((n) => !Number.isSafeInteger(n) || n <= 0)) throw new Error("Invalid rent quote");
        this.amount = Math.ceil((rent.reduce((sum, n) => sum + n, 0) + 50 * 5_000 + extraLamports) * 1.25);
        this.quoted = true;
        this.log(`Starter amount: ${this.amount / SOL} SOL`);
      } catch {
        this.requoteAfter = Date.now() + 60_000; // keep the fallback for now
      } finally {
        this.requoting = null;
      }
      return this.quoted;
    })();
    return this.requoting;
  }

  private save(next: Ledger) {
    const tmp = `${this.path}.${process.pid}.tmp`;
    const fd = openSync(tmp, "w", 0o600);
    try { writeFileSync(fd, JSON.stringify(next)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, this.path);
    this.ledger = next;
    const dir = openSync(join(this.path, ".."), "r");
    try { fsyncSync(dir); } finally { closeSync(dir); }
  }

  // Serialize all spend decisions, but give queued claims priority over background maintenance.
  private exclusive<T>(fn: () => Promise<T>, claim = false): Promise<T> {
    if (this.closed) return Promise.reject(new Error("Funding is closed"));
    return new Promise((resolve, reject) => {
      (claim ? this.claimJobs : this.maintenanceJobs).push(async () => {
        try { resolve(await fn()); } catch (error) { reject(error); }
      });
      this.draining ??= this.drain();
    });
  }

  private async drain() {
    try {
      for (;;) {
        const job = this.claimJobs.shift() ?? this.maintenanceJobs.shift();
        if (!job) return;
        await job();
      }
    } finally { this.draining = undefined; }
  }

  private async withContextSlot<T>(call: (slot?: number) => Promise<T>) {
    const slot = this.contextSlot || undefined;
    try { return await call(slot); } catch (error) {
      const lagging = error instanceof SolanaJSONRPCError && error.code === SolanaJSONRPCErrorCode.JSON_RPC_SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED
        // web3.js wraps sendTransaction failures without the original JSON-RPC code.
        || error instanceof SendTransactionError && /^minimum context slot has not been reached\b/i.test(error.transactionError.message);
      if (slot === undefined || !lagging) throw error;
      // A fallback/replica can be slightly behind the last observed confirmation.
      return call();
    }
  }

  private async checkDevnet() {
    if (!this.devnet) {
      this.devnet = (await this.connection.getGenesisHash()).startsWith(DEVNET_GENESIS_PREFIX);
      if (!this.devnet) throw new Error("Refusing to fund wallets: RPC is not Solana devnet");
    }
  }

  private settle(tx: Transfer, outcome: "paid" | "failed" | "expired", slot?: number) {
    const grant = tx.starter && { ...tx.starter, signature: tx.signature };
    this.save({
      pending: this.ledger.pending.filter((p) => p.signature !== tx.signature),
      grants: grant && outcome === "paid" ? [...this.ledger.grants, grant] : this.ledger.grants,
      // An expired blockhash rules out future execution, not prior execution on a pruned RPC.
      attempted: grant && outcome === "expired" ? [...this.ledger.attempted, grant] : this.ledger.attempted,
    });
    if (slot !== undefined) this.contextSlot = Math.max(this.contextSlot, slot);
    if (outcome !== "failed" && this.balances.funder !== null && (slot === undefined || slot > this.funderBalanceSlot)) {
      this.balances.funder = Math.max(0, this.balances.funder - tx.cost);
    }
    if (outcome === "paid") this.log(tx.starter ? "starter grant" : "top-up", tx.to, tx.signature);
    if (outcome === "expired" && grant) this.log("starter grant unverified", tx.to, tx.signature);
  }

  private async reconcile(request?: RequestWindow) {
    if (!this.ledger.pending.length) return;
    const pending = [...this.ledger.pending];
    const height = await this.connection.getBlockHeight("finalized");
    for (let start = 0; start < pending.length && !expired(request); start += 256) {
      const batch = pending.slice(start, start + 256);
      const { value } = await this.connection.getSignatureStatuses(batch.map((p) => p.signature), { searchTransactionHistory: true });
      for (const [i, tx] of batch.entries()) {
        const status = value[i];
        if (status && !status.err && ["confirmed", "finalized"].includes(status.confirmationStatus ?? "")) this.settle(tx, "paid", status.slot);
        else if (status?.err && status.confirmationStatus === "finalized") this.settle(tx, "failed", status.slot);
        else if (status === null && height > tx.lastValidBlockHeight) this.settle(tx, "expired");
      }
    }
  }

  private async checkFunder(track = true) {
    const { context, value } = await this.withContextSlot((minContextSlot) => this.connection.getBalanceAndContext(this.funder.publicKey, { commitment: "confirmed", minContextSlot }));
    // A lagging replica may still show lamports we already sent. Don't let it raise our spendable balance.
    const stale = context.slot < Math.max(this.contextSlot, this.funderBalanceSlot);
    const balance = stale ? Math.min(value, this.balances.funder ?? 0) : value;
    if (track) {
      this.balances.funder = balance;
      if (!stale) this.funderBalanceSlot = context.slot;
    }
    return balance - this.ledger.pending.reduce((sum, tx) => sum + tx.cost, 0);
  }

  private async transfer(to: PublicKey, desired: number, starter?: Starter, request?: RequestWindow, partial = false) {
    if (expired(request)) return { reason: "starter_busy" } as const;
    await this.checkDevnet();
    const latest = await this.withContextSlot((minContextSlot) => this.connection.getLatestBlockhash({ commitment: "confirmed", minContextSlot }));
    const makeTx = (lamports: number) => new Transaction({ feePayer: this.funder.publicKey, ...latest })
      .add(SystemProgram.transfer({ fromPubkey: this.funder.publicKey, toPubkey: to, lamports }));
    const quoted = makeTx(desired);
    const { value: fee } = await this.connection.getFeeForMessage(quoted.compileMessage(), "confirmed");
    if (fee === null) throw new Error("Transfer fee unavailable");
    const available = (await this.checkFunder()) - this.settings.reserve - fee;
    const lamports = partial ? Math.min(desired, available) : desired;
    if (lamports <= 0 || lamports > available) return { reason: "funder_low" } as const;
    if (expired(request)) return { reason: "starter_busy" } as const;
    const tx = lamports === desired ? quoted : makeTx(lamports); // Same instruction layout, so the fee is unchanged.
    tx.sign(this.funder);
    const signature = utils.bytes.bs58.encode(tx.signature!);
    const raw = tx.serialize();
    const record = { to: to.toBase58(), signature, lastValidBlockHeight: latest.lastValidBlockHeight, cost: lamports + fee, starter };
    // Save the signed identity before broadcasting. An ambiguous send/timeout cannot open a second grant.
    this.save({ ...this.ledger, pending: [...this.ledger.pending, record] });
    let sent = false;
    try {
      await this.withContextSlot((minContextSlot) => {
        if (expired(request)) throw new Error("Starter deadline passed before broadcast");
        sent = true;
        return this.connection.sendRawTransaction(raw, { preflightCommitment: "confirmed", minContextSlot, maxRetries: 3 });
      });
      const confirmMs = Math.min(15_000, (request?.deadline ?? Infinity) - Date.now());
      if (confirmMs <= 0) return { reason: "grant_pending", signature } as const;
      const result = await this.connection.confirmTransaction({ ...latest, signature, abortSignal: AbortSignal.timeout(confirmMs) }, "confirmed");
      if (!result.value.err) {
        this.settle(record, "paid", result.context.slot);
        return { signature, lamports };
      }
      this.log("Transfer did not confirm successfully; awaiting final status", record.to, signature);
    } catch {
      if (!sent) {
        this.settle(record, "failed"); // No RPC send was attempted.
        return { reason: "starter_busy" } as const;
      }
      this.log("Transfer confirmation uncertain; awaiting final status", record.to, signature);
    }
    return { reason: "grant_pending", signature } as const;
  }

  private dayGrants(day = Math.floor(Date.now() / DAY)) {
    return [...this.ledger.grants, ...this.ledger.attempted, ...this.ledger.pending.flatMap((p) => p.starter ? [p.starter] : [])].filter((grant) => grant.day === day);
  }

  private async eligibility(wallet: PublicKey, ip: string, day: number): Promise<{ reason?: Reason; signature?: string }> {
    const address = wallet.toBase58();
    const grant = this.ledger.grants.find((g) => g.wallet === address);
    if (grant) return { reason: "already_claimed", signature: grant.signature };
    const pending = this.ledger.pending.find((p) => p.starter?.wallet === address);
    if (pending) return { reason: "grant_pending", signature: pending.signature };
    if (wallet.equals(this.funder.publicKey)) return { reason: "unavailable" };
    await this.checkDevnet();
    if (await this.connection.getBalance(wallet, "confirmed") >= this.amount) return { reason: "already_funded" };
    if (this.ledger.attempted.some((g) => g.wallet === address)) return { reason: "grant_unverified" };
    const today = this.dayGrants(day);
    if (today.filter((g) => g.ip === ip).length >= 3) return { reason: "rate_limited" };
    if (today.length >= this.settings.perDay) return { reason: "daily_cap" };
    if (await this.checkFunder(false) < this.settings.reserve + this.amount + 5_000) return { reason: "funder_low" };
    return {};
  }

  async starter(wallet: PublicKey, clientIp: string, claim: boolean, request?: RequestWindow) {
    const result = (data: { reason?: Reason; signature?: string } = {}) => ({ eligible: !data.reason, amountSol: this.amount / SOL, ...data });
    if (this.closed) return result({ reason: "unavailable" });
    await this.requote();
    if (expired(request) || (claim && this.queued >= 8)) return result({ reason: "starter_busy" });
    const check = async () => {
      if (expired(request)) return result({ reason: "starter_busy" });
      if (claim) await this.reconcile(request);
      if (expired(request)) return result({ reason: "starter_busy" });
      const day = Math.floor(Date.now() / DAY);
      const ip = createHash("sha256").update(`${day}:${clientIp}`).digest("hex");
      const status = await this.eligibility(wallet, ip, day);
      if (status.reason || !claim) return result(status);
      const { signature, reason } = await this.transfer(wallet, this.amount, { wallet: wallet.toBase58(), ip, day }, request);
      return result(reason ? { reason, ...(signature && { signature }) } : { signature });
    };
    if (claim) this.queued++;
    try {
      // Status is advisory and doesn't mutate the journal or occupy the spend lane. A claim rechecks under the lock.
      return await (claim ? this.exclusive(check, true) : check());
    } catch (error) {
      this.log("Starter request unavailable", error instanceof Error ? error.name : "error");
      return result({ reason: "unavailable" });
    } finally { if (claim) this.queued--; }
  }

  async topUpBot(wallet: PublicKey) {
    return this.exclusive(async () => {
      await this.reconcile();
      if (this.ledger.pending.some((p) => p.to === wallet.toBase58())) return;
      if (await this.connection.getBalance(wallet, "confirmed") < 0.03 * SOL) return this.transfer(wallet, 0.1 * SOL);
    });
  }

  async checkRoles() {
    await this.exclusive(async () => {
      await this.reconcile();
      const available = await this.checkFunder();
      if (available < this.settings.reserve) this.log(`WARNING: funder has ${(available / SOL).toFixed(4)} SOL available, below the ${this.settings.reserve / SOL} SOL reserve`);
      this.checkedAt = Date.now();
    });
    for (const role of ["keeper", "oracle"] as const) {
      const address = this.roles[role];
      if (!address) continue;
      await this.exclusive(async () => {
        const { value: balance } = await this.withContextSlot((minContextSlot) => this.connection.getBalanceAndContext(address, { commitment: "confirmed", minContextSlot }));
        this.balances[role] = balance;
        if (balance >= this.settings[role].min || this.ledger.pending.some((p) => p.to === address.toBase58())) return;
        const result = await this.transfer(address, this.settings[role].target - balance, undefined, undefined, true);
        if (!result.reason) this.balances[role] = balance + result.lamports;
        else this.log(`WARNING: ${role} low (${balance / SOL} SOL); top-up ${result.reason}`);
      });
    }
  }

  health() {
    const { funder, keeper, oracle } = this.balances;
    const available = funder === null ? null : funder - this.ledger.pending.reduce((sum, tx) => sum + tx.cost, 0);
    const sol = (n: number | null) => n === null ? null : n / SOL;
    const low = [available !== null && available < this.settings.reserve ? "funder" : null,
      keeper !== null && keeper < this.settings.keeper.min ? "keeper" : null,
      oracle !== null && oracle < this.settings.oracle.min ? "oracle" : null].filter(Boolean);
    return {
      balances: { funder: sol(funder), keeper: sol(keeper), oracle: sol(oracle) }, low, fundingCheckedAt: this.checkedAt,
      starter: { amountSol: this.amount / SOL, dailyCap: this.settings.perDay, remainingDailyGrants: Math.max(0, this.settings.perDay - this.dayGrants().length) },
      funder: { availableSol: sol(available), reserveSol: this.settings.reserve / SOL, low: low.includes("funder") },
    };
  }
}
