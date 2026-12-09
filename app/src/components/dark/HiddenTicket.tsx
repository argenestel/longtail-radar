import { useEffect, useState } from 'react'
import { Badge, Button, Callout, Flex, Heading, SegmentedControl, Select, Slider, Spinner, Switch, Text } from '@radix-ui/themes'
import { ArrowDownRight, ArrowUpRight, Droplet, EyeOff, KeyRound, ShieldCheck, Wallet, Zap } from 'lucide-react'
import { isDevnet } from '../../config'
import { fmtPrice, market as currentMarket, MARKETS, selectMarket } from '../../markets'
import { ORDER, PENDING_KIND } from '../../dark'
import {
  BPS, equity, IM_BPS, initialMargin, LOTS, leverage, liquidationPrice, marginShortfall, notional, parseScaled, pnl, projectTrade,
  quote, type DarkView,
} from '../../darkMath'
import type { Dark, DarkSlot } from '../../hooks/useDark'
import type { Shroud } from '../../hooks/useShroud'
import { hiddenSizeUnit, requestHiddenAccount, setHiddenSide, setHiddenSizeUnit, useHiddenTicket } from '../../tradeMode'
import {
  DARK_ACCOUNT_RENT_SOL, DARK_OPEN_SOL_MIN, DARK_ORDER_SOL, DARK_SESSION_ORDERS, DARK_SESSION_TOP_UP_SOL, DARK_TOKEN_ACCOUNT_SOL,
} from '../../darkSession'
import { DecimalField, Help } from '../Controls'
import { Funding, useConnectWallet } from '../Header'
import { scrollEdges } from '../scrollEdges'
import { FundsDialog, Gate, ModeSwitch, Stat } from './parts'
import { HiddenSetup } from './Setup'
import { Triggers, type TriggerKind } from './Triggers'
import {
  DARK_SOL_MIN, darkIndex, FAUCET, freeCollateral, hasPosition, priceOf, signedUsd, slotLabel, tokens, triggerProblem, units, usd,
} from './helpers'

const PRESETS = [25, 50, 75, 100] as const
/** Leverage as text: two decimals, and never a misleading 0× for a tiny position. */
const times = (lev: number) => lev > 0 && lev < 0.01 ? '<0.01×' : `${lev.toFixed(2)}×`
const LEVERAGES = [1, 2, 5, 10] as const

/** A price field: blank is "none" (0), anything else must be a positive price with up to 6 decimals. */
const parsePrice = (text: string) => !text ? 0n : parseScaled(text, 6) || null
const ABOUT = 'Hidden mode trades from separate hidden accounts (one position each, funded in dUSDC). Market, side, size, '
  + 'entry, stop, take-profit and PnL are encrypted in your browser and settled inside Arcium MPC at the oracle mark ± the '
  + 'spread, about 6 s per order. 10% initial and 5% maintenance margin. Only your viewing key can read them.'

/** The account for an order in market `index`: the one holding that market, else a flat funded one, else a new one. */
function pickAccount(slots: DarkSlot[], index: number) {
  const usable = slots.filter((slot) => slot.state && !slot.foreignKey)
  // An account that could not be decrypted just now may hold another market: never pick it as flat.
  const flat = usable.filter((slot) => !slot.unreadable && !hasPosition(slot.view))
  return usable.find((slot) => hasPosition(slot.view) && slot.view.market === index)
    ?? flat.find((slot) => slot.view?.collateral || slot.state?.uncredited.gtn(0))
    ?? flat[0] ?? slots.find((slot) => !slot.state) ?? usable[0] ?? slots[0]
}

/** Whether `slot` can take an order in market `index`. */
const fits = (slot: DarkSlot | undefined, index: number) =>
  !!slot && !slot.foreignKey && (!hasPosition(slot.view) || slot.view.market === index)

