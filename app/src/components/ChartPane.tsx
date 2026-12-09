import { useTheme } from '../themeMode'
import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { IconButton, Link, Popover, SegmentedControl, Tooltip } from '@radix-ui/themes'
import { ChartCandlestick, ChartLine, ChartNoAxesColumnIncreasing, Eye, EyeOff, GripHorizontal } from 'lucide-react'
import type { ChartStyle } from '../Chart'

// The charting library is its own chunk, so the ticket and market bar paint before it loads.
const Chart = lazy(() => import('../Chart').then((module) => ({ default: module.Chart })))

/** If the chart chunk fails to load (offline, or a deploy replaced it), the rest of the terminal keeps working. */
class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <div className="chart-frame"><div className="chart-empty muted" role="status">
      The chart could not load. <button type="button" className="chart-reload" onClick={() => window.location.reload()}>Reload</button>
    </div></div>
  }
}
import { chartBars } from '../chartData'
import { useCandles, type Timeframe } from '../marketApi'
import { isDevnet, MICRO } from '../config'
import { fmtPrice, market } from '../markets'
import type { Shroud } from '../hooks/useShroud'
import type { Level } from '../types'
import { ChartStatus } from './Header'
import { InlineStopEditor } from './PrivateStopEditor'
import styles from './ChartPane.module.css'

const TIMEFRAMES: [Timeframe, string][] = [[60, '1m'], [300, '5m'], [900, '15m'], [3600, '1h'], [14400, '4h']]
const stored = <T,>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(key)
    return allowed.find((option) => String(option) === value) ?? fallback
  } catch { return fallback }
}

