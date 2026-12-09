import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { AssetIcon } from './AssetIcon'
import { Dialog, IconButton, Popover, Text, TextField, VisuallyHidden } from '@radix-ui/themes'
import { ChevronDown, Search, X } from 'lucide-react'
import { useMobileLayout } from '../hooks/useMobileLayout'
import { compactUsd } from '../format'
import { useMarketList } from '../marketApi'
import { fmtPrice, fmtSizeUnit, KIND_LABEL, offeredMarkets, selectMarket, useMarket, type Kind } from '../markets'
import type { MarketAccount } from '../hooks/useShroudEngine'
import './MarketBar.css'

const ORDER: Kind[] = ['crypto', 'stock', 'etf', 'commodity', 'fx']

function moveMarketFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { key, altKey, ctrlKey, metaKey, shiftKey } = event
  if (altKey || ctrlKey || metaKey || shiftKey || event.nativeEvent.isComposing) return
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return

  const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.market-picker-row'))
  if (!options.length) return
  const index = options.findIndex((option) => option === event.target)
  const last = options.length - 1
  const next = key === 'Home' ? 0 : key === 'End' ? last
    : key === 'ArrowDown' ? (index === last ? 0 : index + 1)
    : index <= 0 ? last : index - 1
  event.preventDefault()
  options[next]?.focus()
}

/** Instrument title and the market switcher (one per venue market). */
/** The half-spread (what each fill pays against the mark) as a percent, matching the ticket's Spread row. */
const spreadPct = (halfSpreadBps: number) => `${(halfSpreadBps / 100).toFixed(2)}%`

