import type { ReactNode } from 'react'
import { Badge, Button, Flex, Heading, Switch, Text, Tooltip } from '@radix-ui/themes'
import { Check, LockKeyhole } from 'lucide-react'
import { isDevnet } from '../config'
import { fireExpired, STATUS, type GhostStopState } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { KEEPER_ACTION_MIN, KEEPER_MIN, KEEPER_TOPUP, type LegState } from '../hooks/useShroudEngine'
import { findStopProof, stopProofHref } from '../proofRoute'
import { fmtPrice as px } from '../markets'
import { kindLabel } from '../stopLegs'

/** The selected market's private stop: up to two legs (take-profit and stop-loss), each with its own lifecycle. */
export function PrivateStopDetails({ app }: { app: Shroud }) {
  const { delegated, busy, keeperBal, keeperOn, keeperWorking, live } = app
  const legs = app.legs.filter((leg) => leg.stop || leg.pending)
  if (!legs.length) {
    return (
      <Flex className="panel-empty" direction="column" align="center" gap="3">
        <LockKeyhole size={20} aria-hidden="true" />
        <Text>No private stop<small>{app.owner ? 'Turn on Private stop in the order ticket.' : 'Connect a wallet to see your private stop.'}</small></Text>
        {delegated && <Automation><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button></Automation>}
      </Flex>
    )
  }
  const keeperLow = isDevnet && keeperBal < KEEPER_ACTION_MIN
  const both = legs.filter((leg) => leg.live).length > 1
  return (
    <div className="details">
      {both && <Text size="1" className="muted">Whichever fires first closes the position; the other then ends.</Text>}
      {legs.map((leg) => <LegDetails key={leg.slot} app={app} leg={leg} />)}
      {isDevnet && live && keeperLow && <Text size="1" className="muted" id="keeper-funds-hint">Shroud’s operator checks private stops. To run checks from this tab as well, use Fund keeper under Automation.</Text>}
      <Automation>
        <dl className="automation-metrics">
          {isDevnet && <div><dt>Keeper balance</dt><dd>{keeperBal.toFixed(4)} SOL</dd></div>}
          {legs.map((leg) => leg.stop && <div key={leg.slot}><dt>{legTitle(leg)} slippage</dt><dd>{leg.stop.slippageBps / 100}%</dd></div>)}
          <div><dt>Trading permission</dt><dd>{delegated ? 'Shroud, close only' : 'Your wallet'}</dd></div>
        </dl>
        {isDevnet && <Flex align="center" gap="2" wrap="wrap">
          <Tooltip content="Keep this tab open to check and execute your private stop.">
            <Text as="label" highContrast><Flex as="span" align="center" gap="2"><Switch size="1" color="cyan" checked={keeperOn} onCheckedChange={app.setKeeperOn} /> In-tab keeper</Flex></Text>
          </Tooltip>
          {keeperWorking && <Text className="label" role="status">Keeper transaction pending</Text>}
        </Flex>}
        <Flex gap="2" wrap="wrap">
          {isDevnet && app.mode === 'wallet' && keeperBal < KEEPER_MIN && live && <Tooltip content={`Top up the keeper with ${KEEPER_TOPUP} SOL.`}><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.fundKeeper()}>Fund keeper</Button></Tooltip>}
          {delegated && !live && <Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>}
        </Flex>
      </Automation>
    </div>
  )
}

const legTitle = (leg: LegState) => leg.kind ? kindLabel(leg.kind) : 'Private stop'

