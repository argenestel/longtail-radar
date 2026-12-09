import { useState } from 'react'
import { Button, Flex, Switch, Text } from '@radix-ui/themes'
import { LockKeyhole } from 'lucide-react'
import { fmtPrice, type Market } from '../../markets'
import { parseScaled, pnl, quote } from '../../darkMath'
import { DecimalField, Help } from '../Controls'
import { signedUsd } from './helpers'

// Distances from the mark. Stops stay inside a 10× position's ~5% liquidation distance.
const TAKE_MOVES = [1, 2, 5, 10] as const
const STOP_MOVES = [1, 2, 3, 5] as const

export type TriggerKind = 'stop' | 'take'

type Props = {
  m: Market
  /** The side of the position the levels will protect. */
  isLong: boolean
  /** The mark: levels must sit on the right side of it, and presets are measured from it. */
  mark: bigint | null
  spread: bigint
  /** The position after the order (or the current one), for the PnL estimate. */
  entry: bigint | null
  lots: bigint | null
  /** The account's collateral after the order, for the PnL as a share of it. */
  collateral: bigint | null
  /** Levels the position has now, kept when a field is blank. */
  current: { stop: bigint; take: bigint } | null
  liquidation: bigint | null
  text: Record<TriggerKind, string>
  setText: (kind: TriggerKind, value: string) => void
  parsed: Record<TriggerKind, bigint | null>
  problems: Record<TriggerKind, string>
  /** Levels the order removes. */
  cleared: Record<TriggerKind, boolean>
  setCleared: (kind: TriggerKind, cleared: boolean) => void
  /** Why the levels cannot be set (closing to flat). */
  disabled?: string
}

/** A price `pct` percent from `from`, as input text at the market's precision. */
function moved(from: bigint, pct: number, up: boolean, m: Market) {
  return fmtPrice(from * BigInt(up ? 100 + pct : 100 - pct) / 100n, m).replace(/[$,]/g, '')
}

