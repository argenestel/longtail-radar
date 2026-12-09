import type { HiddenEvent, Trade } from './marketApi'

export type TapeRow =
  | { kind: 'fill'; t: number; key: string; trade: Trade }
  | { kind: 'hidden'; t: number; key: string; event: HiddenEvent }

const HOUR = 3_600_000

/** A hidden row's identity: its `id`, or its transaction signature on an operator that predates ids. */
export const hiddenKey = (event: HiddenEvent) => `h:${event.id ?? event.sig}`

/** The API's page cap for hidden activity. */
export const HIDDEN_PAGE = 200
/** Order requests only, so open/deposit/withdraw/claim events cannot crowd orders out of the page. */
export const HIDDEN_ORDERS_PATH = `/hidden?kind=order&limit=${HIDDEN_PAGE}`

/**
 * Public fills and encrypted order-request times on one tape, newest first. Hidden rows are venue-wide submitted
 * requests (new orders, closes, TP/SL changes; MPC may reject some), not fills in this market. Each feed is a capped
 * page (`limit` rows were asked for), so past the older of the two horizons one feed has rows the other could not
 * show: the tape stops there rather than suggest a stretch with no hidden requests (or no public fills) that was only
 * cut off.
 */
export function mergeTape(trades: readonly Trade[], hidden: readonly HiddenEvent[] | null, opts: { tradeLimit: number; hiddenLimit: number; limit: number }): TapeRow[] {
  const fills: TapeRow[] = trades.map((trade) => ({ kind: 'fill', t: trade.t, key: `f:${trade.sig}:${trade.t}`, trade }))
  if (!hidden) return fills.slice(0, opts.limit)
  const orders: TapeRow[] = hidden.filter((event) => event.kind === 'order' && Number.isFinite(event.t))
    .map((event) => ({ kind: 'hidden', t: event.t, key: hiddenKey(event), event }))
  const oldest = (rows: readonly { t: number }[]) => rows.reduce((min, row) => Math.min(min, row.t), Infinity)
  // A full page may continue past its oldest row; a short page is everything there is. The hidden page is judged as
  // fetched: an operator that ignores `kind=order` fills it with other kinds too, and it is still cut off there.
  const horizon = Math.max(
    trades.length >= opts.tradeLimit ? oldest(trades) : -Infinity,
    hidden.length >= opts.hiddenLimit ? oldest(hidden) : -Infinity,
  )
  const seen = new Set<string>()
  return [...fills, ...orders]
    .filter((row) => row.t >= horizon && !seen.has(row.key) && !!seen.add(row.key))
    // Newest first; at the same millisecond a public fill sorts above the hidden order.
    .sort((a, b) => b.t - a.t || (a.kind === b.kind ? 0 : a.kind === 'fill' ? -1 : 1))
    .slice(0, opts.limit)
}

/** Encrypted order requests (any market) in the last hour; `more` when the page is full and still inside the hour, so it may be more. */
export function hiddenOrdersLastHour(hidden: readonly HiddenEvent[], now: number, pageLimit: number) {
  const from = now - HOUR
  const count = new Set(hidden.filter((event) => event.kind === 'order' && event.t >= from).map(hiddenKey)).size
  const more = hidden.length >= pageLimit && hidden.every((event) => event.t >= from)
  return { count, more }
}
