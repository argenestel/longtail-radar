import { Keypair, PublicKey } from '@solana/web3.js'

/**
 * One-click trading (devnet): a browser-held key that the wallet authorizes, through an on-chain session, to place
 * market orders for one trader account. It cannot withdraw, deposit, delegate or touch private stops.
 */
export const SESSION_TTL_SLOTS = 216_000 // about 24 h at 400 ms slots
export const SESSION_TOP_UP_SOL = 0.01
/** Below this the key cannot pay many more fees, so the ticket offers a top-up. */
export const SESSION_LOW_SOL = 0.002
export const SLOT_MS = 400

const storageKey = (wallet: PublicKey, symbol: string) => `shroud.session.v1.${wallet.toBase58()}.${symbol}`

export function loadSessionKey(wallet: PublicKey, symbol: string): Keypair | null {
  try {
    const raw = localStorage.getItem(storageKey(wallet, symbol))
    return raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : null
  } catch { return null }
}

export function saveSessionKey(wallet: PublicKey, symbol: string, key: Keypair) {
  localStorage.setItem(storageKey(wallet, symbol), JSON.stringify(Array.from(key.secretKey)))
}

export function forgetSessionKey(wallet: PublicKey, symbol: string) {
  try { localStorage.removeItem(storageKey(wallet, symbol)) } catch { /* storage unavailable */ }
}

/** Program errors that mean the session cannot place this order, so the wallet should. */
export const SESSION_FALLBACK = /SessionExpired|SessionStopActive|SessionRateLimited|SessionOrderTooLarge|SessionBudgetExhausted|AccountNotInitialized|Unauthorized|insufficient (funds|lamports)|InsufficientFundsForRent|Attempt to debit an account but found no record of a prior credit/i

export function hoursLeft(expiresSlot: number, slot: number) {
  return Math.max(0, (expiresSlot - slot) * SLOT_MS / 3_600_000)
}
