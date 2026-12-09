import { ThemeToggle } from './ThemeToggle'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { Badge, Button, Callout, Dialog, DropdownMenu, Flex, Link, Skeleton, TabNav, Text, Tooltip } from '@radix-ui/themes'
import { ChartColumn, ChartNoAxesCombined, CircleAlert, Copy, Droplets, ExternalLink, EyeOff, ListOrdered, LogOut, ShieldCheck, Wallet } from 'lucide-react'
import { explorerAddr, isDevnet, PRIVATE_STOPS_UNAVAILABLE } from '../config'
import { compactUsd, short } from '../format'
import type { Shroud } from '../hooks/useShroud'
import type { MarketStats } from '../marketApi'
import { feedSource, fmtPrice as px, fmtSizeUnit, LOTS_PER_UNIT, market } from '../markets'
import { marketSession } from '../marketHours'
import { useTradeMode } from '../tradeMode'
import { MarketPicker } from './MarketPicker'
import { Tip } from './Controls'
import { Logo } from './Logo'
import { PointsChip } from './PointsChip'
import { PriceAlerts } from './PriceAlerts'

const navIcons = { Trade: ChartNoAxesCombined, Leaderboard: ListOrdered, Proofs: ShieldCheck, Analytics: ChartColumn } as const

export function Header({ app, view, views }: { app: Shroud; view: string; views: readonly (keyof typeof navIcons)[] }) {
  // The Trade link carries the ticket's mode while it is hidden (useTradeMode is 'standard' where hidden mode is absent).
  const hidden = useTradeMode() === 'hidden'
  return (
    <header className="topbar">
      <Link className="wordmark" color="gray" href="/" aria-label="Shroud home">
        <Logo size={25} label={null} />
      </Link>
      <TabNav.Root className="top-nav" color="gray" aria-label="Main navigation" size="2">
        {views.map((name) => {
          const Icon = navIcons[name]
          return (
            <TabNav.Link key={name} href={`#${name.toLowerCase()}`} active={view === name}>
              <Icon size={15} strokeWidth={1.7} aria-hidden="true" />{name}
              {name === 'Trade' && hidden && <span className="nav-hidden" title="Hidden mode: your orders and positions are encrypted"><EyeOff size={11} aria-hidden="true" />Hidden</span>}
            </TabNav.Link>
          )
        })}
      </TabNav.Root>
      <Flex align="center" gap="3" className="wallet-actions">
        {isDevnet && <Badge className="network-label" variant="soft" color="gray">Devnet</Badge>}
        <ThemeToggle />
        <PointsChip app={app} />
        <WalletControl app={app} />
      </Flex>
    </header>
  )
}

/** Wallet menu when connected; otherwise Connect, or Phantom / Solflare deep links on a phone without a wallet. */
const DEEP_LINKS_EVENT = 'shroud:wallet-deep-links'

/** Opens the wallet chooser, or the open-in-wallet-app links on a phone browser without a wallet. */
export function useConnectWallet() {
  const { setVisible } = useWalletModal()
  const { wallets } = useWallet()
  return () => {
    const installed = wallets.some((wallet) => wallet.readyState === 'Installed' || wallet.readyState === 'Loadable')
    if (!installed && window.matchMedia('(pointer: coarse)').matches) window.dispatchEvent(new Event(DEEP_LINKS_EVENT))
    else setVisible(true)
  }
}

