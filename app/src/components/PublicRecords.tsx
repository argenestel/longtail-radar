import { Fragment } from 'react'
import { Badge, Code, Flex, Link, Table, Text } from '@radix-ui/themes'
import { List } from 'lucide-react'
import { explorerAddr } from '../config'
import { publicStopInference, short } from '../format'
import { hex } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { LIVE } from '../hooks/useShroudEngine'
import { fmtPrice as px, fmtSize, market } from '../markets'

export function PublicRecords({ app }: { app: Shroud }) {
  const publicStops = new Map(app.natives.filter((stop) => stop.active).map((stop) => [stop.trader.toBase58(), stop]))
  // A trader may have two live legs (take-profit and stop-loss).
  const privateStops = new Map<string, typeof app.allPrivateStops>()
  for (const stop of app.allPrivateStops) {
    if (!LIVE.includes(stop.status)) continue
    const key = stop.trader.toBase58()
    privateStops.set(key, [...privateStops.get(key) ?? [], stop])
  }
  const records = app.allTraders.filter((trader) => trader.baseLots || publicStops.has(trader.address.toBase58()) || privateStops.has(trader.address.toBase58()))
  const ownTrader = app.owner ? app.venue.trader : null
  // What a watcher can infer from each of this wallet's live, unrevealed legs (their checked bounds are public).
  const ownLegs = app.legs.filter((leg) => leg.live && !leg.pending && leg.stop && !leg.stop.revealedPrice)
  return (
    <>
      <Text as="p" className="public-record-note muted">Position sizes and entries are public. Private triggers stay encrypted until they fire.</Text>
      {records.length ? (
        <Table.Root className="account-table" size="2" aria-label="Public record">
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Position</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Entry</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Stop on chain</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{records.map((trader) => {
            const address = trader.address.toBase58()
            const native = publicStops.get(address)
            const legs = privateStops.get(address) ?? []
            const side = trader.baseLots > 0 ? 'Long' : 'Short'
            return (
              <Table.Row key={address}>
                <Table.Cell><Flex gap="2"><Link color="gray" underline="always" href={explorerAddr(address)} target="_blank" rel="noreferrer">{short(address)}</Link>{ownTrader?.equals(trader.address) && <Badge color="gray" variant="outline">Yours</Badge>}</Flex></Table.Cell>
                <Table.Cell justify="end" className={trader.baseLots ? side.toLowerCase() : 'muted'}>{trader.baseLots ? `${side} ${fmtSize(Math.abs(trader.baseLots))} ${market().ticker}` : 'Flat'}</Table.Cell>
                <Table.Cell justify="end">{trader.baseLots ? px(trader.entry) : '—'}</Table.Cell>
                <Table.Cell justify="end"><Flex justify="end" align="center" gap="2">
                  {native && <Text className="short">Public {native.kind === 1 ? 'SL' : 'TP'} {px(native.trigger)}</Text>}
                  {legs.map((privateStop) => (
                    <Fragment key={privateStop.address.toBase58()}>
                      <Link color={privateStop.revealedPrice ? 'gray' : 'cyan'} underline="always" href={explorerAddr(privateStop.address.toBase58())} target="_blank" rel="noreferrer">
                        {privateStop.revealedPrice ? `Fired ${privateStop.revealedIsTp ? 'TP' : 'SL'} ${px(privateStop.revealedPrice)}` : 'Private stop'}
                      </Link>
                      {!privateStop.revealedPrice && <Code color="cyan">{hex(privateStop.ctPrice, 6)}…</Code>}
                    </Fragment>
                  ))}
                  {!native && !legs.length && <Text className="muted">No stop</Text>}
                </Flex></Table.Cell>
              </Table.Row>
            )
          })}</Table.Body>
        </Table.Root>
      ) : <Text as="div" className="panel-empty"><List size={20} aria-hidden="true" />{app.scanned.traders ? 'No public records yet' : app.scanErrors.traders ? 'Could not reach the RPC. Retrying…' : 'Loading public records…'}</Text>}
      {ownLegs.length > 0 && <dl className="public-inference"><dt className="label">Public inference</dt>
        {ownLegs.map((leg) => <dd key={leg.slot}>{ownLegs.length > 1 && `Leg ${leg.slot + 1}: `}{publicStopInference(leg.stop!)}</dd>)}
      </dl>}
    </>
  )
}
