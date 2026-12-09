import { useEffect, useMemo, useRef, useState } from 'react'
import { utils } from '@anchor-lang/core'
import { Badge, Button, Heading, Link, SegmentedControl, Select, Skeleton, Table, Tooltip } from '@radix-ui/themes'
import { ArrowLeft, ArrowUpRight, FileSearch, ListOrdered, Search } from 'lucide-react'
import { explorerAddr, explorerTx, isDevnet, MICRO } from '../config'
import { money, short } from '../format'
import { Ghost, hex, type ProofState } from '../ghost'
import { findStopProof, marketProofHref, newerProof, proofHref, type proofRoute } from '../proofRoute'
import { unrealized, Venue, type TraderState } from '../venue'
import type { Shroud } from '../hooks/useShroud'
import { readonlyProvider } from '../wallet'
import s from './Board.module.css'
import { traderHref } from '../growth'
import { fmtPrice as px, fmtSizeUnit, market, offeredMarkets, type Market } from '../markets'

const SLOT_MS = 400
const ago = (now: number, slot: number) => {
  const minutes = Math.max(0, Math.round(((now - slot) * SLOT_MS) / 60_000))
  return minutes < 60 ? `~${minutes}m ago` : minutes < 2880 ? `~${Math.round(minutes / 60)}h ago` : `~${Math.round(minutes / 1440)}d ago`
}
const kind = (proof: ProofState) => (proof.isTp ? 'Take profit' : 'Stop loss')
const hiddenFor = (proof: ProofState) => {
  const minutes = Math.round(((proof.firedSlot - proof.armedSlot) * SLOT_MS) / 60_000)
  if (minutes < 1) return '<1 min'
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
const tone = (value: number) => (value > 0 ? 'long' : value < 0 ? 'short' : undefined)
const volumeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const volumeUsd = (value: number) => `$${volumeFormat.format(value)}`

type RankBy = 'volume' | 'pnl' | 'roi' | 'fired'
type BoardRow = { key: string; bot?: string; pnl: number; capital: number | null; volume: number; roi: number | null; trades: number; fired: number;
  positions: { trader: TraderState; instrument: Market }[]; latestProof?: { proof: ProofState; symbol: string } }
const mobileBoard = '(width < 600px)'
const roiPct = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(2)}%`
const rankValue = (row: BoardRow, metric: RankBy) => ({ volume: `${volumeUsd(row.volume)} traded`, pnl: `${money(row.pnl)} PnL`,
  roi: row.roi === null ? 'ROI unavailable' : `${roiPct(row.roi)} ROI`, fired: `${row.fired} ${row.fired === 1 ? 'stop' : 'stops'} filled` })[metric]

/** All-time ranking from on-chain trader accounts. `points` (devnet) adds each wallet's points. */
export function AllTimeBoard({ app, points }: { app: Shroud; points?: ReadonlyMap<string, number> }) {
  const [peopleOnly, setPeopleOnly] = useState(true)
  const [metric, setRankBy] = useState<RankBy>('volume')
  const [mobile, setMobile] = useState(() => window.matchMedia(mobileBoard).matches)
  const rankBy = mobile && metric === 'fired' ? 'volume' : metric
  useEffect(() => {
    const query = window.matchMedia(mobileBoard)
    const update = () => setMobile(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const [filter, setFilter] = useState('all')
  const [traders, setTraders] = useState<TraderState[]>()
  const [proofs, setProofs] = useState<ProofState[]>()
  const [failed, setFailed] = useState(false)
  const [proofFailed, setProofFailed] = useState(false)
  const [capitalProxies, setCapitalProxies] = useState<Record<string, number>>({})
  const [knownDeposits, setKnownDeposits] = useState<Record<string, number>>({})
  const { publicMarkets, bots, botsReady, owner } = app
  useEffect(() => {
    const venue = new Venue(readonlyProvider)
    const ghost = new Ghost(readonlyProvider, venue)
    const checked = new Map<string, number>()
    let active = true
    let loading = false
    const refresh = async () => {
      if (loading || document.hidden) return
      loading = true
      await Promise.allSettled([
        venue.fetchAllTraders(true).then(async (data) => {
          if (!active) return
          setTraders(data); setFailed(false)
          setCapitalProxies((previous) => {
            const next = { ...previous }
            for (const trader of data) {
              const key = trader.address.toBase58()
              // Retain observed capital through withdrawals; avoid raising it with liquidation debt.
              if (!trader.liquidations) next[key] = Math.max(previous[key] ?? 0, trader.collateral - trader.realizedPnl)
            }
            return next
          })
          // The trader account doesn't store deposits. Spread optional history lookups over refreshes.
          const candidates = data.filter((trader) => trader.trades && Date.now() >= (checked.get(trader.address.toBase58()) ?? 0))
            .sort((a, b) => Number(b.liquidations > 0 || b.collateral <= b.realizedPnl) - Number(a.liquidations > 0 || a.collateral <= a.realizedPnl)).slice(0, 2)
          for (const trader of candidates) {
            if (!active || document.hidden) break
            const key = trader.address.toBase58()
            checked.set(key, Date.now() + 300_000)
            try {
              const { deposits, complete } = await venue.recentDeposits(trader)
              if (!active) break
              setKnownDeposits((previous) => {
                const next = { ...previous }
                if (complete) next[key] = deposits
                else delete next[key]
                return next
              })
              if (deposits > 0) setCapitalProxies((previous) => ({ ...previous, [key]: Math.max(previous[key] ?? 0, deposits) }))
            } catch { /* Recent history is optional; keep the account-based estimate. */ }
          }
        }, () => { if (active) setFailed(true) }),
        ghost.fetchAllProofs(true).then((data) => { if (active) { setProofs(data); setProofFailed(false) } }, () => { if (active) setProofFailed(true) }),
      ])
      loading = false
    }
    void refresh()
    const interval = setInterval(() => void refresh(), 30_000)
    const visible = () => { void refresh() }
    document.addEventListener('visibilitychange', visible)
    return () => { active = false; clearInterval(interval); document.removeEventListener('visibilitychange', visible) }
  }, [])
  const rows = useMemo(() => {
    const markets = new Map(publicMarkets.map((row) => [row.address, row]))
    const owners = new Map<string, BoardRow>()
    const byTrader = new Map<string, { count: number; latest: ProofState }>()
    for (const proof of proofs ?? []) {
      const key = proof.trader.toBase58()
      const group = byTrader.get(key)
      byTrader.set(key, { count: (group?.count ?? 0) + 1, latest: !group || newerProof(proof, group.latest) ? proof : group.latest })
    }
    const botOwners = new Map([...bots.values()].map((bot) => [bot.owner, bot.name]))
    for (const trader of traders ?? []) {
      const context = markets.get(trader.market.toBase58())
      if (!context || (filter !== 'all' && context.instrument.symbol !== filter)) continue
      const key = trader.authority.toBase58()
      const address = trader.address.toBase58()
      const bot = isDevnet ? (botOwners.get(key) ?? bots.get(address)?.name) : undefined
      if (peopleOnly && bot) continue
      const row = owners.get(key) ?? { key, bot, pnl: 0, capital: 0, volume: 0, roi: null, trades: 0, fired: 0, positions: [] }
      row.pnl += (trader.realizedPnl + (context.market?.mark ? unrealized(trader, context.market.mark) : 0)) / MICRO
      // An unknown contribution makes the combined ROI unknown, too.
      const capital = knownDeposits[address] ?? (trader.liquidations ? null
        : Math.max(trader.collateral - trader.realizedPnl, capitalProxies[address] ?? 0))
      row.capital = row.capital === null || capital === null ? null : row.capital + capital / MICRO
      row.volume += trader.volume / MICRO
      row.trades += trader.trades
      const group = byTrader.get(address)
      if (group) {
        row.fired += group.count
        if (newerProof(group.latest, row.latestProof?.proof)) row.latestProof = { proof: group.latest, symbol: context.instrument.symbol }
      }
      if (trader.baseLots) row.positions.push({ trader, instrument: context.instrument })
      owners.set(key, row)
    }
    return [...owners.values()].filter((row) => row.trades > 0).map((row) => ({ ...row, roi: row.capital !== null && row.capital > 0 ? row.pnl / row.capital * 100 : null }))
      .sort((a, b) => (b[rankBy] ?? -Infinity) - (a[rankBy] ?? -Infinity) || b.volume - a.volume || a.key.localeCompare(b.key))
  }, [traders, proofs, publicMarkets, bots, filter, rankBy, peopleOnly, capitalProxies, knownDeposits])
  const loaded = !!traders && publicMarkets.length > 0 && (!peopleOnly || botsReady)
  const volume = rows.reduce((sum, row) => sum + row.volume, 0)
  const rank = rows.findIndex((row) => row.key === owner?.toBase58())
  const volumeAhead = rank > 0 ? rows[rank - 1].volume - rows[rank].volume : 0

  return (
    <>
      <div className={s.head}>
        <div>
          <p className={s.lede}>{loaded ? `${rows.length} ${rows.length === 1 ? 'trader' : 'traders'} · ${volumeUsd(volume)} traded${isDevnet ? ' on devnet' : ''}` : isDevnet ? 'Devnet traders' : 'Traders'}</p>
        </div>
        <div className={s.boardControls}>
          {isDevnet && <SegmentedControl.Root size="1" className={s.filter} aria-label="Who to show" value={peopleOnly ? 'people' : 'all'} onValueChange={(value) => setPeopleOnly(value === 'people')}>
            <SegmentedControl.Item value="people">People only</SegmentedControl.Item><SegmentedControl.Item value="all">Everyone</SegmentedControl.Item>
          </SegmentedControl.Root>}
          {offeredMarkets().length > 1 && <Select.Root size="1" value={filter} onValueChange={setFilter}>
            <Select.Trigger aria-label="Filter leaderboard by market" color="gray" variant="surface" />
            <Select.Content color="gray" position="popper"><Select.Item value="all">All markets</Select.Item>
              {offeredMarkets().map((m) => <Select.Item key={m.symbol} value={m.symbol}>{m.label}</Select.Item>)}
            </Select.Content>
          </Select.Root>}
        </div>
      </div>
      <div className={s.boardToolbar}>
        <SegmentedControl.Root size="1" className={s.filter} aria-label="Rank by" value={rankBy} onValueChange={(value) => setRankBy(value as RankBy)}>
          <SegmentedControl.Item value="volume">Volume</SegmentedControl.Item><SegmentedControl.Item value="pnl">PnL</SegmentedControl.Item>
          <SegmentedControl.Item value="roi">ROI %</SegmentedControl.Item>{!mobile && <SegmentedControl.Item value="fired">Private stops</SegmentedControl.Item>}
        </SegmentedControl.Root>
        {owner && loaded && <p className={s.rankNote}>{rank < 0 ? 'You’re not ranked in this view.' : `Your rank: #${rank + 1} · ${rankValue(rows[rank], rankBy)}${rankBy === 'volume' && rank > 0 ? ` · ${volumeUsd(volumeAhead)} to tie #${rank}` : ''}`}</p>}
      </div>
      <Table.Root size="1" className={`${s.table} ${s.leaderboard}`}>
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeaderCell justify="end" className={s.rank}>#</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end" aria-sort={rankBy === 'volume' ? 'descending' : undefined}>Volume</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end" aria-sort={rankBy === 'pnl' ? 'descending' : undefined}>PnL</Table.ColumnHeaderCell>
            {points && <Table.ColumnHeaderCell justify="end">Points</Table.ColumnHeaderCell>}
            <Table.ColumnHeaderCell justify="end" aria-sort={rankBy === 'roi' ? 'descending' : undefined}>Est. ROI</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Trades</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Positions</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end" aria-sort={rankBy === 'fired' ? 'descending' : undefined}>Stops filled</Table.ColumnHeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {loaded && rows.map((row, index) => {
            const you = rank === index
            const position = filter !== 'all' && row.positions.length === 1 ? row.positions[0] : null
            const proof = row.latestProof
            return <Table.Row key={row.key} data-you={you || undefined}>
              <Table.Cell justify="end" className={s.rank}>{index + 1}</Table.Cell>
              <Table.RowHeaderCell><span className={s.who}>{row.bot ? row.bot : isDevnet ? <a className={s.traderLink} href={traderHref(row.key)}>{short(row.key)}</a> : short(row.key)}{row.bot && <span className={s.tag}>bot</span>}{you && <Badge color="gray" variant="soft">You</Badge>}</span></Table.RowHeaderCell>
              <Table.Cell justify="end">{volumeUsd(row.volume)}</Table.Cell>
              <Table.Cell justify="end" data-tone={tone(row.pnl)}>{money(row.pnl)}</Table.Cell>
              {points && <Table.Cell justify="end">{row.bot ? '—' : (points.get(row.key) ?? 0).toLocaleString()}</Table.Cell>}
              <Table.Cell justify="end" data-tone={tone(row.roi ?? 0)}>{row.roi === null ? '—' : roiPct(row.roi)}</Table.Cell>
              <Table.Cell justify="end">{row.trades}</Table.Cell>
              <Table.Cell justify="end">{position ? `${position.trader.baseLots > 0 ? 'Long' : 'Short'} ${fmtSizeUnit(Math.abs(position.trader.baseLots), position.instrument)}` : row.positions.length || '—'}</Table.Cell>
              <Table.Cell justify="end" aria-busy={!proofs && !proofFailed}>
                {!proofs && !proofFailed ? <Skeleton width="3ch" height="1em" aria-label="Loading proofs" /> : proof ?
                  <Link href={marketProofHref(proof.symbol, proof.proof.index)} underline="hover" className={s.proofLink} aria-label={`${row.fired} stops filled; open newest proof`}>{row.fired}</Link> : row.fired || '—'}
              </Table.Cell>
            </Table.Row>
          })}
        </Table.Body>
      </Table.Root>
      {(!loaded || rows.length === 0) && <p className={s.empty} role="status">
        <ListOrdered size={20} strokeWidth={1.5} aria-hidden="true" />
        {loaded ? 'No trades in this view yet.' : failed || app.rpcErr ? 'Could not reach the RPC. Retrying…' : 'Loading traders…'}
      </p>}
      <p className={s.note}>PnL includes open PnL at each market’s last mark. Estimated ROI uses net funding and observed deposits; older deposits may not be available.{isDevnet && ' People only excludes registered Shroud bots.'}</p>
    </>
  )
}

