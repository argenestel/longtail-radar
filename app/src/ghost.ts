import { BN, Program, type AnchorProvider, type IdlAccounts } from '@anchor-lang/core'
import { PublicKey, type AccountInfo, type TransactionInstruction } from '@solana/web3.js'
import type { ArciumIdlType } from '@arcium-hq/client'
import {
  arciumNow, CHECK_STOP_BOUND_OFFSET, clusterAccAddress, compDefAccAddress, computationAccAddress, executingPoolAccAddress,
  ARCIUM_PROGRAM_ID, arciumFailed, loadArcium, mempoolAccAddress, mxeAccAddress,
} from './arcium'
import idl from './idl/ghostline_mxe.json'
import type { GhostlineMxe } from './idl/ghostline_mxe'
import { ARCIUM_CLUSTER_OFFSET, GHOSTLINE_ID, PAPER_PERPS_ID } from './config'
import type { Venue } from './venue'

/** Client for the Shroud Arcium program (on-chain name ghostline_mxe): encrypted stops, permissionless checks and execution. */
export const STATUS = { 1: 'Armed', 2: 'Checking', 3: 'Fired', 4: 'Executed', 5: 'Canceled', 6: 'Retired' } as Record<number, string>
export const FIRE_TTL_SLOTS = 1500

export type GhostStopState = {
  address: PublicKey; owner: PublicKey; trader: PublicKey; status: number; slippageBps: number
  clientPubkey: Uint8Array; nonce: bigint; ctPrice: Uint8Array; ctIsTp: Uint8Array
  ctIsLong: Uint8Array; ctBind: Uint8Array; armedIsLong: boolean; armedEpoch: bigint
  checks: number; lastCheckSlot: number; lastCheckMark: number; lowChecked: number; highChecked: number
  pendingMark: number; pendingSince: number
  firedMark: number; firedSlot: number; execPrice: number; execSlot: number; createdSlot: number; retiredSlot: number
  /** Zero until the stop fires: the MPC reveals the level only then. */
  revealedPrice: number; revealedIsTp: boolean; ctHash: Uint8Array
}

/** A permanent public record, written when a private stop executes. */
export type ProofState = {
  address: PublicKey; index: number; owner: PublicKey; trader: PublicKey; stop: PublicKey; isLong: boolean
  triggerPrice: number; isTp: boolean; armedSlot: number; firedSlot: number; executedSlot: number
  firedMark: number; fillPrice: number; baseLots: number; checks: number; slippageBps: number; ctHash: Uint8Array; realizedPnl: number
}

const enc = new TextEncoder()
export const configPda = () => PublicKey.findProgramAddressSync([enc.encode('config_v2')], GHOSTLINE_ID)[0]
/** Each trader has two stop slots, so a take-profit and a stop-loss can protect one position (one-cancels-other). */
export const STOP_SLOTS = [0, 1] as const
export type StopSlot = typeof STOP_SLOTS[number]
/** Slot 0 is the original single-stop PDA; slot 1 appends the byte 1. */
export const stopPda = (trader: PublicKey, slot: StopSlot = 0) =>
  PublicKey.findProgramAddressSync([enc.encode('stop_v3'), trader.toBytes(), ...(slot ? [Uint8Array.of(slot)] : [])], GHOSTLINE_ID)[0]
export const delegatePda = (trader: PublicKey) => PublicKey.findProgramAddressSync([enc.encode('delegate'), trader.toBytes()], GHOSTLINE_ID)[0]
export const proofPda = (index: number) => {
  const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(index), true)
  return PublicKey.findProgramAddressSync([enc.encode('proof'), b], GHOSTLINE_ID)[0]
}
export const boundCompDef = compDefAccAddress(GHOSTLINE_ID, CHECK_STOP_BOUND_OFFSET)

const n = (x: BN | number) => (typeof x === 'number' ? x : Number(x.toString()))
const randomOffset = () => new BN(crypto.getRandomValues(new Uint8Array(8)), 'le')

export function fireExpired(stop: GhostStopState, slot: number) {
  if (stop.firedSlot === 0 || (stop.status !== 3 && stop.status !== 6)) return false
  // A fired stop stores the sample slot in lastCheckSlot and the callback slot in firedSlot.
  return (stop.status === 6 ? stop.retiredSlot : slot) > stop.lastCheckSlot + FIRE_TTL_SLOTS
}