export function WalletControl({ app, compact = false }: { app: Shroud; compact?: boolean }) {
  const connect = useConnectWallet()
  const [deepLinks, setDeepLinks] = useState(false)
  useEffect(() => {
    const show = () => setDeepLinks(true)
    window.addEventListener(DEEP_LINKS_EVENT, show)
    return () => window.removeEventListener(DEEP_LINKS_EVENT, show)
  }, [])
  const { owner } = app
  return <>
    {owner ? (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <Button color="gray" variant="surface" aria-label="Wallet actions">
            {app.wallet?.adapter.icon && <img className="wallet-icon" src={app.wallet.adapter.icon} alt="" />}
            {compact ? short(owner).slice(0, 4) + '…' : short(owner)}
            <DropdownMenu.TriggerIcon />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" color="gray" variant="soft">
          <DropdownMenu.Label>{owner.toBase58()}</DropdownMenu.Label>
          {app.balance !== null && <DropdownMenu.Label>{app.balance.toFixed(3)} SOL</DropdownMenu.Label>}
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={() => void app.copyAddress()}><Copy size={15} /> Copy address</DropdownMenu.Item>
          <DropdownMenu.Item asChild><Link color="gray" href={explorerAddr(owner.toBase58())} target="_blank" rel="noreferrer"><ExternalLink size={15} /> View on Explorer</Link></DropdownMenu.Item>
          {isDevnet && <DropdownMenu.Item disabled={!!app.busy} onSelect={() => void app.airdropOwner()}><Droplets size={15} /> Get devnet SOL</DropdownMenu.Item>}
          <DropdownMenu.Item onSelect={() => void app.disconnect().catch(() => {})}><LogOut size={15} /> Disconnect</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    ) : (
      <Button color="gray" variant="surface" disabled={app.connecting} onClick={connect}>
        <Wallet size={16} /> {app.connecting ? 'Connecting' : compact ? 'Connect' : 'Connect wallet'}
      </Button>
    )}
    <WalletDeepLinks open={deepLinks} onOpenChange={setDeepLinks} />
  </>
}

