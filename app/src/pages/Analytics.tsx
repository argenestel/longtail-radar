import type { ReactNode } from 'react'
import { Badge, Callout, Heading, Skeleton, Table } from '@radix-ui/themes'
import { ChartColumn, CircleAlert, EyeOff, Info } from 'lucide-react'
import { isDevnet } from '../config'
import { compactUsd } from '../format'
import { useApi } from '../growth'
import { fmtPrice, KIND_LABEL, MARKETS } from '../markets'
import { Tip } from '../components/Controls'
import b from './Board.module.css'
import s from './Analytics.module.css'

/** GET /api/analytics. Every field may be missing or null on an older or partially indexed operator. */
type Day = { day: number; volume?: number; fees?: number; trades?: number; liquidations?: number }
type MarketRow = {
  symbol: string; listed?: boolean; mark?: number | null; halfSpreadBps?: number | null; volume24h?: number | null; fees24h?: number | null
  trades24h?: number | null; openInterestUsd?: number | null; insurance?: number | null; badDebt?: number | null
}
type Analytics = {
  generatedAt?: number
  standard?: {
    volume24h?: number; volume7d?: number; fees24h?: number; fees7d?: number; liquidationPenalties7d?: number; liquidations7d?: number
    trades24h?: number; privateStopFills24h?: number; traders24h?: number; humanTraders24h?: number
    /** Null when there was no 24h volume to divide. */
    botVolumeShare24h?: number | null
    openInterestUsd?: number; insurance?: number; daily?: Day[]; markets?: MarketRow[]
  } | null
  hidden?: {
    tvl?: number | null; accounts?: number | null; orders24h?: number; orders7d?: number; opens7d?: number; deposits7d?: number
    /** `withdrawals7d` counts withdraw requests; `claims7d` (newer operators) counts the claims behind `claimedUsd7d`. */
    withdrawals7d?: number; claims7d?: number; depositedUsd7d?: number | null; claimedUsd7d?: number | null; daily?: { day: number; orders?: number }[]; keeperChecks?: number | null
  } | null
}

const FEE_NOTE = 'Estimated: each fill’s notional × its market’s current half-spread. The venue charges no explicit trading fee; the spread is its revenue.'
const VAULT_NOTE = 'dUSDC in the hidden venue’s vault. Includes the house liquidity that pays hidden traders’ profits, so it is not user deposits alone.'
const HIDDEN_ORDERS_NOTE = 'Encrypted requests submitted to the hidden venue: new orders, closes and TP/SL changes, on any market. Some may be rejected inside MPC. Only the count and time are public.'
const PRIVACY_NOTE = 'Hidden orders are counted, never described. Market, side and size stay encrypted by design; only counts and times are public.'

const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const count = new Intl.NumberFormat('en-US')
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })
const dayLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })
const dateTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })

/** Compact dollars for headline numbers; small values keep their cents. */
const kUsd = (value: number | null) => value === null ? '—' : value === 0 ? '$0' : Math.abs(value) < 1000 ? usd2.format(value) : compactUsd(value)
/** Whole dollars in tables (compact from $1M), cents under $100 so estimated fees on a quiet market do not read as zero. */
const tUsd = (value: number | null) => value === null ? '—' : Math.abs(value) >= 1e6 ? compactUsd(value)
  : Math.abs(value) < 100 && value !== 0 ? usd2.format(value) : usd0.format(value)
/** Chart labels: no cents from $10, compact from $1,000. */
const cUsd = (value: number | null) => value === null ? '—' : value === 0 ? '$0' : Math.abs(value) < 10 ? usd2.format(value) : Math.abs(value) < 1000 ? usd0.format(value) : compactUsd(value)
const n = (value: number | null) => value === null ? '—' : count.format(value)
const plural = (value: number | null, one: string, many = `${one}s`) => `${n(value)} ${value === 1 ? one : many}`
const instrument = (symbol: string) => MARKETS.find((m) => m.symbol === symbol || m.ticker === symbol)