function LegDetails({ app, leg }: { app: Shroud; leg: LegState }) {
  const { busy, keeperWorking, keeperBal } = app
  const { stop, trigger, fired, live } = leg
  const title = <Heading as="h3" size="2" className="private">{legTitle(leg)}</Heading>
  if (leg.pending || !stop) {
    return (
      <section className="stop-leg-details" aria-label={legTitle(leg)} role="status">
        <Flex align="center" gap="3" wrap="wrap">{title}
          <Badge color="cyan">{leg.pending?.kind === 'canceling' ? 'Canceling…' : 'Arming…'}</Badge>
          {trigger && <Text className="private">{trigger.isTp ? 'TP' : 'SL'} {px(trigger.price)}</Text>}
        </Flex>
      </section>
    )
  }
  const executed = stop.status === 4
  const status = executed ? 'Closed' : STATUS[stop.status]
  const address = stop.address.toBase58()
  const proof = executed ? findStopProof(app.proofs, address, stop.createdSlot) : undefined
  const checks = stop.checks + (fired ? 1 : 0)
  const triggerText = trigger ? `${trigger.isTp ? 'TP' : 'SL'} ${px(trigger.price)}`
    : fired ? 'Revealed level unavailable' : live ? 'Encrypted (readable only in the browser that armed it)' : 'Never revealed'
  // The current step moves forward only: an armed stop that has been checked stays at "Checking".
  const current = stop.status === 4 ? proof ? 'Proof' : 'Closed'
    : stop.status === 3 ? 'Fired'
    : stop.status === 2 || (stop.status === 1 && checks > 0) ? 'Checking'
    : stop.status === 1 ? 'Armed' : null
  const steps = [
    { label: 'Encrypted', done: true }, { label: 'Armed', done: true },
    { label: 'Checking', done: fired || executed },
    { label: 'Fired', done: fired }, { label: 'Closed', done: executed },
    { label: 'Proof', done: !!proof },
  ]
  const keeperLow = isDevnet && keeperBal < KEEPER_ACTION_MIN
  const actionReady = isDevnet ? !keeperWorking && !keeperLow : !busy
  const pendingAt = app.pendingAt?.stop === address ? app.pendingAt.at : null
  const eventLabel = describeStop(stop, pendingAt, app.now, app.slot)
  return (
    <section className="stop-leg-details" aria-label={legTitle(leg)}>
      <Flex align="center" gap="3" wrap="wrap">{title}
        <Badge color={live && !leg.matches ? 'gray' : 'cyan'}>{live && !leg.matches ? 'Ended' : status}</Badge>
        <Text className="muted" role="status" aria-live="polite">{live && !leg.matches ? 'The position changed or closed; this leg can no longer execute.' : eventLabel}</Text>
      </Flex>
      <ol className="lifecycle" aria-label={`${legTitle(leg)} lifecycle`}>
        {steps.map(({ label, done }) => <li key={label} data-complete={done || undefined} aria-current={label === current ? 'step' : undefined}>{done && <Check size={13} aria-hidden="true" />}{label}</li>)}
      </ol>
      <dl className="details-metrics">
        <div><dt>Your trigger</dt><dd className={trigger ? trigger.revealed ? undefined : 'private' : 'muted'}>{triggerText}</dd></div>
        <div><dt>Private checks</dt><dd>{checks}</dd></div>
      </dl>
      <Flex gap="2" wrap="wrap">
        {leg.canExecute && <Button size="1" variant="outline" color="gray" disabled={!actionReady} aria-describedby={keeperLow ? 'keeper-funds-hint' : undefined} onClick={() => void app.executeNow(stop)}>Close now</Button>}
        {leg.canCheck && <Tooltip content={isDevnet ? 'Runs a private check from the in-tab keeper.' : 'Runs a private check now. Your wallet pays the network fee.'}><Button size="1" variant="outline" color="gray" disabled={!actionReady || app.markStale} onClick={() => void app.checkNow(stop)}>{stop.status === 2 ? 'Retry check' : 'Check now'}</Button></Tooltip>}
        {live && <Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.cancelStop(stop)}>Cancel {leg.kind ? kindLabel(leg.kind).toLowerCase() : 'stop'}</Button>}
        {executed && <Button size="1" variant="soft" color="cyan" asChild><a href={stopProofHref(address, stop.createdSlot)}>View proof</a></Button>}
        {leg.canRetire && <Tooltip content="This leg can no longer execute. Retiring ends it so a new one can be armed."><Button size="1" variant="outline" color="gray" disabled={!actionReady} onClick={() => void app.retireNow(stop)}>Retire</Button></Tooltip>}
        {!live && <Tooltip content="Remove this finished stop and get its account deposit back."><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.clearStop(stop)}>Clear</Button></Tooltip>}
      </Flex>
    </section>
  )
}

function Automation({ children }: { children: ReactNode }) {
  return (
    <details className="automation">
      <Text asChild size="2" weight="medium"><summary>Automation</summary></Text>
      <Flex direction="column" gap="2" pt="2">{children}</Flex>
    </details>
  )
}

function describeStop(stop: GhostStopState, pendingAt: number | null, now: number, slot: number) {
  if (fireExpired(stop, slot)) return 'Fired, not filled (expired)'
  switch (stop.status) {
    case 1: return stop.checks ? `Not triggered at ${px(stop.lastCheckMark)}` : 'Awaiting first check'
    case 2: {
      // Elapsed time from this tab's own request, or estimated from slots when another keeper queued it.
      const seconds = pendingAt ? (now - pendingAt) / 1000 : stop.pendingSince ? (slot - stop.pendingSince) * 0.4 : null
      return `Checking ${px(stop.pendingMark)}${seconds !== null ? ` (${Math.max(0, Math.round(seconds))}s)` : ''}`
    }
    case 3: return `Fired at ${px(stop.firedMark)}`
    case 4: return `Fired at ${px(stop.firedMark)}, closed at ${px(stop.execPrice)}`
    case 5: return ''
    case 6: return stop.firedSlot ? 'Fired, not filled' : 'Ended: the position or its trading permission changed.'
    default: return ''
  }
}
