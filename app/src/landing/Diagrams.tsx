import { useId, useState } from 'react'
import { RotateCcw } from 'lucide-react'

const before = 'M 64 82 76 76 90 80 104 68 114 71 129 56 142 60 154 55 167 70 181 74 196 65 208 68 221 77 234 75'
const after = '274 62 285 57 299 71 314 76 327 64 339 69 354 59 366 64 379 53 391 56 403 46 418 52 430 45 442 48 456 38'

function StopChart({ sealed, replay }: { sealed: boolean; replay: number }) {
  const id = useId()
  const path = `${before} ${sealed ? '246 76 253 72 263 57' : '253 128 261 51'} ${after}`
  return (
    <figure className={`sl-chart ${sealed ? 'sl-chart-sealed' : 'sl-chart-public'}`}>
      <h3>{sealed ? 'Shroud stop' : 'Visible stop'}</h3>
      <svg className="sl-chart-plot" viewBox="0 0 480 215" role="img" aria-labelledby={`${id}-title ${id}-desc`}>
        <title id={`${id}-title`}>{sealed ? 'Mark with a sealed trigger' : 'Mark with a public trigger'}</title>
        <desc id={`${id}-desc`}>{sealed ? 'The same underlying market without the targeted price spike. An opaque band stands in for the undisclosed trigger.' : 'A sharp downward wick crosses the $61.50 trigger before the mark moves back above entry.'}</desc>
        <g className="sl-chart-axis" fill="none">
          <path d="M64 33V178H456M59 42H64M59 102H64M59 162H64M64 178v5m131-5v5m131-5v5m130-5v5" />
        </g>
        <g className="sl-chart-label">
          <text x="10" y="23">Mark</text>
          <text x="53" y="47" textAnchor="end">$65</text>
          <text x="53" y="107" textAnchor="end">$62</text>
          <text x="53" y="167" textAnchor="end">$59</text>
          <text x="64" y="203" textAnchor="middle">−15m</text>
          <text x="195" y="203" textAnchor="middle">−10m</text>
          <text x="326" y="203" textAnchor="middle">−5m</text>
          <text x="456" y="203" textAnchor="middle">Now</text>
          <text x="86" y="103">Entry</text>
        </g>
        {sealed ? (
          <g className="sl-chart-band">
            <rect x="65" y="107" width="391" height="45" rx="4" />
            <text x="444" y="139" textAnchor="end">Trigger sealed</text>
          </g>
        ) : (
          <g className="sl-chart-trigger">
            <path d="M65 112H331" strokeDasharray="4 5" />
            <text x="456" y="117" textAnchor="end">Trigger $61.50</text>
          </g>
        )}
        <g key={replay} className={replay > 0 ? 'sl-chart-replaying' : undefined}>
          <clipPath id={`${id}-clip`}><rect className="sl-chart-window" width="480" height="215" /></clipPath>
          <g clipPath={`url(#${id}-clip)`}>
            <path className="sl-chart-trace" d={path} />
            <circle className="sl-chart-entry" cx="76" cy="76" r="3.5" />
            {!sealed && <circle className="sl-chart-hit" cx="247.26" cy="112" r="4.5" />}
          </g>
        </g>
      </svg>
      <figcaption>{sealed ? 'Without the targeted wick, the position stays open in this example.' : 'The wick takes out the long before the mark snaps back above entry.'}</figcaption>
    </figure>
  )
}

export function StopComparison() {
  const [replay, setReplay] = useState(0)
  return (
    <div className="sl-comparison">
      <div className="sl-comparison-meta">
        <span>Illustration · 15-minute window</span>
        <button className="sl-replay" type="button" onClick={() => setReplay((n) => n + 1)}><RotateCcw size={13} aria-hidden="true" /> Replay</button>
      </div>
      <div className="sl-chart-grid">
        <StopChart sealed={false} replay={replay} />
        <StopChart sealed replay={replay} />
      </div>
    </div>
  )
}
