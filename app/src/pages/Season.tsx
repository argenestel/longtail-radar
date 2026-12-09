import { useEffect, useMemo, useState } from 'react'
import { Badge, Heading, SegmentedControl, Skeleton, Table } from '@radix-ui/themes'
import { Gift, ListOrdered, Trophy } from 'lucide-react'
import { isDevnet } from '../config'
import { money, short } from '../format'
import { countdown, traderHref, usePointsTable, useReferrers, useSeason, useSeasons, type SeasonRow } from '../growth'
import type { Shroud } from '../hooks/useShroud'
import { AllTimeBoard } from './Board'
import s from './Board.module.css'

type Scope = 'season' | 'all' | 'referrers'
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const tone = (value: number) => (value > 0 ? 'long' : value < 0 ? 'short' : undefined)

/** Leaderboard: this week's season (default on devnet), all time from on-chain accounts, and top referrers. */
export function LeaderboardView({ app }: { app: Shroud }) {
  const [scope, setScope] = useState<Scope>(isDevnet ? 'season' : 'all')
  const points = usePointsTable(isDevnet && scope === 'all')
  const pointsMap = useMemo(() => points.data ? new Map(points.data.points) : undefined, [points.data])
  return (
    <section className={s.page} aria-labelledby="board-title">
      <div className={s.titleRow}>
        <Heading as="h1" size="5" id="board-title">Leaderboard</Heading>
        {isDevnet && <SegmentedControl.Root size="1" className={s.filter} aria-label="Leaderboard" value={scope} onValueChange={(value) => setScope(value as Scope)}>
          <SegmentedControl.Item value="season">This season</SegmentedControl.Item>
          <SegmentedControl.Item value="all">All time</SegmentedControl.Item>
          <SegmentedControl.Item value="referrers">Referrers</SegmentedControl.Item>
        </SegmentedControl.Root>}
      </div>
      {scope === 'season' ? <SeasonBoard app={app} /> : scope === 'referrers' ? <ReferrersBoard app={app} /> : <AllTimeBoard app={app} points={pointsMap} />}
    </section>
  )
}

function useNow(everyMs: number) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}

function Trader({ wallet, you }: { wallet: string; you: boolean }) {
  return <span className={s.who}><a className={s.traderLink} href={traderHref(wallet)}>{short(wallet)}</a>{you && <Badge color="gray" variant="soft">You</Badge>}</span>
}

function SeasonBoard({ app }: { app: Shroud }) {
  const [by, setBy] = useState<'volume' | 'pnl'>('volume')
  const { data, error } = useSeason('current')
  const now = useNow(30_000)
  const me = app.owner?.toBase58()
  const rows = data?.[by] ?? []
  const rank = rows.findIndex((row) => row.wallet === me)
  const total = data?.totalVolume ?? data?.volume.reduce((sum, row) => sum + row.volume, 0) ?? 0
  const count = data?.traderCount ?? rows.length
  return <>
    <div className={s.head}>
      <div>
        <p className={s.lede}>
          {data ? <>Season {data.week.replace(/^\d+-W0?/, '')} · {count} {count === 1 ? 'trader' : 'traders'} · {usd.format(total)} traded · ends in <strong className={s.countdown}>{countdown(data.end, now)}</strong></> : 'Weekly season, Monday to Monday (UTC)'}
        </p>
      </div>
      <SegmentedControl.Root size="1" className={s.filter} aria-label="Rank by" value={by} onValueChange={(value) => setBy(value as 'volume' | 'pnl')}>
        <SegmentedControl.Item value="volume">Volume</SegmentedControl.Item><SegmentedControl.Item value="pnl">PnL</SegmentedControl.Item>
      </SegmentedControl.Root>
    </div>
    <PastWinners />
    {me && data && <p className={`${s.rankNote} ${s.seasonRank}`}>{rank < 0 ? count > rows.length ? 'You’re outside the top 100 this week, or haven’t traded yet.' : 'Trade this week to enter the season.' : `Your rank: #${rank + 1}${rank > 0 && by === 'volume' ? ` · ${usd.format(rows[rank - 1].volume - rows[rank].volume)} to tie #${rank}` : ''}`}</p>}
    <Table.Root size="1" className={`${s.table} ${s.leaderboard} ${s.season}`}>
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeaderCell justify="end" className={s.rank}>#</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end" aria-sort={by === 'volume' ? 'descending' : undefined}>Volume</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end" aria-sort={by === 'pnl' ? 'descending' : undefined}>PnL</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Points</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Trades</Table.ColumnHeaderCell>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rows.map((row, index) => <Table.Row key={row.wallet} data-you={row.wallet === me || undefined}>
          <Table.Cell justify="end" className={s.rank}>{index < 3 ? <Trophy size={13} className={s[`medal${index}`]} aria-label={`#${index + 1}`} /> : index + 1}</Table.Cell>
          <Table.RowHeaderCell><Trader wallet={row.wallet} you={row.wallet === me} /></Table.RowHeaderCell>
          <Table.Cell justify="end">{usd.format(row.volume)}</Table.Cell>
          <Table.Cell justify="end" data-tone={tone(row.pnl)}>{money(row.pnl)}</Table.Cell>
          <Table.Cell justify="end">{row.points.toLocaleString()}</Table.Cell>
          <Table.Cell justify="end">{row.trades}</Table.Cell>
        </Table.Row>)}
      </Table.Body>
    </Table.Root>
    {rows.length === 0 && <p className={s.empty} role="status">
      <ListOrdered size={20} strokeWidth={1.5} aria-hidden="true" />
      {data ? 'No trades this season yet. The first trade takes #1.' : error ? 'Could not reach the season service. Retrying…' : 'Loading season…'}
    </p>}
    <p className={s.note}>Seasons run Monday 00:00 to Monday 00:00 UTC. PnL is realized this week plus open PnL at the last mark. People only: registered Shroud bots are excluded. Points have no monetary value: 1 per $100 traded, 25 per private stop armed, 100 per private stop filled, plus 10% of the points earned by traders you refer.</p>
  </>
}

