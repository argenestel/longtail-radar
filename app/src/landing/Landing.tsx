import { useLayoutEffect } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Logo } from '../components/Logo'
import { ANALYTICS_DETAIL, ANALYTICS_NOTICE } from '../analytics'
import { isDevnet } from '../deployment'
import { useMarketList } from '../marketApi'
import { HiddenLink, Hero, TerminalLink } from './Hero'
import { StopComparison } from './Diagrams'
import { MarketTable, type Quote } from './MarketSections'
import './landing.css'

const sample = { trigger: '$61.50', mark: '$61.40', fill: '$61.25', ciphertext: '0x9f3a…e12c', hash: '0x4b8d…73ae' }

const hiddenSteps = [
  { title: 'Encrypt the order', text: 'Sign a message once to derive your viewing key. Your browser encrypts the order before it leaves: market, side, size, take-profit and stop.', fields: [['order (browser)', 'SOL long · TP · SL'], ['↓ Encrypt', ''], ['ciphertext', '0x7c1e…a94b']] },
  { title: 'Fill inside Arcium MPC', text: 'MPC nodes compute on the ciphertext. The order fills at the oracle mark ± the spread, and margin, stops and liquidation are checked in private.', fields: [['marks in', 'every market'], ['fill', 'mark ± spread'], ['margin check', 'encrypted']] },
  { title: 'Only you decrypt it', text: 'The account stores only ciphertext. Your viewing key reads the position in your browser; keepers check every funded account the same way.', fields: [['market, side, size', 'encrypted'], ['entry, TP / SL', 'encrypted'], ['collateral, PnL', 'encrypted']] },
] as const

/** A public perps account next to a hidden one, field by field. */
const exposure = [
  ['Owner wallet', 'public', 'public'],
  ['Market', 'SOL-PERP', 'encrypted'],
  ['Side and size', 'Long 2.0 SOL', 'encrypted'],
  ['Entry', '$62.10', 'encrypted'],
  ['Liquidation price', 'derivable', 'encrypted'],
  ['Take-profit / stop', 'often public', 'encrypted'],
  ['Collateral and PnL', 'public', 'encrypted'],
  ['Deposit / withdrawal amounts', 'public', 'public'],
] as const

const steps = [
  { title: 'Arm the stop', text: 'Your browser encrypts the trigger price and stop type. The GhostStop account stores the ciphertext.', fields: [['trigger (browser)', sample.trigger], ['↓ Encrypt', ''], ['ct_price', sample.ciphertext]] },
  { title: 'Check the mark', text: 'A keeper submits the oracle mark. Arcium MPC checks the position binding and evaluates the trigger in private.', fields: [['Long stop-loss', ''], ['mark', sample.mark], ['mark ≤ trigger', 'true']] },
  { title: 'Close and record', text: 'The keeper submits a reduce-only close within your slippage limit. A completed close writes a Proof account.', fields: [['trigger_price', sample.trigger], ['fired_mark', sample.mark], ['fill_price', sample.fill], ['ct_hash', sample.hash]] },
] as const

const account = [
  { state: 'Public', fields: [['armed_is_long', 'true'], ['Trader.base_lots', '2,000'], ['slippage_bps', '50'], ['last_check_mark', '$62.05']] },
  { state: 'Sealed', fields: [['ct_price', sample.ciphertext], ['ct_is_tp', '0x0d72…a614']] },
  { state: 'Revealed on fire', fields: [['revealed_price', '—'], ['revealed_is_tp', '—']] },
] as const

function LandingHeader() {
  return (
    <header className="sl-header">
      <div className="sl-wrap sl-nav-layout">
        <a className="sl-brand" href="/" aria-label="Shroud home"><Logo label={null} /></a>
        <nav aria-label="Landing navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#transparency">Transparency</a>
          <a href="#private-stops">Private stops</a>
          <a href="#markets">Markets</a>
        </nav>
        <TerminalLink />
      </div>
    </header>
  )
}

function Steps({ items, level = 3 }: { items: typeof steps | typeof hiddenSteps; level?: 3 | 4 }) {
  const Title = level === 3 ? 'h3' : 'h4'
  return (
    <ol className="sl-steps" role="list">
      {items.map(({ title, text, fields }, index) => (
        <li key={title}>
          <div className="sl-step-heading"><span aria-hidden="true">{index + 1}</span><Title>{title}</Title></div>
          <p>{text}</p>
          <dl className="sl-artifact">
            {fields.map(([key, value]) => <div key={key} data-value={!!value} data-sealed={value === 'encrypted' || undefined}><dt>{key}</dt><dd>{value}</dd></div>)}
          </dl>
        </li>
      ))}
    </ol>
  )
}

function HiddenTimeline() {
  return (
    <section id="how-it-works" className="sl-wrap sl-mechanics" aria-labelledby="how-title">
      <div className="sl-spread-head">
        <h2 id="how-title">How a hidden trade works</h2>
        <p>Example · SOL long</p>
      </div>
      <Steps items={hiddenSteps} />
    </section>
  )
}