export function ProofsView({ app, route }: { app: Shroud; route: ReturnType<typeof proofRoute> }) {
  const trader = route?.kind === 'list' ? route.trader : null
  const proofs = useMemo(() => trader ? app.proofs.filter((proof) => proof.trader.toBase58() === trader) : app.proofs, [app.proofs, trader])
  const name = (key: string) => isDevnet ? app.bots.get(key)?.name : undefined
  if (route && route.kind !== 'list') {
    const selected = route.kind === 'stop'
      ? findStopProof(app.proofs, route.stop, route.armed)
      : app.proofs.find((proof) => proof.index === route.index)
    if (selected) return <ProofDetail key={selected.index} app={app} proof={selected} />
    return (
      <section className={`${s.page} ${s.proofPage}`} aria-labelledby="proof-title">
        <BackToProofs />
        <Heading as="h1" size="5" id="proof-title">Stop proof</Heading>
        <p className={s.empty} role="status">{!app.scanned.proofs || app.proofRefreshing ? app.scanErrors.proofs ? 'Could not reach the RPC. Retrying…' : 'Loading proof…' : 'Proof not available yet.'}</p>
      </section>
    )
  }

  return (
    <section className={s.page} aria-labelledby="proofs-title">
      <div className={s.head}>
        <div>
          <Heading as="h1" size="5" id="proofs-title">{trader ? `Proofs for ${name(trader) ?? short(trader)}` : `Proofs · ${market().label}`}</Heading>
          <p className={s.lede}>Private stops that closed a position. Each level stayed encrypted on-chain until it fired.</p>
        </div>
        {trader && <Button size="1" color="gray" variant="surface" asChild><a href="#proofs">Show all proofs</a></Button>}
      </div>
      <Table.Root size="1" className={s.table}>
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeaderCell justify="end">Proof</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Stop</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Level</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Fill</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Hidden for</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end"><Tooltip content="Encrypted comparisons run, including the one that fired"><span tabIndex={0}>MPC checks</span></Tooltip></Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Filled</Table.ColumnHeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {app.scanned.proofs && proofs.map((proof) => {
            const key = proof.trader.toBase58()
            const bot = name(key)
            return (
              <Table.Row key={proof.index} className={s.proofRow}>
                <Table.RowHeaderCell justify="end">
                  <Link href={proofHref(proof.index)} underline="hover" className={s.rowAction} aria-label={`Open proof ${proof.index + 1}`}>#{proof.index + 1}</Link>
                </Table.RowHeaderCell>
                <Table.Cell><span className={s.who}>{(isDevnet && bot) || short(proof.owner)}{isDevnet && bot && <span className={s.tag}>bot</span>}</span></Table.Cell>
                <Table.Cell>{kind(proof)} on {proof.isLong ? 'long' : 'short'}</Table.Cell>
                <Table.Cell justify="end">{px(proof.triggerPrice)}</Table.Cell>
                <Table.Cell justify="end">{px(proof.fillPrice)}</Table.Cell>
                <Table.Cell justify="end">{hiddenFor(proof)}</Table.Cell>
                <Table.Cell justify="end">{proof.checks + 1}</Table.Cell>
                <Table.Cell justify="end">{app.slot ? ago(app.slot, proof.executedSlot) : '—'}</Table.Cell>
              </Table.Row>
            )
          })}
        </Table.Body>
      </Table.Root>
      {!app.scanned.proofs || proofs.length === 0 ? (
        <p className={s.empty} role={!app.scanned.proofs ? 'status' : undefined}>
          <FileSearch size={20} strokeWidth={1.5} aria-hidden="true" />
          {app.scanned.proofs ? 'No private stops filled.' : app.scanErrors.proofs ? 'Could not reach the RPC. Retrying…' : 'Loading proofs…'}
        </p>
      ) : null}
    </section>
  )
}