function updatedAgo(time: number | null) {
  if (time === null) return null
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000))
  return seconds < 60 ? 'just now' : seconds < 3600 ? `${Math.round(seconds / 60)}m ago` : `${Math.round(seconds / 3600)}h ago`
}

export function AnalyticsView() {
  const { data, error } = useApi<Analytics>('/analytics', 30_000)
  const loading = !data && !error
  const down = !data && error
  const standard = data?.standard ?? null
  const hidden = data?.hidden ?? null
  const generatedAt = num(data?.generatedAt)
  const markets = (Array.isArray(standard?.markets) ? standard.markets : []).filter((row) => row && typeof row.symbol === 'string')
  const daily = Array.isArray(standard?.daily) ? standard.daily : []
  const hiddenDaily = Array.isArray(hidden?.daily) ? hidden.daily : []
  const volume24h = num(standard?.volume24h)
  // An older operator reports a 0 share for a day with no volume at all: that is no volume, not 0% bots.
  const botShare = volume24h === 0 ? null : num(standard?.botVolumeShare24h)
  const claims = num(hidden?.claims7d)
  const listed = markets.filter((row) => row.listed !== false).length

  return (
    <section className={`${b.page} ${s.page}`} aria-labelledby="analytics-title">
      <div className={b.head}>
        <div>
          <Heading as="h1" size="5" id="analytics-title">Analytics</Heading>
          <p className={b.lede}>
            Protocol totals {markets.length ? `across ${listed} ${listed === 1 ? 'market' : 'markets'}` : ''}{isDevnet ? ' on devnet' : ''}.
            {' '}Volume, estimated fees and open interest, plus activity on the hidden venue.
          </p>
        </div>
        <p className={s.updated} role="status" aria-live="polite">
          {error && data ? <><CircleAlert size={13} aria-hidden="true" />Could not refresh · showing data from {updatedAgo(generatedAt) ?? 'earlier'}</>
            : generatedAt !== null ? <>Updated <time dateTime={new Date(generatedAt).toISOString()} title={dateTime.format(generatedAt)}>{updatedAgo(generatedAt)}</time> · refreshes every 30s</>
            : loading ? 'Loading…' : null}
        </p>
      </div>

      {error && !data && (
        <Callout.Root color="amber" size="1" className={s.callout}>
          <Callout.Icon><CircleAlert size={15} /></Callout.Icon>
          <Callout.Text>Analytics are unavailable right now. Retrying every 30 seconds.</Callout.Text>
        </Callout.Root>
      )}

      <dl className={s.kpis} aria-label="Key metrics" aria-busy={loading}>
        <Kpi label="24h volume" loading={loading} value={kUsd(volume24h)}
          sub={<>7d {kUsd(num(standard?.volume7d))}</>}
          hint={isDevnet ? 'Notional of every devnet fill in the last 24 hours, including labelled bots.' : 'Notional of every fill in the last 24 hours.'} />
        <Kpi label="24h est. fees" loading={loading} value={kUsd(num(standard?.fees24h))} sub={<>7d {kUsd(num(standard?.fees7d))}</>} hint={FEE_NOTE} />
        <Kpi label="Open interest" loading={loading} value={kUsd(num(standard?.openInterestUsd))}
          sub={<>Insurance {kUsd(num(standard?.insurance))}</>}
          hint="Sum of open long and short notional across markets, at each market’s mark." />
        <Kpi label="Traders 24h" loading={loading} value={n(num(standard?.traders24h))}
          sub={<>{n(num(standard?.humanTraders24h))} human · {plural(num(standard?.trades24h), 'trade')}</>}
          hint={isDevnet ? 'Distinct trader accounts with a fill in the last 24 hours. Human excludes registered Shroud bots.' : 'Distinct trader accounts with a fill in the last 24 hours.'} />
        <Kpi label="Vault balance" tone="private" loading={loading} value={kUsd(num(hidden?.tvl))}
          sub={<>Hidden venue · {plural(num(hidden?.accounts), 'account')}</>}
          hint={`${VAULT_NOTE} Balances per account are encrypted.`} />
        <Kpi label="Hidden orders 24h" tone="private" loading={loading} value={n(num(hidden?.orders24h))}
          sub={<>7d {n(num(hidden?.orders7d))}</>}
          hint={HIDDEN_ORDERS_NOTE} />
      </dl>

      <div className={s.split}>
        <section className={s.panel} aria-labelledby="daily-title">
          <header className={s.panelHead}>
            <h2 id="daily-title"><ChartColumn size={15} aria-hidden="true" />Last 7 days</h2>
            <span className={s.legend} aria-hidden="true"><i data-series="volume" />Volume<i data-series="fees" />Est. fees</span>
          </header>
          <DailyChart days={daily} loading={loading} down={down} />
        </section>
        <section className={s.panel} aria-labelledby="totals-title">
          <header className={s.panelHead}><h2 id="totals-title">7-day totals</h2><span className={s.legendText}>UTC days</span></header>
          <dl className={s.rows}>
            <Row label="Volume" value={kUsd(num(standard?.volume7d))} loading={loading} />
            <Row label={<TipLabel hint={FEE_NOTE}>Est. fees</TipLabel>} value={kUsd(num(standard?.fees7d))} loading={loading} />
            <Row label="Trades" value={n(daily.length ? daily.reduce((sum, day) => sum + (num(day.trades) ?? 0), 0) : null)} loading={loading} />
            <Row label="Liquidations" value={n(num(standard?.liquidations7d))} loading={loading} />
            <Row label={<TipLabel hint="Penalties collected from liquidated accounts, paid into each market’s insurance fund.">Liquidation penalties</TipLabel>}
              value={kUsd(num(standard?.liquidationPenalties7d))} loading={loading} />
          </dl>
          {/* Not 7-day values: a 24h count and on-chain balances as of now. */}
          <header className={`${s.panelHead} ${s.subHead}`}><h3 id="current-title">Current</h3><span className={s.legendText}>24h · on-chain now</span></header>
          <dl className={s.rows} aria-labelledby="current-title">
            <Row label="Private stops filled 24h" value={n(num(standard?.privateStopFills24h))} tone="private" loading={loading} />
            <Row label="Insurance funds" value={kUsd(num(standard?.insurance))} loading={loading} />
            <Row label="Bad debt" value={kUsd(markets.length ? markets.reduce((sum, row) => sum + (num(row.badDebt) ?? 0), 0) : null)} loading={loading} />
          </dl>
        </section>
      </div>

      <section className={s.section} aria-labelledby="markets-title">
        <header className={s.sectionHead}>
          <h2 id="markets-title">Markets</h2>
          <span className={s.legendText}>24h · sorted by volume</span>
        </header>
        <MarketsTable rows={markets} loading={loading} down={down} />
      </section>

      <section className={`${s.section} ${s.hidden}`} aria-labelledby="hidden-title">
        <header className={s.sectionHead}>
          <h2 id="hidden-title"><EyeOff size={15} aria-hidden="true" />Hidden venue <span className={s.muted}>· Shroud Dark</span></h2>
        </header>
        <p className={s.privacy}><Info size={14} aria-hidden="true" />{PRIVACY_NOTE}</p>
        <div className={s.hiddenGrid}>
          <dl className={s.hiddenStats} aria-label="Hidden venue metrics" aria-busy={loading}>
            <Cell label="Vault balance" hint={VAULT_NOTE} value={kUsd(num(hidden?.tvl))} loading={loading} />
            <Cell label="Accounts" value={n(num(hidden?.accounts))} loading={loading} />
            <Cell label="Orders 24h" hint={HIDDEN_ORDERS_NOTE} value={n(num(hidden?.orders24h))} loading={loading} />
            <Cell label="Orders 7d" value={n(num(hidden?.orders7d))} loading={loading} />
            <Cell label="Accounts opened 7d" value={n(num(hidden?.opens7d))} loading={loading} />
            <Cell label="Deposited 7d" hint="Public deposit amounts into the hidden venue. What each account does with them stays encrypted."
              value={kUsd(num(hidden?.depositedUsd7d))} sub={plural(num(hidden?.deposits7d), 'deposit')} loading={loading} />
            <Cell label="Withdrawn 7d" hint="Public withdrawal (claim) amounts out of the hidden venue."
              value={kUsd(num(hidden?.claimedUsd7d))}
              sub={claims !== null ? plural(claims, 'claim') : plural(num(hidden?.withdrawals7d), 'request')} loading={loading} />
            <Cell label="Keeper checks" hint="Encrypted comparisons the hidden-venue keeper has run against live marks since it last started." value={n(num(hidden?.keeperChecks))} loading={loading} />
          </dl>
          <div className={s.panel}>
            <header className={s.panelHead}><h3>Hidden orders per day</h3><span className={s.legendText}>count only</span></header>
            <HiddenChart days={hiddenDaily} loading={loading} down={down} />
          </div>
        </div>
      </section>

      <p className={b.note}>
        {isDevnet && (botShare !== null
          ? <><strong className={s.strong}>{botShare > 0.999 && botShare < 1 ? '>99.9%' : pct.format(botShare)}</strong> of 24h devnet volume came from registered Shroud market-making bots; the rest is from people. </>
          : volume24h === 0 ? <>No devnet volume in the last 24 hours. </> : null)}
        Fees are estimates from each market’s half-spread, not collected fees. Open interest and insurance are read from on-chain market accounts; days are UTC.
      </p>
    </section>
  )
}

