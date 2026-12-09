import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assignSlots, buildLegs, currentLegs, isCurrentLeg, isStaleLeg, pendingStopsAt, planStopUpdate, savedLegs, stopMatches } from '../src/stopLegs.ts'

const leg = (slot, live, kind) => ({ slot, live, kind })
const address = (name) => ({ name, equals: (other) => other?.name === name, toBase58: () => name })
const stop = (name, status, extra = {}) => ({
  address: address(name), status, firedSlot: 0, revealedPrice: 0, revealedIsTp: false, createdSlot: 1,
  armedIsLong: true, armedEpoch: 3n, ctHash: Uint8Array.of(0xab, 0x01), ...extra,
})

test('a new take-profit and stop-loss take both slots, stop-loss first', () => {
  assert.deepEqual(assignSlots([leg(0, false, null), leg(1, false, null)], ['tp', 'sl']), { sl: 0, tp: 1 })
  assert.deepEqual(assignSlots([leg(0, false, null), leg(1, false, null)], ['tp']), { tp: 0 })
})

test('a leg replaces its own kind and otherwise takes the free slot', () => {
  // Slot 0 holds a take-profit (from the single-stop era): a stop-loss goes to slot 1, a new take-profit replaces slot 0.
  const legs = [leg(0, true, 'tp'), leg(1, false, null)]
  assert.deepEqual(assignSlots(legs, ['sl']), { sl: 1 })
  assert.deepEqual(assignSlots(legs, ['tp']), { tp: 0 })
  assert.deepEqual(assignSlots(legs, ['sl', 'tp']), { tp: 0, sl: 1 })
})

test('an unreadable live leg is replaced only when no slot is free', () => {
  assert.deepEqual(assignSlots([leg(0, true, null), leg(1, false, null)], ['sl']), { sl: 1 })
  assert.deepEqual(assignSlots([leg(0, true, null), leg(1, true, 'tp')], ['sl']), { sl: 0 })
  // Both slots hold the other kind: nothing to take.
  assert.equal(assignSlots([leg(0, true, 'tp'), leg(1, true, 'tp')], ['sl']), null)
  // A slot canceled in the same transaction is free.
  assert.deepEqual(assignSlots([leg(0, false, 'tp'), leg(1, true, 'tp')], ['sl']), { sl: 0 })
})

test('legs read their type from an arm in flight, the revealed level, or the receipt', () => {
  const receipts = new Map([['b', { price: 90, isTp: false }]])
  const legs = buildLegs(
    [stop('a', 4, { firedSlot: 9, revealedPrice: 120, revealedIsTp: true }), stop('b', 1)],
    undefined, (s) => receipts.get(s.address.name) ?? null,
  )
  assert.deepEqual(legs.map((item) => [item.slot, item.live, item.kind, item.trigger?.price, item.trigger?.revealed]),
    [[0, false, 'tp', 120, true], [1, true, 'sl', 90, false]])

  const pending = buildLegs([null, stop('b', 1)], { 0: { kind: 'arming', price: 150, isTp: true, ctHash: 'ff' }, 1: { kind: 'canceling' } }, () => null)
  assert.deepEqual(pending.map((item) => [item.live, item.kind, item.stop?.address.name ?? null]), [[true, 'tp', null], [false, null, null]])
})

test('pending changes clear once the accounts catch up', () => {
  const arming = { kind: 'arming', price: 1, isTp: false, ctHash: 'ab01' }
  const canceling = { kind: 'canceling' }
  assert.deepEqual(pendingStopsAt({ 0: arming, 1: canceling }, [null, stop('b', 1)]), { 0: arming, 1: canceling })
  assert.equal(pendingStopsAt({ 0: arming, 1: canceling }, [stop('a', 1), stop('b', 5)]), undefined)
  assert.deepEqual(pendingStopsAt({ 0: arming }, [stop('a', 1, { ctHash: Uint8Array.of(1) })]), { 0: arming })
})

test('a leg matches only the position and delegate it was armed for', () => {
  const delegate = address('d')
  const trader = { baseLots: 5, positionEpoch: 3n, positionAuthority: delegate }
  assert.equal(stopMatches(stop('a', 1), trader, delegate), true)
  // The other leg closed the position, or a later position has a new epoch: the leg can never execute.
  assert.equal(stopMatches(stop('a', 1), { ...trader, baseLots: 0 }, delegate), false)
  assert.equal(stopMatches(stop('a', 1), { ...trader, positionEpoch: 4n }, delegate), false)
  assert.equal(stopMatches(stop('a', 1), { ...trader, baseLots: -5 }, delegate), false)
  assert.equal(stopMatches(stop('a', 1), { ...trader, positionAuthority: address('owner') }, delegate), false)
})