/** The order ticket in hidden mode: one Shroud Dark account per position, every field encrypted before it leaves. */
export function HiddenTicket({ app, dark }: { app: Shroud; dark: Dark }) {
  const connectWallet = useConnectWallet()
  const m = currentMarket()
  const index = darkIndex(dark, m)
  const { account: requested } = useHiddenTicket()
  // Latched once the trader picks an account or starts a draft, so a settlement elsewhere never swaps the form.
  const [picked, setPicked] = useState<number | null>(null)
  const slots = dark.slots
  const slot = !slots ? null
    : picked !== null && slots[picked] ? slots[picked]
    : requested !== null && fits(slots[requested], index) ? slots[requested]
    : pickAccount(slots, index)
  // The Hidden tab's request applies once, to the ticket it opened: latch it here (state adjusted during render), then
  // clear it, so a later market switch (the terminal remounts per market) picks that market's own account.
  if (requested !== null && slots && requested !== picked && index >= 0 && fits(slots[requested], index)) setPicked(requested)
  useEffect(() => {
    if (requested !== null && slots) requestHiddenAccount(null)
  }, [requested, slots])

  let body
  if (index < 0) {
    const listed = MARKETS.slice(0, dark.markets?.length ?? 8)
    body = <Callout.Root color="gray" size="1"><Callout.Text>
      {m.label} is not on the hidden venue yet. Hidden mode trades{' '}
      {listed.map((item, i) => <span key={item.symbol}>{i ? ', ' : ''}<button type="button" className="link-button" onClick={() => selectMarket(item.symbol)}>{item.label}</button></span>)}.
    </Callout.Text></Callout.Root>
  } else if (!dark.owner) {
    body = <Gate icon={<Wallet size={16} aria-hidden="true" />} title="Connect a wallet" body="Hidden accounts belong to your wallet, and only it can decrypt them.">
      <Button type="button" size="2" color="gray" variant="solid" highContrast disabled={app.connecting} onClick={connectWallet}>
        <Wallet size={15} aria-hidden="true" />{app.connecting ? 'Connecting…' : 'Connect wallet'}
      </Button>
    </Gate>
  } else if (!dark.secret) {
    body = <Gate icon={<KeyRound size={16} aria-hidden="true" />} title="Unlock your viewing key"
      body="Sign a message (free, not a transaction). It creates the key that encrypts your orders and reads your positions, in this browser only. The same wallet gives the same key on any device.">
      {dark.canSign ? <Button type="button" size="2" color="cyan" variant="solid" highContrast onClick={dark.unlock}><KeyRound size={15} aria-hidden="true" />Sign to unlock</Button>
        : <Text size="1" className="dark-warn">This wallet cannot sign messages. Use Phantom, Solflare or Backpack for hidden mode.</Text>}
    </Gate>
  } else if (!slots || !slot) {
    body = <Flex align="center" gap="2"><Spinner /><Text size="2" className="muted">Loading your hidden accounts…</Text></Flex>
  } else {
    body = null
  }

  return (
    <aside className="ticket hidden-ticket" aria-labelledby="ticket-heading">
      <div className="ticket-form">
        <Heading as="h2" size="3" id="ticket-heading" className="ticket-heading">
          Market order <Badge color="cyan" variant="soft"><EyeOff size={11} aria-hidden="true" />Encrypted</Badge>
          <Help label="About hidden mode" text={ABOUT} />
        </Heading>
        {body !== null ? <div className="ticket-content" ref={scrollEdges}><ModeSwitch />{index >= 0 && <HiddenSetup app={app} dark={dark} />}{body}</div>
          // Remounted per account so a draft never carries over to another account.
          : slot && <AccountOrder key={`${m.symbol}:${slot.index}`} app={app} dark={dark} slot={slot} index={index} onPick={setPicked} />}
      </div>
    </aside>
  )
}