/** Mobile browsers have no wallet extensions: open this page inside a wallet app's browser instead. */
function WalletDeepLinks({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const here = encodeURIComponent(window.location.href)
  const ref = encodeURIComponent(window.location.origin)
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Content maxWidth="360px" aria-describedby="deep-link-note">
      <Dialog.Title size="4">Open in a wallet app</Dialog.Title>
      <Dialog.Description id="deep-link-note" size="2" color="gray">No wallet was found in this browser. Open Shroud in your wallet app’s browser to connect.</Dialog.Description>
      <Flex direction="column" gap="2" mt="4">
        <Button size="3" color="gray" variant="surface" asChild><a href={`https://phantom.app/ul/browse/${here}?ref=${ref}`}>Open in Phantom <ExternalLink size={14} /></a></Button>
        <Button size="3" color="gray" variant="surface" asChild><a href={`https://solflare.com/ul/v1/browse/${here}?ref=${ref}`}>Open in Solflare <ExternalLink size={14} /></a></Button>
        <Dialog.Close><Button size="3" variant="ghost" color="gray">Cancel</Button></Dialog.Close>
      </Flex>
    </Dialog.Content>
  </Dialog.Root>
}

function Stat({ label, value, tone, hint, offline }: { label: string; value: ReactNode; tone?: 'private' | 'short' | 'long'; hint?: string; offline?: boolean }) {
  const dt = hint ? <Tip content={hint}><span tabIndex={0} className="hint-label">{label}</span></Tip> : label
  const dd = offline ? <Tip content="Indexer offline"><span tabIndex={0}>—</span></Tip> : value
  return <div><dt>{dt}</dt><dd className={tone}>{dd}</dd></div>
}

/** Returns 'up' or 'down' for a moment after the value changes, so a tick can flash like a live order book. */
function useTick(value: number) {
  const [tick, setTick] = useState<{ dir: 'up' | 'down'; key: number } | null>(null)
  const prev = useRef(value)
  useEffect(() => {
    const before = prev.current
    prev.current = value
    if (!before || !value || before === value) return
    setTick({ dir: value > before ? 'up' : 'down', key: Date.now() })
    const timer = setTimeout(() => setTick(null), 900)
    return () => clearTimeout(timer)
  }, [value])
  return tick
}

export function MarketBar({ app, stats, indexerOnline, heading = true }: { app: Shroud; stats: MarketStats | null; indexerOnline: boolean | null; heading?: boolean }) {
  const tick = useTick(app.mark)
  const change = app.mark > 0 && indexerOnline && stats?.change24h != null ? stats.change24h * 100 : null
  const oi = stats?.openInterest
  const oiTotal = oi ? oi.long + oi.short : 0
  const offline = indexerOnline === false
  return (
    <section className="market-bar" aria-label="Market overview">
      <div className="instrument">
        <MarketPicker accounts={app.marketAccounts} heading={heading} />
      </div>
      <div className="market-mark">
        <Text className="label">Mark price</Text>
        <Text className="market-price" weight="bold" data-tick={tick?.dir} key={tick?.key}>
          <Skeleton loading={app.market === undefined && !app.rpcErr} minWidth="76px">{app.mark ? px(app.mark) : '—'}</Skeleton>
        </Text>
        {change !== null && (
          <Tip content="Change from the indexer's 24-hour opening price.">
            <Text className={`market-change ${change > 0 ? 'long' : change < 0 ? 'short' : 'muted'}`} tabIndex={0}>{change < 0 ? '−' : '+'}{Math.abs(change).toFixed(2)}% 24h</Text>
          </Tip>
        )}
      </div>
      <dl className="market-stats" aria-label="Market statistics">
        <Stat label="24h high" value={stats?.high24h ? px(stats.high24h) : '—'} offline={offline} />
        <Stat label="24h low" value={stats?.low24h ? px(stats.low24h) : '—'} offline={offline} />
        <Stat label="24h volume" hint={isDevnet ? 'Notional of every devnet fill in the last 24 hours, including labelled bots.' : 'Total notional traded over the last 24 hours.'} value={stats ? compactUsd(stats.volume24h) : '—'} offline={offline} />
        <Stat label="24h trades" value={stats ? stats.trades24h.toLocaleString() : '—'} offline={offline} />
        <Stat
          label="Open interest"
          hint={isDevnet ? `Long and short ${market().ticker} held across all devnet accounts. The venue is the counterparty.` : `Long and short open position sizes in ${market().ticker}.`}
          value={oi ? (
            <span className="oi">
              <span>{fmtSizeUnit(Math.round(oiTotal * LOTS_PER_UNIT))}</span>
              <span className="oi-bar" aria-label={`${Math.round(oi.long / (oiTotal || 1) * 100)}% long`}>
                <span style={{ width: `${(oi.long / (oiTotal || 1)) * 100}%` }} />
              </span>
            </span>
          ) : app.scanned.traders ? fmtSizeUnit(app.oi) : '—'}
        />
        <Stat label="Private stops" value={app.scanned.privateStops ? app.livePrivateStops : '—'} tone={app.livePrivateStops ? 'private' : undefined} />
      </dl>
      <div className="market-alerts"><PriceAlerts mark={app.mark} /></div>
    </section>
  )
}

export function Notices({ app }: { app: Shroud }) {
  if (app.market !== null && app.configured !== false) return null
  return (
    <Flex direction="column" className="notices" aria-live="polite">
      {app.market === null && <Callout.Root size="1" color="amber"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Callout.Text>{isDevnet ? 'Devnet market' : 'Market'} unavailable.</Callout.Text></Callout.Root>}
      {app.configured === false && <Callout.Root size="1" color="amber"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Callout.Text>{PRIVATE_STOPS_UNAVAILABLE} Orders without private stops are still available when the market is open.</Callout.Text></Callout.Root>}
    </Flex>
  )
}

/** Ways to get devnet SOL, while the wallet holds less than `min` (what the next step needs). */
export function Funding({ app, min = 0.005 }: { app: Shroud; min?: number }) {
  if (!isDevnet || app.needsWallet || app.balance === null || app.balance >= min) return null
  return (
    <Flex justify="between" align="center" gap="2" className="funding" role="group" aria-label="Fund devnet wallet">
      <Tooltip content="Wallet balance. SOL covers transaction fees.">
        <Text className="label" tabIndex={0}>{app.balance.toFixed(4)} SOL</Text>
      </Tooltip>
      <Flex align="center" gap="2">
        <Button size="1" color="gray" variant="surface" asChild><a href="https://faucet.solana.com" target="_blank" rel="noreferrer">Get devnet SOL <ExternalLink size={12} /></a></Button>
        <Tooltip content="Copy wallet address"><Button size="1" color="gray" variant="outline" type="button" aria-label="Copy address" onClick={() => void app.copyAddress()}><Copy size={14} /></Button></Tooltip>
      </Flex>
    </Flex>
  )
}

export function ChartStatus({ app, feedDegraded }: { app: Shroud; feedDegraded?: boolean }) {
  if (app.rpcErr) return <Badge color="gray" variant="soft">RPC offline</Badge>
  if (marketSession(market().kind, app.now).closed) return <Badge color="gray" variant="soft">Market closed</Badge>
  if (app.markStale || feedDegraded) return <Badge color="amber" variant="outline">Stale</Badge>
  return (
    <Tip content={isDevnet ? feedSource() : 'The on-chain mark is current.'}>
      <Text size="1" className="chart-live" tabIndex={0}>Live</Text>
    </Tip>
  )
}

