import { isDevnet } from './deployment'
import { browserErrorMessage, browserErrorSource } from './browserErrors'

export const ANALYTICS_NOTICE = 'Anonymous usage counts, no IPs.'
export const ANALYTICS_DETAIL = 'The analytics service uses salted wallet hashes to count unique wallets at each step.'

type Step = 'visit' | 'connect' | 'starter' | 'funded' | 'first_trade' | 'trade'
type Event = { name: Step; market?: string; wallet?: string } | { name: 'error'; props: { message: string; source: string } }
const namespace = 'shroud.analytics.'
const errorsKey = namespace + 'errors'
const walletSteps = new Set<string>()
const errors = new Set<string>()
let walletStepDay = ''
let initialized = false

function post(event: Event) {
  const url = '/api/event'
  const body = JSON.stringify(event)
  try {
    if (navigator.sendBeacon?.(url, body)) return
  } catch { /* Try keepalive if the browser rejects the beacon. */ }
  try { void fetch(url, { method: 'POST', body, keepalive: true }).catch(() => undefined) } catch { /* Best effort. */ }
}

function trackVisit() {
  try {
    if (sessionStorage.getItem(namespace + 'visit')) return
    sessionStorage.setItem(namespace + 'visit', '1')
  } catch { /* Storage disabled: count at most once per page. */ }
  post({ name: 'visit' })
}

// A connected/funded wallet is counted once per UTC day, including sessions that span midnight.
// The server dedupes wallets across tabs and sessions. Keep wallet keys only in memory here.
/** `market` is omitted in hidden mode, where the market a wallet looks at could hint at its hidden position. */
export function trackWalletStep(name: 'connect' | 'starter' | 'funded', market: string | undefined, wallet: string, day = new Date().toISOString().slice(0, 10)) {
  if (!isDevnet) return
  if (day !== walletStepDay) {
    walletStepDay = day
    walletSteps.clear()
  }
  const key = `${name}:${wallet}`
  if (walletSteps.has(key)) return
  walletSteps.add(key)
  post({ name, market, wallet })
}

function sourceAt(file: string, line: number) {
  try {
    const url = new URL(file, location.href)
    const name = url.pathname.split('/').at(-1)
    if (url.origin !== location.origin || !Number.isSafeInteger(line) || line < 1 || !name) return 'unknown:0'
    return browserErrorSource(`${name}:${line}`)
  } catch { return 'unknown:0' }
}

function reportError(message: string, source: string) {
  if (errors.size >= 5) return
  // Keep only the dedupe identifiers across reloads.
  let hash = 2166136261
  for (const char of `${source}\n${message}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  const key = (hash >>> 0).toString(36)
  if (errors.has(key)) return
  errors.add(key)
  try { sessionStorage.setItem(errorsKey, [...errors].join(',')) } catch { /* Use memory-only dedupe. */ }
  post({ name: 'error', props: { message, source } })
}

export function initAnalytics() {
  if (!isDevnet || initialized) return
  initialized = true
  trackVisit()
  try {
    for (const key of (sessionStorage.getItem(errorsKey) ?? '').split(',')) if (key) errors.add(key)
  } catch { /* Storage is optional. */ }
  window.addEventListener('error', (e) => {
    reportError(browserErrorMessage(e.message || '', e.error instanceof Error ? e.error.name : undefined), sourceAt(e.filename, e.lineno))
  })
  window.addEventListener('unhandledrejection', (e) => {
    const reason: unknown = e.reason
    const frame = reason instanceof Error ? reason.stack?.match(/(https?:\/\/[^\s()]+):(\d+):\d+\)?$/m) : undefined
    reportError(reason instanceof Error ? browserErrorMessage(reason.message, reason.name) : 'Unhandled promise rejection',
      frame ? sourceAt(frame[1], Number(frame[2])) : 'unknown:0')
  })
}

// A full wallet snapshot includes all markets. Do not count pre-existing trades as new when connecting.
const observed = new Map<string, Map<string, number>>()
export function trackFills(wallet: string, counts: Map<string, number>) {
  if (!isDevnet) return
  const last = observed.get(wallet)
  if (!last) {
    observed.set(wallet, counts)
    return
  }
  let first = [...last.values()].every((count) => count === 0)
  let remaining = 30
  for (const [market, count] of counts) {
    const delta = count - (last.get(market) ?? 0)
    if (delta <= 0) continue
    // A lagging RPC replica can temporarily return an older account snapshot.
    last.set(market, count)
    if (first) {
      post({ name: 'first_trade', market, wallet })
      first = false
    }
    const reported = Math.min(delta, remaining)
    for (let i = 0; i < reported; i++) post({ name: 'trade', market, wallet })
    remaining -= reported
  }
}