function AccountOrder({ app, dark, slot, index, onPick }: { app: Shroud; dark: Dark; slot: DarkSlot; index: number; onPick: (index: number) => void }) {
  const m = MARKETS[index]
  const { side } = useHiddenTicket()
  const [size, setSizeText] = useState('')
  const [stop, setStopText] = useState('')
  const [take, setTakeText] = useState('')
  // Levels the order removes from the position.
  const [cleared, setClearedState] = useState<Record<TriggerKind, boolean>>({ stop: false, take: false })
  // Size in the market's base unit (SOL) or in USD of notional.
  const [unit, setUnitState] = useState(hiddenSizeUnit)
  const setUnit = (next: 'base' | 'usd') => { setHiddenSizeUnit(next); setUnitState(next) }
  // Typing latches this account (see HiddenTicket).
  const edit = (set: (value: string) => void) => (value: string) => { onPick(slot.index); set(value) }
  const setSize = edit(setSizeText)
  const setStop = edit(setStopText)
  const setTake = edit(setTakeText)
  const slots = dark.slots ?? []
  const firstFree = slots.find((item) => !item.state)?.index ?? null
  const choices = slots.filter((item) => item.state || item.index === firstFree || item.index === slot.index)
  const state = slot.state
  const view = slot.view
  const uncredited = state ? BigInt(state.uncredited.toString()) : 0n
  const here = hasPosition(view) && view.market === index ? view : null
  const elsewhere = hasPosition(view) && view.market !== index ? view : null
  const price = priceOf(dark, index)
  const mark = price?.mark || null
  const spread = price?.spreadBps ?? 0n
  const open = !!price?.open
  const buy = side === 0
  const pending = !!state && state.pending !== 0
  const busy = !!dark.busy || pending
  const fillPrice = mark ? quote(mark, spread, side === 0) : null
  const usdIn = unit === 'usd' && size ? parseScaled(size, 2) : null
  // A USD size buys the lots it pays for at the expected fill (rounded down to 0.001).
  const usdLots = usdIn && fillPrice ? (usdIn * 10_000n * LOTS / fillPrice) || null : null
  const reducing = !!here && here.isLong !== buy
  // A USD amount within 0.5% of the position closes it rather than flipping by a tick's worth.
  const lots = !size ? null : unit === 'base' ? parseScaled(size, 3)
    : usdLots && reducing && usdLots > here.lots && usdLots * 1000n <= here.lots * 1005n ? here.lots : usdLots
  // The smallest USD size: one lot, rounded up to the cent.
  const minUsd = fillPrice ? (notional(1n, fillPrice) + 9_999n) / 10_000n * 10_000n : null
  const stopIn = parsePrice(stop)
  const takeIn = parsePrice(take)
  const fill = mark ? quote(mark, spread, buy) : null
  const free = freeCollateral(slot, dark)
  const triggersOnly = !!here && !size && (!!stop || !!take || cleared.stop || cleared.take)

  // What the order does to the position in this market.
  const closing = reducing && lots !== null && lots === here.lots
  // Closing to flat sets no levels, so whatever is in the fields does not matter.
  const triggersValid = closing || (stopIn !== null && takeIn !== null)
  const flipping = reducing && lots !== null && lots > here.lots
  // Existing triggers carry over only while the position keeps its side; closing or flipping drops them.
  const inherit = !!here && !closing && !flipping
  const orderStop = closing || cleared.stop ? 0n : stopIn || (inherit ? here.stop : 0n)
  const orderTake = closing || cleared.take ? 0n : takeIn || (inherit ? here.take : 0n)
  const resultLong = triggersOnly ? here.isLong : reducing && !flipping ? here.isLong : buy
  // Only levels typed into this order are checked against the mark. A blank field keeps the position's level, which may
  // already be crossed (the next check closes the position there): Triggers says so and offers to clear or replace it,
  // without blocking an order that does not touch it.
  const problems = {
    stop: closing || !stopIn ? '' : triggerProblem(resultLong, mark, stopIn, 0n, m),
    take: closing || !takeIn ? '' : triggerProblem(resultLong, mark, 0n, takeIn, m),
  }
  const problem = problems.stop || problems.take
  const buyingPower = mark ? free * LOTS * BPS / (mark * (IM_BPS + spread)) : 0n
  // The account after the order (the current position when no size is entered), as the circuit computes it: the PnL
  // realized on a close or flip includes the spread, and deposits not yet credited count.
  const after = fill && mark ? projectTrade((view?.collateral ?? 0n) + uncredited, here, index, buy, lots ?? 0n, fill) : null
  const projected = lots && after && after.lots > 0n ? after : null
  // Margin the position holds after the order and the collateral left free, like the standard ticket.
  const marginAfter = after && mark ? initialMargin(after.lots, mark) : null
  const freeAfter = after && mark && marginAfter !== null ? equity(after, mark) - marginAfter : null
  // The circuit rejects an order whose result is under 10% initial margin, except a pure reduction.
  const shortfall = lots && after && mark && !(reducing && !flipping) ? marginShortfall(after, mark) : 0n
  // An account with no collateral and no position: nothing to measure yet, so no warnings, just the way to fund it.
  const unfunded = !here && !elsewhere && free === 0n
  const liqAfter = projected && !unfunded ? liquidationPrice(projected) : null
  const levAfter = projected && mark ? leverage(projected, mark) : null
  // A liquidation level already past the mark: the order would be liquidated at once.
  const liqNow = !!liqAfter && !!mark && !!projected && (projected.isLong ? liqAfter >= mark : liqAfter <= mark)
  // With one-click on, the session key pays for orders, not the wallet.
  const sessionPays = dark.oneClick.usable
  const lowSol = !sessionPays && app.balance !== null && app.balance < DARK_SOL_MIN
  const verb = buy ? 'Buy' : 'Sell'
  // The single next step for an empty account: deposit when the wallet has dUSDC, else (devnet) the test faucet.
  const empty = !!state && !slot.foreignKey && !slot.unreadable && !pending && unfunded
  const needsFunds = empty && !!dark.tokens && dark.tokens > 0n
  const needsFaucet = empty && isDevnet && dark.tokens === 0n
  const canClear = !!here && !stop && !take && !cleared.stop && !cleared.take && (here.stop > 0n || here.take > 0n)
  // Opening an account takes its rent, then the dUSDC token account and the first order's fees.
  const shortSol = app.balance !== null && app.balance < DARK_OPEN_SOL_MIN

  const reason = !state ? '' : slot.foreignKey ? 'Opened with another viewing key'
    : elsewhere ? `Holds a ${MARKETS[elsewhere.market]?.label} position`
    : busy ? dark.busy ? `${dark.busy}…` : 'Computing in Arcium MPC…'
    : lowSol ? `Needs ≈ ${DARK_SOL_MIN} SOL for MPC fees`
    : !dark.prices ? 'Loading prices…'
    : !open ? `${m.label} is closed (stale mark)`
    : !triggersValid ? 'Take-profit / stop-loss: a price above 0, up to 6 decimals'
    : triggersOnly ? problem
    : !size ? 'Enter a size'
    : !lots ? unit === 'base' ? 'Size: a positive amount, at most 3 decimals'
      : usdIn === null ? 'Size in USD: at most 2 decimals' : minUsd ? `Size: at least ${usd(minUsd)}` : 'Loading prices…'
    : problem ? problem
    : shortfall > 0n ? unfunded ? 'Deposit dUSDC to trade' : `Not enough margin: ≈ ${usd(shortfall)} short. Lower the size or deposit.`
    : ''

  // Leverage: the size that brings the account to `lev`× its equity (a position on the other side is reduced with
  // the presets instead). Capped at what the margin allows, spread included.
  const equityNow = here && mark ? equity(here, mark) + uncredited : free
  const canLever = !reducing && equityNow > 0n && !!fillPrice && !!mark
  const lotsFor = (lev: number) => {
    if (!canLever) return 0n
    const total = BigInt(Math.round(lev * 100)) * equityNow * LOTS / (100n * fillPrice!)
    const most = equityNow * LOTS * BPS / (mark! * (IM_BPS + spread))
    return (total < most ? total : most) - (here?.lots ?? 0n)
  }
  const setLeverage = (lev: number) => {
    const next = lotsFor(lev)
    setSize(next > 0n ? sizeText(next) : '')
  }
  const levNow = (here && mark ? leverage(here, mark) : null) ?? 0
  const sliderValue = Math.min(10, levAfter ?? levNow)

  const reset = () => { setSizeText(''); setStopText(''); setTakeText(''); setClearedState({ stop: false, take: false }) }
  /** Size text for `next` lots in the current unit (USD rounded up to the cent, so it buys at least that). */
  const sizeText = (next: bigint) => unit === 'base' || !fillPrice ? units(next).replace(/,/g, '')
    : (Number((notional(next, fillPrice) + 9_999n) / 10_000n) / 100).toFixed(2)
  const switchUnit = () => {
    // Keep the same order across the switch.
    if (lots && fillPrice) setSizeText(unit === 'base' ? (Number((notional(lots, fillPrice) + 9_999n) / 10_000n) / 100).toFixed(2) : units(lots).replace(/,/g, ''))
    else setSizeText('')
    setUnit(unit === 'base' ? 'usd' : 'base')
  }
  const send = (order: { kind: number; lots: bigint; stop: bigint; take: bigint; isLong?: boolean }, label: string) => {
    const action = dark.execute(slot.index, { market: index, isLong: order.isLong ?? buy, ...order }, label)
    if (action) void action.then((done) => { if (done !== null) reset() })
  }
  const submit = () => {
    if (reason || !state) return
    if (triggersOnly) send({ kind: ORDER.setTriggers, lots: 0n, stop: orderStop ?? 0n, take: orderTake ?? 0n }, 'Update stop / take-profit')
    else if (lots) send({ kind: ORDER.trade, lots, stop: orderStop ?? 0n, take: orderTake ?? 0n }, `${verb} ${units(lots)} ${m.ticker} (hidden)`)
  }

  return (
    <form className="hidden-form" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <div className="ticket-content" ref={scrollEdges}>
        <ModeSwitch />
        <HiddenSetup app={app} dark={dark} />
        <div className="dark-field">
          <Flex align="center" gap="1">
            <Text size="1" className="label" id="hidden-account-label">Hidden account</Text>
            <Help label="About hidden accounts" text="Each hidden account holds one encrypted position and its own dUSDC collateral. Use another account to hold a second position." />
          </Flex>
          <Select.Root value={String(slot.index)} onValueChange={(next) => onPick(Number(next))} size="1">
            <Select.Trigger aria-labelledby="hidden-account-label" color="gray" variant="surface" />
            <Select.Content>{choices.map((item) => (
              <Select.Item key={item.index} value={String(item.index)} disabled={!fits(item, index)}>
                #{item.index + 1} · {item.state ? slotLabel(item) : 'New account'}
              </Select.Item>
            ))}</Select.Content>
          </Select.Root>
        </div>

        {!state ? <div className="dark-gate">
          <Text size="2">Account #{slot.index + 1} is not opened yet. Each hidden account holds one position.</Text>
          <Button type="button" size="2" color="cyan" variant="solid" highContrast disabled={!!dark.busy || shortSol} onClick={() => dark.open(slot.index)}>Open hidden account</Button>
          <Text size="1" className={shortSol ? 'dark-warn' : 'muted'}>
            {shortSol
              ? `Needs ≈ ${DARK_OPEN_SOL_MIN} SOL in your wallet: ≈ ${DARK_ACCOUNT_RENT_SOL} SOL account rent, ≈ ${DARK_TOKEN_ACCOUNT_SOL} SOL for a dUSDC token account and ≈ ${DARK_ORDER_SOL} SOL for the first encrypted order.`
              : `Rent ≈ ${DARK_ACCOUNT_RENT_SOL} SOL; each encrypted order ≈ ${DARK_ORDER_SOL} SOL. The account stores only ciphertext.`}
          </Text>
          {isDevnet && shortSol && <StarterSol app={app} />}
          {isDevnet && <Funding app={app} min={DARK_OPEN_SOL_MIN} />}
        </div> : slot.foreignKey ? <Callout.Root color="amber" size="1"><Callout.Text>
          This account was opened with another viewing key, so this browser cannot decrypt it. Pick another account.
        </Callout.Text></Callout.Root> : <>
          {pending && <Flex align="center" gap="2" className="dark-pending" role="status">
            {slot.timedOut ? <>
              <Text size="1" className="muted">The request timed out; nothing changed.</Text>
              <Button type="button" size="1" variant="soft" color="amber" disabled={!!dark.busy} onClick={() => dark.clearPending(slot.index)}>Clear and retry</Button>
            </> : <><Spinner size="1" /><Text size="1" className="private">{PENDING_KIND[state.pending]} computing in Arcium MPC (≈6 s)…</Text></>}
          </Flex>}
          {slot.unreadable && <Text size="1" className="muted">Could not decrypt just now; retrying.</Text>}
          {elsewhere && <Callout.Root color="gray" size="1"><Callout.Text>
            This account holds a {MARKETS[elsewhere.market]?.label} position.{' '}
            <button type="button" className="link-button" onClick={() => selectMarket(MARKETS[elsewhere.market].symbol)}>Go to {MARKETS[elsewhere.market]?.label}</button> or pick another account.
          </Callout.Text></Callout.Root>}
          {here && <HiddenPosition dark={dark} slot={slot} view={here} canClear={canClear} />}

          <SegmentedControl.Root className="trade-side" data-side={buy ? 'Long' : 'Short'} aria-label="Order side" value={String(side)} size="2" radius="small"
            onValueChange={(next) => {
              setHiddenSide(next === '0' ? 0 : 1)
              // Levels for a new position are side-specific: a long's take-profit is a short's stop.
              if (!here) { setStopText(''); setTakeText('') }
            }}>
            <SegmentedControl.Item value="0"><ArrowUpRight size={14} aria-hidden="true" />Long <small title="Ask">{mark ? fmtPrice(quote(mark, spread, true), m) : '—'}</small></SegmentedControl.Item>
            <SegmentedControl.Item value="1"><ArrowDownRight size={14} aria-hidden="true" />Short <small title="Bid">{mark ? fmtPrice(quote(mark, spread, false), m) : '—'}</small></SegmentedControl.Item>
          </SegmentedControl.Root>
          {price && !open && <Callout.Root color="amber" size="1"><Callout.Text>{m.label} is closed (its mark is stale), so hidden orders on it are rejected. Try again when it reopens.</Callout.Text></Callout.Root>}

          <div className="size-field">
            <Flex align="center" gap="1">
              <Text as="label" className="label" htmlFor="dark-size">Order size</Text>
              <Help label="Order size and collateral" text={`The size is your ${m.ticker} exposure (or its USD value). You do not pay for it in full: margin, at least 10% of the notional, is set aside from this hidden account’s ${isDevnet ? 'dUSDC' : 'USDC'} collateral, and profit or loss settles in it.${isDevnet ? ' dUSDC is the devnet stand-in for USDC: free test dollars.' : ''}`} />
            </Flex>
            <DecimalField id="dark-size" value={size} unit={unit === 'usd' ? 'USD' : m.ticker} onChange={setSize} describedBy="hidden-reason dark-size-hint"
              invalid={(!!size && !lots) || (shortfall > 0n && !unfunded)}
              unitControl={<Button type="button" size="1" variant="ghost" color="gray" className="unit-toggle" onClick={switchUnit}
                aria-label={`Size in ${unit === 'usd' ? 'USD' : m.ticker}; switch to ${unit === 'usd' ? m.ticker : 'USD'}`}>{unit === 'usd' ? 'USD' : m.ticker} ⇄</Button>} />
            {lots && fillPrice && <Text id="dark-size-hint" size="1" className="muted size-hint">
              {unit === 'usd' ? `≈ ${units(lots)} ${m.ticker}` : `≈ ${usd(notional(lots, fillPrice))}`}
            </Text>}
            <div className="presets" role="group" aria-label={reducing ? 'Percent of the position' : 'Percent of free collateral'}>
              {PRESETS.map((pct) => {
                const next = (reducing ? here.lots : buyingPower) * BigInt(pct) / 100n
                return <Button key={pct} size="1" type="button" disabled={!next} onClick={() => setSize(sizeText(next))}>{pct}%</Button>
              })}
            </div>
          </div>
          <div className="leverage">
            <Flex justify="between" align="baseline" gap="2">
              <Text className="label">Leverage after order</Text>
              <output>{closing ? 'Flat' : levAfter === null ? levNow ? times(levNow) : '—' : times(levAfter)}</output>
            </Flex>
            <Slider aria-label="Target leverage" size="1" color="gray" min={0} max={10} step={0.1} disabled={!canLever}
              value={[sliderValue]} onValueChange={([next]) => setLeverage(next)} />
            <div className="presets" role="group" aria-label="Target leverage presets">
              {LEVERAGES.map((lev) => <Button key={lev} size="1" type="button" disabled={!canLever || lotsFor(lev) <= 0n}
                aria-pressed={levAfter !== null && Math.abs(levAfter - lev) < 0.05} onClick={() => setLeverage(lev)}>{lev}×</Button>)}
            </div>
            {reducing && <Text size="1" className="muted">This order reduces your {here.isLong ? 'long' : 'short'}; use the size presets.</Text>}
            {!reducing && equityNow === 0n && !needsFunds && !needsFaucet && <Text size="1" className="muted">Deposit dUSDC to set leverage.</Text>}
          </div>
          <div className="ticket-options">
            <Flex justify="between" align="center" gap="2" className="spread-row">
              <Flex align="center" gap="1">
                <Text className="label">Spread cost</Text>
                <Help label="About the spread" text="Cost versus the oracle mark. There is no separate trading fee; MPC fees are paid in SOL." />
              </Flex>
              <Text className="spread-value">{!mark || !fill ? '—' : `${(Number(spread) / 100).toFixed(2)}%${lots ? ` · ${usd(notional(lots, fill > mark ? fill - mark : mark - fill))}` : ''}`}</Text>
            </Flex>
            <HiddenOneClick dark={dark} balance={app.balance} />
            {isDevnet && <Flex justify="between" align="center" gap="2" className="dark-wallet">
              <Text size="1" className="label">Wallet {tokens(dark.tokens)} dUSDC</Text>
              <Button type="button" size="1" variant="ghost" color="cyan" disabled={!!dark.busy} onClick={() => dark.faucet(FAUCET)}>Get 1,000 test dUSDC</Button>
            </Flex>}
          </div>
          <Triggers m={m} isLong={resultLong} mark={mark} spread={spread}
            entry={projected?.entry ?? here?.entry ?? fill} lots={projected?.lots ?? here?.lots ?? lots}
            collateral={projected?.collateral ?? (view?.collateral ?? 0n) + uncredited}
            current={here && !closing && !flipping ? { stop: here.stop, take: here.take } : null}
            liquidation={unfunded ? null : liqAfter ?? (here ? liquidationPrice(here) : null)}
            text={{ stop, take }} setText={(kind, value) => (kind === 'stop' ? setStop : setTake)(value)}
            parsed={{ stop: stopIn, take: takeIn }} problems={problems}
            cleared={cleared} setCleared={(kind, value) => { onPick(slot.index); setClearedState((now) => ({ ...now, [kind]: value })) }}
            disabled={closing ? 'Closing to flat removes the take-profit and stop-loss.' : undefined} />
          {flipping && (here.stop > 0n || here.take > 0n) && <Text size="1" className="muted">Flipping drops the old take-profit and stop-loss; set new ones for the new side.</Text>}
        </>}
      </div>

      <div className="submit-wrap hidden-footer">
        {state && !slot.foreignKey && <Flex className="ticket-equity" justify="between" align="center" gap="2">
          <Text className="label">Account #{slot.index + 1} equity</Text>
          <Text className="ticket-number">{slot.unreadable ? '—' : usd((here && mark ? equity(here, mark) : view?.collateral ?? 0n) + uncredited)}</Text>
          <FundsDialog dark={dark} slot={slot} trigger={<Button type="button" size="1" variant="soft" color="gray">Deposit / withdraw</Button>} />
        </Flex>}
        {isDevnet && lowSol && <Funding app={app} min={DARK_SOL_MIN} />}
        {state && !slot.foreignKey && <dl className="ticket-metrics order-summary" aria-label="Order summary" data-empty={!lots || undefined}>
          <div><dt>Est. fill price</dt><dd>{fill === null ? '—' : fmtPrice(fill, m)}</dd></div>
          <div><dt>Order value</dt><dd>{lots && fill ? usd(notional(lots, fill)) : '—'}</dd></div>
          <div><dt>Liquidation <Help label="About liquidation" text="Estimated mark where the position falls below 5% maintenance margin. MPC checks it privately." /></dt>
            <dd className={liqNow ? 'short' : liqAfter ? 'liquidation' : 'muted'}>{closing || liqAfter === null ? '—' : liqNow ? 'Immediate' : liqAfter === 0n ? 'None' : fmtPrice(liqAfter, m)}</dd></div>
          <div><dt>Margin / free <Help label="About margin" text="Initial margin (10%) the position holds after this order, and the collateral left free in this hidden account." /></dt>
            <dd>{unfunded || elsewhere || marginAfter === null || freeAfter === null ? '—' : `${usd(marginAfter)} / ${usd(freeAfter)}`}</dd></div>
        </dl>}
        {needsFunds ? <FundsDialog dark={dark} slot={slot} trigger={<Button type="button" size="2" color="cyan" variant="solid" highContrast>
          <Wallet size={15} aria-hidden="true" />Deposit dUSDC to trade
        </Button>} />
          : needsFaucet ? <Button type="button" size="2" color="cyan" variant="solid" highContrast disabled={!!dark.busy} aria-describedby="hidden-reason" onClick={() => dark.faucet(FAUCET)}>
            <Droplet size={15} aria-hidden="true" />Get test dUSDC
          </Button>
          : state && !slot.foreignKey && <Button type="submit" size="2" highContrast color={triggersOnly ? 'cyan' : buy ? 'jade' : 'tomato'} disabled={!!reason}
            aria-describedby="hidden-reason">
            <ShieldCheck size={15} aria-hidden="true" />
            {triggersOnly ? 'Update stop / take-profit' : closing ? `Close ${units(lots!)} ${m.ticker} hidden` : `${verb} ${lots ? `${units(lots)} ${m.ticker} ` : ''}hidden`}
          </Button>}
        <Text size="1" className="label submit-reason" id="hidden-reason" aria-live="polite">{needsFunds ? 'This hidden account has no collateral yet.'
          : needsFaucet ? `This hidden account has no collateral yet, and your wallet has no dUSDC. Get ${tokens(FAUCET).replace(/\.00$/, '')} free test dUSDC, then deposit it.` : reason}</Text>
      </div>
    </form>
  )
}

