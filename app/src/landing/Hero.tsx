import { lazy, Suspense, useState, useSyncExternalStore } from 'react'
import { ArrowRight, EyeOff } from 'lucide-react'
import { MarketBar, type Quote } from './MarketSections'
import { portraitQuery } from './hero/layout'
import './hero/hero.css'

const CiphertextField = lazy(() => import('./hero/Scene'))
const posters = `${import.meta.env.BASE_URL}hero/`
const motionQuery = '(prefers-reduced-motion: reduce)'
const connection = () => (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection
const posterOnly = () => window.matchMedia(motionQuery).matches || !!connection()?.saveData

function subscribe(onChange: () => void) {
  const query = window.matchMedia(motionQuery)
  const network = connection()
  query.addEventListener('change', onChange)
  network?.addEventListener('change', onChange)
  return () => {
    query.removeEventListener('change', onChange)
    network?.removeEventListener('change', onChange)
  }
}

export function TerminalLink({ children = 'Open terminal' }: { children?: string }) {
  return <a className="sl-button sl-primary" href="#trade">{children} <ArrowRight aria-hidden="true" size={16} /></a>
}

/** Opens the terminal with the order ticket in hidden mode (`#hidden` sets the mode, then lands on `#trade`). */
export function HiddenLink({ children = 'Trade hidden' }: { children?: string }) {
  return <a className="sl-button sl-primary sl-hidden-cta" href="#hidden"><EyeOff aria-hidden="true" size={16} />{children} <ArrowRight aria-hidden="true" size={16} /></a>
}

/** What a hidden account keeps encrypted on-chain. */
const ENCRYPTED_FIELDS = ['Market', 'Side', 'Size', 'Entry', 'TP / SL', 'PnL'] as const

export function Hero({ quotes }: { quotes: Map<string, Quote> }) {
  const still = useSyncExternalStore(subscribe, posterOnly)
  const [paused, setPaused] = useState(false)
  const [motionAvailable, setMotionAvailable] = useState(false)
  return (
    <section className="sl-hero" aria-labelledby="hero-title">
      <div className="sl-hero-stage">
        <div className="sl-wrap sl-hero-layout">
          <div className="sl-hero-copy">
            <p className="sl-eyebrow"><EyeOff size={14} aria-hidden="true" />Hidden perps on Solana</p>
            <h1 id="hero-title">Positions only<br /> you can see</h1>
            <p className="sl-hero-deck">Your market, side, size, stops and PnL are encrypted with Arcium MPC. Nobody can see your position to hunt your liquidation or copy your trade.</p>
            <p className="sl-hero-note">Your wallet, deposit and withdrawal amounts, and when you send orders stay public. <a href="#transparency">What the chain sees</a></p>
            <div className="sl-sealed" role="group" aria-label="Encrypted on-chain">
              <span className="sl-sealed-label">Encrypted on-chain</span>
              <ul>{ENCRYPTED_FIELDS.map((field) => <li key={field}>{field}</li>)}</ul>
            </div>
            <div className="sl-hero-actions">
              <HiddenLink />
              <a className="sl-text-link sl-secondary-link" href="#private-stops">Or trade standard with a private stop</a>
            </div>
          </div>
        </div>
        <div className="sl-ciphertext-art" aria-hidden="true">
          <picture>
            <source media={portraitQuery} srcSet={`${posters}portrait-v2.webp`} />
            <img className="sl-ciphertext-poster" src={`${posters}wide-v2.webp`} alt="" fetchPriority="high" />
          </picture>
          {!still && <Suspense fallback={null}><CiphertextField paused={paused} onAvailabilityChange={setMotionAvailable} /></Suspense>}
        </div>
      </div>
      <MarketBar quotes={quotes} motion={!still && motionAvailable} paused={paused} onToggle={() => setPaused((value) => !value)} />
    </section>
  )
}
