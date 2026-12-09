import { useEffect, useState } from 'react'
import { Button, Flex, IconButton, Table, Text, Tooltip } from '@radix-ui/themes'
import { Layers2, Share2 } from 'lucide-react'
import { isDevnet, MICRO } from '../config'
import { fmtPrice as px, fmtSizeUnit, market as currentMarket, selectMarket } from '../markets'
import { dollars, money } from '../format'
import { stopStatusLabel } from '../ghost'
import { stopMatches } from '../stopLegs'
import { closeLabel, hasLiveStop, positionActionReason, type MarketAccount } from '../hooks/useShroudEngine'
import type { Shroud } from '../hooks/useShroud'
import { INITIAL_MARGIN, notionalUsd, partialCloseLots, type PositionAction } from '../orderMath'
import { liqPrice, unrealized } from '../venue'
import { shareLink } from '../growth'
import type { ShareTrade } from '../shareCard'
import { openShare } from './ShareDialog'
import { PrivateStopEditor } from './PrivateStopEditor'

export function Positions({ app }: { app: Shroud }) {
  const { me, owner, positions } = app
  const totals = app.marketAccounts.reduce((total, row) => {
    if (row.trader) {
      total.collateral += row.trader.collateral / MICRO
      if (row.market?.mark) total.upnl += unrealized(row.trader, row.market.mark) / MICRO
      else if (row.trader.baseLots) total.missingMark = true
    }
    return total
  }, { collateral: 0, upnl: 0, missingMark: false })
  return (
    <div className="positions" data-empty={!positions.length || undefined}>
      {app.marketAccounts.some((row) => row.trader) && <div className="position-summary">
        <strong>All markets</strong>
        <dl>
          <div><dt>Equity</dt><dd>{totals.missingMark ? '—' : dollars(totals.collateral + totals.upnl)}</dd></div>
          <div><dt>Unrealized PnL</dt><dd className={totals.upnl ? totals.upnl > 0 ? 'long' : 'short' : undefined}>{totals.missingMark ? '—' : money(totals.upnl)}</dd></div>
          <div><dt>Collateral</dt><dd>{dollars(totals.collateral)}</dd></div>
        </dl>
      </div>}
      <Table.Root className="account-table position-table" size="2" aria-label="Open positions across all markets">
        <Table.Header><Table.Row>
          <Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Size / Notional</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Entry / Mark</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Margin / Eff. lev.</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">PnL / ROE</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Liquidation</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell>Private stop</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell>Actions</Table.ColumnHeaderCell>
        </Table.Row></Table.Header>
        <Table.Body>{positions.map((row) => {
          const { trader, instrument, market, pending } = row
          const mark = market?.mark ?? 0
          const liq = market ? liqPrice(trader, market.maintenanceBps) : null
          const pnl = mark ? unrealized(trader, mark) / MICRO : 0
          const notional = notionalUsd(trader.baseLots, mark)
          const margin = notional * INITIAL_MARGIN
          const entryMargin = notionalUsd(trader.baseLots, trader.entry) * INITIAL_MARGIN
          const rowEquity = trader.collateral / MICRO + pnl
          const positionLong = trader.baseLots > 0
          const active = hasLiveStop(row)
          // Each live leg on this position: its level when this browser knows it, else its status.
          const legs = row.legs.filter((leg) => leg.live && (leg.pending?.kind === 'arming' || stopMatches(leg.stop, trader, row.ghost.delegate)))
          // Legs whose level this browser doesn't know (set in another browser) are grouped: '2 encrypted legs armed'
          // reads better than 'Armed · Armed'.
          const known = legs.filter((leg) => leg.trigger || !leg.stop)
            .map((leg) => leg.trigger ? `${leg.trigger.isTp ? 'TP' : 'SL'} ${px(leg.trigger.price, instrument)}` : 'Arming…')
          const unknown = legs.filter((leg) => !leg.trigger && leg.stop).map((leg) => stopStatusLabel(leg.stop!, app.slot))
          const sameStatus = unknown.length > 1 && unknown.every((label) => label === unknown[0])
          const summary = [...known.sort().reverse(),
            ...(sameStatus ? [`${unknown.length} encrypted legs ${unknown[0].toLowerCase()}`] : unknown)].join(' · ')
          const changes = pending?.stops ? Object.values(pending.stops) : []
          const select = () => selectMarket(instrument.symbol)
          const tone = pnl > 0 ? 'long' : pnl < 0 ? 'short' : undefined
          return <Table.Row key={instrument.symbol} onClick={select} data-current={instrument === currentMarket() || undefined}>
            <Table.Cell>
              <button className="position-market" type="button" onClick={(event) => { event.stopPropagation(); select() }}>{instrument.label}</button>
              <Text as="div" size="1" className={positionLong ? 'long' : 'short'}>{positionLong ? 'Long' : 'Short'}{pending?.trader && ' · syncing'}</Text>
            </Table.Cell>
            <Table.Cell justify="end" data-label="Size / Notional"><span>{fmtSizeUnit(Math.abs(trader.baseLots), instrument)}</span><small>{mark ? dollars(notional) : '—'}</small></Table.Cell>
            <Table.Cell justify="end" data-label="Entry / Mark"><span>{px(trader.entry, instrument)}</span><small>{mark ? px(mark, instrument) : '—'}</small></Table.Cell>
            <Table.Cell justify="end" data-label="Margin / Eff. lev."><span>{mark ? dollars(margin) : '—'}</span><small>{mark && rowEquity > 0 ? `${(notional / rowEquity).toFixed(2)}×` : '—'}</small></Table.Cell>
            <Table.Cell justify="end" data-label="PnL / ROE" className={tone}><span>{mark ? money(pnl) : '—'}</span><small className={tone}>{mark && entryMargin ? `${pnl < 0 ? '−' : '+'}${(Math.abs(pnl) / entryMargin * 100).toFixed(2)}%` : '—'}</small></Table.Cell>
            <Table.Cell justify="end" data-label="Liquidation" className={liq ? 'liquidation' : 'muted'}>{liq ? px(liq, instrument) : market ? 'None' : '—'}</Table.Cell>
            <Table.Cell data-label="Private stop" onClick={(event) => event.stopPropagation()}>
              {/* The editor stays mounted while a change confirms, so an open popover (and its draft) survives a cancel made in it. */}
              <PrivateStopEditor app={app} row={row}>
                <Button size="1" type="button" color="cyan" variant="soft" aria-label={`${active ? 'Edit' : 'Add'} private stop · ${instrument.label}`}>
                  {changes.length ? changes.some((change) => change?.kind === 'arming') ? 'Arming…' : 'Canceling…'
                    : legs.length ? summary : active ? 'Replace ended stop' : 'Add TP / SL'}
                </Button>
              </PrivateStopEditor>
            </Table.Cell>
            <Table.Cell onClick={(event) => event.stopPropagation()}>
              <PositionActions key={`${trader.address}:${trader.sequence}:${active}`} app={app} row={row} share={isDevnet && mark ? {
                market: instrument.label, side: positionLong ? 'Long' : 'Short', pnl, roe: entryMargin ? pnl / entryMargin * 100 : null,
                entry: px(trader.entry, instrument), exit: px(mark, instrument), exitLabel: 'Mark', leverage: rowEquity > 0 ? notional / rowEquity : null,
                privateStop: false, link: shareLink(owner?.toBase58()),
              } : null} />
            </Table.Cell>
          </Table.Row>
        })}</Table.Body>
      </Table.Root>
      {!positions.length && <Text as="div" className="panel-empty">
        <Layers2 size={20} aria-hidden="true" />
        {owner && app.balance === null ? 'Loading positions…' : 'No open position'}
        <small>{!owner ? 'Connect a wallet to see your positions.' : app.balance === null || me?.collateral ? '' : isDevnet ? 'Get dUSDC in the order ticket to trade.' : 'Deposit USDC collateral to trade.'}</small>
      </Text>}
    </div>
  )
}

