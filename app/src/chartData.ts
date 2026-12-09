import type { Candle, Timeframe } from './marketApi'
import type { Point } from './types'

const MAX_BARS = 400
const MAX_BRIDGED_INTERVALS = 5

type SourceBar = Candle & { unobserved?: true }
export type ChartBar = Candle | { t: number }

function makeCandle(t: number, mark: number, open: number, ref?: true): Candle {
  return { t, o: open, h: Math.max(open, mark), l: Math.min(open, mark), c: mark, v: 0, vb: 0, vs: 0, n: 0, first: mark, ref }
}

/** Buckets local marks when the indexer is unavailable. */
function candlesFromHistory(history: Point[], tf: Timeframe): Candle[] {
  const candles: Candle[] = []
  let previous: Point | undefined
  for (const point of [...history].sort((a, b) => a.t - b.t)) {
    if (!(point.price > 0)) continue
    const t = Math.floor(point.t / (tf * 1000)) * tf
    const last = candles.at(-1)
    if (last?.t === t) {
      if (last.ref && !point.ref) {
        candles[candles.length - 1] = makeCandle(t, point.price, point.price)
      } else {
        if (last.ref !== point.ref) continue
        last.h = Math.max(last.h, point.price)
        last.l = Math.min(last.l, point.price)
        last.c = point.price
      }
    } else {
      const adjacent = previous && previous.ref === point.ref && point.t - previous.t <= MAX_BRIDGED_INTERVALS * tf * 1000
      candles.push(makeCandle(t, point.price, adjacent && last ? last.c : point.price, point.ref))
    }
    previous = point
  }
  return candles.slice(-MAX_BARS)
}

function tagIndexerGaps(candles: Candle[]): SourceBar[] {
  const hasFirstMarks = candles.some((candle) => candle.first !== undefined)
  let lastMark: Candle | undefined
  return candles.map((candle) => {
    if (candle.ref) return candle
    // Older API responses can only identify carries by their flat OHLC and lack of fills.
    const legacyCarry = lastMark && !candle.n && candle.o === lastMark.c
      && candle.h === candle.o && candle.l === candle.o && candle.c === candle.o
    if (candle.first === undefined && (hasFirstMarks || legacyCarry)) {
      return { ...candle, unobserved: true }
    }
    lastMark = candle
    return candle
  })
}

/** Folds in the latest on-chain mark between indexer polls. */
function withLiveMark(candles: SourceBar[], tf: Timeframe, mark: number, observedAt: number | null): SourceBar[] {
  if (!(mark > 0) || !observedAt) return candles
  const t = Math.floor(observedAt / (tf * 1000)) * tf
  const last = candles.findLast((candle) => !candle.unobserved)
  if (last && t < last.t) return candles
  const earlier = candles.filter((candle) => candle.t < t)
  if (last?.t === t && !last.ref) {
    return [...earlier, { ...last, h: Math.max(last.h, mark), l: Math.min(last.l, mark), c: mark }]
  }
  const open = last && !last.ref && t - last.t <= MAX_BRIDGED_INTERVALS * tf ? last.c : mark
  return [...earlier, makeCandle(t, mark, open)]
}

function reopenAfterBreak(candle: Candle, priorClose: number, gap: boolean): Candle {
  if (candle.ref) return candle
  const jumped = Math.abs(candle.o - priorClose) > priorClose * 0.02
  const legacyCarry = gap && candle.first === undefined && candle.o === priorClose
  if (!jumped && !legacyCarry) return candle
  // Old indexers only provide OHLC, so use the close as the fallback for the first mark.
  const open = candle.first ?? candle.c
  if (open === candle.o) return candle
  return {
    ...candle, o: open,
    h: candle.h === candle.o ? Math.max(open, candle.c) : Math.max(candle.h, open),
    l: candle.l === candle.o ? Math.min(open, candle.c) : Math.min(candle.l, open),
  }
}

export function chartBars(indexed: Candle[] | null, history: Point[], tf: Timeframe, mark: number, observedAt: number | null): ChartBar[] {
  const source = indexed?.length ? tagIndexerGaps(indexed) : candlesFromHistory(history, tf)
  const candles = withLiveMark(source, tf, mark, observedAt)
  const bars: ChartBar[] = []
  let last: Candle | undefined
  let pending: Candle[] = []
  const maxGap = MAX_BRIDGED_INTERVALS * tf

  for (const candle of candles) {
    if (candle.unobserved) {
      pending.push(candle)
      continue
    }
    const gap = !!last && candle.t - last.t > maxGap
    const fromReference = last?.ref && !candle.ref
    if (last && (gap || fromReference)) {
      // Adjacent reference and devnet buckets still need a slot to break the series.
      const start = Math.min(last.t + tf, (last.t + candle.t) / 2)
      for (let t = Math.max(start, candle.t - MAX_BARS * tf); t < candle.t; t += tf) bars.push({ t })
      bars.push(reopenAfterBreak(candle, last.c, gap))
    } else {
      if (last && !last.ref && !candle.ref) bars.push(...pending)
      bars.push(candle)
    }
    pending = []
    last = candle
  }

  const tail = pending.at(-1)
  if (last && !last.ref && tail && tail.t - last.t <= maxGap) bars.push(...pending)
  return bars
}
