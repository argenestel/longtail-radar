import type { CSSProperties, ReactNode } from 'react'
import { Badge, Box, Flex, Heading, Skeleton, Table, Text } from '@radix-ui/themes'
import { Eye, LockKeyhole } from 'lucide-react'
import { short } from '../format'
import type { Shroud } from '../hooks/useShroud'
import { LIVE } from '../hooks/useShroudEngine'
import { fmtPrice as px, fmtSize, market } from '../markets'
import { useHiddenActivity } from '../marketApi'
import { HIDDEN_PAGE, hiddenOrdersLastHour } from '../hiddenTape'
import { Tip } from './Controls'

const HIDDEN_FLOW_TIP = 'Encrypted Shroud Dark requests submitted in the last hour, across all markets (a request’s market is private too): new orders, closes and TP/SL changes. They never rest on the book as levels, and some may be rejected inside Arcium MPC, so this counts requests, not fills.'

/** Encrypted requests never rest as levels, so the book says how many were submitted lately instead (venue-wide). */
function HiddenFlow() {
  // Counted at the poll that brought the page, so a re-render never shifts the hour.
  const { activity, at } = useHiddenActivity()
  if (!activity) return null
  const { count, more } = hiddenOrdersLastHour(activity, at, HIDDEN_PAGE)
  const noun = count === 1 && !more ? 'request' : 'requests'
  return (
    <Tip content={HIDDEN_FLOW_TIP}>
      <button type="button" className="book-hidden" aria-label={`Hidden flow, all markets: ${count}${more ? ' or more' : ''} encrypted ${noun} in the last hour`}>
        <span className="book-hidden-label" aria-hidden="true">
          <LockKeyhole size={12} />Hidden flow
          <span className="book-hidden-scope" data-long>(all markets)</span><span className="book-hidden-scope" data-short>(all mkts)</span>
        </span>
        <span aria-hidden="true"><strong>{count}{more ? '+' : ''}</strong> {noun} · 1h</span>
      </button>
    </Tip>
  )
}

function StopRows({ label, encrypted, count, scanned, children }: {
  label: string; encrypted?: boolean; count: number; scanned: boolean; children: ReactNode
}) {
  const Icon = encrypted ? LockKeyhole : Eye
  return (
    <section className="book-group" data-private={encrypted || undefined} aria-label={label}>
      <Flex className="book-group-heading" justify="between" align="center">
        <Flex align="center" gap="2"><Icon size={15} aria-hidden="true" /><Heading as="h3" size="2">{label}</Heading></Flex>
        <Badge color={encrypted ? 'cyan' : 'gray'} variant="soft" radius="full"><Skeleton loading={!scanned}>{count}</Skeleton></Badge>
      </Flex>
      {count > 0 ? (
        <Table.Root size="1" className="book-table" aria-label={label}>
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Trigger</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">{market().ticker}</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{children}</Table.Body>
        </Table.Root>
      ) : scanned ? (
        <Text as="div" className="book-empty muted">{encrypted ? 'No private stops' : 'No public stops'}</Text>
      ) : (
        <Flex justify="between" gap="3" className="book-empty" role="status" aria-label={`Reading ${label.toLowerCase()}`}>
          <Skeleton width="34px" height="8px" /><Skeleton width="45px" height="8px" /><Skeleton width="29px" height="8px" />
        </Flex>
      )}
    </section>
  )
}

function depth(size: number | undefined, largest: number): CSSProperties {
  return { '--depth-width': `${(size ?? 0) / largest * 100}%` } as CSSProperties
}

export function StopBook({ app }: { app: Shroud }) {
  const { market, allTraders, allPrivateStops, natives, owner, venue, legs, scanned } = app
  // Your own legs' levels, from this browser's receipts.
  const ownLevels = new Map(legs.flatMap((leg) => leg.stop && leg.trigger && !leg.trigger.revealed ? [[leg.stop.address.toBase58(), leg.trigger] as const] : []))
  const ownTrader = owner ? venue.trader : null
  const publicStops = natives.filter((stop) => stop.active).sort((a, b) => b.trigger - a.trigger)
  const privateStops = allPrivateStops.filter((stop) => LIVE.includes(stop.status))
  const sizes = new Map(allTraders.map((row) => [row.address.toBase58(), Math.abs(row.baseLots)]))
  const largest = Math.max(1, ...sizes.values())
  const ask = market ? Math.floor(market.mark * (10_000 + market.halfSpreadBps) / 10_000) : null
  const bid = market ? Math.floor(market.mark * (10_000 - market.halfSpreadBps) / 10_000) : null
  const quotes = [
    { label: 'Ask', price: ask, tone: 'short' },
    { label: 'Mark', price: market?.mark ?? null, tone: undefined },
    { label: 'Bid', price: bid, tone: 'long' },
  ]
  return (
    <section className="stop-book" aria-label="Stop book">
      <dl className="book-quotes">
        {quotes.map(({ label, price, tone }) => (
          <div key={label} className="book-quote" data-mark={label === 'Mark' || undefined}>
            <dt>{label}</dt><dd className={tone}>{price === null ? '—' : px(price)}</dd>
          </div>
        ))}
      </dl>
      <HiddenFlow />
      <StopRows label="Public stops" count={publicStops.length} scanned={scanned.natives}>
        {publicStops.map((stop) => {
          const size = sizes.get(stop.trader.toBase58())
          const trader = ownTrader?.equals(stop.trader) ? 'Yours' : short(stop.trader)
          const kind = stop.kind === 1 ? 'SL' : 'TP'
          return (
            <Table.Row key={stop.address.toBase58()} className="book-depth" style={depth(size, largest)}>
              <Table.Cell>{trader}</Table.Cell>
              <Table.Cell justify="end" className="short"><Text className="label">{kind}</Text> {px(stop.trigger)}</Table.Cell>
              <Table.Cell justify="end">{size === undefined ? '—' : size === 0 ? <Text className="muted">flat</Text> : fmtSize(size)}</Table.Cell>
            </Table.Row>
          )
        })}
      </StopRows>
      <StopRows label="Private stops" encrypted count={privateStops.length} scanned={scanned.privateStops}>
        {privateStops.map((stop) => {
          const address = stop.address.toBase58()
          const yours = ownTrader?.equals(stop.trader)
          const own = yours ? ownLevels.get(address) : undefined
          const size = sizes.get(stop.trader.toBase58())
          return (
            <Table.Row key={address} className="book-depth" style={depth(size, largest)}>
              <Table.Cell>{yours ? 'Yours' : short(stop.trader)}</Table.Cell>
              <Table.Cell justify="end" className="private">
                {own ? <><Text className="label">{own.isTp ? 'TP' : 'SL'}</Text> {px(own.price)}</> : <Box asChild><span className="redacted" role="img" aria-label="Encrypted trigger" /></Box>}
              </Table.Cell>
              <Table.Cell justify="end">{size === undefined ? '—' : size === 0 ? <Text className="muted">flat</Text> : fmtSize(size)}</Table.Cell>
            </Table.Row>
          )
        })}
      </StopRows>
    </section>
  )
}