test('a stale leg (earlier position) is not pre-filled and frees its slot', () => {
  const delegate = address('d')
  const trader = { baseLots: 5, positionEpoch: 4n, positionAuthority: delegate }
  const receipts = new Map([['a', { price: 90, isTp: false }], ['b', { price: 130, isTp: true }]])
  // Slot 0 still holds the old position's armed stop-loss; slot 1 a take-profit armed for this position.
  const legs = buildLegs([stop('a', 1, { armedEpoch: 3n }), stop('b', 1, { armedEpoch: 4n })], undefined, (s) => receipts.get(s.address.name) ?? null)
  assert.deepEqual(legs.map((item) => isStaleLeg(item, trader, delegate)), [true, false])
  assert.deepEqual(legs.map((item) => isCurrentLeg(item, trader, delegate)), [false, true])
  const current = currentLegs(legs, trader, delegate)
  assert.deepEqual(current.map((item) => [item.live, item.kind, item.trigger?.price ?? null]), [[false, null, null], [true, 'tp', 130]])
  // The old stop-loss's level is ignored: the draft starts without it, and a new stop-loss takes its slot.
  assert.deepEqual(savedLegs(current), { tp: 130 })
  assert.deepEqual(assignSlots(current, ['sl']), { sl: 0 })
  // Only stale legs: the draft is a new stop.
  assert.equal(savedLegs(currentLegs(legs, { ...trader, positionEpoch: 5n }, delegate)), null)
  // An arm in flight is current even before the accounts catch up.
  const arming = buildLegs([stop('a', 5), null], { 0: { kind: 'arming', price: 95, isTp: false, ctHash: 'ff' } }, () => null)
  assert.equal(isCurrentLeg(arming[0], trader, delegate), true)
  assert.equal(isStaleLeg(arming[0], trader, delegate), false)
})

test('a fired leg stays live with its revealed level but is not a saved level to edit', () => {
  const delegate = address('d')
  const trader = { baseLots: 5, positionEpoch: 3n, positionAuthority: delegate }
  const legs = buildLegs([stop('a', 3, { firedSlot: 9, revealedPrice: 120, revealedIsTp: true }), null], undefined, () => null)
  assert.deepEqual([legs[0].live, legs[0].kind, legs[0].trigger], [true, 'tp', { price: 120, isTp: true, revealed: true }])
  assert.equal(isCurrentLeg(legs[0], trader, delegate), true)
  assert.deepEqual(savedLegs(currentLegs(legs, trader, delegate)), {})
})

test('savedLegs keeps the first leg of a kind, like legOf', () => {
  const legs = buildLegs([stop('a', 1), stop('b', 1)], undefined, (s) => ({ price: s.address.name === 'a' ? 150 : 160, isTp: true }))
  assert.deepEqual(savedLegs(legs), { tp: 150 })
})

test('an update cancels stale legs in the same transaction and replaces or removes current ones', () => {
  const delegate = address('d')
  const trader = { baseLots: 5, positionEpoch: 4n, positionAuthority: delegate }
  const receipts = new Map([['a', { price: 90, isTp: false }], ['b', { price: 130, isTp: true }]])
  const read = (s) => receipts.get(s.address.name) ?? null
  const summary = (plan) => plan.error ?? { slots: plan.slots, canceled: plan.canceled.map((leg) => leg.slot), replaced: plan.replaced.map((leg) => leg.slot), removed: plan.removed.map((leg) => leg.slot) }

  // Slot 0: the previous position's armed stop-loss (create would fail on it). Adding a take-profit alone still cancels it.
  const stale = buildLegs([stop('a', 1, { armedEpoch: 3n }), null], undefined, read)
  assert.deepEqual(summary(planStopUpdate(stale, trader, delegate, [{ kind: 'tp', price: 140 }])), { slots: { tp: 0 }, canceled: [0], replaced: [], removed: [] })
  assert.deepEqual(summary(planStopUpdate(stale, trader, delegate, [{ kind: 'sl', price: 80 }, { kind: 'tp', price: 140 }])), { slots: { sl: 0, tp: 1 }, canceled: [0], replaced: [], removed: [] })

  // Both legs current: re-arming both (a slippage-only update) replaces each in its own slot.
  const both = buildLegs([stop('a', 1, { armedEpoch: 4n }), stop('b', 1, { armedEpoch: 4n })], undefined, read)
  assert.deepEqual(summary(planStopUpdate(both, trader, delegate, [{ kind: 'sl', price: 90 }, { kind: 'tp', price: 130 }])), { slots: { sl: 0, tp: 1 }, canceled: [0, 1], replaced: [0, 1], removed: [] })
  assert.deepEqual(summary(planStopUpdate(both, trader, delegate, [{ kind: 'tp', price: null }])), { slots: {}, canceled: [1], replaced: [], removed: [1] })
  assert.equal(summary(planStopUpdate(both, trader, delegate, [])), 'Nothing to update.')

  // Two take-profits: arming a stop-loss alone has no slot; changing the take-profit too cancels the duplicate.
  const twice = buildLegs([stop('b', 1, { armedEpoch: 4n }), stop('c', 1, { armedEpoch: 4n })], undefined, () => ({ price: 130, isTp: true }))
  assert.match(summary(planStopUpdate(twice, trader, delegate, [{ kind: 'sl', price: 80 }])), /Both stop slots hold a take-profit/)
  assert.deepEqual(summary(planStopUpdate(twice, trader, delegate, [{ kind: 'sl', price: 80 }, { kind: 'tp', price: 135 }])), { slots: { tp: 0, sl: 1 }, canceled: [0, 1], replaced: [0], removed: [] })
  assert.deepEqual(summary(planStopUpdate(twice, trader, delegate, [{ kind: 'tp', price: null }])), { slots: {}, canceled: [0, 1], replaced: [], removed: [0, 1] })
})
