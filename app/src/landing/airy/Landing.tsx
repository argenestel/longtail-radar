import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AssetIcon } from '../../components/AssetIcon'
import { ArrowDown, ArrowRight, ArrowUpRight, EyeOff, KeyRound, Lock, ShieldCheck, Zap, Eye, Repeat } from 'lucide-react'
import { Logo } from '../../components/Logo'
import { ThemeToggle } from '../../components/ThemeToggle'
import { ANALYTICS_DETAIL, ANALYTICS_NOTICE } from '../../analytics'
import { isDevnet } from '../../deployment'
import { useMarketList } from '../../marketApi'
import { fmtPrice, MARKETS } from '../../markets'
import { useTheme } from '../../themeMode'
import type { Quote } from '../MarketSections'
import './airy.css'

/** Day art for the light theme, night art for the dark one. */
function useArt() {
  const theme = useTheme()
  const base = `${import.meta.env.BASE_URL}airy/${theme === 'dark' ? 'night/' : ''}`
  return (name: string) => `${base}${name}.webp`
}

/** Scene art made as a day/night pair: airy/<name>-day.webp and airy/<name>-night.webp. */
function useScene() {
  const theme = useTheme()
  return (name: string) => `${import.meta.env.BASE_URL}airy/${name}-${theme === 'dark' ? 'night' : 'day'}.webp`
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** What a public perps account shows next to a Shroud account, field by field. */
const exposure = [
  ['Market', 'SOL-PERP'],
  ['Side and size', 'Long 2.0 SOL'],
  ['Entry', '$62.10'],
  ['Liquidation price', '$48.90'],
  ['Take-profit / stop', '$71.00 / $58.40'],
  ['Collateral and PnL', '$40.00 · +$3.12'],
] as const

const steps = [
  { n: 1, tag: 'Encrypt', img: 'card-encrypt', title: 'Sealed before it leaves your browser',
    text: 'Sign once to derive your viewing key. Market, side, size, take-profit and stop are encrypted on your device.' },
  { n: 2, tag: 'Compute', img: 'card-compute', title: 'Filled by MPC, never decrypted',
    text: 'Arcium nodes compute on the ciphertext: the fill at the oracle mark, margin, stops and liquidation, all in private.' },
  { n: 3, tag: 'Reveal', img: 'card-reveal', title: 'Only your key can read it',
    text: 'The chain stores ciphertext. Your viewing key opens the position in your browser, and nowhere else.' },
] as const

const events = [
  { icon: Zap, title: 'Long 2 SOL filled', text: 'Encrypted · settled in about 6 s' },
  { icon: Lock, title: 'Stop-loss armed', text: 'Only you can see the trigger' },
  { icon: ShieldCheck, title: 'Liquidation check passed', text: 'Every account checked, nothing revealed' },
  { icon: Repeat, title: 'Take-profit moved', text: 'New level sealed in your browser' },
  { icon: Eye, title: 'Someone looked at your account', text: 'They saw ciphertext' },
  { icon: Zap, title: 'Short 0.4 ETH filled', text: 'Market hidden among all eight' },
] as const

const features = [
  { title: 'A position nobody\ncan read.', text: 'Market, side, size, entry and PnL live as ciphertext in your account.', demo: 'cipher' },
  { title: 'Stops nobody\ncan hunt.', text: 'Your stop-loss is encrypted too, so no one can push a wick toward it.', demo: 'stop' },
  { title: 'One click.\nNever a withdrawal.', text: 'A session key trades for you without popups, and it can never move funds out.', demo: 'session' },
  { title: 'Even the market\nstays hidden.', text: 'Every computation takes all eight marks; an encrypted index picks yours.', demo: 'markets' },
] as const

const HEX = '0123456789abcdef'
const randomCipher = () => {
  const pick = (n: number) => Array.from({ length: n }, () => HEX[Math.floor(Math.random() * 16)]).join('')
  return `0x${pick(4)}…${pick(4)}`
}

/** Ciphertext that keeps re-encrypting, so the hidden column visibly never settles. */
function useCipher(count: number, every = 1600) {
  const [values, setValues] = useState(() => Array.from({ length: count }, randomCipher))
  useEffect(() => {
    if (reduced()) return
    const t = window.setInterval(() => {
      if (document.hidden) return
      setValues((v) => { const i = Math.floor(Math.random() * v.length); const n = [...v]; n[i] = randomCipher(); return n })
    }, every / count * 2)
    return () => window.clearInterval(t)
  }, [count, every])
  return values
}

/** Adds data-in to .ay-reveal elements as they scroll into view. */
function useReveal() {
  useEffect(() => {
    const nodes = document.querySelectorAll<HTMLElement>('.ay-reveal')
    if (reduced() || !('IntersectionObserver' in window)) { nodes.forEach((n) => { n.dataset.in = 'true' }); return }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { (e.target as HTMLElement).dataset.in = 'true'; io.unobserve(e.target) }
    }, { rootMargin: '0px 0px -4% 0px' })
    nodes.forEach((n) => io.observe(n))
    return () => io.disconnect()
  }, [])
}

