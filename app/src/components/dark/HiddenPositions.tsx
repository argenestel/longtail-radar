import type { ReactNode } from 'react'
import { Badge, Button, Dialog, Flex, Table, Text } from '@radix-ui/themes'
import { EyeOff } from 'lucide-react'
import { isDevnet } from '../../config'
import { fmtPrice, market as currentMarket, MARKETS, selectMarket } from '../../markets'
import { ORDER, PENDING_KIND } from '../../dark'
import { equity, leverage, liquidationPrice, notional, pnl } from '../../darkMath'
import { requestHiddenAccount, setTradeMode, useTradeMode } from '../../tradeMode'
import type { Dark, DarkSlot } from '../../hooks/useDark'
import { ChainView, FundsDialog } from './parts'
import { FAUCET, hasPosition, priceOf, signedUsd, slotLabel, tokens, units, usd } from './helpers'

/** Opens hidden account `slot` in the order ticket, in its market if it holds a position. */
function tradeFrom(slot: DarkSlot) {
  requestHiddenAccount(slot.index)
  setTradeMode('hidden')
  const view = slot.view
  if (hasPosition(view) && MARKETS[view.market]) selectMarket(MARKETS[view.market].symbol)
  // On a phone the ticket is its own view.
  if (window.matchMedia('(width < 820px)').matches) window.location.hash = '#trade/ticket'
}

/** Brings the hidden order ticket into view (its own view on a phone) and focuses `selector` in it. */
function focusTicket(selector: string) {
  setTradeMode('hidden')
  if (window.matchMedia('(width < 820px)').matches) window.location.hash = '#trade/ticket'
  window.setTimeout(() => {
    const target = document.querySelector<HTMLElement>(selector)
    target?.scrollIntoView({ block: 'nearest' })
    target?.focus()
  }, 60)
}

/** What an account holds now: equity at the mark (with deposits not yet credited), or null if unknown. */
function accountEquity(dark: Dark, slot: DarkSlot) {
  if (!slot.state || slot.unreadable || slot.foreignKey) return null
  const uncredited = BigInt(slot.state.uncredited.toString())
  const view = slot.view
  if (!view) return uncredited
  if (!hasPosition(view)) return view.collateral + uncredited
  const mark = priceOf(dark, view.market)?.mark
  return mark ? equity(view, mark) + uncredited : null
}

function isEmpty(slot: DarkSlot) {
  const state = slot.state!
  return !state.pending && !slot.foreignKey && !slot.unreadable && !hasPosition(slot.view) && !slot.view?.collateral
    && state.uncredited.isZero() && state.payout.isZero()
}

