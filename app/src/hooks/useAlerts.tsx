import { useEffect, useMemo, useRef } from 'react'
import { Button } from '@radix-ui/themes'
import { alertSettings, liquidationDistance, removePriceAlert, systemNotify, triggered, useAlertSettings } from '../alerts'
import { isDevnet, MICRO } from '../config'
import { money } from '../format'
import { referralCode, shareLink, useApi } from '../growth'
import { traderProofsHref } from '../proofRoute'
import { useMarketList, type WalletFill } from '../marketApi'
import { fmtPrice, market as currentMarket, offeredMarkets } from '../markets'
import { notifications } from '../notifications'
import { INITIAL_MARGIN } from '../orderMath'
import type { ShareTrade } from '../shareCard'
import { openShare } from '../components/ShareDialog'
import { liqPrice } from '../venue'
import type { Shroud } from './useShroud'

const instruments = offeredMarkets()
const LIQ_WARN = 0.03
const LIQ_RESET = 0.04
/** Positions already warned about, kept across market switches (the terminal remounts per market). */
const LIQ_WARNED = { current: new Set<string>() }

function alert(title: string, message: string, tag: string, action?: { label: string; run: () => void }, color?: 'long' | 'short') {
  systemNotify(title, message, tag)
  notifications.show({
    id: tag, title, color, autoClose: action ? 12_000 : 8_000,
    message: action ? <span className="toast-action-row">{message}<Button size="1" variant="soft" color="gray" onClick={action.run}>{action.label}</Button></span> : message,
  })
}

/** A closing fill as a share card. Entry is recovered from the fill's realized PnL. */
export function closeCard(fill: WalletFill, wallet: string | undefined): ShareTrade | null {
  const instrument = instruments.find((item) => item.symbol === fill.market)
  // On a flip only the prior position closed; older indexers do not report it, so fall back to the fill size.
  const size = fill.closedSize || fill.size
  if (!instrument || fill.pnl == null || !size) return null
  const pnl = fill.pnl / MICRO
  const exit = fill.price
  // Selling closes a long (pnl = (exit − entry) × size); buying closes a short.
  const entry = fill.side === 'sell' ? exit - fill.pnl / size : exit + fill.pnl / size
  const margin = Math.abs(entry * size) / MICRO * INITIAL_MARGIN
  return {
    market: instrument.label, side: fill.side === 'sell' ? 'Long' : 'Short', pnl, roe: margin ? pnl / margin * 100 : null,
    entry: fmtPrice(entry, instrument), exit: fmtPrice(exit, instrument), exitLabel: 'Exit', leverage: null,
    privateStop: fill.via === 'private-stop',
    // A private stop's card links to its zero-leak proofs; other cards link to the sharer's profile.
    link: fill.via === 'private-stop' && wallet
      ? `${window.location.origin}/?ref=${referralCode(wallet)}&market=${encodeURIComponent(instrument.symbol)}${traderProofsHref(fill.trader)}`
      : shareLink(wallet),
  }
}

/**
 * In-tab alerts: a Share prompt after each close, private stop fills, positions within 3% of liquidation (when enabled)
 * and price alerts. System notifications are added when the tab is hidden and permission was granted.
 */
export function useAlerts(app: Shroud) {
  const settings = useAlertSettings()
  const wallet = app.owner?.toBase58()

  // Closes: new indexed closing fills for this wallet.
  const fills = useApi<{ trades: WalletFill[] }>(wallet ? `/trades?trader=${wallet}&market=all&limit=20` : null, 5_000)
  const seen = useRef<{ wallet?: string; sigs: Set<string> } | null>(null)
  useEffect(() => {
    const rows = fills.data?.trades
    if (!rows || !wallet) return
    if (seen.current?.wallet !== wallet) { seen.current = { wallet, sigs: new Set(rows.map((row) => row.id)) }; return }
    for (const fill of rows.slice().reverse()) {
      if (seen.current.sigs.has(fill.id)) continue
      seen.current.sigs.add(fill.id)
      if (!fill.closes || fill.pnl == null) continue
      const card = closeCard(fill, wallet)
      const label = instruments.find((item) => item.symbol === fill.market)?.label ?? fill.market ?? 'Position'
      const title = fill.via === 'private-stop' ? 'Private stop filled' : fill.via === 'liquidation' ? 'Position liquidated' : 'Position closed'
      alert(title, `${label} · ${money(fill.pnl / MICRO)}`, `close:${fill.id}`, card && isDevnet && fill.via !== 'liquidation' ? { label: 'Share', run: () => openShare(card) } : undefined,
        fill.pnl >= 0 ? 'long' : 'short')
    }
  }, [fills.data, wallet])

  // Private stop fired (the trigger was reached; execution follows).
  // Only a stop seen armed in this tab and then fired alerts; a stop that had already fired at load does not.
  // Each leg (take-profit, stop-loss) alerts on its own: `address:createdSlot:fired`.
  const legStates = app.legs.flatMap(({ stop }) => stop ? [`${stop.address.toBase58()}:${stop.createdSlot}:${stop.firedSlot > 0 ? 1 : 0}`] : []).join(' ')
  const lastStops = useRef(new Map<string, boolean>())
  useEffect(() => {
    const next = new Map(legStates ? legStates.split(' ').map((state) => [state.slice(0, state.lastIndexOf(':')), state.endsWith(':1')] as const) : [])
    for (const [key, fired] of next) {
      if (fired && lastStops.current.get(key) === false && alertSettings().position) {
        alert('Private stop fired', `${currentMarket().label} stop reached its trigger. Executing…`, `fired:${key.split(':')[0]}`)
      }
    }
    lastStops.current = next
  }, [legStates])

  // Liquidation distance.
  const warned = LIQ_WARNED
  useEffect(() => {
    if (!settings.position) return
    for (const row of app.positions) {
      const mark = row.market?.mark
      const liq = row.market ? liqPrice(row.trader, row.market.maintenanceBps) : null
      if (!mark || !liq) continue
      const key = `${row.instrument.symbol}:${row.trader.positionEpoch}`
      const distance = liquidationDistance(mark, liq)
      if (distance < LIQ_WARN && !warned.current.has(key)) {
        warned.current.add(key)
        alert('Near liquidation', `${row.instrument.label} is ${(distance * 100).toFixed(1)}% from liquidation at ${fmtPrice(liq, row.instrument)}.`, `liq:${key}`, undefined, 'short')
      } else if (distance > LIQ_RESET) warned.current.delete(key)
    }
  }, [app.positions, settings.position])

  // Price alerts, across markets.
  const { rows } = useMarketList(settings.prices.length > 0)
  const marks = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of rows ?? []) if (row.mark) map.set(row.symbol, row.mark)
    if (app.mark) map.set(currentMarket().symbol, app.mark)
    return map
  }, [rows, app.mark])
  useEffect(() => {
    for (const hit of triggered(settings.prices, marks)) {
      removePriceAlert(hit.id)
      const instrument = instruments.find((item) => item.symbol === hit.symbol)
      if (!instrument) continue
      alert(`${instrument.label} ${hit.dir} ${fmtPrice(hit.price, instrument)}`, `Mark is ${fmtPrice(marks.get(hit.symbol)!, instrument)}.`, `price:${hit.id}`)
    }
  }, [marks, settings.prices])
}
