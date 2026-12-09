import type { PublicKey } from '@solana/web3.js'
import { isDevnet } from './config'
import type { GhostStopState } from './ghost'
import { fmtPrice } from './markets'

export const short = (key: PublicKey | string) => {
  const value = typeof key === 'string' ? key : key.toBase58()
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}
export const dollars = (value: number) => (value < 0 ? '−$' : '$') + Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (value: number) => (value < 0 ? '−' : '+') + dollars(Math.abs(value))
export const ago = (time: number) => {
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000))
  return seconds < 60 ? `${seconds}s ago` : `${Math.round(seconds / 60)}m ago`
}

function programError(error: unknown) {
  const detail = error as { error?: { errorMessage?: string }; msg?: string; message?: string; logs?: string[]; transactionLogs?: string[] }
  if (detail?.error?.errorMessage) return detail.error.errorMessage
  // A ProgramError from a transaction that failed on-chain after simulation: no logs, only the message.
  if (detail?.msg) return detail.msg
  return [...(detail?.logs ?? []), ...(detail?.transactionLogs ?? []), detail?.message ?? '']
    .map((line) => /Error Message: ([^\n]*)/.exec(line)?.[1]).find(Boolean)
}
export function errText(error: unknown): string {
  const anchorMessage = programError(error)
  if (anchorMessage) return anchorMessage
  const message = (error as { message?: string })?.message ?? String(error)
  if (/User rejected|rejected the request|declined|denied|cancel(l)?ed/i.test(message)) return 'You declined the request in your wallet.'
  if (/429/.test(message)) return `${isDevnet ? 'The devnet' : 'The'} RPC is rate limiting requests. Retry in a few seconds.`
  return message.length > 200 ? message.slice(0, 200) + '…' : message
}
export function transactionError(error: unknown): string {
  const detail = error as { name?: string; message?: string; cause?: { message?: string }; logs?: string[]; transactionLogs?: string[] }
  const plain = errText(error)
  const text = [plain, detail?.name, detail?.message, detail?.cause?.message, ...(detail?.logs ?? detail?.transactionLogs ?? [])].join(' ')
  if (/insufficient (?:funds|lamports|sol)|insufficientFundsForRent|debit an account but found no record/i.test(text)) return 'Not enough SOL for fees or account rent. Add SOL to your wallet and retry.'
  if (/slippage|price limit|outside.*price.*limit|LimitPriceExceeded|worse than.*limit/i.test(text)) return 'The price moved beyond your limit. Review the new price and submit again.'
  if (/stale.?mark|mark.*stale|mark.*too old/i.test(text)) return 'The market price is out of date. Wait for a fresh mark, then retry.'
  if (/declined the request|user rejected|user denied|rejected by user|rejected the request|cancel(l)?ed/i.test(text)) return 'You declined the request in your wallet. Retry and approve it when ready.'
  if (/faucet.?cooldown|faucet.*cooling|already claimed|faucet.*rate limit|claimed from the faucet/i.test(text)) return 'This market’s test faucet is on cooldown. It refills 12 hours after your last claim.'
  if (/block height exceeded|blockhash not found|timed out|not confirmed|transactionexpired/i.test(text)) return 'Confirmation is uncertain. Check your wallet activity before retrying.'
  if (/429|failed to fetch|network|fetch failed/i.test(text)) return 'The network is busy or unreachable. Try again in a few seconds.'
  if (/margin/i.test(text)) return 'There isn’t enough available margin. Lower the order size and retry.'
  return programError(error) ?? 'The transaction could not complete. Check your wallet and try again.'
}

export const compactUsd = (value: number) => '$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)

export function publicStopInference(stop: GhostStopState) {
  const bound = stop.armedIsLong ? stop.lowChecked : stop.highChecked
  return stop.checks && bound > 0 ? `If it is a stop-loss, the trigger is ${stop.armedIsLong ? 'below' : 'above'} ${fmtPrice(bound)}.` : 'No checked bound.'
}
