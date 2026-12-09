/** Phone layout views, kept in the URL hash under #trade so a reload or a shared link returns to the same view. */
export type MobileTab = 'chart' | 'trade' | 'positions' | 'more'
export type MorePanel = 'history' | 'trades' | 'book' | 'stop' | 'public'
const MORE_PANELS: readonly MorePanel[] = ['history', 'trades', 'book', 'stop', 'public']

export function mobileRoute(hash: string, view: string): { tab: MobileTab; panel: MorePanel | null } {
  if (view !== 'Trade') return { tab: 'more', panel: null }
  const [, sub] = hash.match(/^#trade\/([a-z]+)/) ?? []
  if (sub === 'ticket') return { tab: 'trade', panel: null }
  if (sub === 'positions') return { tab: 'positions', panel: null }
  if (sub === 'more') return { tab: 'more', panel: null }
  if (MORE_PANELS.includes(sub as MorePanel)) return { tab: 'more', panel: sub as MorePanel }
  return { tab: 'chart', panel: null }
}

export const MORE_TITLES: Record<MorePanel, string> = {
  history: 'Trade history', trades: 'Market trades', book: 'Stop book', stop: 'Private stop', public: 'Public record',
}