/** The account's position in this market, decrypted in the browser. */
function HiddenPosition({ dark, slot, view, canClear }: { dark: Dark; slot: DarkSlot; view: DarkView; canClear: boolean }) {
  const m = MARKETS[view.market]
  const price = priceOf(dark, view.market)
  const mark = price?.mark || null
  const value = mark ? pnl(view, mark) : null
  const liq = liquidationPrice(view)
  const lev = mark ? leverage(view, mark) : null
  const busy = !!dark.busy || slot.state?.pending !== 0
  const order = (kind: number) => ({ kind, market: view.market, isLong: view.isLong, lots: 0n, stop: 0n, take: 0n })
  return (
    <section className="hidden-position" aria-label={`Your hidden ${m.label} position`}>
      <Flex justify="between" align="center" gap="2">
        <Text size="2" weight="medium">{units(view.lots)} {m.ticker} <span className={view.isLong ? 'long' : 'short'}>{view.isLong ? 'long' : 'short'}</span></Text>
        <Text size="2" className={value === null ? 'muted' : value >= 0n ? 'long' : 'short'}>{value === null ? '—' : signedUsd(value)}</Text>
      </Flex>
      <dl className="dark-stats">
        <Stat label="Entry">{fmtPrice(view.entry, m)}</Stat>
        <Stat label="Liq.">{liq === null ? '—' : liq === 0n ? 'None' : fmtPrice(liq, m)}</Stat>
        <Stat label="Leverage">{lev === null ? '—' : `${lev.toFixed(2)}×`}</Stat>
        <Stat label="Stop-loss">{view.stop ? fmtPrice(view.stop, m) : '—'}</Stat>
        <Stat label="Take-profit">{view.take ? fmtPrice(view.take, m) : '—'}</Stat>
      </dl>
      <Flex gap="3" align="center" wrap="wrap">
        <Button type="button" size="1" variant="soft" color="gray" disabled={busy || !price?.open}
          onClick={() => dark.execute(slot.index, order(ORDER.close), `Close ${m.label} (hidden)`)}>Close position</Button>
        {canClear && <Button type="button" size="1" variant="ghost" color="gray" disabled={busy}
          onClick={() => dark.execute(slot.index, order(ORDER.setTriggers), 'Clear stop / take-profit')}>Clear stop / TP</Button>}
        <Button type="button" size="1" variant="ghost" color="gray" disabled={busy} onClick={() => dark.check(slot.index)}>Check now</Button>
      </Flex>
    </section>
  )
}

