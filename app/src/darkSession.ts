import { Keypair, type PublicKey } from '@solana/web3.js'
import IDL from './idl/shroud_dark.json'

/**
 * One-click hidden orders: a key kept in this browser that the wallet authorizes, through an on-chain session, to send
 * hidden orders (trades, stop / take-profit changes, closes) on the wallet's hidden accounts. It cannot open accounts,
 * deposit, withdraw or claim, and it cannot read positions (that needs the viewing key).
 */
export const DARK_SESSION_TTL_SLOTS = 216_000 // about 24 h at 400 ms slots
/** SOL one encrypted hidden order costs, at most (Arcium computation and fees; measured 0.0013–0.003 on devnet). */
export const DARK_ORDER_SOL = 0.003
/** A hidden account's rent (it stores only ciphertext). */
export const DARK_ACCOUNT_RENT_SOL = 0.0023
/** The wallet's dUSDC token account's rent, paid once if the wallet has none. */
export const DARK_TOKEN_ACCOUNT_SOL = 0.0008
/** SOL the wallet needs to open a hidden account and use it: its rent, the dUSDC token account and a first order. */
export const DARK_OPEN_SOL_MIN = 0.008
/** SOL moved to the key per top-up, for Arcium fees. */
export const DARK_SESSION_TOP_UP_SOL = 0.03
/** Below this the key cannot pay for another order. */
export const DARK_SESSION_MIN_SOL = 0.004
/** Orders one top-up pays for at the most an order costs: the key sends while it holds DARK_SESSION_MIN_SOL. */
export const DARK_SESSION_ORDERS = Math.floor((DARK_SESSION_TOP_UP_SOL - DARK_SESSION_MIN_SOL) / DARK_ORDER_SOL + 1e-9) + 1
/** Below this the ticket offers a top-up. */
export const DARK_SESSION_LOW_SOL = 0.01
/** Orders one session may send (the program allows up to 1,000). */
export const DARK_SESSION_ORDER_BUDGET = 200

/** Errors that mean the session cannot send this order, so the wallet should. */
export const DARK_SESSION_FALLBACK = /SessionExpired|SessionUnderfunded|SessionRateLimited|SessionBudgetExhausted|StaleSessionNonce|Unauthorized|AccountNotInitialized|insufficient (funds|lamports)|InsufficientFundsForRent|Attempt to debit an account but found no record of a prior credit/i

const storageKey = (owner: PublicKey) => `shroud.dark-session.v1.${owner.toBase58()}`

export function loadDarkSessionKey(owner: PublicKey): Keypair | null {
  try {
    const raw = localStorage.getItem(storageKey(owner))
    return raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : null
  } catch { return null }
}

export function saveDarkSessionKey(owner: PublicKey, key: Keypair) {
  localStorage.setItem(storageKey(owner), JSON.stringify(Array.from(key.secretKey)))
}

export function forgetDarkSessionKey(owner: PublicKey) {
  try { localStorage.removeItem(storageKey(owner)) } catch { /* storage unavailable */ }
}

const ERROR_NAMES = new Map(IDL.errors.map((e) => [e.code, e.name]))

/**
 * Everything an error says, for matching DARK_SESSION_FALLBACK: an AnchorError's code and message, a ProgramError's
 * number (mapped to its name: one that failed on-chain after simulation carries only `code` and `msg`), and the RPC
 * message and logs.
 */
export function errorDetail(error: unknown) {
  const detail = error as {
    code?: number; msg?: string; message?: string; logs?: string[]; transactionLogs?: string[]
    error?: { errorCode?: { code?: string }; errorMessage?: string }
  } | null
  return [
    detail?.error?.errorCode?.code, detail?.error?.errorMessage,
    typeof detail?.code === 'number' ? ERROR_NAMES.get(detail.code) : undefined, detail?.msg,
    detail?.message || String(error), ...(detail?.logs ?? []), ...(detail?.transactionLogs ?? []),
  ].filter(Boolean).join(' ')
}
