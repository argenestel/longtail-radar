import { useState } from 'react'
import { IconButton } from '@radix-ui/themes'
import { CircleAlert, Clock, X } from 'lucide-react'
import type { Shroud } from '../hooks/useShroud'
import type { Degraded } from '../marketApi'
import { market } from '../markets'
import { marketSession } from '../marketHours'

const sessionKey = 'shroud.dismissed-health'
const readDismissed = () => {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(sessionKey) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch { return [] }
}
const dismissedHere = new Set(readDismissed())
const reopenFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

/**
 * One line about the market being traded: a neutral note when its trading hours have paused the feed, otherwise any
 * problem with its feed, the stop keeper, trade history or the chain connection. Other markets' feeds never show here.
 * Dismissal lasts for the session and is per market for feed notices.
 */
export function DegradedBanner({ app, problems, indexerOffline }: { app: Shroud; problems: Degraded[]; indexerOffline: boolean }) {
  const [, rerender] = useState(0)
  const { symbol, kind, label } = market()
  const session = marketSession(kind, app.now)
  const messages: string[] = []
  const ids: string[] = []
  const add = (id: string, message: string) => { if (!dismissedHere.has(id)) { ids.push(id); messages.push(message) } }

  if (session.closed) {
    const reopens = session.reopensAt ? `, reopens ${reopenFormat.format(session.reopensAt)}` : ''
    add(`closed:${symbol}`, `${label} market closed${reopens}. Prices resume when it opens.`)
  } else if (app.markStale || problems.some((item) => item.component === 'feed' && item.market === symbol)) {
    add(`feed:${symbol}`, `${label} price feed is delayed. Orders wait for a fresh price.`)
  }
  if (problems.some((item) => item.component === 'keeper')) add('keeper', 'Stop keeper is delayed')
  if (indexerOffline || problems.some((item) => item.component === 'indexer')) add('indexer', 'Trade history is catching up')
  if (app.rpcErr || problems.some((item) => item.component === 'rpc')) add('rpc', 'Chain connection is retrying')

  if (!messages.length) return null
  // Only the market-hours note is informational; any outage keeps the warning tone.
  const neutral = ids.length === 1 && ids[0].startsWith('closed:')
  return <div className="degraded-banner" data-tone={neutral ? 'neutral' : 'warning'}>
    {neutral ? <Clock size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
    <span role="status">{messages.join(' · ')}</span>
    <IconButton size="1" color={neutral ? 'gray' : 'amber'} variant="ghost" aria-label="Dismiss this notice for the session" onClick={() => {
      ids.forEach((id) => dismissedHere.add(id))
      try { sessionStorage.setItem(sessionKey, JSON.stringify([...dismissedHere])) } catch { /* Storage unavailable. */ }
      rerender((value) => value + 1)
    }}><X size={15} /></IconButton>
  </div>
}