/** Starter SOL for a devnet wallet too short to open a hidden account: its status, or a way to request it. */
function StarterSol({ app }: { app: Shroud }) {
  const sol = app.onboarding.solState
  if (sol?.phase === 'loading') return <Text size="1" className="muted" role="status">Requesting starter SOL. No signature needed.</Text>
  if (sol?.phase === 'error') {
    return <Text size="1" className="muted" role="status">{app.onboarding.solMessage}{sol.reason !== 'grant_pending' && ' Use the devnet faucet instead.'}</Text>
  }
  if (sol?.phase === 'ready') {
    return sol.amount ? <Text size="1" className="muted" role="status">Starter SOL sent: {sol.amount} SOL.</Text> : null
  }
  return <Flex align="center" gap="2" wrap="wrap">
    <Button type="button" size="1" variant="soft" color="cyan" onClick={app.onboarding.getStarter}>Request starter SOL</Button>
    <Text size="1" className="muted">One grant per wallet, limited per day. No signature needed.</Text>
  </Flex>
}

const timeLeft = (hours: number) => hours >= 1 ? `${Math.floor(hours)}h left` : `${Math.max(1, Math.ceil(hours * 60))}m left`

/** One-click hidden orders: a session key in this browser sends orders without a wallet prompt. */
function HiddenOneClick({ dark, balance }: { dark: Dark; balance: number | null }) {
  const one = dark.oneClick
  if (!one.available) return null
  const busy = !!dark.busy
  const short = balance !== null && balance < one.cost
  const needs = `Needs ${one.cost.toFixed(3)} SOL in the wallet.`
  if (one.active) {
    return <div className="one-click" data-active>
      <Flex justify="between" align="center" gap="2">
        <Text size="1" className="one-click-status"><Zap size={13} aria-hidden="true" /> One-click on · {timeLeft(one.hoursLeft)} · {one.sol.toFixed(3)} SOL</Text>
        <Flex gap="3" align="center">
          {one.low && <Button type="button" size="1" variant="ghost" disabled={busy || short} title={short ? needs : 'Renew for 24 h and add fees'} onClick={() => void one.topUp()}>Top up</Button>}
          <Button type="button" size="1" variant="ghost" color="gray" disabled={busy} onClick={() => void one.disable()}>Turn off</Button>
        </Flex>
      </Flex>
      {(one.empty || one.budgetGone) && <Text size="1" className="dark-warn">
        {one.empty ? 'The session key is out of SOL' : 'The session’s order budget is used up'}; orders ask your wallet until you top up.
      </Text>}
    </div>
  }
  return <div className="one-click">
    <Flex justify="between" align="center" gap="2">
      <Flex align="center" gap="1">
        <Text as="label" size="1" htmlFor="hidden-one-click" className="label">One-click hidden orders</Text>
        <Help label="About one-click hidden orders" text={`One wallet approval lets a key kept in this browser send hidden orders (trades, stop / take-profit changes, closes) for 24 hours without a wallet prompt. It moves ${DARK_SESSION_TOP_UP_SOL} SOL to the key for Arcium fees: at least ${DARK_SESSION_ORDERS} orders at up to ${DARK_ORDER_SOL} SOL each. Turning it off returns what is left. The key cannot deposit, withdraw or read your positions, and it cannot resend old orders.`} />
      </Flex>
      <Switch id="hidden-one-click" size="1" checked={false} disabled={busy || short} title={short ? needs : undefined} onCheckedChange={(on) => { if (on) void one.enable() }} />
    </Flex>
    {one.stale && one.sol > 0.000_005 && <Flex justify="between" align="center" gap="2">
      <Text size="1" className="muted">The last session ended; its key still holds {one.sol.toFixed(4)} SOL.</Text>
      <Button type="button" size="1" variant="ghost" color="gray" disabled={busy} onClick={() => void one.recover()}>Return SOL</Button>
    </Flex>}
  </div>
}
