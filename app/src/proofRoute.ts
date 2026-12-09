import type { ProofState } from './ghost'

export const proofHref = (index: number) => `#proof/${index}`
export const marketProofHref = (symbol: string, index: number) => {
  const url = new URL(window.location.href)
  url.searchParams.set('market', symbol)
  url.hash = proofHref(index)
  return url.href
}
export const newerProof = (candidate: ProofState, previous?: ProofState) => !previous || candidate.executedSlot > previous.executedSlot
  || (candidate.executedSlot === previous.executedSlot && candidate.index > previous.index)
export const traderProofsHref = (trader: string) => `#proofs?trader=${encodeURIComponent(trader)}`
export const stopProofHref = (stop: string, armedSlot: number) => `#proofs?stop=${stop}&armed=${armedSlot}`

type ProofRoute = { kind: 'list'; trader: string | null } | { kind: 'index'; index: number } | { kind: 'stop'; stop: string; armed: number }

export function proofRoute(hash: string): ProofRoute | null {
  const [path, query] = hash.split('?')
  if (path === '#proofs') {
    const params = new URLSearchParams(query)
    const stop = params.get('stop')
    if (stop) return { kind: 'stop', stop, armed: Number(params.get('armed') ?? NaN) }
    return { kind: 'list', trader: params.get('trader') }
  }
  const match = /^#proof\/(\d+)$/.exec(path)
  if (!match) return null
  return { kind: 'index', index: Number(match[1]) }
}

// Stop addresses can be reused. The armed slot identifies the specific stop that closed.
export const findStopProof = (proofs: ProofState[], stop: string, armedSlot: number) =>
  proofs.find((proof) => proof.stop.toBase58() === stop && proof.armedSlot === armedSlot)
