/** Alerts kept in this browser: price levels per market and position alerts. They only run while a Shroud tab is open. */
import { useSyncExternalStore } from 'react'

export type PriceAlert = { id: string; symbol: string; dir: 'above' | 'below'; price: number; at: number }
export type AlertSettings = { position: boolean; prices: PriceAlert[] }

const KEY = 'shroud.alerts.v1'
const listeners = new Set<() => void>()
let cache: AlertSettings | null = null

function read(): AlertSettings {
  if (cache) return cache
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<AlertSettings> | null
    cache = { position: value?.position === true, prices: Array.isArray(value?.prices) ? value.prices.filter(valid) : [] }
  } catch { cache = { position: false, prices: [] } }
  return cache
}
const valid = (alert: unknown): alert is PriceAlert => {
  const a = alert as PriceAlert
  return !!a && typeof a.id === 'string' && typeof a.symbol === 'string' && (a.dir === 'above' || a.dir === 'below') && Number.isFinite(a.price) && a.price > 0
}
function write(next: AlertSettings) {
  cache = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* Storage disabled: keep for this page. */ }
  listeners.forEach((listener) => listener())
}
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => { if (event.key === KEY) { cache = null; listeners.forEach((l) => l()) } })

export function useAlertSettings() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener) }, read)
}
export const alertSettings = read

export function addPriceAlert(symbol: string, dir: PriceAlert['dir'], price: number) {
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${symbol}:${Date.now()}:${Math.random()}`
  const alert = { id, symbol, dir, price, at: Date.now() }
  write({ ...read(), prices: [...read().prices, alert] })
  return alert
}
export const removePriceAlert = (id: string) => write({ ...read(), prices: read().prices.filter((alert) => alert.id !== id) })
export const setPositionAlerts = (position: boolean) => write({ ...read(), position })

/** Price alerts that the mark has crossed. The direction is fixed when the alert is set. */
export function triggered(prices: readonly PriceAlert[], marks: ReadonlyMap<string, number>) {
  return prices.filter((alert) => {
    const mark = marks.get(alert.symbol)
    if (!mark) return false
    return alert.dir === 'above' ? mark >= alert.price : mark <= alert.price
  })
}

/** Fraction of the mark between the mark and the liquidation price. */
export const liquidationDistance = (mark: number, liquidation: number) => Math.abs(mark - liquidation) / mark

export type Permission = NotificationPermission | 'unsupported'
export const permission = (): Permission => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission

/** Asks for notification permission (only from a user action that enables an alert). */
export async function requestPermission(): Promise<Permission> {
  if (typeof Notification === 'undefined') return 'unsupported'
  if (Notification.permission !== 'default') return Notification.permission
  try { return await Notification.requestPermission() } catch { return Notification.permission }
}

/** A system notification when allowed and the tab is in the background; returns whether one was shown. */
export function systemNotify(title: string, body: string, tag: string) {
  if (permission() !== 'granted' || !document.hidden) return false
  try {
    const notification = new Notification(title, { body, tag, icon: '/favicon.svg' })
    notification.onclick = () => { window.focus(); notification.close() }
    return true
  } catch { return false }
}
