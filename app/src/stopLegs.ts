import type { GhostStopState, StopSlot } from './ghost'

/**
 * A trader's private stop has two legs, one per on-chain stop slot: typically a take-profit and a stop-loss on the
 * same position. Whichever fires first closes the whole position; the other then no longer matches the position
 * (it is flat, or a later position has a new epoch), so it can never execute and is retired.
 *
 * Slots are not typed on chain (the type is encrypted). This browser learns a leg's type from its private receipt,
 * an arm in flight, or the level revealed when it fired.
 */
export type StopKind = 'tp' | 'sl'
export type StopChange = { kind: 'arming'; price: number; isTp: boolean; ctHash: string } | { kind: 'canceling' }
export type StopChanges = Partial<Record<StopSlot, StopChange>>
export type LegTrigger = { price: number; isTp: boolean; revealed: boolean }
export type StopLeg = {
  slot: StopSlot
  /** The account (null when absent, or while a cancel is confirming). */
  stop: GhostStopState | null
  pending?: StopChange
  /** Armed, checking or fired (or arming). */
  live: boolean
  trigger: LegTrigger | null
  /** Null when the type is unknown to this browser. */
  kind: StopKind | null
}

export const LIVE = [1, 2, 3]
export const SLOTS: readonly StopSlot[] = [0, 1]
/** Stop-loss first: with both slots free it takes slot 0, the slot the single-stop program already had. */
export const KINDS: readonly StopKind[] = ['sl', 'tp']
export const kindLabel = (kind: StopKind) => kind === 'tp' ? 'Take-profit' : 'Stop-loss'
export const kindShort = (kind: StopKind) => kind === 'tp' ? 'TP' : 'SL'
export const isLiveStop = (stop: GhostStopState | null | undefined) => !!stop && LIVE.includes(stop.status)
export const stopKey = (stop: GhostStopState) => `${stop.address.toBase58()}:${stop.createdSlot}`

/** The legs of one trader, by slot. `receiptOf` reads this browser's plaintext copy of a live stop's level. */
export function buildLegs(
  stops: readonly (GhostStopState | null)[], pending: StopChanges | undefined,
  receiptOf: (stop: GhostStopState) => { price: number; isTp: boolean } | null,
): StopLeg[] {
  return SLOTS.map((slot) => {
    const change = pending?.[slot]
    const stop = change?.kind === 'canceling' ? null : stops[slot] ?? null
    const live = change ? change.kind === 'arming' : isLiveStop(stop)
    const fired = !!stop && (stop.firedSlot > 0 || stop.status === 3 || stop.status === 4)
    const receipt = !change && live && stop ? receiptOf(stop) : null
    const trigger: LegTrigger | null = change?.kind === 'arming' ? { price: change.price, isTp: change.isTp, revealed: false }
      : fired && stop.revealedPrice > 0 ? { price: stop.revealedPrice, isTp: stop.revealedIsTp, revealed: true }
      : receipt ? { price: receipt.price, isTp: receipt.isTp, revealed: false } : null
    return { slot, stop, pending: change, live, trigger, kind: trigger ? trigger.isTp ? 'tp' : 'sl' : null }
  })
}

/** Pending changes that the polled accounts have not caught up with yet (undefined when none remain). */
export function pendingStopsAt(changes: StopChanges | undefined, stops: readonly (GhostStopState | null)[]): StopChanges | undefined {
  if (!changes) return
  let left: StopChanges | undefined
  for (const slot of SLOTS) {
    const change = changes[slot]
    if (!change) continue
    const stop = stops[slot] ?? null
    // A confirmed arm supersedes any intermediate stop account, including a canceled one.
    const waiting = change.kind === 'arming' ? !stop || hexBytes(stop.ctHash) !== change.ctHash.replace(/ /g, '') : isLiveStop(stop)
    if (waiting) (left ??= {})[slot] = change
  }
  return left
}

const hexBytes = (bytes: Uint8Array) => Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** Whether the arm/cancel bookkeeping for one slot is identical (to keep React state stable). */
export const sameChanges = (a: StopChanges | undefined, b: StopChanges | undefined) => SLOTS.every((slot) => a?.[slot] === b?.[slot])

/**
 * The slot each kind is armed in. A kind that already has a live leg replaces it; otherwise it takes a free slot,
 * then a live leg of unknown type (this browser has no copy of its level). Null when no slot is available: both
 * hold live legs of the other type. Pass `live: false` for slots that are canceled earlier in the same transaction.
 */
export function assignSlots(legs: readonly Pick<StopLeg, 'slot' | 'live' | 'kind'>[], kinds: readonly StopKind[]): Partial<Record<StopKind, StopSlot>> | null {
  const taken = new Set<StopSlot>()
  const slots: Partial<Record<StopKind, StopSlot>> = {}
  const ordered = KINDS.filter((kind) => kinds.includes(kind))
  for (const kind of ordered) {
    const leg = legs.find((item) => item.live && item.kind === kind && !taken.has(item.slot))
    if (leg) { slots[kind] = leg.slot; taken.add(leg.slot) }
  }
  for (const kind of ordered) {
    if (slots[kind] !== undefined) continue
    const leg = legs.find((item) => !item.live && !taken.has(item.slot))
      ?? legs.find((item) => item.live && item.kind === null && !taken.has(item.slot))
    if (!leg) return null
    slots[kind] = leg.slot
    taken.add(leg.slot)
  }
  return slots
}