/** `hidden`: the terminal trades in hidden mode; `extra`: the wallet's own decrypted hidden position levels for this market. */
export function ChartPane({ app, feedDegraded, hidden = false, extra }: { app: Shroud; feedDegraded?: boolean; hidden?: boolean; extra?: readonly Level[] }) {
  const theme = useTheme() // the chart reads its colours once, so a theme change remounts it
  const [tf, setTfState] = useState<Timeframe>(() => stored('shroud.chart.tf', TIMEFRAMES.map(([timeframe]) => timeframe), 60))
  const [chartStyle, setStyleState] = useState<ChartStyle>(() => stored('shroud.chart.style', ['candles', 'line'] as const, 'candles'))
  const [showPublicStops, setShowPublicStops] = useState(false)
  const [editingStop, setEditingStop] = useState<{ key: string; droppedPrice?: number; snapshot: ReturnType<typeof positionStop.snapshot> } | null>(null)
  const setTf = (value: Timeframe) => { setTfState(value); try { localStorage.setItem('shroud.chart.tf', String(value)) } catch { /* storage unavailable */ } }
  const setChartStyle = (value: ChartStyle) => { setStyleState(value); try { localStorage.setItem('shroud.chart.style', value) } catch { /* storage unavailable */ } }
  const { candles } = useCandles(tf)
  const { pos, me, liq, natives, live, legs, attachStop, orderStop, positionStop,
    protectPosition, stopPending, here, mark, marketObservedAt, venue } = app
  const ticketReady = !app.onboarding.needed && !app.onboarding.openMarket
  let draft = null
  if (ticketReady && !stopPending) {
    if (protectPosition && !live) draft = positionStop
    else if (!protectPosition && attachStop) draft = orderStop
  }
  // One line is draggable: the stop-loss when there is one, else the take-profit.
  const previews = (draft?.list ?? []).filter((leg) => leg.on && leg.price > 0 && Number.isSafeInteger(leg.price))
  const previewKind = previews.find((leg) => leg.kind === 'sl')?.kind ?? previews[0]?.kind
  const bars = useMemo(() => {
    const indexed = isDevnet ? candles : candles?.filter((candle) => !candle.ref) ?? null
    return chartBars(indexed, indexed?.length ? [] : app.history, tf, mark, marketObservedAt)
  }, [candles, app.history, tf, mark, marketObservedAt])
  const hasReference = isDevnet && bars.some((bar) => 'c' in bar && bar.ref)
  const entry = pos ? me?.entry : null
  // Live legs of the position with a level this browser knows (or one revealed by firing).
  const shown = legs.filter((leg) => leg.live && leg.matches && leg.trigger && leg.kind)
  // The editable leg doesn't depend on a change confirming elsewhere: that would orphan an open edit and drop its draft.
  // A new drag waits until the change lands; an open edit keeps its handle (the popover's anchor).
  const editable = ticketReady ? shown.filter((leg) => !leg.trigger?.revealed && leg.stop && (leg.stop.status === 1 || leg.stop.status === 2)) : []
  const dragLeg = editable.find((leg) => leg.kind === 'sl') ?? editable[0]
  const dragKind = dragLeg?.kind ?? null
  const armedKey = dragLeg?.stop ? `${venue.trader.toBase58()}:${dragLeg.stop.createdSlot}:${dragLeg.slot}` : null
  const activeEdit = editingStop?.key === armedKey ? editingStop : null
  const closeEditor = () => setEditingStop(null)
  // The stop fired, was canceled or replaced while its editor was open: drop the edit with the popover.
  const orphaned = editingStop && editingStop.key !== armedKey ? editingStop : null
  useEffect(() => {
    if (!orphaned) return
    positionStop.restore(orphaned.snapshot)
    setEditingStop(null)
  }, [orphaned, positionStop])
  const changeEditorOpen = (open: boolean) => {
    if (open && armedKey) setEditingStop({ key: armedKey, snapshot: positionStop.snapshot() })
    else {
      if (activeEdit) positionStop.restore(activeEdit.snapshot)
      closeEditor()
    }
  }
  const draftLeg = dragKind ? positionStop.legs[dragKind] : null
  // While editing, the dragged line follows the trigger being typed or picked; it falls back to the dropped price when invalid.
  const lines = shown.map((leg) => ({
    slot: leg.slot,
    price: activeEdit && leg === dragLeg ? (draftLeg?.valid ? draftLeg.price : activeEdit.droppedPrice ?? leg.trigger!.price) : leg.trigger!.price,
    label: `${leg.trigger!.revealed ? 'Revealed' : 'Private'} ${leg.kind === 'tp' ? 'TP' : 'SL'}`,
    revealed: leg.trigger!.revealed,
    kind: leg.kind!,
    draggable: leg === dragLeg && (!stopPending || !!activeEdit),
  }))
  const linesKey = lines.map((line) => `${line.slot}:${line.price}:${line.label}:${line.draggable}`).join('|')
  const previewKey = previews.map((leg) => `${leg.kind}:${leg.price}`).join('|')
  const levels = useMemo(() => {
    const list: Level[] = []
    if (entry) list.push({ price: entry, label: 'Entry', kind: 'entry' })
    if (liq) list.push({ price: liq, label: 'Liquidation', kind: 'liq' })
    if (showPublicStops) {
      for (const native of natives) {
        if (native.active && native.trigger > 0 && !native.trader.equals(venue.trader)) {
          list.push({ price: native.trigger, label: '', kind: 'exposed' })
        }
      }
    }
    // The draggable line goes first: the chart edits the first draggable level.
    for (const line of [...lines].sort((a, b) => Number(b.draggable) - Number(a.draggable))) list.push({ price: line.price, label: line.label, draggable: line.draggable, kind: 'private' })
    if (extra) list.push(...extra)
    // The standard ticket's stop draft is not an order in hidden mode.
    if (!hidden) {
      for (const leg of previews) list.push({ price: leg.price, label: `Private ${leg.kind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview', draggable: leg.kind === previewKind })
    }
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry, liq, natives, showPublicStops, venue.trader, linesKey, previewKey, previewKind, extra, hidden])

  const dropStop = (kind: Level['kind'], price: number) => {
    const value = (price / MICRO).toFixed(market().priceDecimals)
    if (kind === 'preview' && previewKind) draft?.setText(previewKind, value)
    if (kind === 'private' && armedKey && dragKind && (!stopPending || activeEdit)) {
      const snapshot = activeEdit ? activeEdit.snapshot : positionStop.snapshot()
      positionStop.setText(dragKind, value)
      setEditingStop({ key: armedKey, droppedPrice: price, snapshot })
    }
  }

  return (
    <section className={styles.root} aria-label={`${market().label} chart`}>
      <div className={styles.chartBar}>
        <SegmentedControl.Root className={styles.tools} size="1" radius="small" aria-label="Candle interval" value={String(tf)} onValueChange={(value) => setTf(Number(value) as Timeframe)}>
          {TIMEFRAMES.map(([value, label]) => <SegmentedControl.Item key={value} value={String(value)}>{label}</SegmentedControl.Item>)}
        </SegmentedControl.Root>
        <span className={styles.divider} aria-hidden="true" />
        <SegmentedControl.Root className={styles.tools} size="1" radius="small" aria-label="Chart type" value={chartStyle} onValueChange={(value) => setChartStyle(value as ChartStyle)}>
          <SegmentedControl.Item value="candles" aria-label="Candles"><ChartCandlestick aria-hidden="true" /><span className={styles.typeLabel}>Candles</span></SegmentedControl.Item>
          <SegmentedControl.Item value="line" aria-label="Line"><ChartLine aria-hidden="true" /><span className={styles.typeLabel}>Line</span></SegmentedControl.Item>
        </SegmentedControl.Root>
        <Tooltip content={showPublicStops ? 'Hide public stops' : 'Show other traders’ public stops'}>
          <IconButton size="1" type="button" color="gray" variant={showPublicStops ? 'soft' : 'ghost'} className={styles.stopToggle}
            aria-label="Show other traders’ public stops" aria-pressed={showPublicStops} onClick={() => setShowPublicStops((value) => !value)}>
            {showPublicStops ? <Eye size={15} /> : <EyeOff size={15} />}
          </IconButton>
        </Tooltip>
        <span className={styles.status}><ChartStatus app={app} feedDegraded={feedDegraded} /></span>
      </div>
      <Popover.Root open={activeEdit !== null} onOpenChange={changeEditorOpen}>
        <ChartBoundary><Suspense fallback={<div className="chart-frame" aria-busy="true" />}>
          <Chart key={theme} bars={bars} tf={tf} style={chartStyle} levels={levels} mark={mark} loading={app.market === undefined && !app.rpcErr} onStopDrop={dropStop} />
        </Suspense></ChartBoundary>
        {activeEdit && here && <Popover.Content className="trade-popover" aria-label={`Edit private stop for ${market().label}`} align="end" collisionPadding={10} onOpenAutoFocus={(event) => event.preventDefault()}>
          <InlineStopEditor app={app} row={here} draft={positionStop} onDone={closeEditor} />
        </Popover.Content>}
      </Popover.Root>
      <div className={styles.legend} aria-label="Chart legend">
        <span>Mark</span>
        <span className={styles.volumeKey}><ChartNoAxesColumnIncreasing size={12} strokeWidth={3} aria-hidden="true" />Volume</span>
        {isDevnet && hasReference && <span className={styles.referenceKey} title="Phoenix mark candles from before the first devnet mark">Reference</span>}
        {!!entry && <span className={styles.entryKey}>Entry {fmtPrice(entry)}</span>}
        {!!liq && <span className={styles.liquidationKey}>Liquidation {fmtPrice(liq)}</span>}
        {levels.some((level) => level.kind === 'exposed') && <span className={styles.publicKey}>Public stops</span>}
        {/* The chart has one handle: it moves the stop-loss when there is one, else the take-profit. */}
        {lines.map((line) => <span key={line.slot} className={styles.privateKey}
          title={line.draggable ? 'Drag its handle on the chart to edit' : line.revealed ? 'Fired: the level is public now' : 'Edit it from Positions or the order ticket'}>
          {line.revealed ? 'Revealed' : 'Your private'} {line.kind === 'tp' ? 'TP' : 'SL'} {fmtPrice(line.price)}{line.draggable && <GripHorizontal size={12} aria-label="draggable" />}
        </span>)}
        {levels.some((level) => level.kind === 'preview') && <span className={styles.privateKey}>Private stop preview</span>}
        {extra?.map((level) => <span key={level.label} className={level.kind === 'entry' ? styles.entryKey : level.kind === 'liq' ? styles.liquidationKey : styles.privateKey}
          title="Your hidden position, decrypted in this browser. Not visible on-chain.">{level.label} {fmtPrice(level.price)}</span>)}
        <Link className={styles.attribution} color="gray" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Lightweight Charts™ © TradingView, Inc.</Link>
      </div>
    </section>
  )
}
