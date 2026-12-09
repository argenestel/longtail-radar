import { traderHref } from '../growth'
import { short } from '../format'
import { useState } from 'react'
import { Flex, ScrollArea, Skeleton, Text, Tooltip, VisuallyHidden } from '@radix-ui/themes'
import { Eye, ListOrdered, LockKeyhole, TriangleAlert } from 'lucide-react'
import { explorerTx, isDevnet } from '../config'
import { useHiddenActivity, useTrades, type HiddenEvent, type Trade } from '../marketApi'
import { HIDDEN_PAGE, mergeTape } from '../hiddenTape'
import { fmtPrice as px, market } from '../markets'

const TAPE = 80
const HIDDEN_ROWS_KEY = 'shroud.tape.hidden'
const HIDDEN_TIP = 'Encrypted hidden-mode request from any market, not necessarily this one. Market, side, size and price are private; it may be an order, a close or a TP/SL change, and MPC may reject it.'

function readShowHidden() {
  try { return localStorage.getItem(HIDDEN_ROWS_KEY) !== '0' } catch { return true }
}

const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour12: false })
const size = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: market().sizeDecimals, maximumFractionDigits: market().sizeDecimals })

function ViaIcon({ trade }: { trade: Trade }) {
  if (trade.via === 'private-stop') return <Tooltip content="Closed by a private stop whose trigger was revealed when it fired."><LockKeyhole size={12} className="private" aria-label="Private stop" /></Tooltip>
  if (trade.via === 'public-stop') return <Tooltip content="Closed by a public stop (its level was visible on-chain)."><Eye size={12} className="muted" aria-label="Public stop" /></Tooltip>
  if (trade.via === 'liquidation') return <Tooltip content="Liquidation"><TriangleAlert size={12} className="liquidation" aria-label="Liquidation" /></Tooltip>
  return null
}

function FillRow({ trade, isNew }: { trade: Trade; isNew: boolean }) {
  return (
    <li className="trade-row" data-side={trade.side} data-new={isNew || undefined}>
      {/* People's trades open their profile; bot trades open the transaction. */}
      <a {...(isDevnet && !trade.bot && trade.owner ? { href: traderHref(trade.owner) } : { href: explorerTx(trade.sig), target: '_blank', rel: 'noreferrer' })}
        title={`${trade.side === 'buy' ? 'Buy' : 'Sell'} ${size(trade.size)} ${market().ticker} at ${px(trade.price)}${isDevnet && trade.bot ? ` · ${trade.bot} (bot)` : ''}${trade.closes ? ' · closing' : ''}${isDevnet && !trade.bot && trade.owner ? ` · trader ${short(trade.owner)}` : ''}`}>
        <span className="trade-price">{px(trade.price)}</span>
        <span className="trade-size"><ViaIcon trade={trade} />{size(trade.size)}</span>
        <span className="trade-time">{time(trade.t)}</span>
      </a>
    </li>
  )
}

/**
 * An encrypted request (new order, close or TP/SL change) on any market: the chain shows only that it was submitted
 * and when, so that is all the row shows. It is not a confirmed fill.
 */
function HiddenRow({ event, isNew }: { event: HiddenEvent; isNew: boolean }) {
  // Labelled like public bot fills: devnet only.
  const bot = isDevnet && event.bot
  return (
    <li className="trade-row" data-side="hidden" data-new={isNew || undefined}>
      <Tooltip side="left" content={bot ? `${HIDDEN_TIP} Placed by a devnet bot.` : HIDDEN_TIP}>
        <a href={explorerTx(event.sig)} target="_blank" rel="noreferrer">
          <span className="trade-price">Hidden<VisuallyHidden> request{bot ? ' (bot)' : ''} on any market: an order, a close or a TP/SL change. Market, side, size and price are private.</VisuallyHidden></span>
          <span className="trade-size" aria-hidden="true"><LockKeyhole size={12} />all mkts</span>
          <span className="trade-time">{time(event.t)}</span>
        </a>
      </Tooltip>
    </li>
  )
}

export function Trades() {
  const { trades, error } = useTrades(TAPE)
  // Venue-wide: an encrypted request's market is private, so every market's tape shows the same hidden requests.
  const { activity } = useHiddenActivity()
  const [showHidden, setShowHiddenState] = useState(readShowHidden)
  const setShowHidden = (value: boolean) => {
    try { localStorage.setItem(HIDDEN_ROWS_KEY, value ? '1' : '0') } catch { /* storage blocked: the choice lasts this visit */ }
    setShowHiddenState(value)
  }
  // Fills newer than page load animate once when their row mounts; rows already on screen keep their DOM.
  const [since] = useState(() => Date.now())
  // Without the hidden feed (an operator that predates it, or offline) the tape is exactly the public one.
  const rows = trades && mergeTape(trades, showHidden ? activity : null, { tradeLimit: TAPE, hiddenLimit: HIDDEN_PAGE, limit: TAPE })
  return (
    <div className="trades">
      <div className="trades-head">
        <span className="trades-head-price">
          {activity && (
            // A plain hover/focus tooltip: on touch a tap must toggle, not open a hint (the state is in aria-pressed).
            <Tooltip content={showHidden ? 'Hide encrypted hidden-mode requests (all markets) from the tape' : 'Show encrypted hidden-mode requests (all markets) on the tape'}>
              <button type="button" className="tape-toggle" aria-pressed={showHidden} aria-label="Hidden requests on the tape" onClick={() => setShowHidden(!showHidden)}>
                <LockKeyhole size={11} aria-hidden="true" /><span className="tape-toggle-label" aria-hidden="true">Hidden</span>
              </button>
            </Tooltip>
          )}
          <span aria-hidden="true">Price</span>
        </span>
        <span aria-hidden="true">Size ({market().ticker})</span>
        <span aria-hidden="true">Time</span>
      </div>
      {error || !rows ? (
        <Flex direction="column" className="trades-empty" role="status">
          {error ? <Text>Trade feed offline. Retrying…</Text> : [0, 1, 2].map((row) => (
            <div className="trade-loading" key={row}><Skeleton width="48px" height="8px" /><Skeleton width="35px" height="8px" /><Skeleton width="46px" height="8px" /></div>
          ))}
        </Flex>
      ) : (
        <ScrollArea type="auto" scrollbars="vertical" className="trades-scroll">
          <ol className="trades-list" aria-label="Recent trades" aria-live="off">
            {rows.map((row) => row.kind === 'hidden'
              ? <HiddenRow key={row.key} event={row.event} isNew={row.t > since} />
              : <FillRow key={row.key} trade={row.trade} isNew={row.t > since} />)}
          </ol>
          {!rows.length && <Text as="div" className="trades-empty"><ListOrdered size={18} aria-hidden="true" />No trades yet</Text>}
        </ScrollArea>
      )}
    </div>
  )
}
