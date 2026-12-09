import { useEffect, useState } from 'react'
import { Badge, Button, Checkbox, Dialog, Flex, Heading, SegmentedControl, Slider, Switch, Text } from '@radix-ui/themes'
import { ArrowDownRight, ArrowUpRight, Keyboard, LockKeyhole, Wallet, Zap } from 'lucide-react'
import { isDevnet } from '../config'
import { notionalUsd } from '../orderMath'
import { dollars } from '../format'
import { stopStatusLabel } from '../ghost'
import { LEVERAGE_CHIPS, SIZE_PRESETS, SLIPPAGE_OPTIONS } from '../hooks/useOrderTicket'
import type { Shroud } from '../hooks/useShroud'
import type { Dark } from '../hooks/useDark'
import { useTradeMode } from '../tradeMode'
import { HiddenTicket } from './dark/HiddenTicket'
import { ModeSwitch } from './dark/parts'
import { Choice, DecimalField, Help, Tip } from './Controls'
import { Funding, useConnectWallet } from './Header'
import { GetStarted } from './GetStarted'
import { fmtPrice as px, market } from '../markets'
import { Collateral } from './Collateral'
import { OpenMarketAccount } from './OpenMarketAccount'
import { InlineStopEditor, StopFields } from './PrivateStopEditor'
import { scrollEdges } from './scrollEdges'
import './Ticket.css'

