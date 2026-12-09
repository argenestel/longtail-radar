/**
 * Browser client for Shroud Dark (onchain/shroud_dark): accounts, the owner's viewing key, encrypted orders and the
 * decrypted view. Nothing here is trusted by the program; the circuits check every order inside MPC.
 *
 * The viewing key is an x25519 secret derived from a wallet signature of a fixed message, so the same wallet decrypts
 * its accounts on any device and no secret is stored server-side. It only decrypts: trading still needs the wallet.
 */
import { BN, Program, type AnchorProvider } from '@anchor-lang/core'
import { PublicKey, SystemProgram, TransactionInstruction, type Keypair } from '@solana/web3.js'
import { DARK_COMP_DEF, compDefAccAddress, computationAccAddress, clusterAccAddress, executingPoolAccAddress, loadArcium, mempoolAccAddress, mxeAccAddress } from './arcium'
import { ARCIUM_CLUSTER_OFFSET } from './config'
import { darkAddress } from './deployment'
import { makeKeeperProvider } from './wallet'
import { STATUS, type DarkView } from './darkMath'
import IDL from './idl/shroud_dark.json'
import type { ShroudDark } from './idl/shroud_dark'

export const DARK_ID = darkAddress ? new PublicKey(darkAddress) : PublicKey.default
export const darkConfigured = !!darkAddress
export const ACCOUNT_SLOTS = 8
export const ORDER = { trade: 0, setTriggers: 1, close: 2 } as const
export const PENDING_KIND = ['', 'Order', 'Check', 'Withdrawal'] as const
type Circuit = keyof typeof DARK_COMP_DEF

const enc = new TextEncoder()
const pda = (...seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, DARK_ID)[0]
export const darkConfig = pda(enc.encode('dark_config'))
export const darkMint = pda(enc.encode('dark_mint'))
export const darkVault = pda(enc.encode('dark_vault'))
/** A session order's nonce: `seq` (little-endian) in the low 8 bytes, the session key's first 8 bytes above. */
export function sessionNonce(key: PublicKey, seq: bigint) {
  const bytes = new Uint8Array(16)
  new DataView(bytes.buffer).setBigUint64(0, seq, true)
  bytes.set(key.toBytes().slice(0, 8), 8)
  return bytes
}

/** The owner's order session (one-click hidden orders): a browser-held key allowed to send `execute_session`. */
export const darkSessionAddress = (owner: PublicKey) => pda(enc.encode('dark_session'), owner.toBytes())
export const darkAccountAddress = (owner: PublicKey, index: number) => pda(enc.encode('dark'), owner.toBytes(), Uint8Array.of(index))

const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const darkTokenAccount = (owner: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBytes(), TOKEN_PROGRAM.toBytes(), darkMint.toBytes()], ATA_PROGRAM)[0]
const createTokenAccountIx = (owner: PublicKey) => new TransactionInstruction({
  programId: ATA_PROGRAM,
  data: Uint8Array.from([1]) as Buffer, // CreateIdempotent
  keys: [
    { pubkey: owner, isSigner: true, isWritable: true },
    { pubkey: darkTokenAccount(owner), isSigner: false, isWritable: true },
    { pubkey: owner, isSigner: false, isWritable: false },
    { pubkey: darkMint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
  ],
})

export const darkProgram = (provider: AnchorProvider) => new Program<ShroudDark>(IDL as ShroudDark, provider)
export type DarkProgram = ReturnType<typeof darkProgram>
export type DarkAccountState = Awaited<ReturnType<DarkProgram['account']['darkAccount']['fetch']>>
export type DarkSettings = Awaited<ReturnType<DarkProgram['account']['darkConfig']['fetch']>>

const random = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes))
const le = (bytes: Uint8Array) => new BN(bytes, 'le')
const queueAccounts = (offset: BN, circuit: Circuit) => {
  const c = ARCIUM_CLUSTER_OFFSET
  return {
    mxeAccount: mxeAccAddress(DARK_ID), mempoolAccount: mempoolAccAddress(c), executingPool: executingPoolAccAddress(c),
    computationAccount: computationAccAddress(c, offset), compDefAccount: compDefAccAddress(DARK_ID, DARK_COMP_DEF[circuit]),
    clusterAccount: clusterAccAddress(c),
  }
}