type Scan = { state: 'idle' } | { state: 'running'; done: number; total: number }
  | { state: 'done'; before: { signature: string; slot: number; found: boolean | null }[]; reveal?: string; error?: boolean }

const leBytes = (value: number) => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true); return bytes }
const contains = (haystack: Uint8Array, needle: Uint8Array) => {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}
async function retry<T>(call: () => Promise<T>, attempts = 6): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await call() } catch (error) {
      if (attempt >= attempts - 1 || !/429|Too many/i.test(String(error))) throw error
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt))
    }
  }
}

function BackToProofs() {
  return <Button size="1" color="gray" variant="ghost" className={s.back} asChild><a href="#proofs"><ArrowLeft size={14} aria-hidden="true" />Back to proofs</a></Button>
}

function ProofDetail({ app, proof }: { app: Shroud; proof: ProofState }) {
  const [scan, setScanState] = useState<Scan>({ state: 'idle' })
  // Stop updating (and stop reading transactions) once the page is left.
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const setScan = (next: Scan) => { if (alive.current) setScanState(next) }
  const botName = isDevnet ? app.bots.get(proof.trader.toBase58())?.name : undefined

  /** Reads every transaction that touched the stop between arming and firing and searches it for the level. */
  const verify = async () => {
    const connection = app.provider.connection
    try {
      const signatures = []
      let before: string | undefined
      for (let page = 0; page < 10; page++) {
        const batch = await retry(() => connection.getSignaturesForAddress(proof.stop, { before, limit: 200 }, 'confirmed'))
        signatures.push(...batch)
        if (batch.length < 200 || batch.at(-1)!.slot < proof.armedSlot) break
        before = batch.at(-1)!.signature
      }
      const window = signatures.filter((item) => !item.err && item.slot >= proof.armedSlot && item.slot <= proof.executedSlot).reverse()
      const preFire = window.filter((item) => item.slot < proof.firedSlot)
      const needle = leBytes(proof.triggerPrice)
      const text = [String(proof.triggerPrice), (proof.triggerPrice / 1e6).toFixed(market().priceDecimals)]
      const results: { signature: string; slot: number; found: boolean | null }[] = []
      setScan({ state: 'running', done: 0, total: preFire.length })
      for (const item of preFire) {
        if (!alive.current) return
        await new Promise((resolve) => setTimeout(resolve, 250))
        const transaction = await retry(() => connection.getTransaction(item.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }))
        const datas = [
          ...(transaction?.transaction.message.compiledInstructions.map((ix) => ix.data) ?? []),
          ...(transaction?.meta?.innerInstructions?.flatMap((inner) => inner.instructions.map((ix) => utils.bytes.bs58.decode(ix.data))) ?? []),
        ]
        const logs = transaction?.meta?.logMessages?.join('\n') ?? ''
        // A transaction the RPC no longer serves is reported as unavailable, never as "no level".
        const found = transaction ? datas.some((data) => contains(data, needle)) || text.some((t) => logs.includes(t)) : null
        results.push({ signature: item.signature, slot: item.slot, found })
        setScan({ state: 'running', done: results.length, total: preFire.length })
      }
      setScan({ state: 'done', before: results, reveal: window.find((item) => item.slot === proof.firedSlot)?.signature })
    } catch {
      setScan({ state: 'done', before: [], error: true })
    }
  }
  const leaks = scan.state === 'done' ? scan.before.filter((item) => item.found).length : 0
  const unavailable = scan.state === 'done' ? scan.before.filter((item) => item.found === null).length : 0

  return (
    <section className={`${s.page} ${s.proofPage}`} aria-labelledby="proof-title">
      <BackToProofs />
      <Heading as="h1" size="5" id="proof-title">Proof #{proof.index + 1}</Heading>
      <p className={s.lede}>
        {kind(proof)} on a {fmtSizeUnit(proof.baseLots)} {proof.isLong ? 'long' : 'short'} by {isDevnet && botName ? `${botName} (bot)` : short(proof.owner)}.
        Filled at {px(proof.fillPrice)}, {money(proof.realizedPnl / 1e6)}.
      </p>
      <div className={s.detailBody}>
        <ol className={s.timeline}>
          <li><h2>Armed, level encrypted</h2><p>Slot {proof.armedSlot.toLocaleString()}. The chain stored only ciphertext. Its fingerprint:</p><code className={s.hash}>{hex(proof.ctHash)}</code></li>
          <li><h2>{proof.checks + 1} MPC {proof.checks === 0 ? 'check' : 'checks'}</h2><p>Arcium nodes compared the encrypted level with the live mark. The final comparison triggered the stop.</p></li>
          <li><h2>Fired and revealed at {px(proof.triggerPrice)}</h2><p>Slot {proof.firedSlot.toLocaleString()}, mark {px(proof.firedMark)}. The level became public only in this step.</p></li>
          <li><h2>Closed at {px(proof.fillPrice)}</h2><p>Slot {proof.executedSlot.toLocaleString()}. A reduce-only order capped at {proof.slippageBps / 100}% slippage.</p></li>
        </ol>
        <section className={s.verify} aria-labelledby="verification-title">
          <h2 id="verification-title"><FileSearch size={17} aria-hidden="true" />Transaction verification</h2>
          <p>Search transactions before the stop fired for {px(proof.triggerPrice)} in instruction bytes and logs.</p>
          {scan.state === 'idle' && <Button type="button" size="1" color="gray" variant="surface" onClick={() => void verify()}><Search size={14} aria-hidden="true" />Search transactions</Button>}
          {scan.state === 'running' && <p aria-live="polite">Read {scan.done} of {scan.total} transactions…</p>}
          {scan.state === 'done' && (scan.error
            ? <><p data-tone="short">Transaction search interrupted.</p><Button type="button" size="1" color="gray" variant="surface" onClick={() => void verify()}>Retry</Button></>
            : (
              <>
                <p className={s.verdict} data-tone={leaks ? 'short' : unavailable ? undefined : 'long'}>
                  {leaks ? `Found the level in ${leaks} of ${scan.before.length} transactions before the stop fired.`
                    : unavailable ? `Not found in ${scan.before.length - unavailable} transactions before the stop fired; ${unavailable} could not be read from this RPC.`
                    : `Not found in any of the ${scan.before.length} transactions before the stop fired.`}
                </p>
                <ul className={s.txList}>
                  {scan.before.map((item) => (
                    <li key={item.signature}>
                      <a href={explorerTx(item.signature)} target="_blank" rel="noreferrer">{short(item.signature)}</a>
                      <span>slot {item.slot.toLocaleString()}</span>
                      <span data-tone={item.found ? 'short' : undefined}>{item.found ? 'contains level' : item.found === null ? 'unavailable' : 'no level'}</span>
                    </li>
                  ))}
                  {scan.reveal && <li><a href={explorerTx(scan.reveal)} target="_blank" rel="noreferrer">{short(scan.reveal)}</a><span>slot {proof.firedSlot.toLocaleString()}</span><span>reveal</span></li>}
                </ul>
              </>
            ))}
          <p className={s.links}>
            <a href={explorerAddr(proof.address.toBase58())} target="_blank" rel="noreferrer">Proof account<ArrowUpRight size={13} aria-hidden="true" /></a>
            <a href={explorerAddr(proof.stop.toBase58())} target="_blank" rel="noreferrer">Stop account<ArrowUpRight size={13} aria-hidden="true" /></a>
            <a href={explorerAddr(proof.trader.toBase58())} target="_blank" rel="noreferrer">Trader account<ArrowUpRight size={13} aria-hidden="true" /></a>
          </p>
        </section>
      </div>
    </section>
  )
}