function HiddenTransparency() {
  return (
    <section id="transparency" className="sl-transparency sl-hidden-transparency" aria-labelledby="exposure-title">
      <div className="sl-wrap sl-proof-layout">
        <div className="sl-proof-copy">
          <h2 id="exposure-title">What can the chain see?</h2>
          <p>On a public perps venue, anyone can read your position and work out where it gets liquidated. A hidden account shows its owner, and stores the rest as ciphertext.</p>
          <p>Public: deposit and withdrawal amounts, and when you send a request. Every computation takes every market’s mark, so even the market you trade stays hidden.</p>
          <p>Privacy rests on Arcium MPC: it holds as long as at least one MPC node is honest. Devnet only, with test funds.</p>
          <HiddenLink>Open a hidden position</HiddenLink>
        </div>
        <table className="sl-exposure">
          <caption className="sl-sr-only">What the chain shows for a public account and a hidden account, field by field</caption>
          <thead><tr><th scope="col">Field · example</th><th scope="col">Public account</th><th scope="col">Hidden account</th></tr></thead>
          <tbody>
            {exposure.map(([field, open, hidden]) => (
              <tr key={field}><th scope="row">{field}</th><td>{open}</td><td data-sealed={hidden === 'encrypted' || undefined}>{hidden}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function StopTimeline() {
  return (
    <div className="sl-mechanics sl-stop-mechanics">
      <div className="sl-spread-head">
        <h3 id="stop-how-title" className="sl-subhead">How a private stop executes</h3>
        <p>Example · SOL long</p>
      </div>
      <Steps items={steps} level={4} />
    </div>
  )
}

/** Standard mode: a public position with a sealed stop. The secondary story, after hidden trading. */
function PrivateStops() {
  return (
    <section id="private-stops" className="sl-private-stops" aria-labelledby="stops-title">
      <div className="sl-wrap">
        <div className="sl-section-intro">
          <p className="sl-eyebrow">Standard mode</p>
          <h2 id="stops-title">Prefer a public position? Seal just the stop</h2>
          <p>Standard trading keeps the position public and encrypts only its stop-loss or take-profit, so a wick cannot be aimed at it. Switch to Standard in the order ticket.</p>
          <a className="sl-text-link" href="#standard">Trade standard with a private stop <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
        <StopTimeline />
      </div>
    </section>
  )
}

/** What the chain shows about a Standard position's private stop. */
function StopTransparency() {
  return (
    <div className="sl-proof-layout sl-stop-transparency">
      <div className="sl-proof-copy">
        <h3 id="proof-title" className="sl-subhead">What the chain sees about a private stop</h3>
        <p>Position side, size and max slippage are public. Public check history can narrow the price range.</p>
        <p>The trigger is revealed when the stop fires, even if the close fails.</p>
        <a className="sl-text-link" href="#proofs">Explore proofs <ArrowRight size={16} aria-hidden="true" /></a>
      </div>
      <div className="sl-proof-record" role="group" aria-label="Example GhostStop account before fire">
        <div className="sl-record-top"><code>GhostStop</code><span>Example · armed</span></div>
        {account.map(({ state, fields }) => (
          <div key={state} className="sl-record-row">
            <span className="sl-state" data-state={state}>{state}</span>
            <dl>{fields.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Landing() {
  const { rows, error } = useMarketList(true)
  const quotes = new Map<string, Quote>()
  for (const row of (error ? null : rows) ?? []) {
    if (!row?.listed || typeof row.mark !== 'number' || row.mark <= 0 || !Number.isFinite(row.mark)) continue
    const change = row.change24h
    quotes.set(row.symbol, { mark: row.mark, change: change != null && Number.isFinite(change) ? change : null })
  }

  useLayoutEffect(() => {
    // A landing anchor may already be in the URL before the lazy chunk mounts.
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, [])

  return (
    <div className="shroud-landing">
      <a className="sl-skip" href="#landing-main" onClick={(event) => { event.preventDefault(); document.getElementById('landing-main')?.focus() }}>Skip to content</a>
      <LandingHeader />
      <main id="landing-main" tabIndex={-1}>
        <Hero quotes={quotes} />
        <HiddenTimeline />
        <HiddenTransparency />
        <PrivateStops />
        <section className="sl-compare-section" aria-labelledby="compare-title">
          <div className="sl-wrap">
            <h2 id="compare-title">Anatomy of a stop hunt</h2>
            <StopComparison />
          </div>
        </section>
        <section className="sl-transparency" aria-labelledby="proof-title">
          <div className="sl-wrap"><StopTransparency /></div>
        </section>
        <section id="markets" className="sl-wrap sl-markets-section" aria-labelledby="markets-title">
          <div className="sl-spread-head">
            <h2 id="markets-title">Perp markets</h2>
            <p>Marks from Phoenix perps</p>
          </div>
          <MarketTable quotes={quotes} />
        </section>
        <section className="sl-final" aria-labelledby="final-title">
          <div className="sl-wrap sl-final-inner">
            <div>
              <h2 id="final-title">Open your first hidden position</h2>
              <p>Connect a devnet wallet to receive about 0.02 SOL of starter SOL for fees (one grant per wallet, while the daily allowance lasts; otherwise use the devnet faucet), then claim test dUSDC in the terminal. Test funds only.</p>
            </div>
            <HiddenLink>Get test funds and trade hidden</HiddenLink>
          </div>
        </section>
      </main>
      <footer className="sl-footer">
        <div className="sl-wrap sl-footer-inner">
          <a className="sl-brand" href="/" aria-label="Shroud home"><Logo label={null} size={21} /></a>
          <nav aria-label="Footer navigation">
            <a href="#trade">Trade</a><a href="#leaderboard">Leaderboard</a><a href="#proofs">Proofs</a>
            <a href="https://github.com/argenestel/ghostline">GitHub <ArrowUpRight size={12} aria-hidden="true" /></a>
          </nav>
          {isDevnet && <details className="sl-analytics"><summary>{ANALYTICS_NOTICE}</summary><p>{ANALYTICS_DETAIL}</p></details>}
        </div>
      </footer>
    </div>
  )
}
