import { useId, useState, type ReactElement } from 'react'
import { Button, Checkbox, Flex, Heading, Popover, Text, Tooltip } from '@radix-ui/themes'
import { MICRO, solFeeReason } from '../config'
import { money } from '../format'
import { stopStatusLabel } from '../ghost'
import { usePositionStopDraft, type StopLegsDraft } from '../hooks/useOrderTicket'
import { hasCurrentStop, KEEPER_TOPUP, type MarketAccount } from '../hooks/useShroudEngine'
import type { Shroud } from '../hooks/useShroud'
import { fmtPrice as px } from '../markets'
import { breakevenTrigger } from '../orderMath'
import { kindLabel, type StopKind } from '../stopLegs'
import { Choice, DecimalField } from './Controls'

/**
 * Take-profit and stop-loss rows for a private stop, like the hidden ticket's triggers: each row is a price with
 * one-tap distances from the reference and the PnL if it fires. A blank row is not set. Both can be on: whichever
 * fires first closes the position and ends the other.
 */
export function StopFields({ draft, referenceLabel, breakeven }: { draft: StopLegsDraft; referenceLabel: string; breakeven?: string }) {
  const id = useId()
  const { reference, slip, setSlip } = draft
  const row = (kind: StopKind) => {
    const leg = draft.legs[kind]
    const label = kindLabel(kind)
    const inputId = `${id}-${kind}-trigger`
    const breakevenPrice = Math.round(Number(breakeven) * MICRO)
    const breakevenReason = !reference ? 'Wait for a current mark.' : (leg.below ? breakevenPrice >= reference : breakevenPrice <= reference)
      ? `Breakeven must be ${leg.below ? 'below' : 'above'} the ${referenceLabel} for a ${label.toLowerCase()}.` : ''
    const removed = !leg.on && leg.saved !== null
    const hint = leg.validation || leg.warning || (removed ? 'Removed when you update'
      : leg.on ? `${leg.below ? 'Below' : 'Above'} the ${referenceLabel}${reference ? ` (${px(reference)})` : ''}`
      : leg.saved === null ? 'Not set' : '')
    return (
      <div className="stop-leg" data-kind={kind} data-on={leg.on || undefined}>
        <DecimalField id={inputId} label={label} value={leg.text} onChange={(value) => draft.setText(kind, value)} unit="USD"
          describedBy={`${inputId}-hint`} invalid={!!leg.validation} onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            draft.revert(kind)
          }} />
        <div className="presets" data-breakeven={(breakeven && kind === 'sl') || undefined} role="group" aria-label={`${label}: distance from the ${referenceLabel}`}>
          {leg.presets.map((percent) => (
            <Button key={percent} aria-pressed={leg.presetPct === percent} type="button" disabled={!reference} onClick={() => draft.setPreset(kind, percent)}
              size="1" variant="outline" color="gray">{leg.below ? '−' : '+'}{percent}%</Button>
          ))}
          {breakeven && kind === 'sl' && <Tooltip content={breakevenReason || 'Use the breakeven price after spread and fees.'}>
            <span className="breakeven" tabIndex={breakevenReason ? 0 : undefined}><Button type="button" variant="outline" color="cyan" size="1" disabled={!!breakevenReason} onClick={() => draft.setText(kind, breakeven)}>Breakeven</Button></span>
          </Tooltip>}
        </div>
        <Flex id={`${inputId}-hint`} justify="between" align="center" gap="2" className="stop-leg-outcome">
          <Text size="1" color={!leg.validation && leg.warning ? 'amber' : undefined} className={leg.validation ? 'short' : leg.warning ? undefined : 'muted'}>{hint}</Text>
          <Flex align="center" gap="2">
            {leg.valid && <Text size="1" className={`ticket-number ${leg.impact >= 0 ? 'long' : 'short'}`} aria-label={`PnL at ${label.toLowerCase()}`}>{money(leg.impact)}</Text>}
            {removed ? <Button type="button" size="1" variant="ghost" color="gray" onClick={() => draft.revert(kind)}>Undo</Button>
              : leg.on && <Button type="button" size="1" variant="ghost" color="gray" aria-label={`Remove the ${label.toLowerCase()}`} onClick={() => draft.remove(kind)}>Remove</Button>}
          </Flex>
        </Flex>
      </div>
    )
  }
  return (
    <>
      {row('tp')}
      {row('sl')}
      <div className="stop-estimates">
        <Flex justify="between" align="center" gap="2"><Text as="label" className="label" htmlFor={`${id}-slippage`}>Stop slippage</Text><Choice id={`${id}-slippage`} value={String(slip)} onChange={(next) => setSlip(Number(next))} options={[['50', '0.5%'], ['100', '1%'], ['200', '2%']]} /></Flex>
      </div>
    </>
  )
}

