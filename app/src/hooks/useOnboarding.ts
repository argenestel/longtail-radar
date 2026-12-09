import { useCallback, useEffect, useRef, useState } from 'react'
import { PACKET_DATA_SIZE, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { API_BASE, isDevnet, solFeeReason } from '../config'
import { notifications, transactionLink } from '../notifications'
import { withdrawableCents } from '../orderMath'
import { FAUCET_AMOUNT } from '../venue'
import { trackWalletStep } from '../analytics'
import { market as currentMarket } from '../markets'
import { DARK_OPEN_SOL_MIN } from '../darkSession'
import type { MarketAccount, ShroudEngine } from './useShroudEngine'

export const DEVNET_FAUCET = 'https://faucet.solana.com'
// Below this the wallet still needs SOL: it covers register + faucet + deposit on a standard market, and equally opening
// a hidden account (its rent, the dUSDC token account, a first encrypted order), so neither path stalls between gates.
const MANUAL_SOL_MIN = DARK_OPEN_SOL_MIN
const REFUSALS: Record<string, string> = {
  already_claimed: 'This wallet already received its one-time starter SOL.',
  rate_limited: 'This internet connection has used its three grants for today.',
  daily_cap: 'Today’s starter SOL grants have run out. The limit resets at midnight UTC.',
  funder_low: 'The starter SOL fund is low right now.',
  grant_pending: 'The transfer is still being checked. Wait a few seconds, then check again.',
  grant_unverified: 'An earlier starter transfer could not be verified. Check your wallet activity before using the devnet faucet.',
  starter_busy: 'The starter SOL service is busy. Try again in a few seconds.',
  unavailable: 'The starter SOL service is unavailable right now.',
}

type Reply = { eligible?: boolean; reason?: string; signature?: string; amountSol?: number }
type Starter = { wallet: string; phase: 'loading' | 'ready' | 'error'; reason?: string; amount?: number }
type Setup = { wallet: string; phase: 'preparing' | 'both' | 'register' | 'deposit' | 'error' | 'done'; step?: 2 | 3; error?: string }
const inflight = new Map<string, Promise<Reply>>()
const confirmedStarter = ({ signature, reason }: Reply) => !!signature && (!reason || reason === 'already_claimed')

function requestStarter(wallet: string, symbol: string) {
  const ongoing = inflight.get(wallet)
  if (ongoing) return ongoing
  const request = async (path: string, init?: RequestInit): Promise<Reply> => {
    const response = await fetch(`${API_BASE}${path}`, { ...init, cache: 'no-store', signal: AbortSignal.timeout(25_000) })
    const data = await response.json() as Reply
    if (typeof data.eligible !== 'boolean') return { reason: 'unavailable' }
    return data
  }
  const promise: Promise<Reply> = request(`/starter/status?wallet=${encodeURIComponent(wallet)}`).then((status) => {
    if (!status.eligible && status.reason !== 'grant_pending') return status
    const id = notifications.show({ title: 'Starter SOL pending', message: 'No wallet signature needed.', autoClose: false, allowClose: false })
    return request('/starter', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet }) })
      .catch(() => ({ reason: 'unavailable' }) as Reply)
      .then((reply) => {
        if (reply.signature && confirmedStarter(reply)) {
          trackWalletStep('starter', symbol, wallet)
          notifications.update({ id, title: 'Starter SOL confirmed', message: transactionLink(reply.signature), color: 'long', autoClose: 6000, allowClose: true })
        } else if (reply.reason === 'already_funded') {
          notifications.update({ id, title: 'Starter SOL ready', message: 'Your wallet already has SOL.', color: 'long', autoClose: 6000, allowClose: true })
        } else {
          notifications.update({ id, title: reply.reason === 'grant_pending' ? 'Confirmation pending' : 'Starter SOL unavailable', message: REFUSALS[reply.reason ?? ''] ?? REFUSALS.unavailable, autoClose: 7000, allowClose: true, color: reply.reason === 'grant_pending' ? undefined : 'short' })
        }
        return reply
      })
  }).catch(() => ({ reason: 'unavailable' })).finally(() => inflight.delete(wallet))
  inflight.set(wallet, promise)
  return promise
}

