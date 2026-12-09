import { useSyncExternalStore } from 'react'
import { isDevnet } from './deployment'

type Pending = { wallet: string; market: string; sig: string; text: string; expiresAt: number }
const PENDING_FILL_TTL_MS = 10 * 60_000
const storageKey = `shroud.pending-fills.${isDevnet ? 'devnet' : 'mainnet'}`
function readPending(): Pending[] {
  try {
    const rows = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]') as Pending[]
    const now = Date.now()
    return Array.isArray(rows) ? rows.filter((row) => row && Number.isFinite(row.expiresAt) && row.expiresAt > now &&
      [row.wallet, row.market, row.sig, row.text].every((value) => typeof value === 'string')) : []
  } catch { return [] }
}
let pending = readPending()
let expiration: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
function scheduleExpiry() {
  clearTimeout(expiration)
  if (!pending.length) return
  const nextExpiry = pending.reduce((earliest, row) => Math.min(earliest, row.expiresAt), Infinity)
  expiration = setTimeout(() => {
    const now = Date.now()
    update(pending.filter((row) => row.expiresAt > now))
  }, Math.max(0, nextExpiry - Date.now()))
}

function update(next: Pending[]) {
  pending = next
  try { sessionStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Keep pending fills in memory. */ }
  scheduleExpiry()
  for (const listener of listeners) listener()
}
scheduleExpiry()

function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => pending

export function addPendingFill(wallet: string, market: string, sig: string, text: string) {
  const now = Date.now()
  const active = pending.filter((row) => row.expiresAt > now)
  if (active.some((row) => row.wallet === wallet && row.sig === sig)) return
  update([{ wallet, market, sig, text, expiresAt: now + PENDING_FILL_TTL_MS }, ...active])
}

export function matchPendingFills(wallet: string, signatures: Set<string>) {
  const next = pending.filter((row) => row.wallet !== wallet || !signatures.has(row.sig))
  if (next.length !== pending.length) update(next)
}

export function usePendingFills() { return useSyncExternalStore(subscribe, snapshot) }
