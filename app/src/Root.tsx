import { Loader } from './components/Loader'
import { lazy, Suspense, useLayoutEffect, useSyncExternalStore } from 'react'

const Landing = lazy(() => import('./landing/airy/Landing'))
const Terminal = lazy(() => import('./TerminalRoot'))
const landingAnchors = new Set(['', '#how-it-works', '#private-stops', '#markets', '#phoenix', '#transparency', '#landing-main'])

function showTerminal() {
  return new URLSearchParams(window.location.search).has('market') || !landingAnchors.has(window.location.hash)
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  window.addEventListener('popstate', onChange)
  return () => {
    window.removeEventListener('hashchange', onChange)
    window.removeEventListener('popstate', onChange)
  }
}

export default function Root() {
  const terminal = useSyncExternalStore(subscribe, showTerminal)
  useLayoutEffect(() => {
    if (terminal) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [terminal])
  return (
    <Suspense fallback={<Loader />}>
      {terminal ? <Terminal /> : <Landing />}
    </Suspense>
  )
}
