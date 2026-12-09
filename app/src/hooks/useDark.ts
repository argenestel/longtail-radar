import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAnchorWallet, useWallet } from '@solana/wallet-adapter-react'
import { Program, type BN } from '@anchor-lang/core'
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, type PublicKey } from '@solana/web3.js'
import { errText } from '../format'
import { notifications } from '../notifications'
import { connection, makeKeeperProvider, makeWalletProvider, readonlyProvider } from '../wallet'
import {
  DARK_SESSION_FALLBACK, DARK_SESSION_LOW_SOL, DARK_SESSION_MIN_SOL, DARK_SESSION_ORDER_BUDGET, DARK_SESSION_TOP_UP_SOL,
  DARK_SESSION_TTL_SLOTS, errorDetail, forgetDarkSessionKey, loadDarkSessionKey, saveDarkSessionKey,
} from '../darkSession'
import { SLOT_MS } from '../oneClick'
import venueIdl from '../idl/paper_perps.json'
import type { PaperPerps } from '../idl/paper_perps'
import {
  ACCOUNT_SLOTS, darkAccountAddress, darkConfig, darkSessionAddress, darkConfigured, darkProgram, darkTokenAccount, decryptView, deriveViewingKey,
  DarkClient, ownsKey, type DarkAccountState, type DarkOrder, type DarkSettings,
} from '../dark'
import { isRejection, STATUS_TEXT, type DarkView } from '../darkMath'

export type DarkSlot = {
  index: number
  address: PublicKey
  state: DarkAccountState | null
  view: DarkView | null
  /** The account was opened with a different viewing key than this browser's. */
  foreignKey: boolean
  /** The view could not be decrypted just now (Arcium client or MXE key unavailable); try again shortly. */
  unreadable: boolean
  /** A pending computation is past the program's timeout and can be cleared. */
  timedOut: boolean
}

/** A market's price as the program reads it: the on-chain mark, half-spread, and whether the mark is fresh. */
export type DarkPrice = { mark: bigint; spreadBps: bigint; open: boolean }

const KEY_PREFIX = 'shroud:dark-key:'
const keyStorage = (owner: PublicKey) => `${KEY_PREFIX}${owner.toBase58()}`
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16))

function storedKey(owner: PublicKey | null) {
  if (!owner) return null
  try {
    const raw = sessionStorage.getItem(keyStorage(owner))
    return raw && /^[0-9a-f]{64}$/.test(raw) ? fromHex(raw) : null
  } catch {
    return null
  }
}

const venue = new Program<PaperPerps>(venueIdl as PaperPerps, readonlyProvider)

/**
 * Shroud Dark state for the connected wallet: its dark accounts, decrypted views, prices, balances and actions.
 * `active` while hidden mode is on: prices load even without a wallet and polls run faster; otherwise only a
 * connected wallet's accounts are read (for the positions list), at a slower pace.
 */
