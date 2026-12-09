import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { GripHorizontal } from 'lucide-react'
import { Box, Flex, Popover, Skeleton, Text } from '@radix-ui/themes'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LastPriceAnimationMode,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts'
import { MICRO } from './config'
import { fmtPrice, market } from './markets'
import { compactUsd } from './format'
import type { ChartBar } from './chartData'
import type { Candle, Timeframe } from './marketApi'
import type { Level } from './types'

export type ChartStyle = 'candles' | 'line'
type ChartProps = {
  bars: ChartBar[]; tf: Timeframe; style: ChartStyle
  levels: Level[]; mark: number; loading: boolean
  onStopDrop: (kind: Level['kind'], price: number) => void
}

const LEVEL_COLORS = { entry: '--muted', liq: '--liquidation', private: '--private', exposed: '--short', preview: '--private' }
const AXIS_LABEL_CLEARANCE = 18

type StopDrag = { pointerId: number; startY: number; offsetY: number; kind: Level['kind']; price: number; initial: number }

export function Chart(props: ChartProps) {
  const { bars, tf, style, levels, loading } = props
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candleSeries = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lineSeries = useRef<ISeriesApi<'Line'> | null>(null)
  const pulse = useRef<ISeriesApi<'Line'> | null>(null)
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null)
  const colors = useRef<Record<string, string>>({})
  const latest = useRef(props)
  const [hover, setHover] = useState<{ tf: Timeframe; t: number } | null>(null)
  const [dragPreview, setDragPreview] = useState<{ kind: Level['kind']; price: number } | null>(null)
  const grip = useRef<HTMLButtonElement>(null)
  const activeLine = useRef<IPriceLine | null>(null)
  const drag = useRef<StopDrag | null>(null)
  const dragged = useRef(false)
  const editable = levels.find((level) => level.draggable)
  const editableKind = editable?.kind
  const movingPrice = dragPreview?.kind === editableKind ? dragPreview?.price : undefined
  if (dragPreview && movingPrice === undefined) setDragPreview(null)
  const displayed = editable && (movingPrice ?? editable.price)
  const hoverTime = hover?.tf === tf ? hover.t : undefined
  const readout = bars.findLast((bar): bar is Candle => 'c' in bar && (hoverTime === undefined || bar.t === hoverTime))
  const mainSeries = () => latest.current.style === 'line' ? lineSeries.current : candleSeries.current
  // Framing key: re-frame on a new timeframe, and once history arrives after the first live marks.
  const renderedTimeframe = useRef<string | null>(null)

  useLayoutEffect(() => { latest.current = props })

  useLayoutEffect(() => {
    const container = host.current
    if (!container) return
    const computedStyle = getComputedStyle(container)
    const token = (name: string) => computedStyle.getPropertyValue(name).trim()
    colors.current = {
      up: token('--long'), down: token('--short'), upVol: token('--jade-a5'), downVol: token('--tomato-a5'),
      ref: token('--chart-reference'), refVol: token('--gray-a3'), text: token('--text'), ground: token('--ground'),
    }
    const crosshairLine = { color: token('--muted'), style: LineStyle.Dotted, labelBackgroundColor: token('--raised') }
    const fontFamily = computedStyle.fontFamily
    const lastPriceAnimation = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? LastPriceAnimationMode.Disabled : LastPriceAnimationMode.OnDataUpdate
    const priceFormatter = (value: number) => '$' + value.toLocaleString('en-US', { minimumFractionDigits: market().priceDecimals, maximumFractionDigits: market().priceDecimals })
    const instance = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: { background: { type: ColorType.Solid, color: token('--ground') }, textColor: token('--muted'), fontFamily, fontSize: 12, attributionLogo: false },
      grid: { vertLines: { color: token('--chart-grid-vertical') }, horzLines: { color: token('--chart-grid') } },
      rightPriceScale: { borderColor: token('--rule'), minimumWidth: 78, scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: {
        borderColor: token('--rule'), timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 8, allowBoldLabels: false,
        tickMarkFormatter: (time: number, type: TickMarkType) => {
          const date = new Date(time * 1000)
          return type <= TickMarkType.DayOfMonth
            ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
            : date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
        },
      },
      crosshair: { mode: CrosshairMode.Normal, vertLine: crosshairLine, horzLine: { ...crosshairLine, labelVisible: false } },
      // lightweight-charts formats UTC; show the viewer's local time like the trade feed does.
      localization: {
        priceFormatter,
        tickmarksPriceFormatter: (ticks: number[]) => {
          const main = mainSeries()
          const last = latest.current.bars.findLast((bar) => 'c' in bar)
          const lastY = last && 'c' in last ? main?.priceToCoordinate(last.c / MICRO) : null
          return ticks.map((tick) => {
            const y = main?.priceToCoordinate(tick)
            return lastY != null && y != null && Math.abs(y - lastY) < AXIS_LABEL_CLEARANCE ? '' : priceFormatter(tick)
          })
        },
        timeFormatter: (time: number) => new Date(time * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }),
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    })
    const autoscaleInfoProvider = (original: () => AutoscaleInfo | null) => {
      const base = original()
      if (!base?.priceRange) return null
      const { levels, mark } = latest.current
      // Keep nearby levels in view without letting a far-away liquidation price flatten the candles.
      const center = mark > 0 ? mark / MICRO : base.priceRange.maxValue
      const near = levels.filter((level) => level.kind !== 'exposed').map((level) => level.price / MICRO).filter((price) => Math.abs(price - center) / center < 0.06)
      const values = [base.priceRange.minValue, base.priceRange.maxValue, ...near]
      return { ...base, priceRange: { minValue: Math.min(...values, center * 0.995), maxValue: Math.max(...values, center * 1.005) } }
    }
    const priceFormat = { type: 'price' as const, precision: market().priceDecimals, minMove: 10 ** -market().priceDecimals }
    const candle = instance.addSeries(CandlestickSeries, {
      upColor: colors.current.up, downColor: colors.current.down, wickUpColor: colors.current.up, wickDownColor: colors.current.down,
      borderVisible: false, priceFormat, autoscaleInfoProvider, priceLineStyle: LineStyle.Dotted,
    })
    const line = instance.addSeries(LineSeries, {
      color: token('--text'), lineWidth: 2, priceFormat, autoscaleInfoProvider, visible: false, priceLineStyle: LineStyle.Dotted,
      lastPriceAnimation,
    })
    // An invisible close-price line marks the latest price on candles too; it pulses only when the price updates.
    const dot = instance.addSeries(LineSeries, {
      color: token('--text'), lineVisible: false, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
      lastPriceAnimation, priceFormat, autoscaleInfoProvider: () => null,
    })
    const vol = instance.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    instance.priceScale('volume').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    chart.current = instance
    candleSeries.current = candle
    lineSeries.current = line
    pulse.current = dot
    volume.current = vol
    renderedTimeframe.current = null
    const crosshair = ({ time, point }: MouseEventParams) => {
      const timeframe = latest.current.tf
      setHover((previous) => typeof time === 'number' && point
        ? previous?.t === time && previous.tf === timeframe ? previous : { t: time, tf: timeframe }
        : null)
    }
    instance.subscribeCrosshairMove(crosshair)

    const observer = new ResizeObserver(() => {
      instance.resize(container.clientWidth, container.clientHeight)
    })
    observer.observe(container)
    void document.fonts?.ready.then(() => {
      if (chart.current === instance) {
        instance.applyOptions({ layout: { fontFamily } })
      }
    })
    return () => {
      observer.disconnect()
      instance.unsubscribeCrosshairMove(crosshair)
      instance.remove()
      chart.current = null
      candleSeries.current = lineSeries.current = pulse.current = volume.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const candle = candleSeries.current, line = lineSeries.current, dot = pulse.current, vol = volume.current
    if (!candle || !line || !dot || !vol) return
    const c = colors.current
    candle.setData(bars.map((bar) => {
      const time = bar.t as UTCTimestamp
      return 'c' in bar ? {
        time, open: bar.o / MICRO, high: bar.h / MICRO, low: bar.l / MICRO, close: bar.c / MICRO,
        ...(bar.ref ? { color: c.ref, wickColor: c.ref } : {}),
      } : { time }
    }))
    const closes = bars.map((bar) => 'c' in bar ? { time: bar.t as UTCTimestamp, value: bar.c / MICRO } : { time: bar.t as UTCTimestamp })
    line.setData(closes.map((point, i) => {
      const bar = bars[i]
      const next = closes[i + 1]
      // Lightweight Charts connects line values across whitespace. Hide the segment leaving a gap edge.
      if ('value' in point && next && !('value' in next)) return { ...point, color: 'transparent' }
      return 'c' in bar && bar.ref ? { ...point, color: c.ref } : point
    }))
    dot.setData(closes)
    vol.setData(bars.map((bar) => {
      const time = bar.t as UTCTimestamp
      return 'c' in bar ? { time, value: bar.v, color: bar.ref ? c.refVol : bar.vb >= bar.vs ? c.upVol : c.downVol } : { time }
    }))
    const frame = bars.length ? `${tf}:${bars.length > 5 ? 'history' : 'live'}` : null
    if (frame && renderedTimeframe.current !== frame) {
      chart.current?.timeScale().applyOptions({ secondsVisible: false })
      chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 120), to: bars.length + 6 })
    }
    renderedTimeframe.current = frame
  }, [bars, tf])

  useLayoutEffect(() => {
    candleSeries.current?.applyOptions({ visible: style === 'candles' })
    lineSeries.current?.applyOptions({ visible: style === 'line' })
    pulse.current?.applyOptions({ visible: style === 'candles' })
  }, [style])

  useLayoutEffect(() => {
    const instance = chart.current
    const main = style === 'line' ? lineSeries.current : candleSeries.current
    if (!instance || !main || !host.current) return
    const css = getComputedStyle(host.current)
    const lines: IPriceLine[] = levels.filter((level) => level.price > 0).map((level) => {
      const isPrivate = level.kind === 'private' || level.kind === 'preview'
      const color = css.getPropertyValue(LEVEL_COLORS[level.kind]).trim()
      const line = main.createPriceLine({
        price: (level.draggable && drag.current?.kind === level.kind ? drag.current.price : level.price) / MICRO,
        color: level.kind === 'exposed' ? `color-mix(in srgb, ${color} 38%, ${colors.current.ground})` : color,
        lineWidth: isPrivate ? 2 : 1,
        lineStyle: isPrivate ? LineStyle.Dashed : level.kind === 'liq' || level.kind === 'exposed' ? LineStyle.Dotted : LineStyle.Solid,
        axisLabelVisible: false,
      })
      if (level.draggable) activeLine.current = line
      return line
    })
    return () => {
      activeLine.current = null
      if (chart.current === instance) lines.forEach((line) => main.removePriceLine(line))
    }
  }, [levels, style])

  useLayoutEffect(() => {
    const main = style === 'line' ? lineSeries.current : candleSeries.current
    if (!main) return
    main.applyOptions({ autoscaleInfoProvider: main.options().autoscaleInfoProvider })
  }, [levels, style])

  useLayoutEffect(() => {
    drag.current = null
  }, [editableKind])

  useLayoutEffect(() => {
    const instance = chart.current
    const pane = instance?.panes()[0]
    const button = grip.current
    if (!editable || !button || !instance || !pane) return
    let frame: number | null = null
    const position = () => {
      frame = null
      const value = (drag.current?.price ?? editable.price) / MICRO
      const y = mainSeries()?.priceToCoordinate(value)
      button.hidden = y == null || y < 0 || y > pane.getHeight()
      if (button.hidden) return
      button.style.transform = `translateY(${y}px)`
      button.style.right = `${instance.priceScale('right').width()}px`
    }
    // Keep the HTML handle aligned as the pane redraws after data changes, panning or scaling.
    const primitive = { updateAllViews: () => { frame ??= requestAnimationFrame(position) } }
    pane.attachPrimitive(primitive)
    primitive.updateAllViews()
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      if (chart.current === instance) pane.detachPrimitive(primitive)
    }
  }, [editable])

  const tick = MICRO / 10 ** market().priceDecimals
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const point = drag.current
    const rect = host.current?.getBoundingClientRect()
    const pane = chart.current?.panes()[0]?.getHeight()
    if (!point || point.pointerId !== event.pointerId || !rect || !pane || (point.initial === point.price && Math.abs(event.clientY - point.startY) < 3)) return
    const value = mainSeries()?.coordinateToPrice(Math.max(0, Math.min(pane, event.clientY - rect.top - point.offsetY)))
    if (value == null) return
    const price = Math.max(tick, Math.round(value * MICRO / tick) * tick)
    if (!Number.isSafeInteger(price) || price === point.price) return
    dragged.current = true
    point.price = price
    activeLine.current?.applyOptions({ price: price / MICRO })
    setDragPreview({ kind: point.kind, price })
  }
  const finish = (event: PointerEvent<HTMLButtonElement>, drop = false) => {
    if (drag.current?.pointerId !== event.pointerId) return
    const { kind, price, initial } = drag.current
    drag.current = null
    setDragPreview(null)
    if (drop && editable?.kind === kind && initial !== price) props.onStopDrop(kind, price)
    else activeLine.current?.applyOptions({ price: (editable?.price ?? initial) / MICRO })
  }
  const change = readout && readout.o > 0 ? (readout.c / readout.o - 1) * 100 : null

  const stopGrip = editable && displayed !== undefined && <button type="button" ref={grip} className="chart-stop-grip" hidden
    aria-label={`Drag ${editable.label} trigger, or use up and down arrow keys`} title="Drag to adjust the trigger draft"
    onPointerDown={(event) => {
      const origin = mainSeries()?.priceToCoordinate(editable.price / MICRO)
      const top = host.current?.getBoundingClientRect().top
      if (drag.current || event.button !== 0 || origin == null || top == null) return
      event.currentTarget.setPointerCapture(event.pointerId)
      dragged.current = false
      drag.current = { pointerId: event.pointerId, startY: event.clientY, offsetY: event.clientY - top - origin,
        price: editable.price, initial: editable.price, kind: editable.kind }
    }}
    onPointerMove={move} onPointerUp={(event) => { move(event); finish(event, true) }} onPointerCancel={finish} onLostPointerCapture={finish}
    onClick={(event) => {
      if (dragged.current) event.preventDefault()
      dragged.current = false
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') dragged.current = false
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      event.preventDefault()
      const price = Math.round(editable.price / tick) * tick + (event.key === 'ArrowUp' ? tick : -tick)
      if (price > 0 && Number.isSafeInteger(price)) props.onStopDrop(editable.kind, price)
    }}><span><GripHorizontal size={13} aria-hidden="true" />{editable.label} {fmtPrice(displayed)}</span></button>

  return (
    <Box className="chart-frame">
      <Box className="chart-canvas" ref={host} role="img" aria-label={`${market().label} price chart, volume and price levels`} />
      {readout && <div className="chart-ohlcv" aria-label="Candle open, high, low, close, volume and change">
        {(['o', 'h', 'l', 'c'] as const).map((key) => <span key={key}><b>{key.toUpperCase()}</b>{fmtPrice(readout[key])}</span>)}
        <span><b>V</b>{compactUsd(readout.v)}</span>
        {change !== null && <span className={change >= 0 ? 'long' : 'short'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</span>}
      </div>}
      {editable?.kind === 'private' && stopGrip ? <Popover.Trigger>{stopGrip}</Popover.Trigger> : stopGrip}
      {!bars.length && (
        <Flex className="chart-empty muted" direction="column" align="center" justify="center" gap="3" role="status">
          {loading && <Skeleton width="84px" height="5px" aria-hidden="true" />}
          <Text>Waiting for market data</Text>
        </Flex>
      )}
    </Box>
  )
}