/** A label with a hint: a real button, so it opens by keyboard (focus) and by tap on touch screens. */
function TipLabel({ hint, children }: { hint: string; children: ReactNode }) {
  return <Tip content={hint}><button type="button" className={s.hint}>{children}</button></Tip>
}

function Kpi({ label, value, sub, hint, tone, loading }: { label: string; value: ReactNode; sub: ReactNode; hint?: string; tone?: 'private'; loading: boolean }) {
  return <div className={s.kpi} data-tone={tone}>
    <dt>{hint ? <TipLabel hint={hint}>{label}</TipLabel> : label}</dt>
    <dd className={s.kpiValue}><Skeleton loading={loading} width="8ch">{value}</Skeleton></dd>
    <dd className={s.kpiSub}><Skeleton loading={loading} width="12ch">{sub}</Skeleton></dd>
  </div>
}

function Row({ label, value, tone, loading }: { label: ReactNode; value: ReactNode; tone?: 'private'; loading: boolean }) {
  return <div><dt>{label}</dt><dd data-tone={tone}><Skeleton loading={loading} width="6ch">{value}</Skeleton></dd></div>
}

function Cell({ label, value, sub, hint, loading }: { label: string; value: ReactNode; sub?: ReactNode; hint?: string; loading: boolean }) {
  return <div>
    <dt>{hint ? <TipLabel hint={hint}>{label}</TipLabel> : label}</dt>
    <dd><Skeleton loading={loading} width="5ch">{value}</Skeleton></dd>
    {sub && !loading && <dd className={s.cellSub}>{sub}</dd>}
  </div>
}