/** Hidden positions held by this wallet, decrypted in the browser. Nothing here is readable on-chain. */
export function HiddenPositions({ dark }: { dark: Dark }) {
  const opened = dark.slots?.filter((slot) => slot.state) ?? []
  // Accounts with nothing in them stay in the ticket's account picker only.
  const shown = opened.filter((slot) => !isEmpty(slot))
  const empty = (title: string, detail: string, action?: ReactNode) => (
    <Text as="div" className="panel-empty">
      <EyeOff size={20} aria-hidden="true" />{title}<small>{detail}</small>{action}
    </Text>
  )
  // With the ticket already in hidden mode, a "switch to hidden" button would do nothing: point at the next step instead.
  const hiddenMode = useTradeMode() === 'hidden'
  const tradeHidden = <Button type="button" size="1" mt="2" variant="soft" onClick={() => setTradeMode('hidden')}><EyeOff size={13} aria-hidden="true" />Trade hidden</Button>
  if (!dark.configured) return empty('Hidden mode is not available here', 'The hidden venue is not deployed on this network.')
  if (!dark.owner) return empty('No hidden positions', 'Connect a wallet to see your hidden positions.')
  if (!dark.secret) {
    return empty('Hidden positions are locked', 'Sign a message to derive your viewing key and decrypt them in this browser.',
      dark.canSign ? <Button type="button" size="1" mt="2" onClick={dark.unlock}>Sign to unlock</Button> : undefined)
  }
  if (!dark.slots) return empty('Loading hidden positions…', '')
  if (!opened.length) {
    return hiddenMode
      ? empty('No hidden accounts yet', 'Open one in the order ticket.',
        <Button type="button" size="1" mt="2" variant="soft" onClick={() => focusTicket('.hidden-ticket .dark-gate .rt-Button')}>Go to the order ticket</Button>)
      : empty('No hidden accounts yet', 'Switch the order ticket to Hidden to open one.', tradeHidden)
  }
  if (!shown.length) {
    const count = `${opened.length} empty hidden account${opened.length === 1 ? '' : 's'}.`
    const target = opened.find((slot) => !slot.foreignKey)
    return hiddenMode
      ? empty('No hidden positions', `${count} Deposit ${isDevnet ? 'dUSDC' : 'USDC'}, then trade from the order ticket.`,
        target && <FundsDialog dark={dark} slot={target} trigger={<Button type="button" size="1" mt="2" variant="soft">Deposit to account #{target.index + 1}</Button>} />)
      : empty('No hidden positions', `${count} Deposit and trade from the order ticket in Hidden mode.`, tradeHidden)
  }
  let total = 0n
  let upnl = 0n
  let unknown = false
  for (const slot of shown) {
    const value = accountEquity(dark, slot)
    if (value === null) unknown = true
    else total += value
    const view = slot.view
    const mark = hasPosition(view) ? priceOf(dark, view.market)?.mark : null
    if (hasPosition(view) && mark) upnl += pnl(view, mark)
  }
  return (
    <div className="positions hidden-positions">
      <div className="position-summary">
        <strong><EyeOff size={13} aria-hidden="true" /> Hidden · only you can see this</strong>
        <dl>
          <div><dt>Equity</dt><dd>{unknown ? '—' : usd(total)}</dd></div>
          <div><dt>Unrealized PnL</dt><dd className={upnl ? upnl > 0n ? 'long' : 'short' : undefined}>{signedUsd(upnl)}</dd></div>
          <div><dt>Wallet</dt><dd>{tokens(dark.tokens)} dUSDC</dd></div>
        </dl>
        <Flex gap="2" ml="auto">
          {isDevnet && <Button type="button" size="1" variant="ghost" color="cyan" disabled={!!dark.busy} onClick={() => dark.faucet(FAUCET)}>Get test dUSDC</Button>}
          <Button type="button" size="1" variant="ghost" color="gray" title="Forget the viewing key in this tab and hide everything decrypted" onClick={dark.lock}>Lock</Button>
        </Flex>
      </div>
      <Table.Root className="account-table position-table" size="2" aria-label="Hidden accounts and positions">
        <Table.Header><Table.Row>
          <Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Size / Notional</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Entry / Mark</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Equity / Lev.</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">PnL / ROE</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Liquidation</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Stop / Take</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell>Actions</Table.ColumnHeaderCell>
        </Table.Row></Table.Header>
        <Table.Body>{shown.map((slot) => <Row key={slot.index} dark={dark} slot={slot} />)}</Table.Body>
      </Table.Root>
    </div>
  )
}

function Row({ dark, slot }: { dark: Dark; slot: DarkSlot }) {
  const view = slot.view
  const open = hasPosition(view) ? view : null
  const m = open ? MARKETS[open.market] : null
  const price = open ? priceOf(dark, open.market) : null
  const mark = price?.mark || null
  const value = open && mark ? pnl(open, mark) : null
  const margin = open ? notional(open.lots, open.entry) / 10n : null
  const liq = open ? liquidationPrice(open) : null
  const lev = open && mark ? leverage(open, mark) : null
  const worth = accountEquity(dark, slot)
  const busy = !!dark.busy || slot.state?.pending !== 0
  const tone = value === null ? undefined : value >= 0n ? 'long' : 'short'
  return (
    <Table.Row data-current={(m && m === currentMarket()) || undefined}>
      <Table.Cell>
        {m ? <button className="position-market" type="button" onClick={() => tradeFrom(slot)}>{m.label}</button> : <Text>Account #{slot.index + 1}</Text>}
        <Text as="div" size="1" className={open ? open.isLong ? 'long' : 'short' : 'muted'}>
          {open ? `${open.isLong ? 'Long' : 'Short'} · #${slot.index + 1}` : slotLabel(slot)}
          {slot.state?.pending ? <Badge ml="1" color="cyan" variant="soft">{PENDING_KIND[slot.state.pending]}…</Badge> : null}
          {price && !price.open && <Badge ml="1" color="amber" variant="soft">closed</Badge>}
        </Text>
      </Table.Cell>
      <Table.Cell justify="end" data-label="Size / Notional"><span>{open && m ? `${units(open.lots)} ${m.ticker}` : '—'}</span><small>{open && mark ? usd(notional(open.lots, mark)) : ''}</small></Table.Cell>
      <Table.Cell justify="end" data-label="Entry / Mark"><span>{open && m ? fmtPrice(open.entry, m) : '—'}</span><small>{mark && m ? fmtPrice(mark, m) : ''}</small></Table.Cell>
      <Table.Cell justify="end" data-label="Equity / Lev."><span>{worth === null ? '—' : usd(worth)}</span><small>{lev === null ? '' : `${lev.toFixed(2)}×`}</small></Table.Cell>
      <Table.Cell justify="end" data-label="PnL / ROE" className={tone}>
        <span>{value === null ? '—' : signedUsd(value)}</span>
        <small className={tone}>{value !== null && margin ? `${value < 0n ? '−' : '+'}${(Math.abs(Number(value)) / Number(margin) * 100).toFixed(2)}%` : ''}</small>
      </Table.Cell>
      <Table.Cell justify="end" data-label="Liquidation" className={liq ? 'liquidation' : 'muted'}>{liq === null || !m ? '—' : liq === 0n ? 'None' : fmtPrice(liq, m)}</Table.Cell>
      <Table.Cell justify="end" data-label="Stop / Take"><span>{open?.stop && m ? fmtPrice(open.stop, m) : '—'}</span><small>{open?.take && m ? fmtPrice(open.take, m) : '—'}</small></Table.Cell>
      <Table.Cell>
        <Flex gap="1" align="center" wrap="wrap" className="position-actions">
          <Button type="button" size="1" variant="surface" color="gray" disabled={slot.foreignKey} onClick={() => tradeFrom(slot)}>Trade</Button>
          {open && m && <Button type="button" size="1" variant="surface" color="gray" disabled={busy || !price?.open}
            onClick={() => dark.execute(slot.index, { kind: ORDER.close, market: open.market, isLong: open.isLong, lots: 0n, stop: 0n, take: 0n }, `Close ${m.label} (hidden)`)}>Close</Button>}
          <FundsDialog dark={dark} slot={slot} trigger={<Button type="button" size="1" variant="surface" color="gray">Funds</Button>} />
          <Dialog.Root>
            <Dialog.Trigger><Button type="button" size="1" variant="surface" color="gray">On-chain</Button></Dialog.Trigger>
            <Dialog.Content maxWidth="440px" className="dark-dialog">
              <Dialog.Title>What the chain sees</Dialog.Title>
              <Dialog.Description size="2" className="muted">Hidden account #{slot.index + 1}, exactly as anyone can read it.</Dialog.Description>
              <ChainView slot={slot} />
              <Flex justify="end" mt="3"><Dialog.Close><Button type="button" size="1" color="gray" variant="surface">Done</Button></Dialog.Close></Flex>
            </Dialog.Content>
          </Dialog.Root>
        </Flex>
      </Table.Cell>
    </Table.Row>
  )
}