function PositionActions({ app, row, share }: { app: Shroud; row: MarketAccount; share: ShareTrade | null }) {
  const [confirm, setConfirm] = useState<{ action: PositionAction; until: number } | null>(null)
  useEffect(() => {
    if (!confirm) return
    const timer = window.setTimeout(() => setConfirm(null), Math.max(0, confirm.until - Date.now()))
    return () => window.clearTimeout(timer)
  }, [confirm])
  const trader = row.trader!
  const active = hasLiveStop(row)
  return <Flex gap="1" align="center" wrap="wrap" className="position-actions">
    {([25, 50, 100, 'reverse'] as const).map((action) => {
      const reverse = action === 'reverse'
      const lots = reverse ? 0 : partialCloseLots(trader.baseLots, action)
      const label = reverse ? 'Reverse direction at market' : closeLabel(row, lots)
      const cancels = active && (reverse || lots === Math.abs(trader.baseLots))
      const armed = confirm?.action === action
      const reason = positionActionReason(row, action, app.slippage, app.balance, app.busy)
      return <Tooltip key={action} content={reason || `${label}${cancels ? ' · cancels your private stop' : ''}`}>
        <span tabIndex={reason ? 0 : undefined}>
          <Button size="1" type="button" color={cancels ? 'amber' : 'gray'} variant="surface" aria-label={armed ? `Confirm: ${label}` : label} disabled={!!reason} onClick={() => {
            if (cancels && (!armed || confirm.until <= Date.now())) {
              setConfirm({ action, until: Date.now() + 3000 })
              return
            }
            setConfirm(null)
            void app.changePosition(row, action, app.slippage)
          }}>{armed ? 'Confirm' : reverse ? 'Reverse' : `${action}%`}</Button>
        </span>
      </Tooltip>
    })}
    {share && <Tooltip content="Share a PnL card"><IconButton size="1" type="button" color="gray" variant="ghost" aria-label="Share a PnL card" onClick={() => openShare(share)}><Share2 size={13} /></IconButton></Tooltip>}
    {confirm && <Text size="1" className="position-confirm" role="status">{confirm.action === 'reverse' ? 'Reverse' : closeLabel(row, partialCloseLots(trader.baseLots, confirm.action))} cancels your private stop. Tap Confirm within 3 s.</Text>}
  </Flex>
}