export function useDark(active = true) {
  const wallet = useAnchorWallet()
  const { signMessage } = useWallet()
  const owner = wallet?.publicKey ?? null
  const ownerKey = owner?.toBase58() ?? null
  const provider = useMemo(() => (wallet ? makeWalletProvider(wallet) : readonlyProvider), [wallet])
  // The key unlocked in this tab, for the wallet it belongs to; another wallet falls back to its own stored key.
  const [unlocked, setUnlocked] = useState<{ owner: string; key: Uint8Array | null } | null>(null)
  // Memoized: the load effect depends on its identity.
  const secret = useMemo(
    () => (owner && unlocked?.owner === ownerKey ? unlocked.key : storedKey(owner)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownerKey, unlocked],
  )
  const setSecret = (key: Uint8Array | null) => { if (ownerKey) setUnlocked({ owner: ownerKey, key }) }
  const [loaded, setLoaded] = useState<{ owner: string; slots: DarkSlot[]; tokens: bigint; session: Session } | null>(null)
  const current = ownerKey && loaded?.owner === ownerKey ? loaded : null
  const slots = current?.slots ?? null
  const tokens = current?.tokens ?? null
  // One-click: the session key this browser holds for the wallet (bumped when it changes).
  const [keyVersion, setKeyVersion] = useState(0)
  const sessionKey = useMemo(
    () => (owner ? loadDarkSessionKey(owner) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownerKey, keyVersion],
  )
  const [settings, setSettings] = useState<DarkSettings | null>(null)
  const [prices, setPrices] = useState<DarkPrice[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // Computations this browser queued, per account index, with the account's update count once queued.
  const awaiting = useRef<{ owner: string | null; byIndex: Map<number, { updates: number; label: string }> }>({ owner: null, byIndex: new Map() })
  const generation = useRef(0)

  const pending = slots?.some((slot) => slot.state && slot.state.pending !== 0) ?? false
  useEffect(() => {
    if (!darkConfigured || (!active && !owner)) return
    let live = true
    if (awaiting.current.owner !== ownerKey) awaiting.current = { owner: ownerKey, byIndex: new Map() }
    // One poll at a time: on a slow or rate-limited RPC a poll can outlast the interval, and if each new poll
    // superseded the one in flight, none would ever land.
    let inFlight = false
    const load = async () => {
      if (inFlight) return
      inFlight = true
      const request = ++generation.current
      try {
        const program = darkProgram(provider)
        // The config (market list, timeouts) is read until it loads; prices are read like the program reads them.
        const config = settings ?? await program.account.darkConfig.fetch(darkConfig)
        if (!settings && live) setSettings(config)
        const markets = config.markets.slice(0, config.marketCount)
        const [slot, marketStates] = await Promise.all([
          connection.getSlot('confirmed'),
          venue.account.market.fetchMultiple(markets, 'confirmed'),
        ])
        const nextPrices = marketStates.map((m): DarkPrice => m
          ? { mark: BigInt(m.markPrice.toString()), spreadBps: BigInt(m.halfSpreadBps), open: m.markPrice.gtn(0) && slot - m.markUpdatedSlot.toNumber() <= m.maxStalenessSlots.toNumber() }
          : { mark: 0n, spreadBps: 0n, open: false })
        if (!owner) {
          if (live && request === generation.current) { setPrices(nextPrices); setError(null) }
          return
        }
        const addresses = Array.from({ length: ACCOUNT_SLOTS }, (_, index) => darkAccountAddress(owner, index))
        // One RPC call for the accounts, the wallet's dUSDC, the session and the session key (the public devnet RPC
        // rate-limits hard). A failed read keeps the last snapshot rather than showing anything as gone.
        const infos = await connection.getMultipleAccountsInfo(
          [...addresses, darkTokenAccount(owner), darkSessionAddress(owner), ...(sessionKey ? [sessionKey.publicKey] : [])],
          'confirmed')
        const decode = <T,>(name: 'darkAccount' | 'darkSession', data: Buffer | undefined): T | null =>
          data ? program.coder.accounts.decode(name, data) as T : null
        const states = infos.slice(0, ACCOUNT_SLOTS).map((info) => decode<DarkAccountState>('darkAccount', info?.data))
        const tokenInfo = infos[ACCOUNT_SLOTS]
        // An SPL token account's amount: a u64 after the mint and owner.
        const balance = tokenInfo && tokenInfo.data.length >= 72 ? tokenInfo.data.readBigUInt64LE(64) : 0n
        const session = decode<{ key: PublicKey; expiresSlot: BN; seq: BN; ordersLeft: number }>('darkSession', infos[ACCOUNT_SLOTS + 1]?.data)
        const sessionLamports = sessionKey ? infos[ACCOUNT_SLOTS + 2]?.lamports ?? 0 : 0
        const timeout = config.pendingTimeoutSlots.toNumber()
        const next = await Promise.all(states.map(async (state, index): Promise<DarkSlot> => {
          const base = { index, address: addresses[index], state, view: null, foreignKey: false, unreadable: false,
            timedOut: !!state && state.pending !== 0 && slot >= state.pendingSince.toNumber() + timeout }
          if (!state || !secret || !state.initialized) return base
          try {
            if (!await ownsKey(secret, state)) return { ...base, foreignKey: true }
            return { ...base, view: await decryptView(provider, secret, state) }
          } catch {
            return { ...base, unreadable: true }
          }
        }))
        // A slower, older poll must not overwrite a newer one.
        if (!live || request !== generation.current) return
        setPrices(nextPrices)
        setLoaded({
          owner: owner.toBase58(), slots: next, tokens: balance,
          session: {
            key: session?.key ?? null, expiresSlot: session?.expiresSlot.toNumber() ?? 0, slot, lamports: sessionLamports,
            seq: session ? BigInt(session.seq.toString()) : 0n, ordersLeft: session?.ordersLeft ?? 0,
          },
        })
        setError(null)
        for (const item of next) announce(item)
      } catch (e) {
        if (live && request === generation.current) setError(errText(e))
      } finally {
        inFlight = false
      }
    }
    void load()
    const timer = setInterval(load, pending || awaiting.current.byIndex.size ? 2_500 : active ? 10_000 : 20_000)
    return () => { live = false; clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey, provider, secret, pending, tick, settings, active, sessionKey])

  /** Toasts the result of a computation this browser queued, once its callback lands. */
  function announce(slot: DarkSlot) {
    const wait = awaiting.current.byIndex.get(slot.index)
    if (!wait || !slot.state || slot.state.pending !== 0) return
    awaiting.current.byIndex.delete(slot.index)
    if (slot.state.updates.toNumber() <= wait.updates) {
      notifications.show({ title: wait.label, message: 'The computation did not complete; nothing changed. Try again.', color: 'short' })
      return
    }
    const view = slot.view
    if (!view) return
    const parts = [view.event !== 'nothing' ? STATUS_TEXT[view.event] : '', STATUS_TEXT[view.status]].filter(Boolean)
    notifications.show({ title: wait.label, message: parts.join(' · ') || 'Done', color: isRejection(view.status) ? 'short' : 'long' })
  }

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  async function fetchState(index: number) {
    if (!owner) return null
    return darkProgram(provider).account.darkAccount.fetchNullable(darkAccountAddress(owner, index), 'confirmed').catch(() => null)
  }

  /** Waits (up to ~40 s) until no computation is pending on the account; true once idle. */
  async function waitIdle(index: number) {
    for (let attempt = 0; attempt < 16; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 2_500))
      const state = await fetchState(index)
      if (state && state.pending === 0) return true
    }
    return false
  }

  // Set synchronously, before React commits `busy`, so a double click cannot send twice.
  const running = useRef(false)

  async function run<T>(label: string, action: () => Promise<T>, index?: number) {
    if (running.current) return null
    running.current = true
    setBusy(label)
    try {
      // The update count before sending: our callback advances it past this. Read before each attempt, because a
      // keeper check that finished in between advances it too.
      const before = async () => index === undefined ? 0 : (await fetchState(index))?.updates.toNumber() ?? 0
      let updates = await before()
      let result: T
      try {
        result = await action()
      } catch (e) {
        // The keeper's periodic check holds the account for a few seconds: wait for it, then send once more.
        if (index === undefined || !/Another computation for this account is pending|\bPending\b/.test(errorDetail(e))) throw e
        setBusy(`${label}: waiting for a keeper check to finish`)
        if (!await waitIdle(index)) throw e
        updates = await before()
        result = await action()
      }
      if (index !== undefined) {
        awaiting.current.byIndex.set(index, { updates, label })
      } else {
        notifications.show({ title: label, message: 'Confirmed', color: 'long' })
      }
      return result
    } catch (e) {
      notifications.show({ title: label, message: errText(e) || 'The transaction failed.', color: 'short', autoClose: 8000 })
      return null
    } finally {
      running.current = false
      setBusy(null)
      // Also after a failure: part of an action (e.g. closing a session before a sweep) may have landed.
      refresh()
    }
  }

  const markets = settings ? settings.markets.slice(0, settings.marketCount) : null
  const client = wallet && markets ? new DarkClient(provider, markets) : null

  // One-click hidden orders: usable while the on-chain session names this browser's key, is unexpired, and the key can
  // pay for an order. Anything else goes through the wallet.
  const session = current?.session ?? null
  const sessionActive = !!sessionKey && !!session?.key && session.key.equals(sessionKey.publicKey) && session.slot < session.expiresSlot
  const sessionUsable = sessionActive && session.lamports >= DARK_SESSION_MIN_SOL * LAMPORTS_PER_SOL && session.ordersLeft > 0
    && session.seq < 0xffff_ffff_ffff_ffffn
  const topUpLamports = Math.round(DARK_SESSION_TOP_UP_SOL * LAMPORTS_PER_SOL)
  const keyLamports = session?.lamports ?? 0
  // A key this browser still holds whose session ended (expired, closed, or replaced elsewhere): offer to recover it.
  const sessionStale = !!sessionKey && !!session && !sessionActive
  const budgetGone = sessionActive && session.ordersLeft === 0
  const oneClick = {
    available: darkConfigured && !!client,
    active: sessionActive,
    stale: sessionStale,
    usable: sessionUsable,
    hoursLeft: sessionActive ? Math.max(0, (session.expiresSlot - session.slot) * SLOT_MS / 3_600_000) : 0,
    sol: sessionKey ? keyLamports / LAMPORTS_PER_SOL : 0,
    ordersLeft: sessionActive ? session.ordersLeft : 0,
    /** Worth a top-up: little SOL left on the key, or the order budget used up. */
    low: sessionActive && (keyLamports < DARK_SESSION_LOW_SOL * LAMPORTS_PER_SOL || budgetGone),
    /** Too little SOL on the key for an order: orders use the wallet until a top-up. */
    empty: sessionActive && keyLamports < DARK_SESSION_MIN_SOL * LAMPORTS_PER_SOL,
    budgetGone,
    /** SOL the wallet needs to turn it on or top up: the transfer, plus rent and fees. */
    cost: DARK_SESSION_TOP_UP_SOL + 0.003,
    /**
     * One wallet approval: a new key in this browser, authorized for 24 h and funded for about 10 orders. An old key's
     * SOL comes back first (signed by that key, no prompt); if that fails nothing changes. The new key is kept even if
     * the approval fails (it may have landed late): an empty one is dropped by the next poll.
     */
    enable: async () => {
      if (!client || !owner) return
      await run('Turn on one-click', async () => {
        if (sessionKey) await sweep(sessionKey, owner)
        const key = Keypair.generate()
        try { saveDarkSessionKey(owner, key) } catch { throw new Error('This browser cannot store the session key.') }
        fresh.current = { key: key.publicKey.toBase58(), at: Date.now() }
        localSeq.current = 0n
        setKeyVersion((v) => v + 1)
        return client.openSession(key, DARK_SESSION_TTL_SLOTS, topUpLamports, DARK_SESSION_ORDER_BUDGET)
      })
    },
    /** Renews the session for 24 h, resets its order budget and adds fees: only while the session is this key's. */
    topUp: async () => {
      if (!client || !owner || !sessionKey) return
      await run('Top up one-click', async () => {
        const onChain = await client.program.account.darkSession.fetchNullable(darkSessionAddress(owner), 'confirmed')
        // A closed session's key must not be reused: its order sequence would restart.
        if (!onChain?.key.equals(sessionKey.publicKey)) throw new Error('The session ended. Turn one-click on again.')
        return client.openSession(sessionKey, DARK_SESSION_TTL_SLOTS, topUpLamports, DARK_SESSION_ORDER_BUDGET)
      })
    },
    /**
     * Ends this browser's session and returns its key's SOL in one instruction, then forgets the key. A session another
     * device opened is left alone.
     */
    disable: async () => {
      if (!client || !owner || !sessionKey) return
      const key = sessionKey
      const done = await run('Turn off one-click', async () => {
        const onChain = await client.program.account.darkSession.fetchNullable(darkSessionAddress(owner), 'confirmed')
        if (onChain?.key.equals(key.publicKey)) await client.closeSession(key)
        await sweep(key, owner)
        return true
      })
      if (done !== null) { forgetDarkSessionKey(owner); setKeyVersion((v) => v + 1) }
    },
    /** Returns the SOL of a key whose session ended (no wallet prompt: the key signs), then forgets it. */
    recover: async () => {
      if (!owner || !sessionKey) return
      const key = sessionKey
      const done = await run('Return session SOL', () => sweep(key, owner).then(() => true))
      if (done !== null) { forgetDarkSessionKey(owner); setKeyVersion((v) => v + 1) }
    },
  }

  // Drop a stored key that is empty and has no session (never one this tab made in the last two minutes: its
  // approval may still land).
  const fresh = useRef<{ key: string; at: number } | null>(null)
  useEffect(() => {
    if (!owner || !sessionKey || !sessionStale || keyLamports > 0 || busy) return
    const recent = fresh.current?.key === sessionKey.publicKey.toBase58() && Date.now() - fresh.current.at < 120_000
    if (recent) return
    forgetDarkSessionKey(owner)
    setKeyVersion((v) => v + 1)
  }, [owner, sessionKey, sessionStale, keyLamports, busy])

  // The highest session sequence this tab has sent; the next order goes above it and above the chain's.
  const localSeq = useRef(0n)
  /**
   * The action for an order: with the session key when it can, else (or once the session refused it, also on the
   * retry after a keeper check) with the wallet.
   */
  const orderAction = (c: DarkClient, s: Uint8Array, index: number, order: DarkOrder) => {
    let viaWallet = !(sessionUsable && sessionKey)
    return async () => {
      if (!viaWallet && sessionKey && session) {
        // Microseconds since the epoch: above anything sent earlier from any device, without reading the chain first.
        const floor = BigInt(Date.now()) * 1000n
        const seq = [floor, session.seq + 1n, localSeq.current + 1n].reduce((a, b) => (a > b ? a : b))
        localSeq.current = seq
        try {
          return await c.executeSession(sessionKey, index, s, order, seq)
        } catch (e) {
          if (!DARK_SESSION_FALLBACK.test(errorDetail(e))) throw e
          viaWallet = true
          notifications.show({ title: 'One-click', message: 'The session could not send this order; confirm it in your wallet.', color: 'short' })
        }
      }
      return c.execute(index, s, order)
    }
  }

  return {
    configured: darkConfigured,
    owner,
    secret,
    canSign: !!signMessage,
    slots,
    markets,
    prices,
    tokens,
    busy,
    error,
    refresh,
    oneClick,
    unlock: async () => {
      if (!owner || !signMessage) {
        notifications.show({ title: 'Viewing key', message: 'This wallet cannot sign messages.', color: 'short' })
        return
      }
      try {
        const key = await deriveViewingKey(signMessage)
        try { sessionStorage.setItem(keyStorage(owner), toHex(key)) } catch { /* private mode: keep it in memory */ }
        setSecret(key)
      } catch (e) {
        notifications.show({ title: 'Viewing key', message: errText(e), color: 'short' })
      }
    },
    /** Forgets every viewing key this tab holds, for any wallet. */
    lock: () => {
      try {
        for (const key of Object.keys(sessionStorage)) if (key.startsWith(KEY_PREFIX)) sessionStorage.removeItem(key)
      } catch { /* storage unavailable */ }
      setSecret(null)
      // Drop everything decrypted with the key, so nothing (positions, chart lines, counts) outlives the lock.
      setLoaded(null)
      awaiting.current.byIndex.clear()
      generation.current++
    },
    open: (index: number) => client && secret ? run('Open dark account', () => client.open(index, secret)) : null,
    faucet: (amount: bigint) => client ? run('Test dUSDC', () => client.faucet(amount)) : null,
    deposit: (index: number, amount: bigint) => client ? run('Deposit', () => client.deposit(index, amount)) : null,
    execute: (index: number, order: DarkOrder, label: string) =>
      client && secret ? run(label, orderAction(client, secret, index, order), index) : null,
    check: (index: number) => client ? run('Check', () => client.check(index), index) : null,
    withdraw: (index: number, amount: bigint) => client ? run('Withdraw', () => client.withdraw(index, amount), index) : null,
    claim: (index: number) => client ? run('Claim withdrawal', () => client.claim(index)) : null,
    clearPending: (index: number) => client ? run('Clear timed-out request', () => client.clearPending(index)) : null,
  }
}
export type Dark = ReturnType<typeof useDark>

type Session = { key: PublicKey | null; expiresSlot: number; slot: number; lamports: number; seq: bigint; ordersLeft: number }

/** Returns a session key's SOL to the wallet (less the fee), signed by the key. */
async function sweep(key: Keypair, owner: PublicKey) {
  const lamports = await connection.getBalance(key.publicKey, 'confirmed')
  const fee = 5_000
  // Below the fee there is nothing to recover (and nothing lost).
  if (lamports <= fee) return
  await makeKeeperProvider(key).sendAndConfirm(new Transaction().add(
    SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: owner, lamports: lamports - fee })))
}