function useScrolled() {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return scrolled
}

function Header() {
  const scrolled = useScrolled()
  return (
    <header className="ay-header" data-scrolled={scrolled}>
      <a className="ay-brand" href="/" aria-label="Shroud home"><Logo label={null} size={22} /></a>
      <nav aria-label="Landing navigation">
        <a href="#how-it-works">How it works</a>
        <a href="#transparency">What's hidden</a>
        <a href="#markets">Markets</a>
        <a href="#phoenix">Roadmap</a>
      </nav>
      <ThemeToggle className="ay-theme" />
      <a className="ay-pill ay-pill-solid" href="#hidden">Open terminal <ArrowRight size={15} aria-hidden="true" /></a>
    </header>
  )
}

/** Soft fog that drifts across a scene. Purely decorative. */
function Mist({ className = '' }: { className?: string }) {
  return <div className={`ay-mist ${className}`} aria-hidden="true"><span /><span /><span /></div>
}

/** A rolling feed of example events: a new one slides in, the oldest fades out. */
function Toasts() {
  const [head, setHead] = useState(0)
  useEffect(() => {
    if (reduced()) return
    const t = window.setInterval(() => { if (!document.hidden) setHead((h) => h + 1) }, 3200)
    return () => window.clearInterval(t)
  }, [])
  const shown = [0, 1, 2].map((k) => ({ ...events[(head + k) % events.length], key: head + k }))
  const [start] = useState(() => Date.now() - 3 * 47_000)
  return (
    <ol className="ay-toasts" aria-label="Example activity">
      {shown.map(({ icon: Icon, title, text, key }, i) => (
        <li key={key} style={head === 0 ? { animationDelay: `${0.6 + i * 0.9}s` } : undefined}>
          <span className="ay-toast-icon"><Icon size={15} aria-hidden="true" /></span>
          <span className="ay-toast-body"><b>{title}</b><span>{text}</span></span>
          <time>{new Date(start + key * 47_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
        </li>
      ))}
    </ol>
  )
}

function Hero({ art }: { art: (n: string) => string }) {
  return (
    <section className="ay-hero" aria-labelledby="hero-title">
      <picture className="ay-hero-art">
        <source media="(max-aspect-ratio: 4/5)" srcSet={art('hero-portrait')} />
        <img src={art('hero-wide')} alt="" fetchPriority="high" />
      </picture>
      <Mist />
      <div className="ay-hero-copy">
        <h1 id="hero-title">Trade perps on Solana.<br />Keep your position to yourself.</h1>
        <p>Your market, side, size and stops stay encrypted, even while they trade.</p>
        <div className="ay-hero-actions">
          <a className="ay-pill ay-pill-light" href="#hidden"><EyeOff size={15} aria-hidden="true" />Trade hidden <ArrowRight size={15} aria-hidden="true" /></a>
          <a className="ay-pill ay-pill-glass" href="#how-it-works">How it works</a>
        </div>
      </div>
      <Toasts />
      <a className="ay-live" href="#markets"><span className="ay-dot" aria-hidden="true" />Live on Solana devnet · 8 markets <ArrowDown size={14} aria-hidden="true" /></a>
    </section>
  )
}

function Exposure() {
  const cipher = useCipher(exposure.length)
  const scene = useScene()
  return (
    <section id="transparency" className="ay-section" aria-labelledby="exposure-title">
      <div className="ay-intro ay-reveal">
        <h2 id="exposure-title">Anyone can read a perps account.<br />No one can read yours.</h2>
        <p>On a public venue your size, stops and liquidation price are an open book, so traders get hunted. Shroud stores the same account as ciphertext.</p>
      </div>
      <div className="ay-frame ay-reveal">
        <div className="ay-account" data-kind="public">
          <img className="ay-account-art" src={scene('exposed')} alt="" loading="lazy" />
          <header><span><Eye size={13} aria-hidden="true" /> Public perps account</span><em>readable by anyone</em></header>
          <dl>{exposure.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
        <div className="ay-account" data-kind="shroud">
          <img className="ay-account-art" src={scene('shrouded')} alt="" loading="lazy" />
          <header><span><Lock size={13} aria-hidden="true" /> Shroud account</span><em>readable by your key only</em></header>
          <dl aria-label="Encrypted fields">{exposure.map(([k], i) => <div key={k}><dt>{k}</dt><dd key={cipher[i]} className="ay-cipher">{cipher[i]}</dd></div>)}</dl>
        </div>
      </div>
      <div className="ay-notes ay-reveal">
        <p><b>Stays public —</b> your wallet, deposit and withdrawal amounts, and that you sent an order.</p>
        <p><b>Never public —</b> the market, side, size, price, stops or PnL.</p>
        <p><b>Trust —</b> privacy holds as long as one Arcium MPC node is honest. Devnet, test funds only.</p>
      </div>
    </section>
  )
}

function Steps({ art }: { art: (n: string) => string }) {
  const [active, setActive] = useState(0)
  const paused = useRef(false)
  useEffect(() => {
    if (reduced()) return
    const t = window.setInterval(() => { if (!paused.current && !document.hidden) setActive((a) => (a + 1) % steps.length) }, 5200)
    return () => window.clearInterval(t)
  }, [])
  return (
    <section id="how-it-works" className="ay-section" aria-labelledby="how-title">
      <div className="ay-intro ay-reveal">
        <h2 id="how-title">From order to fill,<br />without ever decrypting.</h2>
        <p>An order lands in about two and a half seconds. MPC computes for a few more, and a verified callback writes the new encrypted state.</p>
      </div>
      <div className="ay-steps ay-reveal" role="group" aria-label="How a hidden trade works"
        onMouseEnter={() => { paused.current = true }} onMouseLeave={() => { paused.current = false }}
        onFocus={() => { paused.current = true }} onBlur={() => { paused.current = false }}>
        {steps.map((s, i) => (
          <button key={s.tag} type="button" aria-expanded={active === i} className="ay-step" data-active={active === i}
            onClick={() => setActive(i)} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}>
            <img src={art(s.img)} alt="" loading="lazy" />
            <span className="ay-step-tag"><span>{s.n}</span>{s.tag}</span>
            <span className="ay-step-card"><b>{s.title}</b><span>{s.text}</span></span>
            {active === i && <span className="ay-step-progress" aria-hidden="true" />}
          </button>
        ))}
      </div>
    </section>
  )
}

function Demo({ kind }: { kind: (typeof features)[number]['demo'] }) {
  const cipher = useCipher(2, 2400)
  if (kind === 'cipher') return (
    <div className="ay-demo"><div className="ay-row"><span>Position</span><code key={cipher[0]} className="ay-cipher">{cipher[0]}</code></div><div className="ay-row"><span>PnL</span><code key={cipher[1]} className="ay-cipher">{cipher[1]}</code></div><div className="ay-row ay-mine"><span>Your view</span><b>Long 2.0 SOL · +$3.12</b></div></div>
  )
  if (kind === 'stop') return (
    <div className="ay-demo ay-chart" aria-hidden="true">
      <svg viewBox="0 0 240 90" preserveAspectRatio="none"><path pathLength={1} d="M0 60 L20 52 L40 58 L60 40 L80 46 L100 30 L120 38 L140 24 L160 34 L180 20 L200 28 L240 14" /><line x1="0" x2="240" y1="74" y2="74" /></svg>
      <span className="ay-stop-label"><Lock size={11} /> Stop · only you</span>
    </div>
  )
  if (kind === 'session') return (
    <div className="ay-demo"><div className="ay-row"><span>One-click trading</span><span className="ay-switch" data-on="true" /></div><div className="ay-row"><span>Trade</span><b className="ay-ok">allowed</b></div><div className="ay-row"><span>Withdraw</span><b className="ay-no">never</b></div></div>
  )
  return (
    <div className="ay-demo ay-chips">{MARKETS.slice(0, 8).map((m, i) => <span key={m.symbol} style={{ animationDelay: `${i * 0.35}s` }}>{m.ticker}</span>)}<span className="ay-chip-index"><Lock size={11} aria-hidden="true" /> index <span key={cipher[0]} className="ay-cipher">{cipher[0].slice(0, 6)}…</span></span></div>
  )
}

function Features() {
  return (
    <section id="private-stops" className="ay-section" aria-labelledby="features-title">
      <div className="ay-intro ay-reveal">
        <h2 id="features-title">Everything a trader runs on,<br />sealed.</h2>
      </div>
      <div className="ay-features">
        {features.map((f, i) => (
          <article key={f.demo} className="ay-feature ay-reveal" style={{ transitionDelay: `${i * 80}ms` }}>
            <Demo kind={f.demo} />
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Trader() {
  const scene = useScene()
  return (
    <section className="ay-trader ay-reveal" aria-labelledby="trader-title">
      <img src={scene('trader')} alt="" loading="lazy" />
      <Mist className="ay-mist-soft" />
      <div className="ay-trader-copy">
        <h2 id="trader-title">Trade where nobody<br />is watching.</h2>
        <p>The keeper checks every account the same way, so a check reveals nothing. Your stops can't be hunted, your size can't be copied, your liquidation price can't be targeted.</p>
        <a className="ay-pill ay-pill-light" href="#hidden">Open the terminal <ArrowRight size={15} aria-hidden="true" /></a>
      </div>
    </section>
  )
}

function Markets({ quotes }: { quotes: Map<string, Quote> }) {
  return (
    <section id="markets" className="ay-section" aria-labelledby="markets-title">
      <div className="ay-intro ay-reveal">
        <h2 id="markets-title">Markets trading right now</h2>
        <p>Marks from Phoenix perps. Pick one and every order you send stays sealed.</p>
      </div>
      <div className="ay-markets">
        {MARKETS.map((m, i) => {
          const q = quotes.get(m.symbol)
          const ch = q?.change
          return (
            <a key={m.symbol} className="ay-market ay-reveal" style={{ transitionDelay: `${i * 50}ms` }} href={`/?market=${encodeURIComponent(m.ticker)}#trade`} aria-label={`Trade ${m.label}`}>
              <span className="ay-market-name"><AssetIcon ticker={m.ticker} size={34} /><b>{m.ticker}</b><span>{m.name}</span></span>
              <span className="ay-market-mark" key={q?.mark}>{q ? fmtPrice(q.mark, m) : '—'}</span>
              <span className="ay-market-change" data-tone={ch == null ? 'flat' : ch > 0 ? 'up' : ch < 0 ? 'down' : 'flat'}>
                {ch == null ? '—' : `${ch < 0 ? '−' : ch > 0 ? '+' : ''}${(Math.abs(ch) * 100).toFixed(2)}%`}
              </span>
            </a>
          )
        })}
      </div>
    </section>
  )
}

const ROADMAP = [
  { status: 'Live', tone: 'live', title: 'Phoenix marks', text: 'Every devnet market is priced from Phoenix perps marks, posted on-chain by Shroud\u2019s relayer.' },
  { status: 'Program built', tone: 'built', title: 'Private stops on Phoenix positions', text: 'Your position stays on Phoenix. Shroud keeps the stop encrypted and closes with a reduce-only order. Close path tested against Phoenix\u2019s mainnet programs.' },
  { status: 'Next', tone: 'next', title: 'Mainnet launch', text: 'Client arming flow, keeper, Arcium mainnet run, a Squads multisig with a timelock, and an audit.' },
  { status: 'Design', tone: 'design', title: 'Hidden mode, hedged on Phoenix', text: 'Positions stay encrypted against the vault. Each batch, MPC reveals only the vault\u2019s net exposure, and the vault hedges it on Phoenix.' },
] as const

function Roadmap() {
  return (
    <section id="phoenix" className="ay-section" aria-labelledby="phoenix-title">
      <div className="ay-intro ay-reveal">
        <h2 id="phoenix-title">Next: settle on Phoenix</h2>
        <p>Private stops for Phoenix positions first. Then hidden mode, hedged on Phoenix.</p>
      </div>
      <ol className="ay-roadmap">
        {ROADMAP.map((r, i) => (
          <li key={r.title} className="ay-stage ay-reveal" style={{ transitionDelay: `${i * 60}ms` }}>
            <span className="ay-stage-status" data-tone={r.tone}>{r.status}</span>
            <h3>{r.title}</h3>
            <p>{r.text}</p>
          </li>
        ))}
      </ol>
      <p className="ay-roadmap-more ay-reveal">
        <a href="https://github.com/argenestel/ghostline/blob/main/docs/PHOENIX.md">Read the plan and its open problems <ArrowUpRight size={14} aria-hidden="true" /></a>
      </p>
    </section>
  )
}

export default function Landing() {
  const art = useArt()
  const { rows, error } = useMarketList(true)
  const quotes = new Map<string, Quote>()
  for (const row of (error ? null : rows) ?? []) {
    if (!row?.listed || typeof row.mark !== 'number' || row.mark <= 0 || !Number.isFinite(row.mark)) continue
    const change = row.change24h
    quotes.set(row.symbol, { mark: row.mark, change: change != null && Number.isFinite(change) ? change : null })
  }
  useReveal()

  useLayoutEffect(() => {
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, [])

  return (
    <div className="airy-landing">
      <a className="ay-skip" href="#landing-main">Skip to content</a>
      <Header />
      <main id="landing-main" tabIndex={-1}>
        <Hero art={art} />
        <Exposure />
        <Steps art={art} />
        <Features />
        <Trader />
        <Markets quotes={quotes} />
        <Roadmap />
        <section className="ay-final ay-reveal" aria-labelledby="final-title">
          <img src={art('final-wide')} alt="" loading="lazy" />
          <Mist className="ay-mist-soft" />
          <div className="ay-final-copy">
            <h2 id="final-title">Open your first hidden position</h2>
            <p>Connect a devnet wallet for starter SOL, claim test dUSDC, and trade. Test funds only.</p>
            <a className="ay-pill ay-pill-solid" href="#hidden"><KeyRound size={15} aria-hidden="true" />Get test funds and trade <ArrowRight size={15} aria-hidden="true" /></a>
          </div>
        </section>
      </main>
      <footer className="ay-footer">
        <a className="ay-brand" href="/" aria-label="Shroud home"><Logo label={null} size={20} /></a>
        <nav aria-label="Footer navigation">
          <a href="#trade">Trade</a><a href="#leaderboard">Leaderboard</a><a href="#proofs">Proofs</a>
          <a href="https://github.com/argenestel/ghostline">GitHub <ArrowUpRight size={12} aria-hidden="true" /></a>
        </nav>
        {isDevnet && <details className="ay-analytics"><summary>{ANALYTICS_NOTICE}</summary><p>{ANALYTICS_DETAIL}</p></details>}
      </footer>
    </div>
  )
}
