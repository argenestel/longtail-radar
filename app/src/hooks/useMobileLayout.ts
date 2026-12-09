import { useSyncExternalStore } from 'react'

const mobileQuery = '(width < 820px)'
const isMobile = () => window.matchMedia(mobileQuery).matches
function subscribe(change: () => void) {
  const media = window.matchMedia(mobileQuery)
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}

export function useMobileLayout() {
  return useSyncExternalStore(subscribe, isMobile)
}