export function stopStatusLabel(stop: GhostStopState, slot: number) {
  if (!fireExpired(stop, slot)) return STATUS[stop.status]
  return stop.status === 6 ? 'Retired · fired, not filled (expired)' : 'Fired, not filled (expired)'
}

async function sha256(...parts: (Uint8Array | number[])[]) {
  const message = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) {
    message.set(part, offset)
    offset += part.length
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', message))
}

/** The owner's private receipt: the plaintext level, kept only in this browser. */
export type Receipt = { stop: string; price: number; isTp: boolean; ctHash: string; createdAt: number }
const receiptKey = (stop: string) => `ghostline.receipt-v3.${stop}`
export function loadReceipt(stop: GhostStopState): Receipt | null {
  try {
    const address = stop.address.toBase58()
    const raw = localStorage.getItem(receiptKey(address))
    const receipt = raw ? JSON.parse(raw) as Receipt : null
    return receipt?.stop === address && receipt.ctHash === hex(stop.ctHash) ? receipt : null
  } catch { return null }
}
function saveReceipt(receipt: Receipt) {
  try { localStorage.setItem(receiptKey(receipt.stop), JSON.stringify(receipt)) } catch { /* storage unavailable */ }
}
export function forgetReceipt(stop: GhostStopState) {
  try {
    if (loadReceipt(stop)) localStorage.removeItem(receiptKey(stop.address.toBase58()))
  } catch { /* storage unavailable */ }
}
/** For a stop this browser armed but hasn't read back yet. */
export function forgetReceiptAt(address: PublicKey) {
  try { localStorage.removeItem(receiptKey(address.toBase58())) } catch { /* storage unavailable */ }
}
export function discardLegacyReceipts() {
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      if (key?.startsWith('ghostline.receipt.')) localStorage.removeItem(key)
    }
  } catch { /* storage unavailable */ }
}

/** A level to arm in a stop slot (micro-USD). */
export type ArmLeg = { slot: StopSlot; price: number; isTp: boolean }
export type ArmedLeg = ArmLeg & { stop: PublicKey; ctHash: string }

export class Ghost {
  program: Program<GhostlineMxe>
  private arcium: Program<ArciumIdlType> | null = null
  /** Checks and executions are permissionless: a separate in-browser keeper key pays for them, so a real wallet is never prompted. */
  keeper: Program<GhostlineMxe>
  provider: AnchorProvider
  venue: Venue
  constructor(provider: AnchorProvider, venue: Venue, keeperProvider: AnchorProvider = provider) {
    this.provider = provider
    this.venue = venue
    const deploymentIdl = { ...idl, address: GHOSTLINE_ID.toBase58() } as GhostlineMxe
    this.program = new Program<GhostlineMxe>(deploymentIdl, provider)
    this.keeper = new Program<GhostlineMxe>(deploymentIdl, keeperProvider)
  }
  get trader() { return this.venue.trader }
  /** The stop accounts of this trader, by slot. */
  get stops() { return STOP_SLOTS.map((slot) => stopPda(this.trader, slot)) }
  get delegate() { return delegatePda(this.trader) }

  decodeConfig(info: AccountInfo<Buffer> | null) {
    if (!info?.owner.equals(this.program.programId)) return null
    try {
      const config = this.program.coder.accounts.decode<IdlAccounts<GhostlineMxe>['config']>('config', info.data)
      return { checkCooldownSlots: n(config.checkCooldownSlots), pendingTimeoutSlots: n(config.pendingTimeoutSlots) }
    } catch { return null }
  }

  /** Whether the check circuit is live; null until the Arcium client (loaded on demand) can decode it. */
  isBoundCompDefFinalized(info: AccountInfo<Buffer> | null): boolean | null {
    if (!info?.owner.equals(ARCIUM_PROGRAM_ID)) return false
    const client = arciumNow()
    if (!client) return arciumFailed() ? false : null
    this.arcium ??= client.getArciumProgram(this.provider)
    try {
      const definition = this.arcium.coder.accounts.decode<IdlAccounts<ArciumIdlType>['computationDefinitionAccount']>(
        'computationDefinitionAccount', info.data,
      )
      return definition.deactivationSlot === null && client.getCircuitState(definition.circuitSource) === 'OnchainFinalized'
    } catch { return false }
  }

  decodeStop(addr: PublicKey, data: Uint8Array | null | undefined) {
    if (!data || data.length !== this.program.account.ghostStop.size) return null
    return toState(addr, this.program.coder.accounts.decode('ghostStop', Buffer.from(data)))
  }

