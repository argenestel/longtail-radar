import { dollars } from '../../format'
import { fmtPrice, MARKETS, type Market } from '../../markets'
import { PENDING_KIND } from '../../dark'
import { liquidationPrice, NO_MARKET, withdrawable, type DarkView as View } from '../../darkMath'
import type { Level } from '../../types'
import type { Dark, DarkPrice, DarkSlot } from '../../hooks/useDark'

export const FAUCET = 1_000_000_000n // 1,000 dUSDC
export const usd = (micro: bigint) => dollars(Number(micro) / 1e6)
export const signedUsd = (micro: bigint) => `${micro >= 0n ? '+' : '−'}${usd(micro < 0n ? -micro : micro)}`
/** Exact decimal text of a micro amount (no rounding, so Max never exceeds what is available). */
export const exact = (micro: bigint) => {
  const digits = micro.toString().padStart(7, '0')
  return `${digits.slice(0, -6)}.${digits.slice(-6)}`.replace(/\.?0+$/, '')
}
export const units = (lots: bigint) => (Number(lots) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })
/** A price without a known market (after a stop or liquidation the view no longer names one). */
export const anyPrice = (micro: bigint) => '$' + (Number(micro) / 1e6).toLocaleString('en-US', { maximumSignificantDigits: 7 })
export const tokens = (micro: bigint | null) => micro === null ? '—'
  : (Number(micro) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const priceOf = (dark: Dark, market: number): DarkPrice | null => dark.prices?.[market] ?? null
// Branded so the false branch keeps View (a flat account still has collateral).
export const hasPosition = (view: View | null): view is View & { readonly open: unique symbol } => !!view && view.lots > 0n && view.market !== NO_MARKET

/** The dark venue's index for a terminal market (the config lists the first markets in markets.json order), or -1. */
export function darkIndex(dark: Dark, m: Market) {
  const index = MARKETS.findIndex((item) => item.symbol === m.symbol)
  return index >= 0 && index < (dark.markets?.length ?? 8) ? index : -1
}

/** Collateral this account can put to work now: free collateral plus deposits the next computation credits. */
export function freeCollateral(slot: DarkSlot, dark: Dark) {
  const uncredited = slot.state ? BigInt(slot.state.uncredited.toString()) : 0n
  const view = slot.view
  if (!view) return uncredited
  const price = hasPosition(view) ? priceOf(dark, view.market) : null
  return withdrawable(view, price?.open ? price.mark : null) + uncredited
}

export function slotLabel(slot: DarkSlot) {
  if (!slot.state) return 'Not opened'
  if (slot.state.pending) return `${PENDING_KIND[slot.state.pending]} computing…`
  if (slot.foreignKey) return 'Other viewing key'
  if (slot.unreadable) return 'Decrypting…'
  if (!slot.view) return slot.state.uncredited.gtn(0) ? `Funded ${usd(BigInt(slot.state.uncredited.toString()))}` : 'Empty'
  if (hasPosition(slot.view)) return `${MARKETS[slot.view.market]?.label ?? '?'} ${slot.view.isLong ? 'long' : 'short'} ${units(slot.view.lots)}`
  return `Flat · ${usd(slot.view.collateral + BigInt(slot.state.uncredited.toString()))}`
}

/** Why a stop or take-profit level is on the wrong side of the mark for this side, or ''. */
export function triggerProblem(isLong: boolean, mark: bigint | null, stop: bigint, take: bigint, m: Market) {
  if (!mark) return ''
  if (stop && (isLong ? stop >= mark : stop <= mark)) return `A ${isLong ? 'long' : 'short'}’s stop-loss must be ${isLong ? 'below' : 'above'} the mark (${fmtPrice(mark, m)}).`
  if (take && (isLong ? take <= mark : take >= mark)) return `A ${isLong ? 'long' : 'short'}’s take-profit must be ${isLong ? 'above' : 'below'} the mark (${fmtPrice(mark, m)}).`
  return ''
}

/** Count of hidden positions, for tab badges. */
export const hiddenCount = (dark: Dark) => dark.slots?.filter((slot) => hasPosition(slot.view)).length ?? 0

/** SOL a hidden computation needs: the Arcium fee and the computation account's rent, with margin for the fee. */
export const DARK_SOL_MIN = 0.004

/** Chart lines for the wallet's own hidden positions in market `m`, decrypted in this browser and drawn only here. */
export function hiddenLevels(dark: Dark, m: Market): Level[] {
  const index = darkIndex(dark, m)
  const levels: Level[] = []
  for (const slot of dark.slots ?? []) {
    const view = slot.view
    if (!hasPosition(view) || view.market !== index) continue
    levels.push({ price: Number(view.entry), label: 'Hidden entry', kind: 'entry' })
    const liq = liquidationPrice(view)
    if (liq) levels.push({ price: Number(liq), label: 'Hidden liq.', kind: 'liq' })
    if (view.stop) levels.push({ price: Number(view.stop), label: 'Hidden SL', kind: 'private' })
    if (view.take) levels.push({ price: Number(view.take), label: 'Hidden TP', kind: 'private' })
  }
  return levels
}