export const KEY_MESSAGE = 'Shroud Dark viewing key v1\n\nSigning creates the key that decrypts your hidden positions in this browser. It does not approve any transaction or transfer.'

/** The x25519 secret for this wallet: sha256 of its (deterministic, ed25519) signature of KEY_MESSAGE. */
export async function deriveViewingKey(signMessage: (message: Uint8Array) => Promise<Uint8Array>) {
  const signature = await signMessage(enc.encode(KEY_MESSAGE))
  return new Uint8Array(await crypto.subtle.digest('SHA-256', signature as Uint8Array<ArrayBuffer>))
}

export async function publicViewingKey(secret: Uint8Array) {
  const { x25519 } = await loadArcium()
  return x25519.getPublicKey(secret)
}

let mxeKeyCache: Uint8Array | null = null
async function mxeKey(provider: AnchorProvider) {
  if (mxeKeyCache) return mxeKeyCache
  const { getMXEPublicKey } = await loadArcium()
  const key = await getMXEPublicKey(provider, DARK_ID)
  if (!key) throw new Error('The hidden venue’s encryption key is not available yet. Try again in a minute.')
  return (mxeKeyCache = key)
}

/** Whether `secret` is the viewing key this account was opened with. */
export async function ownsKey(secret: Uint8Array, account: DarkAccountState) {
  const { x25519 } = await loadArcium()
  return equalBytes(x25519.getPublicKey(secret), Uint8Array.from(account.x25519))
}

/** Decrypts the owner's view of an account, or null before its first computation or with a different key. Throws on
 * transient failures (Arcium client or MXE key unavailable), so callers can tell those apart. */
export async function decryptView(provider: AnchorProvider, secret: Uint8Array, account: DarkAccountState): Promise<DarkView | null> {
  if (!account.initialized || !await ownsKey(secret, account)) return null
  const { RescueCipher, x25519 } = await loadArcium()
  const cipher = new RescueCipher(x25519.getSharedSecret(secret, await mxeKey(provider)))
  const [collateral, market, isLong, lots, entry, stop, take, status, event, fill] =
    cipher.decrypt(account.view, Uint8Array.from(account.viewNonce.toArray('le', 16)))
  return {
    collateral, market: Number(market), isLong: isLong === 1n, lots, entry, stop, take,
    status: STATUS[Number(status)] ?? 'nothing', event: STATUS[Number(event)] ?? 'nothing', fill,
  }
}
const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

export type DarkOrder = { kind: number; market: number; isLong: boolean; lots: bigint; stop: bigint; take: bigint }