const percent = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}%`

/**
 * Take-profit and stop-loss for a hidden order. Each is a price with one-tap distances from the mark and the PnL if
 * it fires (at the mark less the spread). Both are stored encrypted with the position; MPC compares them with the
 * mark, so nobody sees them.
 */
export function Triggers(props: Props) {
  const { m, isLong, mark, spread, entry, lots, collateral, current, liquidation, text, setText, parsed, problems, cleared, setCleared, disabled } = props
  const [shown, setShown] = useState(false)
  const has = !!current && (current.stop > 0n || current.take > 0n)
  const open = !disabled && (shown || !!text.stop || !!text.take || cleared.stop || cleared.take)
  // Only a liquidation on the losing side of the entry is meaningful (an unfunded order projects one past it).
  const liq = liquidation && entry && (isLong ? liquidation < entry : liquidation > entry) ? liquidation : null
  const toggle = (on: boolean) => {
    setShown(on)
    if (!on) for (const kind of ['stop', 'take'] as const) { setText(kind, ''); setCleared(kind, false) }
  }
  const level = (kind: TriggerKind) => cleared[kind] ? 0n : parsed[kind] || (!text[kind] && current ? current[kind] : 0n)
  const stopLevel = level('stop')
  const liqFirst = !!liq && !!stopLevel && (isLong ? stopLevel <= liq : stopLevel >= liq)
  // A level the position keeps (blank field) that the mark has already crossed: the next check, which also runs before
  // any order, closes the position there. Not an input error, so it never blocks the order.
  const crossed = (kind: TriggerKind) => {
    const existing = current?.[kind] ?? 0n
    if (!existing || !mark || text[kind] || cleared[kind] || disabled) return false
    return (kind === 'stop') === isLong ? mark <= existing : mark >= existing
  }
  // Settling runs before every order, so the crossed level closes the position first: clearing or replacing it now
  // cannot prevent that, so no actions are offered here.
  const crossedNotes = (['stop', 'take'] as const).filter(crossed).map((kind) => (
    <Text key={kind} as="p" size="1" className="dark-warn trigger-crossed" role="status">
      {kind === 'stop' ? 'Stop-loss' : 'Take-profit'} {fmtPrice(current![kind], m)} is crossed: the next check or order closes
      the position there first.
    </Text>
  ))

  const row = (kind: TriggerKind) => {
    const isTake = kind === 'take'
    const up = isTake === isLong
    const label = isTake ? 'Take-profit' : 'Stop-loss'
    const existing = current?.[kind] ?? 0n
    const value = level(kind)
    const exit = value && lots && entry ? pnl({ lots, entry, isLong }, quote(value, spread, !isLong)) : null
    const share = exit !== null && collateral && collateral > 0n ? Number(exit * 10_000n / collateral) / 100 : null
    const problem = problems[kind] || (kind === 'stop' && liqFirst ? `Liquidation (≈ ${fmtPrice(liq!, m)}) comes first.` : '')
    const id = `dark-${kind}`
    return (
      <div className="trigger-row" data-kind={kind}>
        <DecimalField id={id} label={label} value={text[kind]} unit="USD" describedBy={`${id}-hint`}
          onChange={(next) => { setCleared(kind, false); setText(kind, next) }}
          invalid={parsed[kind] === null || !!problems[kind]} />
        <div className="presets" role="group" aria-label={`${label}: distance from the mark`}>
          {(isTake ? TAKE_MOVES : STOP_MOVES).map((pct) => {
            const next = mark ? moved(mark, pct, up, m) : ''
            const price = next ? parseScaled(next, 6) : null
            const pastLiq = !isTake && !!liq && !!price && (isLong ? price <= liq : price >= liq)
            return <Button key={pct} type="button" size="1" disabled={!mark || pastLiq} title={pastLiq ? 'Past the liquidation price' : undefined}
              aria-pressed={!!price && parsed[kind] === price} onClick={() => { setCleared(kind, false); setText(kind, next) }}>{up ? '+' : '−'}{pct}%</Button>
          })}
        </div>
        <Flex id={`${id}-hint`} justify="between" align="center" gap="2" className="trigger-outcome">
          <Text size="1" className={problem ? 'dark-warn' : 'muted'}>
            {problem || (cleared[kind] ? 'Removed with this order'
              : existing && !text[kind] ? `Current ${fmtPrice(existing, m)}`
              : `${up ? 'Above' : 'Below'} the mark${mark ? ` (${fmtPrice(mark, m)})` : ''}`)}
          </Text>
          <Flex align="center" gap="2">
            {exit !== null && <Text size="1" className={exit >= 0n ? 'long' : 'short'}>
              {signedUsd(exit)}{share !== null ? ` · ${percent(share)}` : ''}
            </Text>}
            {existing > 0n && (cleared[kind]
              ? <Button type="button" size="1" variant="ghost" color="gray" onClick={() => setCleared(kind, false)}>Undo</Button>
              : <Button type="button" size="1" variant="ghost" color="gray" aria-label={`Remove the ${label.toLowerCase()}`}
                onClick={() => { setText(kind, ''); setCleared(kind, true) }}>Remove</Button>)}
          </Flex>
        </Flex>
      </div>
    )
  }

  return (
    <div className="dark-triggers ticket-exits" data-open={open || undefined}>
      <Flex justify="between" align="center" gap="2">
        <Flex align="center" gap="2" className="dark-triggers-title">
          <LockKeyhole size={14} aria-hidden="true" />
          <Text as="label" htmlFor="dark-triggers-toggle">Take-profit / stop-loss</Text>
          <Help label="About hidden take-profit and stop-loss" text="Optional exits stored encrypted with your position. Every few seconds Arcium MPC compares them with the mark; when one is crossed, the position closes at the mark less the spread. Nobody, including the keeper, sees the levels. The PnL shown is that exit; the percentage is of the account’s collateral." />
        </Flex>
        <Switch id="dark-triggers-toggle" size="1" checked={open} disabled={!!disabled} aria-describedby={disabled ? 'dark-triggers-note' : undefined} onCheckedChange={toggle} />
      </Flex>
      {crossedNotes}
      {disabled ? <Text id="dark-triggers-note" size="1" className="muted">{disabled}</Text>
        : !open ? has && current && <Text size="1" className={liqFirst ? 'dark-warn' : 'muted'}>
          {current.take ? `TP ${fmtPrice(current.take, m)}` : 'No TP'} · {current.stop ? `SL ${fmtPrice(current.stop, m)}` : 'no SL'}
          {liqFirst && ` · liquidation (≈ ${fmtPrice(liq!, m)}) comes before the stop`}
        </Text>
        : <>{row('take')}{row('stop')}{has && <Text size="1" className="muted">Blank keeps the current level.</Text>}</>}
    </div>
  )
}
