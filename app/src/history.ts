import { EventParser } from '@anchor-lang/core'
import { CLUSTER, isDevnet, PAPER_PERPS_ID } from './config'
import type { Venue } from './venue'
import type { Point } from './types'
import { DEFAULT_MARKET, market } from './markets'

const BASE_KEY = isDevnet && !import.meta.env.VITE_VENUE_PROGRAM_ID ? 'shroud.history.v4' : `shroud.history.v4.${CLUSTER}.${PAPER_PERPS_ID.toBase58()}`
/** Per market; the default market keeps its original key. */
const historyKey = () => market() === DEFAULT_MARKET ? BASE_KEY : `${BASE_KEY}.${market().symbol}`
const LIMIT = 1200

export function mergeHistory(...histories: Point[][]): Point[] {
  const points = histories.flat().filter((point) => (isDevnet || !point.ref) && Number.isFinite(point.t) && point.t > 0 && Number.isFinite(point.price) && point.price > 0)
  const unique = new Map<number, Point>()
  for (const point of points.sort((a, b) => a.t - b.t)) {
    const second = Math.floor(point.t / 1000)
    const previous = unique.get(second)
    if (point.ref && previous && !previous.ref) continue
    unique.set(second, point)
  }
  return [...unique.values()].slice(-LIMIT)
}

export function loadHistory(): Point[] {
  try { return mergeHistory(JSON.parse(localStorage.getItem(historyKey()) ?? '[]')) } catch { return [] }
}

export function saveHistory(history: Point[]): Point[] {
  try { localStorage.setItem(historyKey(), JSON.stringify(history)) } catch { /* The live chart also works without browser storage. */ }
  return history
}

export function appendHistory(history: Point[], point: Point): Point[] {
  const last = history.at(-1)
  // Keep at least one observation per minute so unchanged live marks don't look like an outage.
  if (last?.price === point.price && last.ref === point.ref && Math.floor(last.t / 60_000) === Math.floor(point.t / 60_000)) return history
  return saveHistory(mergeHistory(history, [point]))
}

// StrictMode and wallet changes share this single, bounded seed request. Never seed from the public RPC.
const seedRequests = new Map<string, Promise<Point[]>>()
export function seedHistory(venue: Venue): Promise<Point[]> {
  if (!import.meta.env.VITE_RPC_URL) return Promise.resolve([])
  const key = venue.market.toBase58()
  if (!seedRequests.has(key)) seedRequests.set(key, readMarkEvents(venue))
  return seedRequests.get(key)!
}

/**
 * The devnet relayer posts the Phoenix perps mark, so the last few hours of Phoenix one-minute mark
 * closes are a faithful backfill for the chart.
 */
const referenceRequests = new Map<string, Promise<Point[]>>()
export function seedReference(): Promise<Point[]> {
  const product = market().phoenix
  if (!isDevnet || !product) return Promise.resolve([])
  const cached = referenceRequests.get(product)
  if (cached) return cached
  const request = fetch(`https://perp-api.phoenix.trade/v1/candles/${encodeURIComponent(product)}?timeframe=1m&limit=500`, { signal: AbortSignal.timeout(6000) })
    .then((response) => response.json())
    .then((rows: { time: number; markClose: number }[]) =>
      mergeHistory(rows.map(({ time, markClose }) => ({ t: time, price: Math.round(markClose * 1e6), ref: true }))))
    .catch(() => [])
  referenceRequests.set(product, request)
  return request
}

async function readMarkEvents(venue: Venue): Promise<Point[]> {
  const connection = venue.provider.connection
  const signatures = (await connection.getSignaturesForAddress(venue.market, { limit: 100 }, 'confirmed')).reverse()
  const parser = new EventParser(venue.program.programId, venue.program.coder)
  const points: Point[] = []
  for (let index = 0; index < signatures.length; index += 3) {
    const batch = await Promise.allSettled(signatures.slice(index, index + 3).filter((signature) => !signature.err).map(async (signature) => {
      const transaction = await connection.getTransaction(signature.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
      const time = transaction?.blockTime ?? signature.blockTime
      if (!transaction?.meta?.logMessages || transaction.meta.err || !time) return []
      const events: Point[] = []
      for (const event of parser.parseLogs(transaction.meta.logMessages)) {
        if (event.name !== 'markUpdated' && event.name !== 'MarkUpdated') continue
        const data = event.data as { market?: { equals: (key: typeof venue.market) => boolean }; newMark?: { toString: () => string }; new_mark?: { toString: () => string } }
        if (!data.market?.equals(venue.market)) continue
        const price = Number((data.newMark ?? data.new_mark)?.toString())
        if (price > 0) events.push({ t: time * 1000, price })
      }
      return events
    }))
    for (const result of batch) if (result.status === 'fulfilled') points.push(...result.value)
  }
  return mergeHistory(points)
}
