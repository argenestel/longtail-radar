import { useSyncExternalStore } from 'react'
import { darkConfigured } from './dark'

/**
 * How the terminal trades: `hidden` (Shroud Dark: the whole position is encrypted), the default, or `standard` (the
 * public venue, with optional private stops). An explicit choice is kept in localStorage so it survives reloads and
 * market switches; with none stored, a visitor starts in hidden mode.
 */
export type TradeMode = 'standard' | 'hidden'

const KEY = 'shroud:trade-mode'
const listeners = new Set<() => void>()

function read(): TradeMode {
  if (!darkConfigured) return 'standard'
  try { return localStorage.getItem(KEY) === 'standard' ? 'standard' : 'hidden' } catch { return 'hidden' }
}

let current: TradeMode | undefined
export const tradeMode = () => current ??= read()

export function setTradeMode(next: TradeMode) {
  if (!darkConfigured && next === 'hidden') return
  current = next
  try { localStorage.setItem(KEY, next) } catch { /* private mode: keep it for this tab */ }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const useTradeMode = () => useSyncExternalStore(subscribe, tradeMode)

/**
 * Hidden-mode ticket state shared across remounts (the terminal remounts per market): the order side, and an account
 * the Hidden tab asked the ticket to use. Memory only: neither is written to storage, URLs or analytics.
 */
type HiddenTicketState = { side: 0 | 1; account: number | null }
let hiddenTicket: HiddenTicketState = { side: 0, account: null }
const hiddenListeners = new Set<() => void>()
function setHiddenTicket(next: Partial<HiddenTicketState>) {
  hiddenTicket = { ...hiddenTicket, ...next }
  for (const listener of hiddenListeners) listener()
}
export const setHiddenSide = (side: 0 | 1) => setHiddenTicket({ side })
/** Opens hidden account `account` in the ticket (null: let the ticket pick). */
export const requestHiddenAccount = (account: number | null) => setHiddenTicket({ account })
const subscribeHidden = (listener: () => void) => { hiddenListeners.add(listener); return () => { hiddenListeners.delete(listener) } }
export const useHiddenTicket = () => useSyncExternalStore(subscribeHidden, () => hiddenTicket)

// The hidden ticket's size unit, kept across market and account switches (the order form remounts on those).
let sizeUnit: 'base' | 'usd' = 'base'
export const hiddenSizeUnit = () => sizeUnit
export function setHiddenSizeUnit(next: 'base' | 'usd') { sizeUnit = next }
