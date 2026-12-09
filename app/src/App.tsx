import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Callout, Link } from '@radix-ui/themes'
import { useShroud } from './hooks/useShroud'
import { ProofsView } from './pages/Board'
import { LeaderboardView } from './pages/Season'
import { TraderProfile } from './pages/Profile'
import { traderRoute } from './growth'
import { useAlerts } from './hooks/useAlerts'
import { ShareHost } from './components/ShareDialog'
import { FunnelView } from './pages/Funnel'
import { AnalyticsView } from './pages/Analytics'
import { Header, MarketBar, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { MarketColumn } from './components/MarketColumn'
import { StatusBar } from './components/StatusBar'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { DegradedBanner } from './components/DegradedBanner'
import { useHealth, useMarketStats, type Degraded } from './marketApi'
import { proofRoute } from './proofRoute'
import { deploymentConfigured } from './config'
import { market, useMarket } from './markets'
import { useMobileLayout } from './hooks/useMobileLayout'
import { MobileHeader, MobileTabBar, MoreBack, MoreMenu, TicketSheet, TradeBar } from './components/Mobile'
import { mobileRoute } from './mobileRoute'
import { Positions } from './components/Positions'
import { PrivateStopDetails } from './components/PrivateStopDetails'
import { PublicRecords } from './components/PublicRecords'
import { StopBook } from './components/StopBook'
import { Trades } from './components/Trades'
import { TradeHistory } from './components/TradeHistory'
import { HiddenPositions } from './components/dark/HiddenPositions'
import { hiddenCount, hiddenLevels } from './components/dark/helpers'
import { useDark, type Dark } from './hooks/useDark'
import { darkConfigured } from './dark'
import { setHiddenSide, setTradeMode, useTradeMode, type TradeMode } from './tradeMode'

const views = ['Trade', 'Leaderboard', 'Proofs', 'Analytics'] as const

/**
 * `#hidden` (and `#dark`, the old Dark page) opens the trade terminal with the ticket in hidden mode; `#standard` opens
 * it in standard mode. On a phone they open the ticket itself.
 */
const MODE_LINKS: Record<string, TradeMode> = { '#hidden': 'hidden', '#dark': 'hidden', '#standard': 'standard' }
function redirectMode() {
  const next = MODE_LINKS[window.location.hash]
  if (!next) return
  if (darkConfigured) setTradeMode(next)
  const phone = window.matchMedia('(width < 820px)').matches
  window.history.replaceState(window.history.state, '', phone ? '#trade/ticket' : '#trade')
}
redirectMode()

function getRoute() {
  const hash = window.location.hash
  const proof = proofRoute(hash)
  const trader = traderRoute(hash)
  const view = hash === '#funnel' ? 'Funnel' : proof ? 'Proofs' : hash === '#leaderboard' ? 'Leaderboard' : hash === '#analytics' ? 'Analytics' : trader ? 'Trader' : 'Trade'
  return { view, proof, hash, trader } as const
}

const marketColumnQuery = '(width < 1200px)'
function subscribeToMarketColumn(onChange: () => void) {
  const media = window.matchMedia(marketColumnQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
const isCompact = () => window.matchMedia(marketColumnQuery).matches

/** Remounts everything per market, so no state (venue accounts, stops, history, polls) crosses markets. */
export default function App() {
  const market = useMarket()
  // Hidden accounts span markets, so their state (and any computation in flight) lives above the per-market remount.
  const mode = useTradeMode()
  const dark = useDark(mode === 'hidden')
  return <Terminal key={market.symbol} dark={dark} mode={mode} />
}

function Terminal({ dark, mode }: { dark: Dark; mode: TradeMode }) {
  const app = useShroud()
  useAlerts(app)
  const { slots: darkSlots, markets: darkMarkets } = dark
  // Drawn only in hidden mode: a standard-mode screen (or screen share) shows no hidden levels.
  const hiddenLines = useMemo(() => mode === 'hidden' ? hiddenLevels(dark, market()) : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the slots and market list feed the levels
    [darkSlots, darkMarkets, mode])
  // Hidden mode opens on the Hidden tab (the terminal mounts per market, with the Positions tab selected). Switching to
  // hidden mode with no standard position shows it too; switching to standard leaves it.
  const { setTab, tab: openTab } = app
  const standardPositions = app.positions.length
  const shownMode = useRef<TradeMode | null>(null)
  useLayoutEffect(() => {
    const first = shownMode.current === null
    if (shownMode.current === mode) return
    shownMode.current = mode
    if (mode === 'hidden' && openTab === 'positions' && (first || !standardPositions) && dark.configured) setTab('hidden')
    if (mode === 'standard' && openTab === 'hidden') setTab('positions')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on mount and on a mode switch only
  }, [mode])
  const compact = useSyncExternalStore(subscribeToMarketColumn, isCompact)
  const { data, error } = useMarketStats()
  const { data: health } = useHealth(deploymentConfigured)
  const degraded = health?.degraded ?? []
  const symbol = market().symbol
  const affected = (component: Degraded['component']) => degraded.some((item) => item.component === component && (!item.market || item.market === symbol))
  const feedDegraded = affected('feed')
  const stats = error ? null : data
  // Stats come from the API whenever it answers; a slow backfill only marks the indexer status as catching up.
  const indexerOnline = error ? false : data ? true : null
  const indexerHealthy = affected('indexer') ? false : indexerOnline
  const [{ view, proof, hash, trader }, setRoute] = useState(getRoute)
  const mobile = useMobileLayout()
  const [sheet, setSheet] = useState(false)
  // Phone styles also reach dialogs and popovers, which render outside the app root.
  useEffect(() => {
    document.body.classList.toggle('m-layout', mobile)
    return () => document.body.classList.remove('m-layout')
  }, [mobile])
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === '#main') return
      redirectMode()
      setRoute(getRoute())
      setSheet(false)
      window.scrollTo(0, 0)
      document.querySelector('.m-view')?.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (mobile && deploymentConfigured && view !== 'Funnel') {
    const { tab, panel } = mobileRoute(hash, view)
    const wallet = app.owner?.toBase58()
    const panels = {
      history: <TradeHistory key={wallet} wallet={wallet} />, trades: <Trades />, book: <StopBook app={app} />,
      stop: <PrivateStopDetails app={app} />, public: <PublicRecords app={app} />,
    }
    const trading = view === 'Trade' && (tab === 'chart' || tab === 'positions')
    return (
      <div className="m-app" data-tab={tab}>
        <Link className="skip-link" color="gray" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</Link>
        <MobileHeader app={app} stats={stats} indexerOnline={indexerOnline} pageHeading={view === 'Trade'} />
        {view === 'Trade' && <DegradedBanner app={app} problems={degraded} indexerOffline={error} />}
        <Notices app={app} />
        <main id="main" tabIndex={-1} className="m-view" data-tab={tab}>
          {view === 'Leaderboard' ? <><MoreBack title="Leaderboard" /><div className="m-page"><LeaderboardView app={app} /></div></>
            : view === 'Analytics' ? <><MoreBack title="Analytics" /><div className="m-page"><AnalyticsView /></div></>
            : view === 'Trader' && trader ? <><MoreBack title="Trader" /><div className="m-page"><TraderProfile key={trader} app={app} wallet={trader} /></div></>
            : view === 'Proofs' ? <>{proof?.kind === 'list' && <MoreBack title="Proofs" />}<div className="m-page"><ProofsView app={app} route={proof} /></div></>
            : tab === 'chart' ? <><ChartPane app={app} feedDegraded={feedDegraded} hidden={mode === 'hidden'} extra={hiddenLines} /><MarketBar app={app} stats={stats} indexerOnline={indexerOnline} heading={false} /></>
            : tab === 'trade' ? <Ticket app={app} dark={dark} />
            : tab === 'positions' ? <div className="m-positions" data-mode={mode}>
              {/* Hidden positions lead in hidden mode; standard ones (with their stop) lead in standard mode. */}
              {mode === 'hidden' && dark.configured && <HiddenPositions dark={dark} />}
              <Positions app={app} />{(app.live || app.stop) && <PrivateStopDetails app={app} />}
              {mode === 'standard' && dark.configured && <HiddenPositions dark={dark} />}
            </div>
            : panel ? <><MoreBack title="" panel={panel} /><div className={`m-panel m-panel-${panel}`}>{panels[panel]}</div></>
            : <MoreMenu />}
        </main>
        {trading && <TradeBar app={app} hidden={mode === 'hidden'} onTrade={(side) => {
          if (mode === 'hidden') {
            setHiddenSide(side)
            setSheet(true)
            return
          }
          app.setSide(side)
          // Account setup has its own full-screen flow: show it in the Trade view rather than inside a sheet.
          if (app.onboarding.needed || app.onboarding.openMarket) window.location.hash = '#trade/ticket'
          else setSheet(true)
        }} />}
        <MobileTabBar tab={tab} positions={app.positions.length + hiddenCount(dark)} hidden={mode === 'hidden'} />
        {trading && <TicketSheet app={app} dark={dark} open={sheet} onOpenChange={setSheet} />}
        <ShareHost />
      </div>
    )
  }

  return (
    <div className="app">
      <Link className="skip-link" color="gray" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</Link>
      <Header app={app} view={view} views={views} />
      {deploymentConfigured && view === 'Trade' && <DegradedBanner app={app} problems={degraded} indexerOffline={error} />}
      {view === 'Funnel' ? <main id="main" tabIndex={-1} className="secondary-view"><FunnelView /></main> : !deploymentConfigured ? (
        <main id="main" tabIndex={-1} className="secondary-view">
          <Callout.Root color="amber"><Callout.Text>This deployment is not configured. Trading and market data are unavailable.</Callout.Text></Callout.Root>
        </main>
      ) : view === 'Trade' ? (
        <>
          <MarketBar app={app} stats={stats} indexerOnline={indexerOnline} />
          <Notices app={app} />
          <main id="main" tabIndex={-1} className="terminal" data-active-position={!!app.positions.length || app.live || undefined}>
            <ChartPane app={app} feedDegraded={feedDegraded} hidden={mode === 'hidden'} extra={hiddenLines} />
            {!compact && <div className="desktop-book"><MarketColumn app={app} /></div>}
            <Ticket app={app} dark={dark} />
            <BottomTabs app={app} dark={dark} compact={compact} />
          </main>
        </>
      ) : (
        <main id="main" tabIndex={-1} className="secondary-view">
          {view === 'Leaderboard' ? <LeaderboardView app={app} /> : view === 'Analytics' ? <AnalyticsView /> : view === 'Trader' && trader ? <TraderProfile key={trader} app={app} wallet={trader} /> : <ProofsView app={app} route={proof} />}
        </main>
      )}
      <ShareHost />
      <StatusBar app={app} stats={stats} indexerOnline={indexerHealthy} feedDegraded={feedDegraded} keeperDegraded={affected('keeper')} />
    </div>
  )
}
