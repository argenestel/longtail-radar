import { useId, type ReactNode } from 'react'

/** Round asset icons for the markets, drawn here (no remote images). Unknown tickers fall back to a lettered disc. */
const ICONS: Record<string, (id: string) => ReactNode> = {
  BTC: () => <>
    <circle cx="16" cy="16" r="16" fill="#f7931a" />
    <g transform="rotate(14 16 16)" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinejoin="round" strokeLinecap="round">
      <path d="M11.5 8.6V23.4M11.5 8.6H17.2a3.4 3.4 0 0 1 0 6.8H11.5M11.5 15.4H18a4 4 0 0 1 0 8H11.5" />
      <path d="M13.6 6.4V8.6M16.4 6.4V8.6M13.6 23.4V25.6M16.4 23.4V25.6" />
    </g>
  </>,
  ETH: () => <>
    <circle cx="16" cy="16" r="16" fill="#627eea" />
    <path fill="#fff" fillOpacity=".6" d="M16 4.8 9 16.3l7 4.1Z" />
    <path fill="#fff" d="M16 4.8v15.6l7-4.1Z" />
    <path fill="#fff" fillOpacity=".6" d="M9 17.7 16 27.2v-5.5Z" />
    <path fill="#fff" d="M16 21.7v5.5l7-9.5Z" />
  </>,
  SOL: (id) => <>
    <defs><linearGradient id={id} x1="8" y1="24" x2="24" y2="8" gradientUnits="userSpaceOnUse"><stop stopColor="#9945ff" /><stop offset="1" stopColor="#14f195" /></linearGradient></defs>
    <circle cx="16" cy="16" r="16" fill="#101014" />
    <g fill={`url(#${id})`}>
      <path d="M11 9h13.5l-2.6 3H8.4Z" />
      <path d="M8.4 14.5h13.5l2.6 3H11Z" />
      <path d="M11 20h13.5l-2.6 3H8.4Z" />
    </g>
  </>,
  NVDA: () => <>
    <circle cx="16" cy="16" r="16" fill="#76b900" />
    <text x="16" y="20.6" textAnchor="middle" fill="#fff" fontSize="12.5" fontWeight="800" fontFamily="inherit" letterSpacing="-.4">NV</text>
  </>,
  TSLA: () => <>
    <circle cx="16" cy="16" r="16" fill="#cc1f2f" />
    <path fill="#fff" d="M8.2 9.6c4.9-1.9 10.7-1.9 15.6 0l-.5 1.6c-1.6-.5-3.1-.8-4.6-.9L16 25l-2.7-14.7c-1.5.1-3 .4-4.6.9Z" />
  </>,
  SPY: () => <>
    <circle cx="16" cy="16" r="16" fill="#1d3f7a" />
    <path fill="#fff" fillOpacity=".55" d="M8.5 18.5h3v5h-3Z" />
    <path fill="#fff" fillOpacity=".8" d="M14.5 14h3v9.5h-3Z" />
    <path fill="#fff" d="M20.5 9h3v14.5h-3Z" />
  </>,
  GOLD: (id) => <>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ffe48a" /><stop offset="1" stopColor="#d9a520" /></linearGradient></defs>
    <circle cx="16" cy="16" r="16" fill="#3a2f12" />
    <g fill={`url(#${id})`} stroke="#8a6410" strokeWidth=".6" strokeLinejoin="round">
      <path d="M8.6 23.4 10.2 18h5.6l1.6 5.4Z" />
      <path d="M14.6 23.4 16.2 18h5.6l1.6 5.4Z" />
      <path d="M11.6 17.4 13.2 12h5.6l1.6 5.4Z" />
    </g>
  </>,
  EURUSD: () => <>
    <circle cx="12" cy="16" r="10.5" fill="#1d3f9e" />
    <circle cx="20" cy="16" r="10.5" fill="#24814f" strokeWidth="1.6" style={{ stroke: 'var(--asset-icon-gap, #16171a)' }} />
    <text x="9.6" y="20.2" textAnchor="middle" fill="#ffcc00" fontSize="11.5" fontWeight="800" fontFamily="inherit">€</text>
    <text x="21.4" y="20.2" textAnchor="middle" fill="#fff" fontSize="11.5" fontWeight="800" fontFamily="inherit">$</text>
  </>,
}

export function AssetIcon({ ticker, size = 20, className }: { ticker: string; size?: number; className?: string }) {
  const id = useId().replace(/:/g, '')
  const draw = ICONS[ticker.toUpperCase()]
  return (
    <svg className={['asset-icon', className].filter(Boolean).join(' ')} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      {draw ? draw(`ai${id}`) : <>
        <circle cx="16" cy="16" r="16" style={{ fill: 'var(--raised, #1f2024)' }} />
        <text x="16" y="20.5" textAnchor="middle" fill="currentColor" fontSize="12" fontWeight="700" fontFamily="inherit">{ticker.slice(0, 2)}</text>
      </>}
    </svg>
  )
}