export function PrivateStopEditor({ app, row, children }: { app: Shroud; row: MarketAccount; children: ReactElement }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger>{children}</Popover.Trigger>
      <Popover.Content aria-label={`Edit private stop for ${row.instrument.label}`} className="trade-popover" align="end" collisionPadding={10} onOpenAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.id.endsWith('-trigger')) event.preventDefault()
        }}>
        {open && <InlineStopEditor app={app} row={row} onDone={() => setOpen(false)} />}
      </Popover.Content>
    </Popover.Root>
  )
}

type EditorProps = { app: Shroud; row: MarketAccount; onDone?: () => void }
type PositionDraft = Shroud['positionStop']

export function InlineStopEditor({ app, row, onDone, draft }: EditorProps & { draft?: PositionDraft }) {
  const key = `${row.venue.trader.toBase58()}:${row.trader?.positionEpoch}`
  return draft ? <Editor key={key} app={app} row={row} onDone={onDone} draft={draft} />
    : <EditorWithLocalDraft key={key} app={app} row={row} onDone={onDone} />
}

function EditorWithLocalDraft({ app, row, onDone }: EditorProps) {
  const draft = usePositionStopDraft(row, app)
  return <Editor app={app} row={row} onDone={onDone} draft={draft} />
}

function Editor({ app, row, onDone, draft }: EditorProps & { draft: PositionDraft }) {
  const { trader, market, instrument } = row
  const [topUp, setTopUp] = useState(false)
  // Only legs armed for this position count: a stale one is listed below and canceled with the update.
  const live = hasCurrentStop(row)
  const breakeven = trader?.entry && market ? (breakevenTrigger(trader.entry, trader.baseLots > 0, market.halfSpreadBps, instrument.priceDecimals) / MICRO).toFixed(instrument.priceDecimals) : undefined
  const reason = app.busy ? 'Transaction pending.' : app.configured !== true ? (app.configured === null ? 'Checking private stop availability…' : 'Private stops are unavailable.')
    : row.stale ? 'Wait for a current mark.' : solFeeReason(app.balance) || draft.validation
  const unchanged = !draft.edits.length
  const arming = draft.edits.some((edit) => edit.price !== null)
  const submit = async () => {
    const result = await app.armStops(row, draft.edits, draft.slip, topUp && app.canTopUpKeeper && arming)
    if (result?.signature) { draft.markSaved(); onDone?.() }
  }
  // Legs the price rows can't show: fired ones (waiting for the close), unreadable ones, and stale ones.
  const others = [
    ...draft.fired.map((leg) => ({ leg, name: `${kindLabel(leg.kind!)} (leg ${leg.slot + 1})`,
      text: `Fired at ${px(leg.trigger!.price, instrument)} (${leg.stop ? stopStatusLabel(leg.stop, app.slot).toLowerCase() : 'fired'}): the keeper closes the position at the next execution.` })),
    ...draft.unreadable.map((leg) => ({ leg, name: `Leg ${leg.slot + 1}`,
      text: `Encrypted stop (${leg.stop ? stopStatusLabel(leg.stop, app.slot).toLowerCase() : 'arming'}): this browser has no copy of its level.` })),
    ...draft.stale.map((leg) => ({ leg, name: `Leg ${leg.slot + 1}`,
      text: 'Armed for an earlier position: it can never execute and is canceled with your next update.' })),
  ]
  return (
    <>
      {onDone && <Heading size="3">{live ? 'Edit private stop' : 'Add private stop'}</Heading>}
      {others.map(({ leg, name, text }) => leg.stop && (
        <Flex key={leg.slot} justify="between" align="center" gap="2" className="stop-leg-unreadable" data-slot={leg.slot}>
          <Text size="1" className="muted"><strong>{name}</strong> · {text}</Text>
          <Button type="button" size="1" variant="ghost" color="gray" disabled={!!app.busy} aria-label={`Cancel ${name.toLowerCase()} · ${instrument.label}`}
            onClick={() => void app.cancelStop(leg.stop!)}>Cancel</Button>
        </Flex>
      ))}
      <StopFields draft={draft} referenceLabel="mark" breakeven={breakeven} />
      {draft.slipChanged && <Text size="1" className="muted">The new slippage re-arms each leg this browser can read at its current level.</Text>}
      {app.canTopUpKeeper && arming && <Text as="label" size="1" className="reduce-only muted"><Checkbox size="1" color="gray" checked={topUp} onCheckedChange={(value) => setTopUp(value === true)} /> Add {KEEPER_TOPUP} SOL to in-tab keeper</Text>}
      <Button type="button" data-stop-submit color="cyan" size="1" disabled={!!reason || unchanged} onClick={() => void submit()}>
        {app.busy ? 'Transaction pending…' : live ? 'Update private stop' : 'Arm private stop'}
      </Button>
      {reason && <Text size="1" className="muted" role="status">{reason}</Text>}
    </>
  )
}
