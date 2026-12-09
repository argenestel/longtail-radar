import { useSyncExternalStore } from 'react'

/** Light or dark, for the landing page and the terminal alike. Follows the system until the visitor picks one. */
export type ThemeMode = 'light' | 'dark'

const KEY = 'shroud:theme'
const query = '(prefers-color-scheme: light)'
const listeners = new Set<() => void>()

function stored(): ThemeMode | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch { return null }
}

function system(): ThemeMode {
  return window.matchMedia(query).matches ? 'light' : 'dark'
}

let current: ThemeMode = stored() ?? system()

function apply() {
  const root = document.documentElement
  root.dataset.theme = current
  root.style.colorScheme = current
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', current === 'light' ? '#f1f0eb' : '#0e0f11')
}

export function initTheme() {
  apply()
  window.matchMedia(query).addEventListener('change', () => {
    if (stored()) return
    current = system()
    apply()
    listeners.forEach((l) => l())
  })
}

export function setTheme(next: ThemeMode) {
  current = next
  try { localStorage.setItem(KEY, next) } catch { /* private mode: keep it for this visit */ }
  apply()
  listeners.forEach((l) => l())
}

export const toggleTheme = () => setTheme(current === 'light' ? 'dark' : 'light')

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useTheme(): ThemeMode {
  return useSyncExternalStore(subscribe, () => current)
}
