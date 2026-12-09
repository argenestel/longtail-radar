import { useEffect, useState } from 'react'
import { Badge, Link, Select, Table, Text } from '@radix-ui/themes'
import { ExternalLink, History } from 'lucide-react'
import { explorerTx, MICRO } from '../config'
import { dollars, money } from '../format'
import { useWalletFills } from '../marketApi'
import { fmtPrice, offeredMarkets } from '../markets'
import { matchPendingFills, usePendingFills } from '../pendingFills'

const instruments = offeredMarkets()
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const size = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 })
const marketLabel = (symbol: string | null) => instruments.find((item) => item.symbol === symbol)?.label ?? symbol ?? '—'

function Explorer({ sig }: { sig: string }) {
  return <Link color="gray" href={explorerTx(sig)} target="_blank" rel="noreferrer" aria-label="View transaction in Explorer" title="View transaction in Explorer"><ExternalLink size={13} /></Link>
}

export function TradeHistory({ wallet }: { wallet?: string }) {
  const [symbol, setSymbol] = useState('all')
  const { fills, error } = useWalletFills(wallet, symbol)
  const local = usePendingFills()
  const indexed = new Set(fills?.map((fill) => fill.sig))
  const pending = local.filter((row) => row.wallet === wallet && (symbol === 'all' || row.market === symbol) && !indexed.has(row.sig))
  useEffect(() => {
    if (wallet && fills?.length) matchPendingFills(wallet, new Set(fills.map((fill) => fill.sig)))
  }, [wallet, fills])
  if (!wallet) return <Text as="div" className="panel-empty"><History size={18} aria-hidden="true" />Connect a wallet to view your trade history.</Text>
  return (
    <>
      <div className="history-toolbar">
        <label htmlFor="history-market" className="label">Market</label>
        <Select.Root size="1" value={symbol} onValueChange={setSymbol}>
          <Select.Trigger id="history-market" variant="soft" color="gray" />
          <Select.Content color="gray">
            <Select.Item value="all">All markets</Select.Item>
            {instruments.map((item) => <Select.Item key={item.symbol} value={item.symbol}>{item.label}</Select.Item>)}
          </Select.Content>
        </Select.Root>
        {error && fills && <Text size="1" color="amber" role="status">Trade history is catching up.</Text>}
      </div>
      {pending.map((row) => <div className="history-pending" key={row.sig}>
        <Badge color="amber" size="1">Indexing</Badge><span>{marketLabel(row.market)} <span className="muted">· {row.text}</span></span><Explorer sig={row.sig} />
      </div>)}
      {!fills?.length ? (!pending.length || !fills || error) && (
        <Text size="1" as="div" className="history-pending muted" role="status">{error ? 'Retrying history…' : fills ? 'No fills for this filter.' : 'Loading fills…'}</Text>
      ) : (
        <Table.Root className="account-table history-table" size="1" role="region" aria-label="Indexed fills">
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Side</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Time</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Size</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Price</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Fee</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Realized PnL</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Tx</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{fills.map((fill) => {
            const instrument = instruments.find((item) => item.symbol === fill.market)
            const pnl = fill.closes && fill.pnl != null ? fill.pnl / MICRO : null
            return <Table.Row key={fill.id}>
              <Table.RowHeaderCell>{instrument?.label ?? fill.market ?? '—'}</Table.RowHeaderCell>
              <Table.Cell className={fill.side === 'buy' ? 'long' : 'short'}>{fill.side === 'buy' ? 'Buy' : 'Sell'}</Table.Cell>
              <Table.Cell className="muted"><time dateTime={new Date(fill.t).toISOString()}>{date.format(fill.t)}</time></Table.Cell>
              <Table.Cell justify="end" data-label="Size">{size.format(fill.size)}</Table.Cell>
              <Table.Cell justify="end" data-label="Price">{instrument ? fmtPrice(fill.price, instrument) : dollars(fill.price / MICRO)}</Table.Cell>
              <Table.Cell justify="end" data-label="Fee">{fill.fee == null ? '—' : dollars(fill.fee / MICRO)}</Table.Cell>
              <Table.Cell justify="end" data-label="Realized PnL" className={pnl === null || pnl === 0 ? 'muted' : pnl < 0 ? 'short' : 'long'}>{pnl === null ? '—' : pnl === 0 ? dollars(0) : money(pnl)}</Table.Cell>
              <Table.Cell justify="end"><Explorer sig={fill.sig} /></Table.Cell>
            </Table.Row>
          })}</Table.Body>
        </Table.Root>
      )}
    </>
  )
}