/** One wallet signature; serialize for the real legacy packet size, including that signature. */
export function setupFits(owner: PublicKey, ixs: TransactionInstruction[]) {
  try {
    const tx = new Transaction({ feePayer: owner, recentBlockhash: PublicKey.default.toBase58() }).add(...ixs)
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length <= PACKET_DATA_SIZE
  } catch { return false }
}

export function useOnboarding(engine: ShroudEngine) {
  const { owner, balance, me, venue, busy, run, send } = engine
  const wallet = owner?.toBase58() ?? ''
  const [starter, setStarter] = useState<Starter>()
  const [setup, setSetup] = useState<Setup>()
  const [localRegistered, setLocalRegistered] = useState('')
  const [setupWallet, setSetupWallet] = useState('')
  const [move, setMove] = useState<{ wallet: string; phase: 'moving' | 'retry' }>()
  const activeSetup = useRef(false)
  const currentWallet = useRef(wallet)
  useEffect(() => { currentWallet.current = wallet }, [wallet])
  const progress = setup?.wallet === wallet ? setup : undefined
  const awaitingCollateral = progress?.phase === 'done'
  useEffect(() => {
    if (!awaitingCollateral || !me || me.collateral <= 0) return
    const timer = window.setTimeout(() => setSetup((value) => value === progress ? undefined : value), 0)
    return () => window.clearTimeout(timer)
  }, [awaitingCollateral, me, progress])
  const funded = engine.marketAccounts.some((row) => row.walletTokens > 0 || (row.trader?.collateral ?? 0) > 0)
  const knownTrader = engine.marketAccounts.some((row) => row.trader && (row !== engine.here || row.trader.trades > 0))
  const needsAccount = !!wallet && balance !== null && !!engine.here && !me && !awaitingCollateral
  const moving = move?.wallet === wallet && move.phase === 'moving'
  const moveRetry = move?.wallet === wallet && move.phase === 'retry' && !me?.collateral
  const openMarket = moving || moveRetry || (needsAccount && (funded || knownTrader))
  const needed = !openMarket && isDevnet && !funded && !knownTrader && !!wallet && !!engine.here && balance !== null && !awaitingCollateral
  // Only markets that share this market's collateral mint can fund it directly.
  const moveOptions = engine.marketAccounts.filter((row) => row !== engine.here && (row.trader?.collateral ?? 0) > 0
    && !(row.market && engine.market && !row.market.mint.equals(engine.market.mint)))
  const moveReason = (row: MarketAccount) => !row.market || !engine.market ? 'Wait for the markets to load.'
    : !row.market.mint.equals(engine.market.mint) ? `These markets use different ${isDevnet ? 'dUSDC' : 'collateral'} mints; funds cannot be moved between them.`
    : row.trader?.baseLots && row.stale ? 'Wait for a current mark in the source market.' : ''
  const moveCollateral = async (source: MarketAccount, usdc: number) => {
    const destination = engine.market
    const sourceMarket = source.market
    if (!owner || !source.trader || !sourceMarket || !destination || solFeeReason(balance) || moveReason(source) || busy || activeSetup.current) return
    const max = withdrawableCents(source.trader, sourceMarket.mark)
    if (max === null || usdc <= 0 || usdc > max / 100) return
    const label = `Move ${usdc.toLocaleString()} from ${source.instrument.label}`
    activeSetup.current = true
    setMove({ wallet, phase: 'moving' })
    let registrationConfirmed = moveRetry
    let moved = false
    try {
      const result = await run(label, async () => {
        const withdraw = [source.venue.createAtaIx(sourceMarket), await source.venue.withdrawIx(usdc, sourceMarket)]
        const deposit = await venue.depositIx(usdc, destination)
        const transfer = [...withdraw, deposit]
        const register = me || registrationConfirmed ? null : await venue.registerIx()
        const full = register ? [...withdraw, register, deposit] : transfer
        if (setupFits(owner, full)) return send(full)
        if (!register || !setupFits(owner, transfer)) throw new Error('The collateral transfer is too large to send atomically.')
        // Keep the same pending transaction notification until the transfer itself confirms.
        await send([register])
        registrationConfirmed = true
        if (currentWallet.current !== wallet) throw new Error('Wallet changed before the collateral transfer.')
        return send(transfer)
      })
      moved = !!result?.signature
      return result
    } finally {
      activeSetup.current = false
      setMove(!moved && registrationConfirmed ? { wallet, phase: 'retry' } : undefined)
    }
  }
  const solState = starter?.wallet === wallet ? starter : undefined
  const registered = !!me || (!!wallet && localRegistered === wallet)
  const solReady = solState?.phase === 'ready' || (balance !== null && balance >= MANUAL_SOL_MIN)

  const getStarter = useCallback(() => {
    if (!wallet) return
    setStarter({ wallet, phase: 'loading' })
    void requestStarter(wallet, currentMarket().symbol).then((reply) => {
      if (currentWallet.current !== wallet) return
      const funded = confirmedStarter(reply) || reply.reason === 'already_funded'
      setStarter({ wallet, phase: funded ? 'ready' : 'error', reason: reply.reason, amount: reply.amountSol })
    })
  }, [wallet])

  useEffect(() => {
    if (!needed || solState || solReady) return
    const timer = window.setTimeout(getStarter, 0)
    return () => window.clearTimeout(timer)
  }, [needed, solState, solReady, getStarter])

  const startSetup = async () => {
    if (!owner || !solReady || busy || activeSetup.current) return
    activeSetup.current = true
    let step: 2 | 3 = registered ? 3 : 2
    const update = (phase: Setup['phase'], error?: string) => setSetup({ wallet, phase, step, error })
    update('preparing')
    try {
      // Re-read chain state before opening a toast, including after an ambiguous confirmation.
      const [trader, token] = await venue.provider.connection.getMultipleAccountsInfo([venue.trader, venue.ata], 'confirmed')
      if (currentWallet.current !== wallet) return
      const state = venue.decodeTrader(venue.trader, trader?.data)
      if (state && state.collateral > 0) {
        setSetupWallet(wallet)
        update('done')
        return
      }
      const traderExists = !!trader
      step = traderExists ? 3 : 2
      // SPL Token layout begins with mint (32), owner (32), amount (u64 LE).
      const tokens = token && token.data.length >= 72 ? token.data.readBigUInt64LE(64) : 0n
      const deposit = tokens >= BigInt(FAUCET_AMOUNT) * 1_000_000n
        ? [await venue.depositIx(FAUCET_AMOUNT)] : await venue.faucetDepositIxs()
      if (currentWallet.current !== wallet) return
      let split = false
      const result = await run(traderExists ? 'Test dUSDC deposited' : 'Trading account setup', async () => {
        if (traderExists) { update('deposit'); return send(deposit) }
        const register = await venue.registerIx()
        if (setupFits(owner, [register, ...deposit])) { update('both'); return send([register, ...deposit]) }
        // Never request two signatures when the actual signed packet fits in one.
        split = true
        update('register')
        return send([register])
      })
      if (!result) { update('error', 'Another transaction is pending. Wait for it to finish, then retry.'); return }
      if ('error' in result && result.error) { update('error', result.error); return }
      if (split) {
        setLocalRegistered(wallet)
        step = 3
        if (currentWallet.current !== wallet) return
        update('deposit')
        const next = await run('Test dUSDC deposited', () => send(deposit))
        if (!next || next.error) { update('error', next?.error ?? 'Retry the collateral deposit.'); return }
      }
      setSetupWallet(wallet)
      update('done')
    } catch {
      update('error', 'Could not finish setup. Check your wallet activity, then retry.')
    } finally { activeSetup.current = false }
  }
  const airdropOwner = () => {
    if (needed && !solReady) {
      if (solState?.phase === 'error' && solState.reason !== 'grant_pending') window.open(DEVNET_FAUCET, '_blank', 'noopener')
      else if (solState?.phase !== 'loading') getStarter()
      return
    }
    window.open(DEVNET_FAUCET, '_blank', 'noopener')
  }
  return { needed, openMarket, moveOptions, moveReason, moveCollateral, moving, moveRetry, dismissMove: () => setMove(undefined), awaitingCollateral, suggestTrade: !!wallet && setupWallet === wallet && !me?.trades,
    registered, progress, solReady, solState, solMessage: REFUSALS[solState?.reason ?? ''] ?? REFUSALS.unavailable,
    getStarter, startSetup, airdropOwner }
}
