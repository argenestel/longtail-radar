import { useState } from 'react'
import { Button, IconButton, Popover, SegmentedControl, Switch, Text } from '@radix-ui/themes'
import { Bell, BellRing, X } from 'lucide-react'
import { addPriceAlert, permission, removePriceAlert, requestPermission, setPositionAlerts, useAlertSettings, type PriceAlert } from '../alerts'
import { fmtPrice as px, market, offeredMarkets } from '../markets'
import { notifications } from '../notifications'
import { DecimalField } from './Controls'

const instruments = offeredMarkets()

/** Bell in the market bar: price alerts for this market and alerts for open positions. Alerts run while a tab is open. */
export function PriceAlerts({ mark }: { mark: number }) {
  const settings = useAlertSettings()
  const instrument = market()
  const [dir, setDir] = useState<PriceAlert['dir']>('above')
  const [price, setPrice] = useState('')
  const [denied, setDenied] = useState(() => permission() === 'denied')
  const value = Number(price)
  const micro = Number.isFinite(value) ? Math.round(value * 1e6) : 0
  const wrongSide = mark > 0 && micro > 0 && (dir === 'above' ? micro <= mark : micro >= mark)
  const valid = price !== '' && micro > 0 && Number.isSafeInteger(micro) && !wrongSide
  const mine = settings.prices.filter((alert) => alert.symbol === instrument.symbol)
  const others = settings.prices.length - mine.length

  /** Permission is asked only here, when the user turns an alert on. Denied still leaves in-app toasts. */
  const ask = async () => setDenied((await requestPermission()) === 'denied')
  const add = async () => {
    if (!valid) return
    addPriceAlert(instrument.symbol, dir, micro)
    setPrice('')
    notifications.show({ message: `Alert set: ${instrument.label} ${dir} ${px(micro)}`, color: 'long' })
    await ask()
  }
  return (
    <Popover.Root onOpenChange={(open) => { if (open) setDenied(permission() === 'denied') }}>
      <Popover.Trigger>
        <IconButton className="alerts-trigger" size="2" variant="ghost" color="gray" aria-label={`Price alerts${settings.prices.length ? ` (${settings.prices.length} set)` : ''}`}>
          {settings.prices.length ? <BellRing size={16} /> : <Bell size={16} />}
          {settings.prices.length > 0 && <span className="alerts-count" aria-hidden="true">{settings.prices.length}</span>}
        </IconButton>
      </Popover.Trigger>
      <Popover.Content className="alerts-popover" align="end" sideOffset={6}>
        <Text as="div" weight="bold" size="2">Alerts · {instrument.label}</Text>
        <form className="alerts-form" onSubmit={(event) => { event.preventDefault(); void add() }}>
          <SegmentedControl.Root size="1" value={dir} onValueChange={(next) => setDir(next as PriceAlert['dir'])} aria-label="Alert when the mark is">
            <SegmentedControl.Item value="above">Above</SegmentedControl.Item>
            <SegmentedControl.Item value="below">Below</SegmentedControl.Item>
          </SegmentedControl.Root>
          <DecimalField id="alert-price" label="Price" value={price} unit="USD" onChange={setPrice} invalid={price !== '' && !valid} describedBy="alert-hint" />
          <Text id="alert-hint" size="1" className={wrongSide ? 'short' : 'muted'}>
            {wrongSide ? `The mark (${px(mark)}) is already ${dir === 'above' ? 'above' : 'below'} that price.` : mark ? `Mark ${px(mark)}` : 'Waiting for the mark…'}
          </Text>
          <Button type="submit" size="2" highContrast disabled={!valid}>Set alert</Button>
        </form>
        {mine.length > 0 && <ul className="alerts-list" aria-label="Alerts for this market">
          {mine.map((alert) => <li key={alert.id}>
            <span>{alert.dir === 'above' ? 'Above' : 'Below'} <strong>{px(alert.price)}</strong></span>
            <IconButton size="1" variant="ghost" color="gray" aria-label={`Delete alert ${alert.dir} ${px(alert.price)}`} onClick={() => removePriceAlert(alert.id)}><X size={13} /></IconButton>
          </li>)}
        </ul>}
        {others > 0 && <Text size="1" className="muted">{others} more on other markets: {[...new Set(settings.prices.filter((a) => a.symbol !== instrument.symbol).map((a) => instruments.find((m) => m.symbol === a.symbol)?.label ?? a.symbol))].join(', ')}.</Text>}
        <label className="alerts-switch">
          <span><Text size="2">Position alerts</Text><Text as="div" size="1" className="muted">Private stop fired, and within 3% of liquidation.</Text></span>
          <Switch size="1" checked={settings.position} onCheckedChange={(on) => { setPositionAlerts(on); if (on) void ask() }} />
        </label>
        <Text as="p" size="1" className="muted">Alerts run while a Shroud tab is open.{denied ? ' Browser notifications are blocked, so alerts show inside the app only.' : ''}</Text>
      </Popover.Content>
    </Popover.Root>
  )
}
