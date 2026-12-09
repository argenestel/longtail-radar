import { LOTS_PER_UNIT, MICRO } from './units.ts'
import type { TraderState } from './venue'

const INITIAL_MARGIN_BPS = 1_000
const BPS_DENOMINATOR = 10_000
export const INITIAL_MARGIN = INITIAL_MARGIN_BPS / BPS_DENOMINATOR
export const quote = (mark: number, spreadBps: number, side: 0 | 1) =>
  Math.floor(mark * (10_000 + (side === 0 ? 1 : -1) * spreadBps) / 10_000)
export const notionalUsd = (lots: number, price: number) => Math.abs(lots) / LOTS_PER_UNIT * price / MICRO

export function projectOrder(trader: Pick<TraderState, 'baseLots' | 'entry' | 'collateral'>, side: 0 | 1, lots: number, fill: number, mark: number) {
  const { baseLots: pos, entry, collateral } = trader
  const direction = side === 0 ? 1 : -1
  const opposing = pos * direction < 0
  const baseLots = pos + direction * lots
  const closedLots = opposing ? Math.min(Math.abs(pos), lots) : 0
  const realized = Math.trunc(closedLots * Math.sign(pos) * (fill - entry) / LOTS_PER_UNIT)
  const nextEntry = !baseLots ? 0 : opposing ? (Math.sign(baseLots) === Math.sign(pos) ? entry : fill)
    : Math.floor((entry * Math.abs(pos) + fill * lots) / Math.abs(baseLots))
  const nextCollateral = collateral + realized
  const notional = notionalUsd(baseLots, mark)
  const equity = nextCollateral / MICRO + (mark - nextEntry) * baseLots / LOTS_PER_UNIT / MICRO
  const margin = notional * INITIAL_MARGIN
  return { baseLots, entry: nextEntry, collateral: nextCollateral, closedLots, realized, equity, margin, notional }
}

export const OPPOSITE_LEVERAGE_HINT = 'Opposite side reduces your position: use size or Close %'
export const LEVERAGE_FLOOR_HINT = 'Lower leverage by reducing your position: use size or Close %'
export const isOppositeSide = (pos: number, side: 0 | 1) => side === 0 ? pos < 0 : pos > 0
export const leverageChipReason = (target: number, current: number, pos: number, side: 0 | 1) =>
  isOppositeSide(pos, side) ? OPPOSITE_LEVERAGE_HINT : target <= current ? LEVERAGE_FLOOR_HINT : ''
export const clampLeverageTarget = (target: number, current: number) => Math.max(target, current)

/** Size toward a post-trade leverage target; the spread reduces equity with each lot traded. */
export function lotsForLeverage(target: number, equity: number, pos: number, side: 0 | 1, mark: number, fill: number) {
  const markPerLot = notionalUsd(1, mark)
  const spreadPerLot = notionalUsd(1, Math.abs(fill - mark))
  if (mark <= 0 || fill <= 0 || equity <= 0 || isOppositeSide(pos, side)) return 0
  const exposure = notionalUsd(pos, mark)
  if (target <= exposure / equity) return 0
  return Math.max(0, Math.floor((target * equity - exposure) / (markPerLot + target * spreadPerLot)))
}

/** Exact on-chain initial-margin check after an order (weighted_entry floors; has_margin rounds margin up). */
export function fitsInitialMargin(trader: Parameters<typeof projectOrder>[0], side: 0 | 1, lots: number, fill: number, mark: number) {
  if (!lots) return true
  const after = projectOrder(trader, side, lots, fill, mark)
  if (!after.baseLots) return after.collateral >= 0
  if (after.collateral < 0) return false
  const bps = BigInt(BPS_DENOMINATOR)
  const required = (BigInt(Math.abs(after.baseLots)) * BigInt(mark) * BigInt(INITIAL_MARGIN_BPS) + bps - 1n) / bps
  const equity = BigInt(after.collateral) * BigInt(LOTS_PER_UNIT) + BigInt(after.baseLots) * (BigInt(mark) - BigInt(after.entry))
  return equity >= required
}

/** The largest size ≤ `lots` that passes the exact margin check (float sizing can overshoot by a lot or two). */
export function fitToMargin(trader: Parameters<typeof projectOrder>[0], side: 0 | 1, lots: number, fill: number, mark: number) {
  let size = Math.max(0, Math.floor(lots))
  for (let step = 0; size > 0 && step < 8 && !fitsInitialMargin(trader, side, size, fill, mark); step++) size--
  return size
}

export type PositionAction = 25 | 50 | 100 | 'reverse'
export const partialCloseLots = (baseLots: number, percent: 25 | 50 | 100) =>
  baseLots ? Math.max(1, Math.round(Math.abs(baseLots) * percent / 100)) : 0

export function projectReverse(trader: Parameters<typeof projectOrder>[0], mark: number, halfSpreadBps: number) {
  const side = trader.baseLots > 0 ? 1 : 0
  const lots = Math.abs(trader.baseLots) * 2
  const projection = projectOrder(trader, side, lots, quote(mark, halfSpreadBps, side), mark)
  return { side, lots, projection, hasMargin: projection.collateral >= 0 && projection.equity + 0.000001 >= projection.margin }
}

/** Net PnL if the position exits at the spread-adjusted quote. The venue currently charges no separate fee. */
export function exitPnl(lots: number, entry: number, trigger: number, halfSpreadBps: number, feeBps = 0) {
  const fill = quote(trigger, halfSpreadBps, lots > 0 ? 1 : 0)
  return lots * (fill - entry) / LOTS_PER_UNIT / MICRO - notionalUsd(lots, fill) * feeBps / 10_000
}

/** Solve for a mark whose net exit quote breaks even, rounded to the market's tick. */
export function breakevenTrigger(entry: number, long: boolean, halfSpreadBps: number, priceDecimals: number, feeBps = 0) {
  const direction = long ? 1 : -1
  const trigger = entry / ((1 - direction * halfSpreadBps / 10_000) * (1 - direction * feeBps / 10_000))
  return Math.round(Number((trigger / MICRO).toFixed(priceDecimals)) * MICRO)
}

/** Withdrawable collateral in whole cents; an open position needs a mark. */
export function withdrawableCents(trader: Parameters<typeof projectOrder>[0], mark: number) {
  const { baseLots, collateral, entry } = trader
  const microsPerCent = BigInt(MICRO / 100)
  const funds = BigInt(collateral)
  if (!baseLots) return Number(funds / microsPerCent)
  if (!mark) return null

  // Match has_margin: these numerators are micro-USD times LOTS_PER_UNIT.
  const lotScale = BigInt(LOTS_PER_UNIT)
  const bps = BigInt(BPS_DENOMINATOR)
  const notional = BigInt(Math.abs(baseLots)) * BigInt(mark)
  const requiredMargin = (notional * BigInt(INITIAL_MARGIN_BPS) + bps - 1n) / bps
  const pnl = BigInt(baseLots) * (BigInt(mark) - BigInt(entry))
  const headroom = funds * lotScale + pnl - requiredMargin
  if (headroom <= 0n) return 0
  const available = headroom / lotScale
  return Number((available < funds ? available : funds) / microsPerCent)
}