const bar = (value: number | null, max: number) => `${value && max > 0 ? Math.max(2, value / max * 100) : 0}%`

/** Volume and estimated fees per UTC day, each on its own scale, as a table whose cells carry the bars. */
function DailyChart({ days, loading, down }: { days: Day[]; loading: boolean; down: boolean }) {
  if (!days.length) return <p className={s.chartEmpty} role="status">{loading ? 'Loading daily totals…' : down ? 'Daily totals unavailable.' : 'No daily totals yet.'}</p>
  const volumes = days.map((day) => num(day.volume))
  const fees = days.map((day) => num(day.fees))
  const maxVolume = Math.max(0, ...volumes.map((v) => v ?? 0))
  const maxFees = Math.max(0, ...fees.map((v) => v ?? 0))
  const last = days.length - 1
  return (
    <table className={s.chart} aria-label="Daily volume and estimated fees, last 7 UTC days">
      <thead>
        <tr>
          <td />
          {days.map((day, i) => <th key={day.day} scope="col" data-today={i === last || undefined}>
            <span className={s.dow}>{i === last ? 'Today' : weekday.format(day.day)}</span><span className={s.date}>{dayLabel.format(day.day)}</span>
          </th>)}
        </tr>
      </thead>
      <tbody>
        <tr className={s.barsRow}>
          <th scope="row">Volume</th>
          {days.map((day, i) => <td key={day.day} data-today={i === last || undefined}>
            <span className={s.value}>{cUsd(volumes[i])}</span>
            <span className={s.track} aria-hidden="true"><span className={s.bar} data-series="volume" style={{ height: bar(volumes[i], maxVolume) }} /></span>
          </td>)}
        </tr>
        <tr className={`${s.barsRow} ${s.small}`}>
          <th scope="row"><TipLabel hint={FEE_NOTE}>Est. fees</TipLabel></th>
          {days.map((day, i) => <td key={day.day} data-today={i === last || undefined}>
            <span className={s.value}>{cUsd(fees[i])}</span>
            <span className={s.track} aria-hidden="true"><span className={s.bar} data-series="fees" style={{ height: bar(fees[i], maxFees) }} /></span>
          </td>)}
        </tr>
        <tr className={s.textRow}>
          <th scope="row">Trades</th>
          {days.map((day) => { const value = num(day.trades); return <td key={day.day} data-zero={!value || undefined}>{n(value)}</td> })}
        </tr>
        <tr className={s.textRow}>
          <th scope="row"><span className={s.full}>Liquidations</span><abbr className={s.abbr} title="Liquidations">Liqs</abbr></th>
          {days.map((day) => { const value = num(day.liquidations); return <td key={day.day} data-zero={!value || undefined}>{n(value)}</td> })}
        </tr>
      </tbody>
    </table>
  )
}