  /** Every private stop on chain: what a watcher sees (ciphertext, never the level). */
  async fetchAllStops(): Promise<GhostStopState[]> {
    const all = await this.program.account.ghostStop.all([
      { dataSize: this.program.account.ghostStop.size },
      { memcmp: { offset: 8 + 64, bytes: this.venue.market.toBase58() } },
    ])
    return all.map(({ publicKey, account }) => toState(publicKey, account))
  }
  /** Every execution proof on this market, newest first. */
  async fetchAllProofs(acrossMarkets = false): Promise<ProofState[]> {
    const all = await this.program.account.proof.all()
    if (acrossMarkets) return all.map(({ publicKey, account }) => toProof(publicKey, account))
    const onThisMarket = await this.venue.onThisMarket(all.map(({ account }) => account.trader))
    return all.filter(({ account }) => onThisMarket(account.trader))
      .map(({ publicKey, account }) => toProof(publicKey, account)).sort((a, b) => b.index - a.index)
  }

  /**
   * Encrypt each level in this browser for the Arcium MXE and return the instructions that make Shroud the
   * close-only signer and store the ciphertexts, one stop slot per level. A slot that holds a live stop must be
   * canceled earlier in the same transaction. `save` keeps the private receipts; call it once the transaction lands.
   */
  async armIxs(legs: readonly ArmLeg[], isLong: boolean, slippageBps: number, expectedEpoch: bigint | null): Promise<{ ixs: TransactionInstruction[]; armed: ArmedLeg[]; save: () => void }> {
    const { RescueCipher, x25519, deserializeLE, getMXEPublicKey } = await loadArcium()
    const mxePub = await getMXEPublicKey(this.provider, GHOSTLINE_ID)
    if (!mxePub) throw new Error('The Arcium MXE key is currently unavailable. Try again in a minute.')
    const epoch = expectedEpoch === null ? null : new BN(expectedEpoch.toString())
    const accounts = { owner: this.provider.wallet.publicKey, config: configPda(), market: this.venue.market, trader: this.trader, delegate: this.delegate }
    const creates: TransactionInstruction[] = []
    const armed: ArmedLeg[] = []
    for (const { slot, price: level, isTp } of legs) {
      const secret = x25519.utils.randomSecretKey()
      const pub = x25519.getPublicKey(secret)
      const cipher = new RescueCipher(x25519.getSharedSecret(secret, mxePub))
      secret.fill(0)
      const stop = stopPda(this.trader, slot)
      const stopBytes = stop.toBytes()
      const bind = deserializeLE(stopBytes.slice(0, 16))
      const nonce = (await sha256(enc.encode('shroud:stop:v3:nonce'), stopBytes, pub)).slice(0, 16)
      const price = Math.round(level)
      const [ctPrice, ctIsTp, ctIsLong, ctBind] = cipher.encrypt([BigInt(price), isTp ? 1n : 0n, isLong ? 1n : 0n, bind], nonce)
      const ctHash = hex(await sha256(ctPrice, ctIsTp, ctIsLong, ctBind, nonce, pub))
      const args = [ctPrice, ctIsTp, ctIsLong, ctBind, Array.from(pub), new BN(deserializeLE(nonce).toString()), slippageBps, isLong, epoch] as const
      // Slot 0 uses the original instruction, so a single stop also arms on a program without slots.
      const method = slot === 0 ? this.program.methods.createStop(...args) : this.program.methods.createStopSlot(slot, ...args)
      creates.push(await method.accountsPartial({ ...accounts, stop }).instruction())
      armed.push({ slot, stop, price, isTp, ctHash })
    }
    return {
      ixs: [await this.venue.delegateIx(this.delegate), ...creates],
      armed,
      save: () => { for (const leg of armed) saveReceipt({ stop: leg.stop.toBase58(), price: leg.price, isTp: leg.isTp, ctHash: leg.ctHash, createdAt: Date.now() }) },
    }
  }
  async cancelIx(stop: PublicKey) { return this.program.methods.cancelStop().accountsPartial({ owner: this.provider.wallet.publicKey, stop }).instruction() }

  /** Anyone may call this. The program reads the mark itself; the caller supplies no price. */
  async check({ trader, address }: GhostStopState) {
    const offset = randomOffset()
    const c = ARCIUM_CLUSTER_OFFSET
    return this.keeper.methods.checkStopReveal(offset).accountsPartial({
      payer: this.keeper.provider.publicKey!,
      config: configPda(), market: this.venue.market, trader, delegate: delegatePda(trader), stop: address,
      mxeAccount: mxeAccAddress(GHOSTLINE_ID), mempoolAccount: mempoolAccAddress(c), executingPool: executingPoolAccAddress(c),
      computationAccount: computationAccAddress(c, offset), compDefAccount: boundCompDef,
      clusterAccount: clusterAccAddress(c),
    }).rpc()
  }

