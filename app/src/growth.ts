/** Devnet growth loops: seasons, points, referrals and trader profiles. Points have no value. */
import { useEffect, useState } from 'react'
import { API_BASE, deploymentConfigured, isDevnet } from './deployment'

export type SeasonRow = { wallet: string; volume: number; pnl: number; trades: number; points: number }
export type Season = {
  week: string; start: number; end: number; current: boolean; traderCount?: number; totalVolume?: number
  volume: SeasonRow[]; pnl: SeasonRow[]; winners: { volume: SeasonRow[]; pnl: SeasonRow[] } | null
}
export type PastSeason = { week: string; start: number; winners: { volume: SeasonRow[]; pnl: SeasonRow[] } | null }
export type Points = { wallet: string; points: number; breakdown: { volume: number; privateStops: number; referrals: number; total: number }; rank: number | null; code: string }
export type Referrals = { code: string; referees: number; tradedReferees: number; refereeVolume: number }
export type Referrer = Referrals & { wallet: string; points: number }

/** Fetches a JSON endpoint and refreshes it; null while loading or when the API is unavailable. */
export function useApi<T>(path: string | null, everyMs = 30_000) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: boolean }>({ path, data: null, error: false })
  useEffect(() => {
    if (!path || !deploymentConfigured) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        const response = await fetch(`${API_BASE}${path}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
        if (!response.ok) throw new Error(String(response.status))
        const data = await response.json() as T
        if (!controller.signal.aborted) setState({ path, data, error: false })
      } catch {
        if (!controller.signal.aborted) setState((previous) => ({ path, data: previous.path === path ? previous.data : null, error: true }))
      }
      if (controller.signal.aborted) return
      timer = setTimeout(tick, document.hidden ? everyMs * 4 : everyMs)
    }
    void tick()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, everyMs])
  return state.path === path ? state : { path, data: null, error: false }
}

export const useSeason = (week: string) => useApi<Season>(isDevnet ? `/season?week=${encodeURIComponent(week)}` : null, 30_000)
export const useSeasons = () => useApi<{ seasons: PastSeason[] }>(isDevnet ? '/seasons' : null, 300_000)
export const usePoints = (wallet: string | undefined) => useApi<Points>(isDevnet && wallet ? `/points?wallet=${wallet}` : null, 60_000)
export const usePointsTable = (enabled: boolean) => useApi<{ points: [string, number][] }>(isDevnet && enabled ? '/points' : null, 60_000)
export const useReferrals = (wallet: string | undefined) => useApi<Referrals>(isDevnet && wallet ? `/referrals?wallet=${wallet}` : null, 60_000)
export const useReferrers = (enabled: boolean) => useApi<{ referrers: Referrer[] }>(isDevnet && enabled ? '/referrers' : null, 60_000)

export const traderHref = (wallet: string) => `#trader/${wallet}`
export const referralCode = (wallet: string) => wallet.slice(0, 8)
export const referralLink = (wallet: string, page = traderHref(wallet)) => `${window.location.origin}/?ref=${referralCode(wallet)}${page}`
/** Link printed on share cards: the sharer's profile with their referral code, or the site. */
export const shareLink = (wallet: string | undefined) => wallet ? referralLink(wallet) : window.location.origin

/** `#trader/<wallet>` → the wallet, or null. */
export function traderRoute(hash: string) {
  if (!isDevnet) return null
  const match = /^#trader\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(hash)
  return match ? match[1] : null
}

const REF_KEY = 'shroud.ref.v1'
const REF_SENT = 'shroud.ref.sent.v1.'
const REF_TTL = 30 * 86_400_000

/** Keeps a `?ref=` code from the landing URL for 30 days, then drops it from the address bar. */
export function captureReferral(location: Location = window.location, now = Date.now()) {
  if (!isDevnet) return
  const url = new URL(location.href)
  const code = url.searchParams.get('ref')
  if (!code) return
  if (/^[1-9A-HJ-NP-Za-km-z]{8}$/.test(code)) {
    try { localStorage.setItem(REF_KEY, JSON.stringify({ code, at: now })) } catch { /* Storage disabled. */ }
  }
  url.searchParams.delete('ref')
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
}

export function storedReferral(now = Date.now()) {
  try {
    const value = JSON.parse(localStorage.getItem(REF_KEY) ?? 'null') as { code?: unknown; at?: unknown } | null
    if (!value || typeof value.code !== 'string' || typeof value.at !== 'number') return null
    if (now - value.at > REF_TTL) { localStorage.removeItem(REF_KEY); return null }
    return value.code
  } catch { return null }
}

/** On a wallet's first connect in this browser, report the stored referral code once. */
export function submitReferral(wallet: string) {
  if (!isDevnet) return
  const code = storedReferral()
  if (!code || code === referralCode(wallet)) return
  try { if (localStorage.getItem(REF_SENT + wallet)) return } catch { return }
  // Mark it sent once the service answers (stored or refused), so a network failure retries on the next connect.
  void fetch('/api/referral', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, ref: code }) })
    .then(async (response) => {
      if (!response.ok) return
      const reply = await response.json() as { stored?: boolean; reason?: string | null }
      // An unknown code may only mean the referrer's account is not indexed yet: try again on a later connect.
      if (reply.stored || (reply.reason && reply.reason !== 'unknown_code')) localStorage.setItem(REF_SENT + wallet, '1')
    })
    .catch(() => undefined)
}

/** "3d 4h", "5h 12m" or "12m" until `end`. */
export function countdown(end: number, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((end - now) / 60_000))
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60)
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`
}
