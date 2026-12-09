import { useEffect, useMemo, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { Badge, Button, Heading, Link, Table } from '@radix-ui/themes'
import { Copy, ExternalLink, LockKeyhole, UserRound } from 'lucide-react'
import { explorerAddr, explorerTx, isDevnet, MICRO } from '../config'
import { dollars, money, short } from '../format'
import { referralLink, traderHref, useApi, usePoints } from '../growth'
import type { Shroud } from '../hooks/useShroud'
import type { WalletFill } from '../marketApi'
import { fmtPrice, fmtSizeUnit, offeredMarkets } from '../markets'
import { notifications } from '../notifications'
import { unrealized, Venue, type TraderState } from '../venue'
import { readonlyProvider } from '../wallet'
import s from './Board.module.css'

const instruments = offeredMarkets()
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const tone = (value: number) => (value > 0 ? 'long' : value < 0 ? 'short' : undefined)

/** Public trader profile at #trader/<wallet>: on-chain accounts across markets, indexed fills and devnet points. */
export function TraderProfile({ app, wallet }: { app: Shroud; wallet: string }) {
  const [accounts, setAccounts] = useState<TraderState[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    const venue = new Venue(readonlyProvider)
    let key: PublicKey
    try { key = new PublicKey(wallet) } catch { setFailed(true); return }
    const load = () => venue.fetchTradersOf(key).then(
      (rows) => { if (active) { setAccounts(rows); setFailed(false) } },
      () => { if (active) setFailed(true) })
    void load()
    const timer = setInterval(() => { if (!document.hidden) void load() }, 30_000)
    return () => { active = false; clearInterval(timer) }
  }, [wallet])
  const fills = useApi<{ trades: WalletFill[] }>(`/trades?trader=${wallet}&market=all&limit=60`, 30_000)
  const points = usePoints(wallet)
  const marks = useMemo(() => new Map(app.publicMarkets.map((row) => [row.address, row])), [app.publicMarkets])
  const bot = isDevnet ? [...app.bots.values()].find((entry) => entry.owner === wallet)?.name : undefined
  const you = app.owner?.toBase58() === wallet

  const stats = useMemo(() => {
    if (!accounts || !app.publicMarkets.length) return null
    let volume = 0, pnl = 0, capital = 0, trades = 0
    const open: { trader: TraderState; label: string; symbol: string; mark: number; upnl: number }[] = []
    for (const trader of accounts) {
      const context = marks.get(trader.market.toBase58())
      if (!context) continue
      const mark = context.market?.mark ?? 0
      const upnl = trader.baseLots && mark ? unrealized(trader, mark) : 0
      volume += trader.volume / MICRO
      pnl += (trader.realizedPnl + upnl) / MICRO
      capital += Math.max(0, trader.collateral - trader.realizedPnl) / MICRO
      trades += trader.trades
      if (trader.baseLots) open.push({ trader, label: context.instrument.label, symbol: context.instrument.symbol, mark, upnl: upnl / MICRO })
    }
    return { volume, pnl, roe: capital > 0 ? pnl / capital * 100 : null, trades, open }
  }, [accounts, marks])
  const recent = fills.data?.trades.filter((fill) => fill.owner === wallet || fill.trader === wallet) ?? null
  const privateFills = recent?.filter((fill) => fill.via === 'private-stop').length ?? 0

  const copy = async () => {
    const mine = app.owner?.toBase58()
    const link = mine ? referralLink(mine, traderHref(wallet)) : `${window.location.origin}/${traderHref(wallet)}`
    try { await navigator.clipboard.writeText(link); notifications.show({ message: mine ? 'Profile link copied, with your referral code' : 'Profile link copied', color: 'long' }) }
    catch { notifications.show({ message: 'Could not copy the link.', color: 'short' }) }
  }

  return (
    <section className={s.page} aria-labelledby="trader-title">
      <div className={s.titleRow}>
        <div className={s.profileTitle}>
          <span className={s.avatar} aria-hidden="true"><UserRound size={18} /></span>
          <div>
            <Heading as="h1" size="5" id="trader-title">{bot ?? short(wallet)} {bot && <span className={s.tag}>bot</span>} {you && <Badge color="gray" variant="soft">You</Badge>}</Heading>
            <p className={s.lede}><Link color="gray" href={explorerAddr(wallet)} target="_blank" rel="noreferrer">{wallet.slice(0, 12)}…{wallet.slice(-12)} <ExternalLink size={11} aria-hidden="true" /></Link></p>
          </div>
        </div>
        <Button size="1" variant="outline" color="gray" onClick={() => void copy()}><Copy size={13} aria-hidden="true" />Copy profile link</Button>
      </div>

      <dl className={s.profileStats}>
        <div><dt>Volume</dt><dd>{stats ? usd.format(stats.volume) : '—'}</dd></div>
        <div><dt>PnL</dt><dd data-tone={tone(stats?.pnl ?? 0)}>{stats ? money(stats.pnl) : '—'}</dd></div>
        <div><dt>Est. ROE</dt><dd data-tone={stats?.roe != null && Math.abs(stats.roe) >= 0.005 ? tone(stats.roe) : undefined}>{stats?.roe == null ? '—' : Math.abs(stats.roe) < 0.005 ? '0.00%' : `${stats.roe < 0 ? '−' : '+'}${Math.abs(stats.roe).toFixed(2)}%`}</dd></div>
        <div><dt>Trades</dt><dd>{stats ? stats.trades.toLocaleString() : '—'}</dd></div>
        <div><dt>Private stop fills</dt><dd><LockKeyhole size={13} aria-hidden="true" className="private" /> {recent ? privateFills : '—'}</dd></div>
        {isDevnet && <div><dt>Points</dt><dd>{points.data ? <>{points.data.points.toLocaleString()}{points.data.rank && <span className={s.tag}> #{points.data.rank}</span>}</> : '—'}</dd></div>}
      </dl>
      {failed && !accounts && <p className={s.empty} role="status">Could not load this trader’s accounts. Retrying…</p>}

      <h2 className={s.sectionTitle}>Open positions</h2>
      {you && <p className={s.emptyLine}><LockKeyhole size={12} aria-hidden="true" className="private" /> Public profiles show Standard trading only. Your hidden positions and trades stay private: see them in Trade → Hidden.</p>}
      {stats && stats.open.length === 0 ? <p className={s.emptyLine}>No open positions.</p> : (
        <div className={s.scrollX} role="region" aria-label="Open positions" tabIndex={0}><Table.Root size="1" className={`${s.table} ${s.profileTable}`}>
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Size</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Entry</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Mark</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Open PnL</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{stats?.open.map(({ trader, label, symbol, mark, upnl }) => {
            const instrument = instruments.find((item) => item.symbol === symbol)!
            return <Table.Row key={trader.address.toBase58()}>
              <Table.RowHeaderCell>{label}</Table.RowHeaderCell>
              <Table.Cell justify="end" data-tone={trader.baseLots > 0 ? 'long' : 'short'}>{trader.baseLots > 0 ? 'Long' : 'Short'} {fmtSizeUnit(Math.abs(trader.baseLots), instrument)}</Table.Cell>
              <Table.Cell justify="end">{fmtPrice(trader.entry, instrument)}</Table.Cell>
              <Table.Cell justify="end">{mark ? fmtPrice(mark, instrument) : '—'}</Table.Cell>
              <Table.Cell justify="end" data-tone={tone(upnl)}>{money(upnl)}</Table.Cell>
            </Table.Row>
          })}</Table.Body>
        </Table.Root></div>
      )}

      <h2 className={s.sectionTitle}>Recent trades</h2>
      {!recent?.length ? <p className={s.emptyLine}>{recent ? 'No indexed trades yet.' : fills.error ? 'Could not reach the indexer. Retrying…' : 'Loading trades…'}</p> : (
        <div className={s.scrollX} role="region" aria-label="Recent trades" tabIndex={0}><Table.Root size="1" className={`${s.table} ${s.profileTable}`}>
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Time</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Side</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Notional</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Price</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Realized</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Tx</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{recent.map((fill) => {
            const instrument = instruments.find((item) => item.symbol === fill.market)
            const pnl = fill.closes && fill.pnl != null ? fill.pnl / MICRO : null
            return <Table.Row key={fill.id}>
              <Table.Cell className="muted"><time dateTime={new Date(fill.t).toISOString()}>{when.format(fill.t)}</time></Table.Cell>
              <Table.RowHeaderCell>{instrument?.label ?? fill.market ?? '—'}</Table.RowHeaderCell>
              <Table.Cell data-tone={fill.side === 'buy' ? 'long' : 'short'}>{fill.side === 'buy' ? 'Buy' : 'Sell'}{fill.via === 'private-stop' && <LockKeyhole size={11} className="private" aria-label=" by private stop" />}</Table.Cell>
              <Table.Cell justify="end">{dollars(fill.notional)}</Table.Cell>
              <Table.Cell justify="end">{instrument ? fmtPrice(fill.price, instrument) : '—'}</Table.Cell>
              <Table.Cell justify="end" data-tone={tone(pnl ?? 0)}>{pnl === null ? '—' : money(pnl)}</Table.Cell>
              <Table.Cell justify="end"><Link color="gray" href={explorerTx(fill.sig)} target="_blank" rel="noreferrer" aria-label="View transaction"><ExternalLink size={12} /></Link></Table.Cell>
            </Table.Row>
          })}</Table.Body>
        </Table.Root></div>
      )}
    </section>
  )
}