  /** Anyone may call this once the stop has fired. Reduce-only, bounded, must leave the position flat. */
  async execute(stop: GhostStopState) {
    const { trader, address } = stop
    // Proofs share a counter: when another keeper takes the same index first, retry once with a fresh count.
    for (let attempt = 0; ; attempt++) {
      const { proofCount } = await this.keeper.account.config.fetch(configPda())
      try {
        const signature = await this.keeper.methods.executeFired().accountsPartial({
          payer: this.keeper.provider.publicKey!, config: configPda(), market: this.venue.market, trader, delegate: delegatePda(trader),
          stop: address, proof: proofPda(n(proofCount)), venueProgram: PAPER_PERPS_ID,
        }).rpc()
        forgetReceipt(stop)
        return signature
      } catch (error) {
        const e = error as { message?: unknown; logs?: unknown; transactionLogs?: unknown }
        const detail = [e?.message, e?.logs, e?.transactionLogs].flat().filter((part) => typeof part === 'string').join('\n')
        if (attempt > 0 || !/already in use|custom program error: 0x0\b/i.test(detail)) throw error
      }
    }
  }
  async retire(stop: GhostStopState) {
    const { trader, address } = stop
    const signature = await this.keeper.methods.retireStop().accountsPartial({
      config: configPda(), trader, delegate: delegatePda(trader), stop: address,
    }).rpc()
    forgetReceipt(stop)
    return signature
  }
  async cancel(stop: GhostStopState) {
    const signature = await this.program.methods.cancelStop().accountsPartial({ owner: this.provider.wallet.publicKey, stop: stop.address }).rpc()
    forgetReceipt(stop)
    return signature
  }
  async close(stop: GhostStopState) {
    const signature = await this.program.methods.closeStop().accountsPartial({ owner: this.provider.wallet.publicKey, stop: stop.address }).rpc()
    forgetReceipt(stop)
    return signature
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toState(address: PublicKey, s: any): GhostStopState {
  return {
    address, owner: s.owner, trader: s.trader, status: s.status, slippageBps: s.slippageBps,
    clientPubkey: Uint8Array.from(s.clientPubkey), nonce: BigInt(s.nonce.toString()), ctPrice: Uint8Array.from(s.ctPrice), ctIsTp: Uint8Array.from(s.ctIsTp),
    ctIsLong: Uint8Array.from(s.ctIsLong), ctBind: Uint8Array.from(s.ctBind), armedIsLong: s.armedIsLong, armedEpoch: BigInt(s.armedEpoch.toString()),
    checks: s.checks, lastCheckSlot: n(s.lastCheckSlot), lastCheckMark: n(s.lastCheckMark), lowChecked: n(s.lowCheckedMark), highChecked: n(s.highCheckedMark),
    pendingMark: n(s.pendingMark), pendingSince: n(s.pendingSinceSlot),
    firedMark: n(s.firedMark), firedSlot: n(s.firedSlot), execPrice: n(s.execPrice), execSlot: n(s.execSlot), createdSlot: n(s.createdSlot),
    revealedPrice: n(s.revealedPrice), revealedIsTp: s.revealedIsTp, retiredSlot: n(s.retiredSlot), ctHash: Uint8Array.from(s.ctHash),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toProof(address: PublicKey, p: any): ProofState {
  return {
    address, index: n(p.index), owner: p.owner, trader: p.trader, stop: p.stop, isLong: p.isLong, triggerPrice: n(p.triggerPrice), isTp: p.isTp,
    armedSlot: n(p.armedSlot), firedSlot: n(p.firedSlot), executedSlot: n(p.executedSlot), firedMark: n(p.firedMark), fillPrice: n(p.fillPrice),
    baseLots: n(p.baseLots), checks: p.checks, slippageBps: p.slippageBps, ctHash: Uint8Array.from(p.ctHash), realizedPnl: n(p.realizedPnl),
  }
}

export const hex = (b: Uint8Array, len = 32) => Array.from(b.slice(0, len)).map((x) => x.toString(16).padStart(2, '0')).join('').replace(/(.{4})/g, '$1 ').trim()