export function MarketPicker({ accounts, heading = true }: { accounts: MarketAccount[]; heading?: boolean }) {
  const current = useMarket()
  const mobile = useMobileLayout()
  const [kindFilter, setKindFilter] = useState<Kind | 'all'>('all')
  const markets = offeredMarkets()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { rows } = useMarketList(open)
  useEffect(() => {
    const onShortcut = (event: globalThis.KeyboardEvent) => {
      const target = event.target
      if (!event.defaultPrevented && !event.repeat && !event.isComposing && markets.length > 1 && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'
        && target instanceof HTMLElement && !target.isContentEditable && !target.closest('input, textarea, select, [role="dialog"]')
        && !document.querySelector('[role="dialog"][data-state="open"], .wallet-adapter-modal')) {
        event.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [markets.length])
  const held = new Map(accounts.map(({ instrument, trader }) => [instrument.symbol, trader]))
  // The venue's live quote: on-chain first, then the indexer; never the static config, which can differ until synced.
  const spreads = new Map(accounts.flatMap(({ instrument, market }) => market ? [[instrument.symbol, market.halfSpreadBps] as const] : []))
  const dot = (symbol: string) => {
    const trader = held.get(symbol)
    const lots = trader?.baseLots ?? 0
    if (!lots && !(trader && trader.collateral > 0)) return null
    return <span className="position-dot" role="img" aria-label={lots ? 'Open position' : 'Idle collateral'} />
  }
  const byMarket = useMemo(() => new Map((rows ?? []).map((row) => [row.symbol, row])), [rows])
  const q = query.trim().toLowerCase()
  const shown = markets.filter((m) => (!q || m.ticker.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) && (!mobile || kindFilter === 'all' || m.kind === kindFilter))
  const kinds = ORDER.filter((kind) => markets.some((m) => m.kind === kind))
  const title = (
    <>
      <AssetIcon ticker={current.ticker} size={32} className="market-icon" />
      <div className="instrument-title">
        <strong className="instrument-name">{current.label}</strong>
        <Text className="label">{current.name} · 10x {dot(current.symbol)}</Text>
      </div>
    </>
  )
  // The page heading sits beside the trigger (a heading inside a button is invalid and hidden by its label).
  const pageHeading = heading ? <VisuallyHidden asChild><h1>{current.label} · {current.name} perpetual</h1></VisuallyHidden> : null
  if (markets.length < 2) return <>{pageHeading}{title}</>
  const onOpenChange = (next: boolean) => { setOpen(next); if (!next) { setQuery(''); setKindFilter('all') } }
  const trigger = (
    <button type="button" className="market-picker-trigger" aria-label={`Market: ${current.label}. Change market`}>
      {title}
      <ChevronDown size={16} aria-hidden="true" />
    </button>
  )
  const body = <>
        <TextField.Root className="market-picker-search" size="2" color="gray" placeholder="Search markets" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search markets">
          <TextField.Slot><Search size={15} /></TextField.Slot>
        </TextField.Root>
        <div className="market-picker-head" aria-hidden="true"><span>Market</span><span>Mark</span><span>24h</span><span>Volume</span><span title="Cost per fill against the mark, as in the order ticket">Spread</span></div>
        <div className="market-picker-list" role="listbox" aria-label="Markets">
          {ORDER.map((kind) => {
            const group = shown.filter((m) => m.kind === kind)
            if (!group.length) return null
            return (
              <div key={kind} role="group" aria-label={KIND_LABEL[kind]}>
                <Text as="div" className="market-picker-group">{KIND_LABEL[kind]}</Text>
                {group.map((m) => {
                  const row = byMarket.get(m.symbol)
                  const change = row?.change24h == null ? null : row.change24h * 100
                  return (
                    <button
                      key={m.symbol} type="button" role="option" aria-selected={m === current}
                      className="market-picker-row" data-active={m === current || undefined}
                      onClick={() => { setOpen(false); selectMarket(m.symbol) }}
                    >
                      <span className="market-picker-name"><AssetIcon ticker={m.ticker} size={18} /><strong>{m.ticker} {dot(m.symbol)}</strong><span>{m.name}{!!held.get(m.symbol)?.baseLots && ` · ${fmtSizeUnit(Math.abs(held.get(m.symbol)!.baseLots), m)}`}</span></span>
                      <span>{row?.mark ? fmtPrice(row.mark, m) : row && !row.listed ? 'Not listed' : '—'}</span>
                      <span className={change === null ? 'muted' : change > 0 ? 'long' : change < 0 ? 'short' : ''}>
                        {change === null ? '—' : `${change < 0 ? '−' : '+'}${Math.abs(change).toFixed(2)}%`}
                      </span>
                      <span className="muted">{row ? compactUsd(row.volume24h) : '—'}</span>
                      <span className="muted">{(() => { const bps = spreads.get(m.symbol) ?? row?.halfSpreadBps; return bps == null || (row && !row.listed) ? '—' : <><VisuallyHidden>Spread </VisuallyHidden>{spreadPct(bps)}</> })()}</span>
                    </button>
                  )
                })}
              </div>
            )
          })}
          {!shown.length && <Text as="p" className="muted market-picker-empty">No market matches “{query}”.</Text>}
        </div>
  </>
  if (mobile) return (<>{pageHeading}
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger>{trigger}</Dialog.Trigger>
      <Dialog.Content className="market-picker market-sheet" aria-describedby={undefined} onKeyDown={moveMarketFocus}
        onOpenAutoFocus={(event) => event.preventDefault()}>
        <div className="market-sheet-head">
          <Dialog.Title size="4" mb="0">Markets</Dialog.Title>
          <Dialog.Close><IconButton size="3" variant="ghost" color="gray" aria-label="Close markets"><X size={18} /></IconButton></Dialog.Close>
        </div>
        <div className="market-kinds" role="group" aria-label="Market type">
          {(['all', ...kinds] as const).map((kind) => (
            <button key={kind} type="button" aria-pressed={kindFilter === kind} onClick={() => setKindFilter(kind)}>
              {kind === 'all' ? 'All' : KIND_LABEL[kind]}
            </button>
          ))}
        </div>
        {body}
      </Dialog.Content>
    </Dialog.Root></>
  )
  return (<>{pageHeading}
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger>{trigger}</Popover.Trigger>
      <Popover.Content className="market-picker" align="start" sideOffset={8} collisionPadding={8} aria-label="Markets" onKeyDown={moveMarketFocus} onOpenAutoFocus={(event) => { if (window.matchMedia('(pointer: coarse)').matches) event.preventDefault() }}>
        {body}
      </Popover.Content>
    </Popover.Root></>
  )
}