function PastWinners() {
  const { data } = useSeasons()
  const seasons = (data?.seasons ?? []).filter((season) => season.winners?.volume.length)
  if (!seasons.length) return null
  const winner = (rows: SeasonRow[] | undefined, label: string, value: (row: SeasonRow) => string) => rows?.[0]
    ? <span><span className="muted">{label}</span> <a className={s.traderLink} href={traderHref(rows[0].wallet)}>{short(rows[0].wallet)}</a> <span className="muted">{value(rows[0])}</span></span> : null
  return <ol className={s.winners} aria-label="Past season winners">
    {seasons.map((season) => <li key={season.week}>
      <strong>Season {season.week.replace(/^\d+-W0?/, '')}</strong>
      {winner(season.winners?.volume, 'Volume', (row) => usd.format(row.volume))}
      {winner(season.winners?.pnl, 'PnL', (row) => money(row.pnl))}
    </li>)}
  </ol>
}

function ReferrersBoard({ app }: { app: Shroud }) {
  const { data, error } = useReferrers(true)
  const me = app.owner?.toBase58()
  const rows = data?.referrers ?? []
  return <>
    <div className={s.head}>
      <p className={s.lede}>Traders whose referral links brought in new traders. A referral counts once the new trader’s first fill lands.</p>
    </div>
    <Table.Root size="1" className={`${s.table} ${s.leaderboard}`}>
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeaderCell justify="end" className={s.rank}>#</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Referrer</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end" aria-sort="descending">Traders referred</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Their volume</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Points</Table.ColumnHeaderCell>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rows.map((row, index) => <Table.Row key={row.wallet} data-you={row.wallet === me || undefined}>
          <Table.Cell justify="end" className={s.rank}>{index + 1}</Table.Cell>
          <Table.RowHeaderCell><Trader wallet={row.wallet} you={row.wallet === me} /></Table.RowHeaderCell>
          <Table.Cell justify="end">{row.tradedReferees}</Table.Cell>
          <Table.Cell justify="end">{usd.format(row.refereeVolume)}</Table.Cell>
          <Table.Cell justify="end">{row.points.toLocaleString()}</Table.Cell>
        </Table.Row>)}
      </Table.Body>
    </Table.Root>
    {rows.length === 0 && <p className={s.empty} role="status">
      {data ? <><Gift size={20} strokeWidth={1.5} aria-hidden="true" />No referrals yet. Share your link from the points menu in the header.</> : error ? 'Could not reach the referral service. Retrying…' : <Skeleton width="12ch" height="1em" />}
    </p>}
  </>
}