export function Ticket({ app, dark }: { app: Shroud; dark: Dark }) {
  const connectWallet = useConnectWallet()
  const mode = useTradeMode()
  const [shortcuts, setShortcuts] = useState(false)
  const { side, setSide, size, setSize, attach, setAttach, attachStop, orderStop, fill, notional, equity, marginUsed,
    liqAfter, immediateLiquidation, leverage, setLeverage, live, stop, pos, submitReason, busy, needsWallet, suggested } = app
  const instrument = market()
  const tradeSide = side === 0 ? 'Long' : 'Short'
  const liquidationValue = immediateLiquidation ? 'Immediate' : liqAfter !== null ? px(liqAfter) : app.market && app.afterLots && equity > 0 ? 'None' : '—'
  const leverageText = !fill || equity <= 0 ? '—' : leverage > 0 && leverage < 0.01 ? '<0.01×' : `${Number(leverage.toFixed(2))}×`
  const sliderValue = Math.min(10, app.leverageTarget ?? Math.max(app.currentLeverage, Math.round(leverage * 10) / 10))
  const canSize = !!fill && equity > 0 && !app.opposite && !app.reduceOnly
  const leverageSlider = <Slider aria-label="Target account leverage" aria-describedby={app.leverageHint ? 'leverage-hint' : undefined}
    size="1" color="gray" min={0} max={10} step={0.1} disabled={!canSize} onPointerDown={app.clearPressedLeverage}
    value={[sliderValue]} onValueChange={([next]) => setLeverage(next)} />
  // Legs on the current position: a check in flight, and whether any leg can still execute.
  const checking = app.legs.find((leg) => !leg.pending && leg.live && leg.stop?.status === 2)?.stop
  const liveLegs = app.legs.filter((leg) => leg.live)
  const matching = liveLegs.filter((leg) => leg.matches)
  const pendingChanges = app.here?.pending?.stops
  const { protectPosition } = app
  const spread = app.market?.halfSpreadBps

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !(target instanceof HTMLElement)
        || target.isContentEditable || target.closest('[role="dialog"], [role="listbox"], [role="menu"]')
        || document.querySelector('[role="dialog"][data-state="open"], .wallet-adapter-modal')) return
      const key = event.key.toLowerCase()
      const ticket = target.closest('.ticket-form')
      const sizeInput = ticket && target.id === 'order-size'
      const triggerInput = ticket && target.matches('input[id$="-trigger"]')
      if (key === 'enter' && (sizeInput || triggerInput)) {
        const update = triggerInput && target.closest('.private-ticket')?.querySelector<HTMLButtonElement>('[data-stop-submit]')
        if (update) update.click()
        else if (!submitReason) void app.submitOrder()
      } else if (key === 'escape' && sizeInput) app.clearTicket()
      else if (target.closest('input, textarea, select, [role="textbox"]')) return
      else if (key === 'b' || key === 's') setSide(key === 'b' ? 0 : 1)
      else if (/^[1-4]$/.test(key) && app.buyingPowerLots > 0) app.setPercent(SIZE_PRESETS[Number(key) - 1])
      else if (key === 'escape') app.clearTicket()
      else if (key === '?') setShortcuts(true)
      else if (key === 'enter' && target.closest('.ticket-form') && !target.closest('button, a, [role], summary') && !submitReason) void app.submitOrder()
      else return
      event.preventDefault()
    }
    if (mode === 'standard' && !app.onboarding.needed && !app.onboarding.openMarket) window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [app, setSide, submitReason, mode])

  // Keyed by wallet: an account picked for one wallet never carries over to another.
  if (mode === 'hidden') return <HiddenTicket key={app.owner?.toBase58()} app={app} dark={dark} />

  if (app.onboarding.needed) return <GetStarted key={app.owner?.toBase58()} app={app} />
  if (app.onboarding.openMarket) return <OpenMarketAccount key={app.owner?.toBase58()} app={app} />
  return (
    <aside className="ticket" aria-labelledby="ticket-heading">
      <div className="ticket-form" tabIndex={0} aria-label="Order ticket">
        <Heading as="h2" size="3" id="ticket-heading" className="ticket-heading">
          Market order {needsWallet && <Badge color="gray" variant="outline" title="Simulated with $10,000. No funds are at risk.">Preview</Badge>}
          <Dialog.Root open={shortcuts} onOpenChange={setShortcuts}>
            <Dialog.Trigger><Button className="shortcut-trigger" type="button" variant="ghost" color="gray" size="1" aria-label="Keyboard shortcuts"><Keyboard size={16} /></Button></Dialog.Trigger>
            <Dialog.Content className="shortcut-sheet" maxWidth="350px">
              <Dialog.Title>Keyboard shortcuts</Dialog.Title>
              <Dialog.Description size="2" className="muted">Shortcuts are paused while typing.</Dialog.Description>
              <dl className="ticket-metrics">
                <div><dt>Select long / short</dt><dd><kbd>B</kbd> / <kbd>S</kbd></dd></div>
                <div><dt>Size 25 / 50 / 75 / 100%</dt><dd><kbd>1</kbd>–<kbd>4</kbd></dd></div>
                <div><dt>Submit (ticket focused)</dt><dd><kbd>Enter</kbd></dd></div>
                <div><dt>Clear draft</dt><dd><kbd>Esc</kbd></dd></div>
                <div><dt>Switch market</dt><dd><kbd>Ctrl/⌘ K</kbd></dd></div>
                <div><dt>Show shortcuts</dt><dd><kbd>?</kbd></dd></div>
              </dl>
              <Dialog.Close><Button mt="3" size="1" color="gray" variant="surface">Done</Button></Dialog.Close>
            </Dialog.Content>
          </Dialog.Root>
        </Heading>
        <div className="ticket-content" ref={scrollEdges}>
          <ModeSwitch />
          {suggested && <Text className="suggested-trade" size="1">Suggested first trade. Review the size and private stop before submitting.</Text>}
          {app.onboarding.awaitingCollateral && app.needsCollateral && <Text className="muted" size="1" role="status">Setup confirmed. Waiting for your collateral balance to refresh…</Text>}
          <SegmentedControl.Root className="trade-side" data-side={tradeSide} aria-label="Order side" value={String(side)} onValueChange={(next) => setSide(next === '0' ? 0 : 1)} size="2" radius="small">
            <SegmentedControl.Item value="0"><ArrowUpRight size={14} aria-hidden="true" />Long <small title="Ask">{app.ask ? px(app.ask) : '—'}</small></SegmentedControl.Item>
            <SegmentedControl.Item value="1"><ArrowDownRight size={14} aria-hidden="true" />Short <small title="Bid">{app.bid ? px(app.bid) : '—'}</small></SegmentedControl.Item>
          </SegmentedControl.Root>
          <div className="size-field">
            <Text as="label" className="label" htmlFor="order-size">Order size</Text>
            <DecimalField id="order-size" value={size} onChange={setSize} unit={instrument.ticker}
              invalid={app.oversized || (!needsWallet && /^(Enter a size|Use increments|Insufficient margin)/.test(submitReason))}
              unitControl={<Button type="button" size="1" color="gray" variant="ghost" className="unit-toggle" aria-label={`Size unit: ${app.unit === 'base' ? instrument.ticker : 'USD'}. Switch unit`} onClick={app.setUnit}>{app.unit === 'base' ? instrument.ticker : 'USD'} ⇄</Button>} />
            <div className="presets" role="group" aria-label={app.opposite ? 'Close percent of position' : 'Percent of available buying power'}>
              {SIZE_PRESETS.map((pct) => <Button key={pct} size="1" type="button" disabled={!app.buyingPowerLots} aria-pressed={!!app.sizing && 'percent' in app.sizing && app.sizing.percent === pct} onClick={() => app.setPercent(pct)}>{pct}%</Button>)}
            </div>
          </div>
          <div className="leverage">
            <Flex justify="between" align="baseline" gap="2"><Text className="label">Leverage after order</Text><output>{leverageText}</output></Flex>
            {app.opposite ? <Tip content={app.leverageHint}>
              <div tabIndex={0}>{leverageSlider}</div>
            </Tip> : leverageSlider}
            <div className="presets" role="group" aria-label="Target account leverage presets">
              {LEVERAGE_CHIPS.map((lev) => {
                const reason = app.leverageReason(lev)
                const chip = <Button size="1" type="button" disabled={!canSize || !!reason} aria-pressed={canSize && !reason && !!app.sizing && 'leverage' in app.sizing && app.sizing.chip && app.sizing.leverage === lev} onClick={() => setLeverage(lev, true)}>{lev}×</Button>
                return reason ? <Tip key={lev} content={reason}><span className="preset-tip" tabIndex={0}>{chip}</span></Tip> : <span className="preset-tip" key={lev}>{chip}</span>
              })}
            </div>
            {app.leverageHint && <Text size="1" className="muted" role="status" id="leverage-hint">{app.leverageHint}</Text>}
          </div>
          <div className="ticket-options">
            <Flex justify="between" align="center" gap="2">
              <Text as="label" htmlFor="order-slippage" className="label">Max slippage</Text><Choice id="order-slippage" value={String(app.slippage)} onChange={(next) => app.setSlippage(Number(next))} options={SLIPPAGE_OPTIONS} />
            </Flex>
            <Flex justify="between" align="center" gap="2" className="spread-row">
              <Flex align="center" gap="1">
                <Text className="label">Spread cost</Text>
                <Help label="About the spread" text="Cost versus the current mark. There is no separate trading fee." />
              </Flex>
              <Text className="spread-value">{spread === undefined ? '—' : `${(spread / 100).toFixed(2)}%${app.lots && app.mark ? ` · ${dollars(notionalUsd(app.lots, Math.abs(app.mark - fill)))}` : ''}`}</Text>
            </Flex>
            {!!pos && <Text as="label" size="1" className="reduce-only label"><Checkbox size="1" color="gray" checked={app.reduceOnly} onCheckedChange={(next) => app.setReduceOnly(next === true)} /> Reduce-only</Text>}
            <OneClickRow app={app} />
          </div>
          <section className="private-ticket ticket-exits" data-active={attach || live || undefined} aria-labelledby="private-ticket-title">
            <Flex justify="between" align="center" gap="2">
              <Flex align="center" gap="2" className={attach || live ? 'private' : 'muted'}><LockKeyhole size={14} aria-hidden="true" />
                <Heading as="h3" size="2" id="private-ticket-title">{protectPosition ? 'Private stop' : <label htmlFor="private-stop-toggle">Private stop</label>}</Heading>
                <Help label="About private stops" text="An encrypted take-profit, stop-loss or both per market position. Arcium checks each trigger without anyone seeing its price. Whichever fires first closes the position and ends the other." />
              </Flex>
              {pendingChanges ? <Badge color="cyan" variant="soft">{Object.values(pendingChanges).some((change) => change?.kind === 'arming') ? 'Arming…' : 'Canceling…'}</Badge>
                : protectPosition && live && stop ? <Badge color={matching.length ? 'cyan' : 'gray'} variant="soft">{matching.length ? stopStatusLabel(matching.find((leg) => leg.stop?.status === 3)?.stop ?? matching[0].stop ?? stop, app.slot) : 'Ended'}</Badge>
                : !protectPosition && <Switch size="1" color="cyan" id="private-stop-toggle" checked={attach} onCheckedChange={setAttach} />}
            </Flex>
            {!!pos && !live && <SegmentedControl.Root aria-label="Stop applies to" value={app.stopMode} onValueChange={(next) => app.setStopMode(next === 'position' ? 'position' : 'order')} size="1">
              <SegmentedControl.Item value="order">Order + stop</SegmentedControl.Item><SegmentedControl.Item value="position">Open position</SegmentedControl.Item>
            </SegmentedControl.Root>}
            {protectPosition && app.here ? <>
              {checking && <Text className="private" size="1">Checking privately · ~{Math.max(0, Math.floor((app.slot - checking.pendingSince) * 0.4))}s</Text>}
              {live && !matching.length && <Text size="1" className="muted">The position changed; these stops can no longer execute.</Text>}
              <InlineStopEditor app={app} row={app.here} draft={app.positionStop} />
            </> : attachStop ? <StopFields draft={orderStop} referenceLabel="estimated fill" />
                : attach && <Text size="1" className="muted">No stop is added to a reduce-only or closing order.</Text>}
          </section>
        </div>
        <div className="submit-wrap">
          <Flex className="ticket-equity" justify="between" align="center" gap="2">
            <Text className="label">{needsWallet ? 'Preview balance' : `${instrument.label} equity`}</Text>
            <Text className="ticket-number">{!needsWallet && app.balance === null ? '—' : dollars(equity)}</Text>
            {!needsWallet && <Collateral key={app.owner?.toBase58()} app={app} />}
          </Flex>
          {isDevnet && <Funding app={app} />}
          <dl className="ticket-metrics order-summary" aria-label="Order summary">
            <div><dt>Est. fill price</dt><dd>{fill ? px(fill) : '—'}</dd></div>
            <div><dt>Order value</dt><dd>{fill ? dollars(notional) : '—'}</dd></div>
            <div><dt>Liquidation <Help label="About liquidation" text="Estimated mark where the position falls below maintenance margin." /></dt><dd className={immediateLiquidation ? 'short' : liqAfter !== null ? 'liquidation' : 'muted'}>{liquidationValue}</dd></div>
            <div><dt>Margin / free <Help label="About margin" text="Margin the position holds after this order, and the collateral left free in this market account." /></dt><dd>{fill && equity > 0 ? `${dollars(marginUsed)} / ${dollars(app.freeMargin)}` : '—'}</dd></div>
          </dl>
          {needsWallet ? <Button size="2" color="gray" variant="solid" highContrast type="button" disabled={app.connecting} onClick={connectWallet}><Wallet size={15} aria-hidden="true" />{app.connecting ? 'Connecting…' : 'Connect wallet to trade'}</Button>
            : <Button className={suggested ? 'suggested-submit' : undefined} size="2" color={app.cancelPrivateStop ? 'amber' : side === 0 ? 'jade' : 'tomato'} highContrast type="button" onClick={() => void app.submitOrder()} disabled={!!submitReason} aria-describedby={submitReason ? 'order-reason' : undefined}>
              {busy ? 'Transaction pending…' : app.submitLabel}
            </Button>}
          {(!needsWallet && submitReason || app.oversized) && <Text className="label submit-reason" id="order-reason" aria-live="polite">{app.oversized ? 'Size too large' : submitReason}</Text>}
        </div>
      </div>
    </aside>
  )
}