/** Every instruction the owner signs. `markets` are the configured paper_perps market accounts, in index order. */
export class DarkClient {
  readonly program: DarkProgram
  readonly owner: PublicKey
  readonly provider: AnchorProvider
  readonly markets: PublicKey[]
  constructor(provider: AnchorProvider, markets: PublicKey[]) {
    this.provider = provider
    this.markets = markets
    this.program = darkProgram(provider)
    this.owner = provider.wallet.publicKey
  }
  private remaining() {
    return this.markets.map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }))
  }

  async open(index: number, secret: Uint8Array) {
    return this.program.methods.openAccount(index, Array.from(await publicViewingKey(secret)))
      .accountsPartial({ owner: this.owner, config: darkConfig, account: darkAccountAddress(this.owner, index) }).rpc()
  }

  /** Test dUSDC from the venue faucet (devnet), into the wallet's dUSDC account. */
  async faucet(amount: bigint) {
    return this.program.methods.faucet(new BN(amount.toString()))
      .accountsPartial({ payer: this.owner, config: darkConfig, mint: darkMint, destination: darkTokenAccount(this.owner) })
      .preInstructions([createTokenAccountIx(this.owner)]).rpc()
  }

  /** Public transfer into the shared vault; the next computation credits it inside the encryption. */
  async deposit(index: number, amount: bigint) {
    return this.program.methods.deposit(new BN(amount.toString()))
      .accountsPartial({ owner: this.owner, config: darkConfig, account: darkAccountAddress(this.owner, index), source: darkTokenAccount(this.owner), vault: darkVault })
      .rpc()
  }

  /**
   * Encrypts the order to the MXE with the owner's viewing key (the program hands the circuit the account's stored
   * x25519 key) and queues it. Market, side, size and triggers stay encrypted end to end.
   */
  async execute(index: number, secret: Uint8Array, order: DarkOrder) {
    const { offset, nonce, ciphertexts } = await this.encrypt(secret, order)
    return this.program.methods.execute(offset, nonce, ciphertexts)
      .accountsPartial({ owner: this.owner, config: darkConfig, account: darkAccountAddress(this.owner, index), ...queueAccounts(offset, 'dark_execute_v2') })
      .remainingAccounts(this.remaining()).rpc()
  }

  /**
   * `execute` signed and paid for by the session key: no wallet prompt. `seq` must exceed every earlier session order's
   * (the program refuses replays); the nonce carries it with the key's tag.
   */
  async executeSession(key: Keypair, index: number, secret: Uint8Array, order: DarkOrder, seq: bigint) {
    const { offset, nonce, ciphertexts } = await this.encrypt(secret, order, sessionNonce(key.publicKey, seq))
    return darkProgram(makeKeeperProvider(key)).methods.executeSession(offset, nonce, ciphertexts)
      .accountsPartial({
        sessionKey: key.publicKey, session: darkSessionAddress(this.owner), config: darkConfig,
        account: darkAccountAddress(this.owner, index), ...queueAccounts(offset, 'dark_execute_v2'),
      })
      .remainingAccounts(this.remaining()).rpc()
  }

  /** Authorizes `key` (it co-signs) to send up to `budget` orders for `ttlSlots`, moving `topUpLamports` to it for fees. */
  async openSession(key: Keypair, ttlSlots: number, topUpLamports: number, budget: number) {
    return this.program.methods.openSession(new BN(ttlSlots), new BN(topUpLamports), budget)
      .accountsPartial({ owner: this.owner, session: darkSessionAddress(this.owner), sessionKey: key.publicKey })
      .signers([key]).rpc()
  }

  /** Ends the session; with `key` (it co-signs) its SOL returns to the wallet in the same instruction. */
  async closeSession(key: Keypair | null) {
    return this.program.methods.closeSession()
      .accountsPartial({
        session: darkSessionAddress(this.owner), owner: this.owner, caller: this.owner,
        sessionKey: key?.publicKey ?? null, systemProgram: key ? SystemProgram.programId : null,
      })
      .signers(key ? [key] : []).rpc()
  }

  /** The order encrypted to the MXE with the owner's viewing key, and a fresh computation offset. */
  private async encrypt(secret: Uint8Array, order: DarkOrder, nonce: Uint8Array = random(16)) {
    const { RescueCipher, x25519 } = await loadArcium()
    const cipher = new RescueCipher(x25519.getSharedSecret(secret, await mxeKey(this.provider)))
    const ciphertexts = cipher.encrypt(
      [BigInt(order.kind), BigInt(order.market), order.isLong ? 1n : 0n, order.lots, order.stop, order.take], nonce)
    return { offset: le(random(8)), nonce: le(nonce), ciphertexts: ciphertexts.map((c) => Array.from(c)) }
  }

  async check(index: number) {
    const offset = le(random(8))
    return this.program.methods.check(offset)
      .accountsPartial({ payer: this.owner, config: darkConfig, account: darkAccountAddress(this.owner, index), ...queueAccounts(offset, 'dark_check_v2') })
      .remainingAccounts(this.remaining()).rpc()
  }

  /** Payouts go only to the owner's associated dUSDC account, recreated here if it was closed. */
  async withdraw(index: number, amount: bigint) {
    const offset = le(random(8))
    return this.program.methods.withdraw(offset, new BN(amount.toString()))
      .accountsPartial({ owner: this.owner, config: darkConfig, account: darkAccountAddress(this.owner, index), destination: darkTokenAccount(this.owner), ...queueAccounts(offset, 'dark_withdraw_v2') })
      .preInstructions([createTokenAccountIx(this.owner)])
      .remainingAccounts(this.remaining()).rpc()
  }

  async claim(index: number) {
    return this.program.methods.claim()
      .accountsPartial({ config: darkConfig, account: darkAccountAddress(this.owner, index), vault: darkVault, destination: darkTokenAccount(this.owner) })
      .preInstructions([createTokenAccountIx(this.owner)])
      .rpc()
  }

  /** After the program's timeout, releases a computation that never came back (nothing is lost). Anyone may send it. */
  async clearPending(index: number) {
    return this.program.methods.clearPending()
      .accountsPartial({ config: darkConfig, account: darkAccountAddress(this.owner, index) })
      .rpc()
  }
}
