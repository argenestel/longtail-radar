import { BN, BorshInstructionCoder, EventParser, Program, type AnchorProvider } from '@anchor-lang/core'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import idl from './idl/paper_perps.json'
import type { PaperPerps } from './idl/paper_perps'
import { MICRO, PAPER_PERPS_ID } from './config'
import { DEFAULT_MARKET, MARKETS, market as currentMarket } from './markets'
import { quote } from './orderMath'

/**
 * Client for the Shroud devnet venue (on-chain name paper_perps). Its interface mirrors Phoenix
 * perps: DelegateTrader, PlaceMarketOrder with the ReduceOnly flag, an oracle-fed mark.
 */
export type MarketState = {
  address: PublicKey; mark: number; markSlot: number; markPublishTs: number; maxStalenessSlots: number
  halfSpreadBps: number; maintenanceBps: number; admin: PublicKey; oracle: PublicKey
  mint: PublicKey; vault: PublicKey; totalCollateral: number; insurance: number; badDebt: number
}
export type TraderState = {
  address: PublicKey; market: PublicKey; authority: PublicKey; positionAuthority: PublicKey; collateral: number; baseLots: number
  positionEpoch: bigint
  entry: number; realizedPnl: number; sequence: number; volume: number; trades: number; liquidations: number; createdSlot: number
}
export type SessionState = { address: PublicKey; key: PublicKey; expiresSlot: number; nextOrderSlot: number; maxLotsPerOrder: number }
export type NativeStopState = { address: PublicKey; trader: PublicKey; trigger: number; kind: number; slippageBps: number; active: boolean }

/** Phoenix `OrderFlags::ReduceOnly`. */
export const REDUCE_ONLY = 128
export const FAUCET_AMOUNT = 10_000 // dUSDC per claim (on-chain cap)

const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const enc = new TextEncoder()
export const symbolBytes = (s: string) => { const b = new Uint8Array(8); b.set(enc.encode(s).slice(0, 8)); return b }

export const marketPda = (symbol = currentMarket().symbol) => PublicKey.findProgramAddressSync([enc.encode('market'), enc.encode('v2'), symbolBytes(symbol)], PAPER_PERPS_ID)[0]
export const traderPda = (authority: PublicKey, index = 0, market = marketPda()) =>
  PublicKey.findProgramAddressSync([enc.encode('trader'), market.toBytes(), authority.toBytes(), Uint8Array.of(index)], PAPER_PERPS_ID)[0]
export const sessionPda = (trader: PublicKey) => PublicKey.findProgramAddressSync([enc.encode('session'), trader.toBytes()], PAPER_PERPS_ID)[0]
export const nativeStopPda = (trader: PublicKey) => PublicKey.findProgramAddressSync([enc.encode('stop'), trader.toBytes()], PAPER_PERPS_ID)[0]
export const mintPda = (market = marketPda()) => PublicKey.findProgramAddressSync([enc.encode('mint'), market.toBytes()], PAPER_PERPS_ID)[0]
export const vaultPda = (market = marketPda()) => PublicKey.findProgramAddressSync([enc.encode('vault'), market.toBytes()], PAPER_PERPS_ID)[0]
export const ataOf = (owner: PublicKey, mint = mintPda()) =>
  PublicKey.findProgramAddressSync([owner.toBytes(), TOKEN_PROGRAM.toBytes(), mint.toBytes()], ATA_PROGRAM)[0]

const n = (x: BN | number) => (typeof x === 'number' ? x : Number(x.toString()))
const microBN = (usdc: number) => new BN(Math.round(usdc * MICRO))

export class Venue {
  program: Program<PaperPerps>
  provider: AnchorProvider
  readonly market: PublicKey
  constructor(provider: AnchorProvider, market = marketPda()) {
    this.provider = provider
    this.market = market
    this.program = new Program<PaperPerps>({ ...idl, address: PAPER_PERPS_ID.toBase58() } as PaperPerps, provider)
  }
  get me() { return this.provider.wallet.publicKey }
  get trader() { return traderPda(this.me, 0, this.market) }
  get mint() { return mintPda(this.market) }
  get vault() { return vaultPda(this.market) }
  get ata() { return ataOf(this.me, this.mint) }