/** The live leg holding `kind`, if this browser knows it. */
export const legOf = (legs: readonly StopLeg[], kind: StopKind) => legs.find((leg) => leg.live && leg.kind === kind)

type PositionOf = { baseLots: number; positionEpoch: bigint; positionAuthority: { equals(other: unknown): boolean } } | null | undefined

/** Whether a leg's stop belongs to the trader's current position and delegate. */
export function stopMatches(stop: GhostStopState | null, trader: PositionOf, delegate: unknown) {
  return !!stop && !!trader?.baseLots && trader.positionAuthority.equals(delegate)
    && (trader.baseLots > 0) === stop.armedIsLong && trader.positionEpoch === stop.armedEpoch
}

/** Whether a leg protects the trader's current position: an arm in flight, or a live stop armed for this position and delegate. */
export const isCurrentLeg = (leg: Pick<StopLeg, 'live' | 'pending' | 'stop'>, trader: PositionOf, delegate: unknown) =>
  leg.pending?.kind === 'arming' || (leg.live && stopMatches(leg.stop, trader, delegate))

/**
 * A live stop armed for an earlier position (or another delegate). It can never execute, so its level is not the
 * position's, and it is canceled when new legs are armed (create needs an empty or ended slot).
 */
export const isStaleLeg = (leg: Pick<StopLeg, 'live' | 'pending' | 'stop'>, trader: PositionOf, delegate: unknown) =>
  leg.live && !leg.pending && !stopMatches(leg.stop, trader, delegate)

/** The legs as they apply to the current position: stale legs count as not live (their receipts are ignored). */
export const currentLegs = <T extends StopLeg>(legs: readonly T[], trader: PositionOf, delegate: unknown): T[] =>
  legs.map((leg) => isStaleLeg(leg, trader, delegate) ? { ...leg, live: false, trigger: null, kind: null } : leg)

/** The saved level of each current leg this browser can read (an arm in flight counts; a fired leg does not). Null when no leg is live. */
export function savedLegs(legs: readonly StopLeg[]): Partial<Record<StopKind, number>> | null {
  const live = legs.filter((leg) => leg.live)
  if (!live.length) return null
  const saved: Partial<Record<StopKind, number>> = {}
  for (const leg of live) if (leg.kind && leg.trigger && !leg.trigger.revealed) saved[leg.kind] ??= leg.trigger.price
  return saved
}

/** A request to arm `price` as a take-profit or stop-loss; a null price removes that leg. */
export type LegEdit = { kind: StopKind; price: number | null }

/**
 * Plan one transaction that applies `edits` to a trader's legs: the slot each armed kind takes and the legs canceled
 * first (at most one per slot). Stale legs are always canceled, which frees their slots. Removing a kind cancels
 * every live leg of it; arming a kind replaces one leg of it and cancels any duplicate.
 */
export type StopPlan = { error: string } | { error?: undefined; slots: Partial<Record<StopKind, StopSlot>>; removed: StopLeg[]; replaced: StopLeg[]; canceled: StopLeg[] }
export function planStopUpdate(rowLegs: readonly StopLeg[], trader: PositionOf, delegate: unknown, edits: readonly LegEdit[]): StopPlan {
  const arms = edits.flatMap(({ kind, price }) => price === null ? [] : [kind])
  const stale = rowLegs.filter((leg) => isStaleLeg(leg, trader, delegate))
  const legs = currentLegs(rowLegs, trader, delegate)
  const removed = legs.filter((leg) => leg.live && leg.kind && edits.some((edit) => edit.kind === leg.kind && edit.price === null))
  const duplicates = legs.filter((leg) => leg.live && leg.kind && arms.includes(leg.kind) && leg !== legOf(legs, leg.kind))
  if (!arms.length && !removed.length) return { error: 'Nothing to update.' }
  // Slots canceled in this transaction are free for the new legs.
  const freed = [...removed, ...duplicates]
  const remaining = legs.map((leg) => freed.includes(leg) ? { ...leg, live: false } : leg)
  const slots = assignSlots(remaining, arms)
  if (!slots) {
    // Only legs of a kind not in this update are left: the same kind twice (an unreadable leg would have been replaced).
    const held = remaining.find((leg) => leg.live && leg.kind)?.kind
    return { error: held ? `Both stop slots hold a ${kindLabel(held).toLowerCase()}. Change or remove the ${kindLabel(held).toLowerCase()} in the same update.`
      : 'Both stop slots are in use. Cancel one first.' }
  }
  const replaced = arms.flatMap((kind) => remaining.filter((leg) => leg.slot === slots[kind] && leg.live))
  const canceled = SLOTS.flatMap((slot) => [...stale, ...freed, ...replaced].find((leg) => leg.slot === slot) ?? [])
  return { slots, removed, replaced, canceled }
}