function HiddenChart({ days, loading, down }: { days: { day: number; orders?: number }[]; loading: boolean; down: boolean }) {
  if (!days.length) return <p className={s.chartEmpty} role="status">{loading ? 'Loading hidden orders…' : down ? 'Hidden-venue activity unavailable.' : 'No hidden orders recorded yet.'}</p>
  const orders = days.map((day) => num(day.orders))
  const max = Math.max(0, ...orders.map((v) => v ?? 0))
  const last = days.length - 1
  return (
    <table className={`${s.chart} ${s.hiddenChart}`} aria-label="Hidden orders per UTC day, last 7 days">
      <thead>
        <tr>
          {days.map((day, i) => <th key={day.day} scope="col" data-today={i === last || undefined}>
            <span className={s.dow}>{i === last ? 'Today' : weekday.format(day.day)}</span><span className={s.date}>{dayLabel.format(day.day)}</span>
          </th>)}
        </tr>
      </thead>
      <tbody>
        <tr className={s.barsRow}>
          {days.map((day, i) => <td key={day.day} data-today={i === last || undefined}>
            <span className={s.value}>{n(orders[i])}</span>
            <span className={s.track} aria-hidden="true"><span className={s.bar} data-series="hidden" style={{ height: bar(orders[i], max) }} /></span>
          </td>)}
        </tr>
      </tbody>
    </table>
  )
}

