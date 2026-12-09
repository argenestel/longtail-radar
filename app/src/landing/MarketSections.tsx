import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Pause, Play } from 'lucide-react'
import { fmtPrice, MARKETS, SESSION_NOTE, type Kind } from '../markets'

const categories: Record<Kind, string> = { crypto: 'Crypto', stock: 'Stock', etf: 'ETF', commodity: 'Commodity', fx: 'FX' }
const QUOTE_WIDTH = 150 // Minimum room for a complete symbol, mark and move.

export type Quote = { mark: number; change: number | null }

function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="sl-no-quote" aria-label="Unavailable">—</span>
  return (
    <span className="sl-quote-change" data-tone={value > 0 ? 'up' : value < 0 ? 'down' : 'flat'}>
      {value < 0 ? '−' : value > 0 ? '+' : ''}{(Math.abs(value) * 100).toFixed(2)}%
    </span>
  )
}

export function MarketBar({ quotes, motion, paused, onToggle }: {
  quotes: Map<string, Quote>; motion: boolean; paused: boolean; onToggle: () => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [capacity, setCapacity] = useState(1)
  const [inView, setInView] = useState(false)
  const [page, setPage] = useState(0)
  const markets = MARKETS.filter(({ symbol }) => quotes.has(symbol))
  const pages = Math.max(1, Math.ceil(markets.length / capacity))
  const start = (page % pages) * capacity

  useEffect(() => {
    const node = viewport.current
    if (!node) return
    const resize = new ResizeObserver(([entry]) => {
      setCapacity(Math.max(1, Math.floor(entry.contentRect.width / QUOTE_WIDTH)))
    })
    const intersection = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting))
    resize.observe(node)
    intersection.observe(node)
    return () => { resize.disconnect(); intersection.disconnect() }
  }, [])

  useEffect(() => {
    if (!motion || paused || !inView || pages === 1) return
    const timer = window.setInterval(() => {
      if (!document.hidden) setPage((current) => (current + 1) % pages)
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [capacity, inView, motion, pages, paused])

  const tickerStart = motion ? start : 0
  return (
    <div className="sl-market-bar" data-paused={!motion || paused}>
      <div className="sl-wrap sl-bar-inner">
        <div className="sl-status"><span className="sl-network-dot" aria-hidden="true" /><b>Solana devnet</b><span>·</span><span>Test funds only</span></div>
        <span className="sl-ticker-label" aria-hidden="true">24h move</span>
        <div className="sl-ticker" ref={viewport} role="group" aria-label="Market marks and 24-hour moves">
          {markets.length ? (
            <ul>
              {markets.slice(tickerStart, tickerStart + capacity).map((market) => {
                const quote = quotes.get(market.symbol)!
                const price = fmtPrice(quote.mark, market)
                return <li key={market.symbol}><b>{market.ticker}</b><span className="sl-ticker-price" key={price}>{price}</span><Change value={quote.change} /></li>
              })}
            </ul>
          ) : <span className="sl-no-quote">Awaiting market marks</span>}
        </div>
        {motion && (
          <button type="button" className="sl-icon-button sl-motion-control" onClick={onToggle} aria-label={paused ? 'Play hero and ticker motion' : 'Pause hero and ticker motion'}>
            {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
  )
}

export function MarketTable({ quotes }: { quotes: Map<string, Quote> }) {
  return (
    <table className="sl-market-table" role="table" aria-labelledby="markets-title">
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">Contract</th><th role="columnheader" scope="col">Class</th><th role="columnheader" scope="col">Mark</th>
          <th role="columnheader" scope="col">24h</th><th role="columnheader" scope="col">Session</th><th role="columnheader" scope="col"><span className="sl-sr-only">Trade</span></th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {MARKETS.map((market) => {
          const quote = quotes.get(market.symbol)
          return (
            <tr role="row" key={market.symbol}>
              <th role="rowheader" scope="row" className="sl-contract"><strong>{market.ticker}</strong><span>{market.name}</span></th>
              <td role="cell" className="sl-market-class">{categories[market.kind]}</td>
              <td role="cell" className="sl-market-mark"><span className="sl-mobile-label" aria-hidden="true">Mark</span>{quote ? fmtPrice(quote.mark, market) : <span className="sl-no-quote" aria-label="Unavailable">—</span>}</td>
              <td role="cell" className="sl-market-change"><span className="sl-mobile-label" aria-hidden="true">24h</span><Change value={quote?.change ?? null} /></td>
              <td role="cell" className="sl-market-session">{SESSION_NOTE[market.kind] ?? '24/7'}</td>
              <td role="cell" className="sl-market-action"><a href={`/?market=${encodeURIComponent(market.ticker)}#trade`} aria-label={`Trade ${market.label}`}>Trade <ArrowRight size={14} aria-hidden="true" /></a></td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
