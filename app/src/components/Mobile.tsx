import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Dialog, IconButton, Text } from '@radix-ui/themes'
import { ArrowDownRight, ArrowUpRight, ChartCandlestick, ChartColumn, ChevronLeft, ChevronRight, Ellipsis, EyeOff, Layers2, ListOrdered, ReceiptText, ShieldCheck, SquarePen, X } from 'lucide-react'
import type { Shroud } from '../hooks/useShroud'
import type { Dark } from '../hooks/useDark'
import type { MarketStats } from '../marketApi'
import { fmtPrice as px } from '../markets'
import { Logo } from './Logo'
import { WalletControl } from './Header'
import { ThemeToggle } from './ThemeToggle'
import { PointsChip } from './PointsChip'
import { MarketPicker } from './MarketPicker'
import { Ticket } from './Ticket'
import { MORE_TITLES, type MobileTab, type MorePanel } from '../mobileRoute'
import './Mobile.css'

const TAB_HASH: Record<MobileTab, string> = { chart: '#trade/chart', trade: '#trade/ticket', positions: '#trade/positions', more: '#trade/more' }

/** pageHeading: the market name is the page's h1 (on the trading view; other pages have their own). */
export function MobileHeader({ app, stats, indexerOnline, pageHeading }: { app: Shroud; stats: MarketStats | null; indexerOnline: boolean | null; pageHeading: boolean }) {
  const change = app.mark > 0 && indexerOnline && stats?.change24h != null ? stats.change24h * 100 : null
  return <header className="m-header">
    <a className="m-logo" href="/" aria-label="Shroud home"><Logo variant="mark" size={22} label={null} /></a>
    <div className="m-market"><MarketPicker accounts={app.marketAccounts} heading={pageHeading} /></div>
    <div className="m-mark" aria-label="Mark price">
      <strong>{app.mark ? px(app.mark) : '—'}</strong>
      {change !== null && <span className={change > 0 ? 'long' : change < 0 ? 'short' : 'muted'}>{change < 0 ? '−' : '+'}{Math.abs(change).toFixed(2)}%</span>}
    </div>
    <div className="m-wallet">{app.owner && <PointsChip app={app} compact />}<ThemeToggle /><WalletControl app={app} compact /></div>
  </header>
}

export function MobileTabBar({ tab, positions, hidden = false }: { tab: MobileTab; positions: number; hidden?: boolean }) {
  const items: [MobileTab, string, ReactNode][] = [
    ['chart', 'Chart', <ChartCandlestick key="i" size={19} strokeWidth={1.7} />],
    ['trade', 'Trade', <SquarePen key="i" size={19} strokeWidth={1.7} />],
    ['positions', 'Positions', <Layers2 key="i" size={19} strokeWidth={1.7} />],
    ['more', 'More', <Ellipsis key="i" size={19} strokeWidth={1.7} />],
  ]
  return <nav className="m-tabbar" aria-label="Terminal views">
    {items.map(([id, label, icon]) => (
      <a key={id} href={TAB_HASH[id]} aria-current={tab === id ? 'page' : undefined}>
        {icon}
        <span>{label}</span>
        {id === 'positions' && positions > 0 && <span className="m-count" aria-label={`${positions} open`}>{positions}</span>}
        {id === 'trade' && hidden && <span className="m-mode" title="Hidden mode"><EyeOff size={10} aria-hidden="true" /><span className="visually-hidden">Hidden mode</span></span>}
      </a>
    ))}
  </nav>
}

/** Long / Short above the tab bar; each opens the order ticket as a bottom sheet, set to that side. */
export function TradeBar({ app, hidden, onTrade }: { app: Shroud; hidden: boolean; onTrade: (side: 0 | 1) => void }) {
  const ready = !!app.mark
  // In hidden mode the buttons open the hidden ticket; a visible tag says so (an icon alone reads as "hide").
  const tag = hidden ? <em className="m-hidden-tag"><EyeOff size={11} aria-hidden="true" />Hidden</em> : null
  return <div className="m-tradebar" role="group" aria-label={hidden ? 'Place a hidden order' : 'Place an order'} data-mode={hidden ? 'hidden' : undefined}>
    <button type="button" className="m-long" onClick={() => onTrade(0)}>
      {tag ?? <ArrowUpRight size={17} aria-hidden="true" />} Long {ready && app.ask ? <span>{px(app.ask)}</span> : null}
    </button>
    <button type="button" className="m-short" onClick={() => onTrade(1)}>
      {tag ?? <ArrowDownRight size={17} aria-hidden="true" />} Short {ready && app.bid ? <span>{px(app.bid)}</span> : null}
    </button>
  </div>
}

