import { STOP_RULE, VEIL } from './logoMark'

export function Logo({ variant = 'wordmark', size = 24, label = 'Shroud' }: {
  variant?: 'mark' | 'wordmark'
  size?: number
  label?: string | null
}) {
  return (
    <span className="shroud-logo" role={label ? 'img' : undefined} aria-label={label ?? undefined} aria-hidden={label ? undefined : true}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path fill="currentColor" opacity=".61" d={STOP_RULE} />
        <path fill="currentColor" d={VEIL} />
      </svg>
      {variant === 'wordmark' && <span>Shroud</span>}
    </span>
  )
}