function MarketsTable({ rows, loading, down }: { rows: MarketRow[]; loading: boolean; down: boolean }) {
  const sorted = [...rows].sort((a, c) => Number(c.listed !== false) - Number(a.listed !== false) || (num(c.volume24h) ?? 0) - (num(a.volume24h) ?? 0))
  const totalVolume = rows.reduce((sum, row) => sum + (num(row.volume24h) ?? 0), 0)
  const total = (key: 'volume24h' | 'fees24h' | 'trades24h' | 'openInterestUsd' | 'insurance') => rows.reduce((sum, row) => sum + (num(row[key]) ?? 0), 0)
  // No header row over nothing: while loading or when the feed is down, only the status line shows.
  if (!rows.length) return <p className={b.empty} role="status">{loading ? 'Loading markets…' : down ? 'Market data unavailable.' : 'No market data yet.'}</p>
  return (
    <div className={`${b.scrollX} ${s.tableScroll}`} tabIndex={0} role="region" aria-label="Markets table, scrolls sideways">
      <Table.Root size="1" className={`${b.table} ${s.markets}`}>
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Mark</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end"><TipLabel hint="Half-spread in basis points: the distance from mark to the price a market order fills at.">Spread</TipLabel></Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end" aria-sort="descending">24h volume</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end"><TipLabel hint={FEE_NOTE}>Est. fees</TipLabel></Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Trades</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Open interest</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Insurance</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Bad debt</Table.ColumnHeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {sorted.map((row) => {
            const m = instrument(row.symbol)
            const listed = row.listed !== false
            const mark = num(row.mark)
            const volume = num(row.volume24h)
            const spread = num(row.halfSpreadBps)
            const badDebt = num(row.badDebt)
            return <Table.Row key={row.symbol} data-unlisted={!listed || undefined}>
              <Table.RowHeaderCell>
                <span className={s.market}>
                  <strong>{m?.label ?? row.symbol}</strong>
                  {m && <span className={s.kind}>{KIND_LABEL[m.kind]}</span>}
                  {!listed && <Badge color="gray" variant="soft" size="1">Not listed</Badge>}
                </span>
              </Table.RowHeaderCell>
              <Table.Cell justify="end">{mark !== null && mark > 0 ? (m ? fmtPrice(mark, m) : usd2.format(mark / 1e6)) : '—'}</Table.Cell>
              <Table.Cell justify="end">{spread === null ? '—' : `${spread} bps`}</Table.Cell>
              <Table.Cell justify="end">
                <span className={s.share}>
                  <span className={s.shareBar} aria-hidden="true"><span style={{ width: `${volume && totalVolume ? volume / totalVolume * 100 : 0}%` }} /></span>
                  {tUsd(volume)}
                </span>
              </Table.Cell>
              <Table.Cell justify="end">{tUsd(num(row.fees24h))}</Table.Cell>
              <Table.Cell justify="end">{n(num(row.trades24h))}</Table.Cell>
              <Table.Cell justify="end">{tUsd(num(row.openInterestUsd))}</Table.Cell>
              <Table.Cell justify="end">{tUsd(num(row.insurance))}</Table.Cell>
              <Table.Cell justify="end" data-tone={badDebt ? 'short' : undefined}>{badDebt ? tUsd(badDebt) : '—'}</Table.Cell>
            </Table.Row>
          })}
        </Table.Body>
        {rows.length > 1 && <tfoot className={s.totals}>
          <Table.Row>
            <Table.RowHeaderCell>All markets</Table.RowHeaderCell>
            <Table.Cell /><Table.Cell />
            <Table.Cell justify="end">{tUsd(total('volume24h'))}</Table.Cell>
            <Table.Cell justify="end">{tUsd(total('fees24h'))}</Table.Cell>
            <Table.Cell justify="end">{n(total('trades24h'))}</Table.Cell>
            <Table.Cell justify="end">{tUsd(total('openInterestUsd'))}</Table.Cell>
            <Table.Cell justify="end">{tUsd(total('insurance'))}</Table.Cell>
            <Table.Cell justify="end">{(() => { const debt = rows.reduce((sum, row) => sum + (num(row.badDebt) ?? 0), 0); return debt ? tUsd(debt) : '—' })()}</Table.Cell>
          </Table.Row>
        </tfoot>}
      </Table.Root>
    </div>
  )
}