/** The order ticket in a bottom sheet: focus stays inside, Esc or a swipe down on the handle closes it. */
export function TicketSheet({ app, dark, open, onOpenChange }: { app: Shroud; dark: Dark; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [drag, setDrag] = useState(0)
  const start = useRef<number | null>(null)
  const dragged = useRef(0)
  // Close once an order from the sheet fills: the account's trade sequence moves past the one seen at opening.
  const sequence = app.me?.sequence
  const openedAt = useRef<number | null>(null)
  useEffect(() => {
    if (!open) { openedAt.current = null; return }
    if (sequence === undefined) return
    if (openedAt.current === null) openedAt.current = sequence
    else if (sequence > openedAt.current) onOpenChange(false)
  }, [open, sequence, onOpenChange])
  const down = (event: ReactPointerEvent) => { start.current = event.clientY; dragged.current = 0; (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId) }
  const move = (event: ReactPointerEvent) => {
    if (start.current === null) return
    dragged.current = Math.max(0, event.clientY - start.current)
    setDrag(dragged.current)
  }
  const up = () => {
    if (start.current === null) return
    start.current = null
    if (dragged.current > 90) onOpenChange(false)
    dragged.current = 0
    setDrag(0)
  }
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Content className="m-sheet" aria-describedby={undefined} style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}>
      <Dialog.Title className="visually-hidden">Order ticket</Dialog.Title>
      <div className="m-sheet-handle" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <span aria-hidden="true" />
      </div>
      <Dialog.Close><IconButton className="m-sheet-close" size="2" variant="ghost" color="gray" aria-label="Close order ticket"><X size={18} /></IconButton></Dialog.Close>
      <Ticket app={app} dark={dark} />
    </Dialog.Content>
  </Dialog.Root>
}

const MORE_LINKS: [string, string, string, ReactNode][] = [
  ['#hidden', 'Hidden mode', 'Trade with every position encrypted', <EyeOff key="i" size={18} />],
  ['#standard', 'Standard mode', 'Public positions, with an optional private stop', <SquarePen key="i" size={18} />],
  ['#leaderboard', 'Leaderboard', 'Top traders by volume and PnL', <ListOrdered key="i" size={18} />],
  ['#proofs', 'Proofs', 'Zero-leak proofs of filled private stops', <ShieldCheck key="i" size={18} />],
  ['#analytics', 'Analytics', 'Protocol volume, fees and hidden-venue activity', <ChartColumn key="i" size={18} />],
  ['#trade/history', 'Trade history', 'Your fills across markets', <ReceiptText key="i" size={18} />],
  ['#trade/trades', 'Market trades', 'Latest fills in this market', <ChartCandlestick key="i" size={18} />],
  ['#trade/book', 'Stop book', 'Public and private stops in this market', <Layers2 key="i" size={18} />],
  ['#trade/stop', 'Private stop', 'Your stop’s lifecycle and keeper', <ShieldCheck key="i" size={18} />],
  ['#trade/public', 'Public record', 'What the chain shows about your stop', <ReceiptText key="i" size={18} />],
]

export function MoreMenu() {
  return <nav className="m-more" aria-label="More">
    {MORE_LINKS.map(([href, label, detail, icon]) => (
      <a key={href} href={href}>{icon}<span><strong>{label}</strong><Text size="1" className="muted">{detail}</Text></span><ChevronRight size={16} aria-hidden="true" /></a>
    ))}
  </nav>
}

/** Back to the More menu without stacking history, so the phone's Back button does not return to this page. */
export function MoreBack({ title, panel }: { title: string; panel?: MorePanel }) {
  return <div className="m-back">
    <a href="#trade/more" onClick={(event) => { event.preventDefault(); window.location.replace('#trade/more') }}><ChevronLeft size={18} aria-hidden="true" /> More</a>
    <strong>{panel ? MORE_TITLES[panel] : title}</strong>
  </div>
}

