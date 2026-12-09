import { useState } from 'react'
import { Button, Popover, Text } from '@radix-ui/themes'
import { Copy, Sparkles } from 'lucide-react'
import { isDevnet } from '../config'
import { referralLink, traderHref, usePoints, useReferrals } from '../growth'
import type { Shroud } from '../hooks/useShroud'
import { notifications } from '../notifications'
import './PointsChip.css'

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

/** Devnet points for the connected wallet; the popover shows the breakdown and the wallet's referral link. */
export function PointsChip({ app, compact: small = false }: { app: Shroud; compact?: boolean }) {
  const wallet = app.owner?.toBase58()
  const [open, setOpen] = useState(false)
  const { data } = usePoints(wallet)
  const referrals = useReferrals(wallet)
  if (!isDevnet || !wallet) return null
  const link = referralLink(wallet, '')
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); notifications.show({ message: 'Referral link copied', color: 'long' }) }
    catch { notifications.show({ message: 'Could not copy the link.', color: 'short' }) }
  }
  const b = data?.breakdown
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger>
        <button type="button" className="points-chip" data-compact={small || undefined} aria-label={data ? `${data.points} points. Show breakdown and referral link` : 'Points and referral link'}>
          <Sparkles size={13} aria-hidden="true" />
          {!small && <><span>{data ? compact.format(data.points) : '—'}</span><span className="points-unit">pts</span></>}
        </button>
      </Popover.Trigger>
      <Popover.Content className="points-popover" align="end" sideOffset={6}>
        <div className="points-head">
          <strong>{data?.points.toLocaleString() ?? '—'} points</strong>
          {data?.rank && <Text size="1" className="muted">Rank #{data.rank}</Text>}
        </div>
        <dl className="points-breakdown">
          <div><dt>Trading volume</dt><dd>{b?.volume.toLocaleString() ?? '—'}</dd></div>
          <div><dt>Private stops</dt><dd>{b?.privateStops.toLocaleString() ?? '—'}</dd></div>
          <div><dt>Referrals</dt><dd>{b?.referrals.toLocaleString() ?? '—'}</dd></div>
        </dl>
        <Text as="p" size="1" className="muted">1 point per $100 traded, 25 per private stop armed, 100 per private stop filled, and 10% of what your referrals earn. Devnet points have no monetary value.</Text>
        <div className="points-ref">
          <Text size="1" weight="medium">Your referral link</Text>
          <div className="points-link">
            <code>{link.replace(/^https?:\/\//, '')}</code>
            <Button size="1" variant="soft" color="gray" onClick={() => void copy()}><Copy size={13} aria-hidden="true" />Copy</Button>
          </div>
          {referrals.data && <Text size="1" className="muted">{referrals.data.referees} joined · {referrals.data.tradedReferees} traded · {usd.format(referrals.data.refereeVolume)} volume</Text>}
        </div>
        <a className="points-profile" href={traderHref(wallet)} onClick={() => setOpen(false)}>View your profile</a>
      </Popover.Content>
    </Popover.Root>
  )
}
