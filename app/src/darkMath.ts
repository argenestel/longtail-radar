/**
 * Shroud Dark position math, mirroring the circuits (onchain/shroud_dark/encrypted-ixs): prices are micro-USD, sizes
 * are lots of 0.001 unit, margin is 10% initial and 5% maintenance at the mark. Used only to display the owner's own
 * decrypted position; the circuits decide everything.
 */
export const LOTS = 1000n
export const BPS = 10_000n
export const IM_BPS = 1_000n
export const MM_BPS = 500n
export const NO_MARKET = 255
export const MAX_NOTIONAL = 1_000_000_000_000n

export const STATUS = [
  'nothing', 'filled', 'reject_margin', 'reject_market', 'liquidated', 'stop_filled', 'take_filled',
  'triggers_set', 'withdrawn', 'reject_withdraw', 'reject_size', 'reject_order',
] as const
export type Status = (typeof STATUS)[number]

export type DarkView = {
  collateral: bigint; market: number; isLong: boolean; lots: bigint; entry: bigint; stop: bigint; take: bigint
  status: Status; event: Status; fill: bigint
}

/** What the owner's last request did, and anything the settlement before it did (stop, take-profit, liquidation). */
export const STATUS_TEXT: Record<Status, string> = {
  nothing: '',
  filled: 'Order filled',
  reject_margin: 'Rejected: not enough margin (10% of notional)',
  reject_market: 'Rejected: the market is closed (stale mark), or this account holds a position in another market',
  liquidated: 'Liquidated below 5% maintenance margin',
  stop_filled: 'Stop-loss filled',
  take_filled: 'Take-profit filled',
  triggers_set: 'Stop and take-profit updated',
  withdrawn: 'Withdrawal approved',
  reject_withdraw: 'Withdrawal rejected: more than the free collateral, or the position’s market is closed',
  reject_size: 'Rejected: over the $1M notional cap',
  reject_order: 'Rejected: invalid order (zero size, or no position to set triggers on)',
}
export const isRejection = (status: Status) => status.startsWith('reject_')

/** The fill price for a buy or a sell: the mark plus or minus the half-spread. */
export const quote = (mark: bigint, halfSpreadBps: bigint, buy: boolean) =>
  mark * (buy ? BPS + halfSpreadBps : BPS - halfSpreadBps) / BPS

export const notional = (lots: bigint, price: bigint) => lots * price / LOTS

/** Signed unrealized PnL at `price`. */
export function pnl(view: Pick<DarkView, 'lots' | 'entry' | 'isLong'>, price: bigint) {
  const move = (price - view.entry) * view.lots / LOTS
  return view.isLong ? move : -move
}

export const equity = (view: DarkView, price: bigint) => view.collateral + pnl(view, price)

/** The mark at which equity falls to maintenance margin (5% of notional at that mark), or null without a position. */
export function liquidationPrice(view: DarkView): bigint | null {
  if (view.lots === 0n || view.market === NO_MARKET) return null
  const c = view.collateral * LOTS
  const basis = view.lots * view.entry
  // Long: c + L(p - e) = 0.05 L p  ->  p = (L e - c) / (0.95 L).  Short: c + L(e - p) = 0.05 L p  ->  p = (c + L e) / (1.05 L).
  const price = view.isLong
    ? (basis - c) * BPS / (view.lots * (BPS - MM_BPS))
    : (c + basis) * BPS / (view.lots * (BPS + MM_BPS))
  return price > 0n ? price : 0n
}

/** Initial margin a position of `lots` needs at `price`. */
export const initialMargin = (lots: bigint, price: bigint) => notional(lots, price) * IM_BPS / BPS

/**
 * Collateral a new position needs, as the circuit checks it: 10% of notional at the mark plus the spread paid on entry
 * (the position is valued at the mark, so a fill at mark ± half-spread starts that much down).
 */
export function openingMargin(lots: bigint, mark: bigint, halfSpreadBps: bigint) {
  const spreadCost = lots * (mark * halfSpreadBps / BPS) / LOTS
  return initialMargin(lots, mark) + spreadCost
}

/**
 * The account after a trade of `lots` at `fill`, as the circuit's `apply` computes it. `collateral` includes deposits the
 * computation credits first; `here` is the position in this market (null when flat). The same side adds at a weighted
 * entry; the other side reduces, closes or flips, realizing PnL at `fill` (spread included) on the closed part, and a
 * loss past the collateral leaves 0. A close returns a flat account (0 lots, NO_MARKET).
 */
export function projectTrade(collateral: bigint, here: Pick<DarkView, 'isLong' | 'lots' | 'entry'> | null, market: number, buy: boolean, lots: bigint, fill: bigint): DarkView {
  const base = { stop: 0n, take: 0n, status: 'nothing', event: 'nothing', fill: 0n } as const
  const held = here?.lots ?? 0n
  if (!here || held === 0n || here.isLong === buy) {
    const total = held + lots
    return { ...base, collateral, market, isLong: buy, lots: total, entry: total ? (held * (here?.entry ?? 0n) + lots * fill) / total : 0n }
  }
  const closed = lots < held ? lots : held
  const realized = collateral + pnl({ lots: closed, entry: here.entry, isLong: here.isLong }, fill)
  const after = realized > 0n ? realized : 0n
  if (held > closed) return { ...base, collateral: after, market, isLong: here.isLong, lots: held - closed, entry: here.entry }
  if (lots > closed) return { ...base, collateral: after, market, isLong: buy, lots: lots - closed, entry: fill }
  return { ...base, collateral: after, market: NO_MARKET, isLong: false, lots: 0n, entry: 0n }
}

/**
 * Collateral missing for the circuit's margin check on the account after a trade (equity at the mark at least 10% of
 * the notional at the mark), rounded up; 0n when it passes. The circuit skips the check for a pure reduction.
 */
export function marginShortfall(after: DarkView, mark: bigint) {
  if (after.lots === 0n) return 0n
  const required = notional(after.lots, mark) * IM_BPS
  const value = equity(after, mark) * BPS
  return value >= required ? 0n : (required - value + BPS - 1n) / BPS
}

/** Collateral free to withdraw at `mark`: min(collateral, equity - initial margin), as the circuit computes it. */
export function withdrawable(view: DarkView, mark: bigint | null) {
  if (view.lots === 0n || view.market === NO_MARKET) return view.collateral
  if (mark === null) return 0n
  const free = equity(view, mark) - initialMargin(view.lots, mark)
  return free <= 0n ? 0n : free < view.collateral ? free : view.collateral
}

/** Effective leverage at `mark`, or null without a position or equity. */
export function leverage(view: DarkView, mark: bigint) {
  const eq = equity(view, mark)
  if (view.lots === 0n || eq <= 0n) return null
  return Number(notional(view.lots, mark)) / Number(eq)
}

/** Parses a decimal string to an integer scaled by 10^decimals, or null. */
export function parseScaled(text: string, decimals: number): bigint | null {
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text.trim())
  if (!match || (!match[1] && !match[2])) return null
  const frac = (match[2] ?? '').padEnd(decimals, '0')
  if (frac.length > decimals && /[1-9]/.test(frac.slice(decimals))) return null
  return BigInt(match[1] || '0') * 10n ** BigInt(decimals) + BigInt(frac.slice(0, decimals) || '0')
}
