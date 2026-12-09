import { useCallback, useEffect, useMemo, useState } from 'react'
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, type PublicKey, type TransactionInstruction } from '@solana/web3.js'
import type { AnchorProvider } from '@anchor-lang/core'
import { isDevnet } from '../config'
import { notifications } from '../notifications'
import { connection, makeKeeperProvider } from '../wallet'
import type { SessionState, TraderState, Venue } from '../venue'
import { forgetSessionKey, hoursLeft, loadSessionKey, saveSessionKey, SESSION_FALLBACK, SESSION_LOW_SOL, SESSION_TOP_UP_SOL, SESSION_TTL_SLOTS } from '../oneClick'

type Run = (label: string, action: () => Promise<string>) => Promise<unknown>
type OrderArgs = { side: 0 | 1; lots: number; mark: number; reduceOnly: boolean; slip: number }

const POLL_MS = 15_000
const FEE_LAMPORTS = 10_000

/**
 * One-click trading for the selected market. Orders go through the session key when the session is current, the key
 * can pay the fee, and no private-stop delegate holds the position; otherwise through the wallet. A session failure
 * falls back to the wallet once, with a notice.
 */
export function useOneClick({ owner, venue, provider, symbol, slot, me, live, run, send }: {
  owner: PublicKey | null; venue: Venue; provider: AnchorProvider; symbol: string; slot: number
  me: TraderState | null; live: boolean; run: Run; send: (instructions: TransactionInstruction[]) => Promise<string>
}) {
  const [key, setKey] = useState<Keypair | null>(null)
  const [session, setSession] = useState<SessionState | null>(null)
  const [lamports, setLamports] = useState(0)
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    setKey(isDevnet && owner ? loadSessionKey(owner, symbol) : null)
    setSession(null); setLamports(0)
  }, [owner, symbol])

  useEffect(() => {
    if (!isDevnet || !owner) return
    let disposed = false
    const poll = async () => {
      if (document.hidden) return
      try {
        const [state, balance] = await Promise.all([venue.fetchSession(), key ? connection.getBalance(key.publicKey, 'confirmed') : Promise.resolve(0)])
        if (!disposed) { setSession(state); setLamports(balance) }
      } catch { /* Next poll. */ }
    }
    void poll()
    const timer = window.setInterval(poll, POLL_MS)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [owner, venue, key, tick])

  const active = !!key && !!session && session.key.equals(key.publicKey) && slot > 0 && slot < session.expiresSlot
  const delegated = !!me && !me.positionAuthority.equals(me.authority)
  const low = active && lamports < SESSION_LOW_SOL * LAMPORTS_PER_SOL
  const usable = active && !delegated && lamports >= FEE_LAMPORTS
  const sessionProvider = useMemo(() => key ? makeKeeperProvider(key) : null, [key])

  /** Send a market order, with the session key when possible. `extra` instructions force the wallet path. */
  const sendOrder = useCallback(async ({ side, lots, mark, reduceOnly, slip }: OrderArgs, extra: TransactionInstruction[] = []) => {
    if (usable && key && sessionProvider && !extra.length) {
      try {
        return await sessionProvider.sendAndConfirm(new Transaction().add(await venue.sessionOrderIx(key.publicKey, side, lots, mark, reduceOnly, slip)))
      } catch (error) {
        const detail = error as { message?: string; logs?: string[]; transactionLogs?: string[] }
        const text = [detail?.message ?? String(error), ...(detail?.logs ?? detail?.transactionLogs ?? [])].join(' ')
        if (!SESSION_FALLBACK.test(text)) throw error
        notifications.show({ title: 'One-click unavailable for this order', message: 'Confirm it in your wallet instead.' })
        refresh()
      }
    }
    // A finished private stop leaves its delegate installed, which blocks the session. Hand control back while here:
    // when no stop is live, or when `extra` (a stop cancel) ends the live one in this same transaction.
    const revoke = active && delegated && owner && (!live || extra.length > 0) ? [await venue.delegateIx(owner)] : []
    return send([...extra, ...revoke, await venue.orderIx(side, lots, mark, reduceOnly, slip)])
  }, [usable, key, sessionProvider, venue, active, delegated, live, owner, send, refresh])

  const enable = useCallback(() => run('One-click trading on for 24 h', async () => {
    if (!owner || !me) throw new Error('Open this market’s account first.')
    if (live) throw new Error('Clear the private stop first. One-click trading cannot run while a stop holds the position.')
    const next = key ?? Keypair.generate()
    const balance = await connection.getBalance(next.publicKey, 'confirmed')
    const topUp = balance >= SESSION_LOW_SOL * LAMPORTS_PER_SOL * 2 ? 0 : SESSION_TOP_UP_SOL * LAMPORTS_PER_SOL
    const instructions: TransactionInstruction[] = []
    if (!me.positionAuthority.equals(owner)) instructions.push(await venue.delegateIx(owner))
    instructions.push(await venue.openSessionIx(next.publicKey, SESSION_TTL_SLOTS, topUp))
    // Saved before sending, so a confirmed session never loses its key.
    saveSessionKey(owner, symbol, next)
    setKey(next)
    const signature = await provider.sendAndConfirm(new Transaction().add(...instructions), [next])
    refresh()
    return signature
  }), [owner, me, live, key, venue, symbol, provider, run, refresh])

  const disable = useCallback(() => run('One-click trading off', async () => {
    if (!owner) throw new Error('Connect a wallet.')
    const instructions: TransactionInstruction[] = []
    if (session) instructions.push(await venue.closeSessionIx())
    const balance = key ? await connection.getBalance(key.publicKey, 'confirmed') : 0
    // Return the key's remaining fee SOL to the wallet; the wallet pays this transaction's fee.
    if (key && balance > 0) instructions.push(SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: owner, lamports: balance }))
    const signature = instructions.length ? await provider.sendAndConfirm(new Transaction().add(...instructions), key && balance > 0 ? [key] : []) : ''
    forgetSessionKey(owner, symbol)
    setKey(null); setSession(null); setLamports(0)
    return signature
  }), [owner, session, key, venue, provider, symbol, run])

  const topUp = useCallback(() => run(`Added ${SESSION_TOP_UP_SOL} SOL for one-click fees`, async () => {
    if (!owner || !key) throw new Error('Turn on one-click trading first.')
    const signature = await send([SystemProgram.transfer({ fromPubkey: owner, toPubkey: key.publicKey, lamports: SESSION_TOP_UP_SOL * LAMPORTS_PER_SOL })])
    refresh()
    return signature
  }), [owner, key, send, run, refresh])

  return {
    available: isDevnet && !!owner,
    marketAddress: venue.market,
    active, usable, low, delegated,
    hoursLeft: active && session ? hoursLeft(session.expiresSlot, slot) : 0,
    feeSol: lamports / LAMPORTS_PER_SOL,
    sendOrder, enable, disable, topUp,
  }
}

export type OneClick = ReturnType<typeof useOneClick>