const timeLeft = (hours: number) => hours >= 1 ? `${Math.floor(hours)}h left` : `${Math.max(1, Math.ceil(hours * 60))}m left`

/** Devnet one-click trading: market orders signed by a session key kept in this browser. */
function OneClickRow({ app }: { app: Shroud }) {
  const one = app.oneClick
  if (!one.available || !app.me) return null
  const busy = !!app.busy
  const note = !one.active ? null
    : app.live || one.delegated ? 'Orders use your wallet while a private stop holds the position.'
    : app.attachStop ? 'Orders that arm a private stop still use your wallet.'
    : null
  return <div className="one-click" data-active={one.active || undefined}>
    {one.active ? <Flex justify="between" align="center" gap="2">
      <Text size="1" className="one-click-status"><Zap size={13} aria-hidden="true" /> One-click on · {timeLeft(one.hoursLeft)}</Text>
      <Flex gap="3" align="center">
        {one.low && <Button size="1" variant="ghost" disabled={busy} onClick={() => void one.topUp()}>Top up fees</Button>}
        <Button size="1" variant="ghost" color="gray" disabled={busy} onClick={() => void one.disable()}>Turn off</Button>
      </Flex>
    </Flex> : <Flex justify="between" align="center" gap="2">
      <Flex align="center" gap="1">
        <Text as="label" size="1" htmlFor="one-click-toggle" className="label">One-click trading</Text>
        <Help label="About one-click trading" text={`One wallet approval lets a key kept in this browser place market orders on ${market().label} for 24 hours, without a wallet prompt. It sends 0.01 devnet SOL for fees. It cannot deposit, withdraw or change private stops.`} />
      </Flex>
      <Switch id="one-click-toggle" size="1" checked={false} disabled={busy || app.live}
        title={app.live ? 'Unavailable while a private stop is armed' : undefined} onCheckedChange={(on) => { if (on) void one.enable() }} />
    </Flex>}
    {note && <Text as="p" size="1" className="muted">{note}</Text>}
  </div>
}

