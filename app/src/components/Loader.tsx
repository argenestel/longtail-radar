import { STOP_RULE, VEIL } from './logoMark'

/** The full-screen loader. Same markup as the one in index.html (styles live there too), so the hand-off is seamless. */
export function Loader() {
  return (
    <div className="shroud-loader" role="status" aria-label="Loading Shroud">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path className="ld-rule" fill="currentColor" d={STOP_RULE} />
        <path className="ld-veil" fill="currentColor" d={VEIL} />
      </svg>
    </div>
  )
}
