import { Tooltip } from '@radix-ui/themes'
import { ANALYTICS_DETAIL, ANALYTICS_NOTICE } from '../analytics'
import { isDevnet } from '../config'
import { feedSource, market } from '../markets'
import { marketSession } from '../marketHours'
import { serviceLive, type MarketStats } from '../marketApi'
import type { Shroud } from '../hooks/useShroud'

function Service({ label, live, detail, closed = false }: { label: string; live: boolean | null; detail: string; closed?: boolean }) {
  const state = closed ? 'closed' : live === null ? 'unknown' : live ? 'live' : 'down'
  return (
    <Tooltip content={detail}>
      <span className="service" aria-label={`${label}: ${state}`} data-service={label.toLowerCase()} data-state={state} tabIndex={0}>{label}</span>
    </Tooltip>
  )
}

/** Bottom status strip: which venue the app trades on and whether the services behind it are running. */
export function StatusBar({ app, stats, indexerOnline, feedDegraded, keeperDegraded }: { app: Shroud; stats: MarketStats | null; indexerOnline: boolean | null; feedDegraded: boolean; keeperDegraded: boolean }) {
  const services = stats?.services
  const closed = marketSession(market().kind, app.now).closed
  return (
    <footer className="status-bar" aria-label="Venue and service status">
      <span className="status-venue"><strong>{market().label}</strong><span>{isDevnet ? 'Solana devnet' : 'Solana mainnet'}</span></span>
      <span className="status-services">
        <Service label="Price feed" live={feedDegraded ? false : app.market ? !app.markStale : null} closed={closed}
          detail={closed ? `${market().label} is outside its trading hours. Prices resume when it opens.` : isDevnet ? feedSource() : 'Tracks the freshness of the on-chain market mark.'} />
        <Service label="Keeper" live={keeperDegraded ? false : stats ? serviceLive(services, 'keeper', 60_000) : null} detail="Runs private-stop checks, executes fired stops and liquidations." />
        <Service label="Indexer" live={indexerOnline} detail={indexerOnline === false ? 'Indexer offline. Retrying…' : 'Builds candles, volume and the trade feed from on-chain venue events.'} />
      </span>
      {isDevnet && <Tooltip content={ANALYTICS_DETAIL}>
        <span className="analytics-disclosure" tabIndex={0}>{ANALYTICS_NOTICE}</span>
      </Tooltip>}
    </footer>
  )
}
