import { useSyncExternalStore } from 'react'
import list from './markets.json'
import { isDevnet } from './deployment'
import { LOTS_PER_UNIT } from './units'
export { LOTS_PER_UNIT } from './units'

/**
 * Listed venue markets and the one being traded. The choice lives in `?market=` (shareable) and
 * localStorage; the app remounts its trading subtree on a switch, so per-market state never leaks.
 */
export type Kind = 'crypto' | 'stock' | 'etf' | 'commodity' | 'fx'
export type Market = {
  /** On-chain symbol, the market PDA seed (≤ 8 bytes). */
  symbol: string
  /** Base asset as shown, e.g. BTC. */
  ticker: string
  name: string
  kind: Kind
  halfSpreadBps: number
  /** Decimals shown for prices and sizes. Sizes are always in steps of 10^-sizeDecimals (min 0.001). */
  priceDecimals: number
  sizeDecimals: number
  defaultSize: string
  /** Phoenix perps market whose mark the devnet relayer posts. */
  phoenix: string
  /** Display name, e.g. BTC-PERP. */
  label: string
}

export const MARKETS: Market[] = (list.markets as (Omit<Market, 'label' | 'kind'> & { kind: string })[])
  .map((m) => ({ ...m, kind: m.kind as Kind, label: `${m.ticker}-PERP` }))
// Mainnet has its own market list (Phoenix); until then only the default market is offered there.
const OFFERED = isDevnet ? MARKETS : MARKETS.slice(0, 1)
export const DEFAULT_MARKET = OFFERED[0]
export const KIND_LABEL: Record<Kind, string> = { crypto: 'Crypto', stock: 'Stocks', etf: 'ETFs', commodity: 'Commodities', fx: 'FX' }
/** Market hours shown for markets whose price feed pauses. */
export const SESSION_NOTE: Partial<Record<Kind, string>> = {
  stock: 'US equity hours + extended sessions (weekdays)',
  etf: 'US equity hours + extended sessions (weekdays)',
  commodity: 'Weekdays, nearly 24h · short daily break',
  fx: 'Weekdays, 24h',
}
/** Where the devnet mark comes from, for tooltips. */
export const feedSource = (m = market()) => `The ${m.phoenix} mark from Phoenix perps, posted on-chain by the devnet price relayer.`

const STORAGE_KEY = 'shroud:market'
const find = (symbol: string | null | undefined) => OFFERED.find((m) => m.symbol === symbol || m.label === symbol || m.ticker === symbol)

function initial(): Market {
  const fromUrl = new URLSearchParams(window.location.search).get('market')
  let stored: string | null = null
  try { stored = localStorage.getItem(STORAGE_KEY) } catch { /* private mode */ }
  return find(fromUrl) ?? find(stored) ?? DEFAULT_MARKET
}

let current: Market | undefined
const listeners = new Set<() => void>()

/** The market being traded. Safe to call anywhere: the trading subtree remounts when it changes. */
export const market = () => current ??= initial()

export function selectMarket(symbol: string) {
  const next = find(symbol)
  if (!next || next === market()) return
  current = next
  try { localStorage.setItem(STORAGE_KEY, next.symbol) } catch { /* private mode */ }
  const url = new URL(window.location.href)
  if (next === DEFAULT_MARKET) {
    url.searchParams.delete('market')
    if (!url.search && !url.hash) url.hash = '#trade'
  } else url.searchParams.set('market', next.ticker)
  window.history.replaceState(window.history.state, '', url)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useMarket(): Market {
  return useSyncExternalStore(subscribe, market)
}
export const offeredMarkets = () => OFFERED

/** Size in base units from lots, at the market's precision. */
export const fmtSize = (lots: number, m = market()) =>
  (lots / LOTS_PER_UNIT).toLocaleString('en-US', { maximumFractionDigits: Math.max(m.sizeDecimals, 3) })
/** Size with its unit, e.g. "0.250 BTC". */
export const fmtSizeUnit = (lots: number, m = market()) => `${fmtSize(lots, m)} ${m.ticker}`
/** A price in micro-USD at the market's precision, e.g. "$97,215" or "$1.17342". */
export const fmtPrice = (micro: number | bigint, m = market()) => '$' + (Number(micro) / 1e6)
  .toLocaleString('en-US', { minimumFractionDigits: m.priceDecimals, maximumFractionDigits: m.priceDecimals })