  async fetchMarket(): Promise<MarketState | null> {
    const m = await this.program.account.market.fetchNullable(this.market)
    return m ? this.toMarket(m) : null
  }
  async fetchTrader(addr = this.trader): Promise<TraderState | null> {
    const t = await this.program.account.trader.fetchNullable(addr)
    return t ? toTrader(addr, t) : null
  }
  /** Read the actual fill, not the pre-submit estimate. Confirmed history can lag briefly. */
  async confirmedFill(signature: string) {
    for (const wait of [0, 350, 650]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
      const tx = await this.provider.connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
      const logs = tx?.meta?.logMessages
      if (!logs) continue
      const parser = new EventParser(this.program.programId, this.program.coder)
      for (const event of parser.parseLogs(logs)) {
        if (event.name.toLowerCase() !== 'fill') continue
        const fill = event.data as { trader: PublicKey; lots: BN; price: BN; realizedPnl: BN }
        if (fill.trader.equals(this.trader)) return { lots: n(fill.lots), price: n(fill.price), realizedPnl: n(fill.realizedPnl) }
      }
      return undefined
    }
  }
  /** Decode raw account data (from one batched getMultipleAccountsInfo call). */
  decodeMarket(data: Uint8Array | null | undefined) { return data ? this.toMarket(this.program.coder.accounts.decode('market', Buffer.from(data))) : null }
  decodeTrader(addr: PublicKey, data: Uint8Array | null | undefined) { return data ? toTrader(addr, this.program.coder.accounts.decode('trader', Buffer.from(data))) : null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toMarket(m: any): MarketState {
    return {
      address: this.market, mark: n(m.markPrice), markSlot: n(m.markUpdatedSlot), markPublishTs: n(m.markPublishTs), maxStalenessSlots: n(m.maxStalenessSlots),
      halfSpreadBps: m.halfSpreadBps, maintenanceBps: m.maintenanceMarginBps, admin: m.admin, oracle: m.oracleAuthority,
      mint: m.collateralMint, vault: m.vault, totalCollateral: n(m.totalCollateral), insurance: n(m.insurance), badDebt: n(m.badDebt),
    }
  }
  /** Every public stop on this market: this is what a watcher can read. */
  async fetchAllNativeStops(): Promise<NativeStopState[]> {
    const all = await this.program.account.nativeStop.all()
    const onThisMarket = await this.onThisMarket(all.map(({ account }) => account.trader))
    return all.filter(({ account }) => onThisMarket(account.trader))
      .map(({ publicKey, account: s }) => ({ address: publicKey, trader: s.trader, trigger: n(s.triggerPrice), kind: s.kind, slippageBps: s.slippageBps, active: s.active }))
  }
  /**
   * Which of these trader accounts are on this market (public stops and proofs name a trader, not a market).
   * A trader account that is gone or on an unlisted market predates multi-market support and was SOL-PERP.
   */
  async onThisMarket(traders: PublicKey[]): Promise<(trader: PublicKey) => boolean> {
    const unique = [...new Map(traders.map((t) => [t.toBase58(), t])).values()]
    const marketOf = new Map<string, string | null>()
    for (let i = 0; i < unique.length; i += 100) {
      const batch = unique.slice(i, i + 100)
      const infos = await this.provider.connection.getMultipleAccountsInfo(batch, 'confirmed')
      // Trader layout: discriminator (8), authority (32), position authority (32), market (32).
      infos.forEach((info, j) => marketOf.set(batch[j].toBase58(), info && info.data.length >= 104 ? new PublicKey(info.data.subarray(72, 104)).toBase58() : null))
    }
    const listed = new Set(MARKETS.map((m) => marketPda(m.symbol).toBase58()))
    const here = this.market.toBase58()
    const isDefault = here === marketPda(DEFAULT_MARKET.symbol).toBase58()
    return (trader) => {
      const market = marketOf.get(trader.toBase58())
      return market && listed.has(market) ? market === here : isDefault
    }
  }
  async fetchAllTraders(acrossMarkets = false): Promise<TraderState[]> {
    // The size filter skips trader accounts from before the multi-market layout: they no longer decode, and one failed
    // decode would fail the whole list.
    const size = { dataSize: this.program.account.trader.size }
    const all = await this.program.account.trader.all(acrossMarkets ? [size] : [size, { memcmp: { offset: 8 + 64, bytes: this.market.toBase58() } }])
    return all.map(({ publicKey, account }) => toTrader(publicKey, account))
  }

  /** Every market's trader account owned by `wallet` (authority is the first field after the discriminator). */
  async fetchTradersOf(wallet: PublicKey): Promise<TraderState[]> {
    const all = await this.program.account.trader.all([{ dataSize: this.program.account.trader.size }, { memcmp: { offset: 8, bytes: wallet.toBase58() } }])
    return all.map(({ publicKey, account }) => toTrader(publicKey, account))
  }

  /** Lifetime deposits if history reaches registration; otherwise a verified lower bound. */
  async recentDeposits({ address: trader, createdSlot }: TraderState) {
    const { connection } = this.provider
    const signatures = await connection.getSignaturesForAddress(trader, { limit: 24 }, 'confirmed')
    const successful = signatures.filter(({ err }) => !err).map(({ signature }) => signature)
    let complete = !!successful.length && (signatures.at(-1)?.slot ?? Infinity) <= createdSlot
    // Use small batches so an archival fallback or public RPC can serve the history.
    let deposits = 0
    const coder = new BorshInstructionCoder(this.program.rawIdl)
    for (let i = 0; i < successful.length; i += 6) {
      const transactions = await connection.getParsedTransactions(successful.slice(i, i + 6), { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
      for (const tx of transactions) {
        if (!tx || !tx.meta) { complete = false; continue }
        if (tx.meta.err) continue
        const instructions = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((group) => group.instructions)]
        for (const ix of instructions) {
          if (!ix.programId.equals(this.program.programId) || !('data' in ix) || !ix.accounts.some((key) => key.equals(trader))) continue
          const decoded = coder.decode(ix.data, 'base58')
          if (decoded?.name === 'deposit') deposits += n((decoded.data as { amount: BN }).amount)
        }
      }
    }
    return { deposits, complete }
  }

  /** Devnet faucet (10,000 dUSDC, once per 12 h per wallet) straight into trading collateral. */
  async faucetDepositIxs(usdc = FAUCET_AMOUNT) {
    return [
      await this.program.methods.faucet(microBN(usdc))
        .accountsPartial({ market: this.market, collateralMint: this.mint, ata: this.ata, wallet: this.me }).instruction(),
      await this.depositIx(usdc),
    ]
  }
  async registerIx() {
    return this.program.methods.registerTrader(0)
      .accountsPartial({ market: this.market, trader: this.trader, authority: this.me, systemProgram: SystemProgram.programId }).instruction()
  }
  private moveAccounts(state?: MarketState) {
    const mint = state?.mint ?? this.mint
    return { market: this.market, trader: this.trader, authority: this.me, collateralMint: mint, vault: state?.vault ?? this.vault, ata: ataOf(this.me, mint) }
  }
  async depositIx(usdc: number, state?: MarketState) { return this.program.methods.deposit(microBN(usdc)).accountsPartial(this.moveAccounts(state)).instruction() }
  async withdrawIx(usdc: number, state?: MarketState) { return this.program.methods.withdraw(microBN(usdc)).accountsPartial(this.moveAccounts(state)).instruction() }
  /** Idempotently create the recipient ATA if it was closed or never initialized. */
  createAtaIx(state?: MarketState) {
    const mint = state?.mint ?? this.mint
    return new TransactionInstruction({ programId: ATA_PROGRAM, data: Buffer.from([1]), keys: [
      { pubkey: this.me, isSigner: true, isWritable: true }, { pubkey: ataOf(this.me, mint), isSigner: false, isWritable: true },
      ...[this.me, mint, SystemProgram.programId, TOKEN_PROGRAM].map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })),
    ] })
  }

  /** IOC market order with a price limit `limitBps` through the mark (Phoenix PlaceMarketOrder). */
  async orderIx(side: 0 | 1, lots: number, mark: number, reduceOnly = false, limitBps = 200) {
    const limit = quote(mark, limitBps, side)
    return this.program.methods.placeMarketOrder(side, new BN(lots), new BN(limit), reduceOnly ? REDUCE_ONLY : 0)
      .accountsPartial({ market: this.market, trader: this.trader, signer: this.me }).instruction()
  }
  async placeNativeStop(trigger: number, kind: 1 | 2, slippageBps: number) {
    return this.program.methods.placeNativeStop(new BN(trigger), kind, slippageBps)
      .accountsPartial({ market: this.market, trader: this.trader, nativeStop: nativeStopPda(this.trader), signer: this.me, systemProgram: SystemProgram.programId }).rpc()
  }
  async cancelNativeStop() {
    return this.program.methods.cancelNativeStop().accountsPartial({ trader: this.trader, nativeStop: nativeStopPda(this.trader), signer: this.me }).rpc()
  }
  async crankNativeStop(trader: PublicKey) {
    return this.program.methods.crankNativeStop().accountsPartial({ market: this.market, trader, nativeStop: nativeStopPda(trader) }).rpc()
  }
  /** One-click trading: the owner opens a session that lets `key` place market orders for this trader. */
  async openSessionIx(key: PublicKey, ttlSlots: number, topUpLamports: number) {
    return this.program.methods.openSession(key, new BN(ttlSlots), new BN(0), new BN(topUpLamports), new BN(0))
      .accountsPartial({ trader: this.trader, authority: this.me, session: sessionPda(this.trader), sessionKey: key, systemProgram: SystemProgram.programId }).instruction()
  }
  async closeSessionIx() {
    return this.program.methods.closeSession()
      .accountsPartial({ trader: this.trader, session: sessionPda(this.trader), authority: this.me, caller: this.me }).instruction()
  }
  /** The same IOC order as `orderIx`, signed by the session key instead of the wallet. */
  async sessionOrderIx(key: PublicKey, side: 0 | 1, lots: number, mark: number, reduceOnly = false, limitBps = 200) {
    return this.program.methods.placeMarketOrderSession(side, new BN(lots), new BN(quote(mark, limitBps, side)), reduceOnly ? REDUCE_ONLY : 0)
      .accountsPartial({ market: this.market, trader: this.trader, session: sessionPda(this.trader), signer: key }).instruction()
  }
  async fetchSession(): Promise<SessionState | null> {
    const address = sessionPda(this.trader)
    const s = await this.program.account.session.fetchNullable(address)
    return s ? { address, key: s.key, expiresSlot: n(s.expiresSlot), nextOrderSlot: n(s.nextOrderSlot), maxLotsPerOrder: n(s.maxLotsPerOrder) } : null
  }
  async delegateIx(to: PublicKey) {
    return this.program.methods.delegateTrader().accountsPartial({ authority: this.me, trader: this.trader, newPositionAuthority: to }).instruction()
  }
  async revoke() {
    return this.program.methods.delegateTrader().accountsPartial({ authority: this.me, trader: this.trader, newPositionAuthority: this.me }).rpc()
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toTrader(address: PublicKey, t: any): TraderState {
  return {
    address, market: t.market, authority: t.authority, positionAuthority: t.positionAuthority, collateral: n(t.collateral), baseLots: n(t.baseLots),
    positionEpoch: BigInt(t.positionEpoch.toString()),
    entry: n(t.entryPrice), realizedPnl: n(t.realizedPnl), sequence: n(t.sequence), volume: n(t.volumeQuote), trades: t.tradeCount,
    liquidations: t.liquidations, createdSlot: n(t.createdSlot),
  }
}

/** Unrealized PnL in micro-USD at `mark`. */
export const unrealized = (t: TraderState, mark: number) => (t.baseLots * (mark - t.entry)) / 1000

/** Liquidation estimate for display: equity = maintenance margin. */
export function liqPrice(t: Pick<TraderState, 'collateral' | 'baseLots' | 'entry'>, maintenanceBps: number): number | null {
  if (t.baseLots === 0) return null
  const q = t.baseLots / 1000 // base units
  const col = t.collateral / 1e6
  const entry = t.entry / 1e6
  const mm = maintenanceBps / 10000
  // equity(P) = col + q*(P-entry); maintenance = |q|*P*mm  ⇒ solve for P
  const p = q > 0 ? (q * entry - col) / (q - q * mm) : (q * entry - col) / (q + q * mm)
  return p > 0 ? p * 1e6 : null
}
