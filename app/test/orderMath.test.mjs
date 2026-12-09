import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  breakevenTrigger, clampLeverageTarget, exitPnl, leverageChipReason, LEVERAGE_FLOOR_HINT,
  fitsInitialMargin, fitToMargin, lotsForLeverage, OPPOSITE_LEVERAGE_HINT, partialCloseLots,
  projectOrder, projectReverse, quote, withdrawableCents,
} from '../src/orderMath.ts'

const mark = 100_000_000
const trader = { baseLots: 20_000, collateral: 1_000_000_000, entry: mark }

for (const side of [0, 1]) {
  test(`leverage targets account exposure after spread for ${side === 0 ? 'longs' : 'shorts'}`, () => {
    const account = { ...trader, baseLots: side === 0 ? 4_000 : -4_000 }
    const fill = quote(mark, 25, side)
    const lots = lotsForLeverage(2, 1_000, account.baseLots, side, mark, fill)
    assert.equal(lots, 15_920)
    const planned = projectOrder(account, side, lots, fill, mark)
    assert.ok(planned.notional / planned.equity <= 2)
    const next = projectOrder(account, side, lots + 1, fill, mark)
    assert.ok(next.notional / next.equity > 2)
  })
}

test('leverage targets are disabled on the side opposite a position', () => {
  for (const side of [0, 1]) {
    const pos = side === 0 ? -20_000 : 20_000
    for (const target of [0, 0.1, 1, 2, 5, 10]) {
      assert.equal(leverageChipReason(target, 2, pos, side), OPPOSITE_LEVERAGE_HINT)
      assert.equal(lotsForLeverage(target, 1_000, pos, side, mark, quote(mark, 25, side)), 0)
    }
  }
})

test('same-side chips at or below current leverage are disabled', () => {
  assert.equal(leverageChipReason(1, 2, 20_000, 0), LEVERAGE_FLOOR_HINT)
  assert.equal(leverageChipReason(2, 2, 20_000, 0), LEVERAGE_FLOOR_HINT)
  assert.equal(leverageChipReason(5, 2, 20_000, 0), '')
})

test('a downward slider drag clamps to current leverage and sizes zero lots', () => {
  const fill = quote(mark, 25, 0)
  const current = 2.25
  assert.equal(clampLeverageTarget(5, current), 5)
  assert.ok(lotsForLeverage(5, 1_000, 22_500, 0, mark, fill) > 0)
  const clamped = clampLeverageTarget(1, current)
  assert.equal(clamped, current)
  assert.equal(lotsForLeverage(clamped, 1_000, 22_500, 0, mark, fill), 0)
})

test('partial close rounds to the nearest lot and closes at least one lot', () => {
  assert.equal(partialCloseLots(-3, 50), 2)
  assert.equal(partialCloseLots(6, 25), 2)
  assert.equal(partialCloseLots(1, 25), 1)
  assert.equal(partialCloseLots(-3, 100), 3)
  assert.equal(partialCloseLots(0, 100), 0)
})

test('reverse trades twice the position and checks margin after both halves of the spread', () => {
  const tight = { ...trader, collateral: 205_000_000 }
  const reverse = projectReverse(tight, mark, 25)
  assert.equal(reverse.side, 1)
  assert.equal(reverse.lots, 40_000)
  assert.equal(reverse.projection.baseLots, -20_000)
  assert.equal(reverse.projection.equity, 195)
  assert.equal(reverse.projection.margin, 200)
  assert.equal(reverse.hasMargin, false)
  assert.equal(projectReverse({ ...tight, collateral: 210_000_000 }, mark, 25).hasMargin, true)
  assert.equal(projectReverse({ ...tight, baseLots: -20_000 }, mark, 25).hasMargin, false)
})

test('breakeven compensates for spread and fees on both sides, rounded to a market tick', () => {
  const entry = 141_200_000
  for (const size of [1_000, -1_000]) {
    for (const fee of [0, 10]) {
      const trigger = breakevenTrigger(entry, size > 0, 25, 2, fee)
      assert.equal(trigger % 10_000, 0)
      assert.equal(trigger > entry, size > 0)
      assert.ok(Math.abs(exitPnl(size, entry, trigger, 25, fee)) <= 0.0051)
    }
  }
  assert.equal(breakevenTrigger(entry, true, 25, 2), 141_550_000)
})

test('withdrawable is floored to cents and needs a mark only for an open position', () => {
  const flat = { ...trader, baseLots: 0, collateral: 1_239_999 }
  assert.equal(withdrawableCents(flat, mark), 123)
  assert.equal(withdrawableCents(flat, 0), 123)
  assert.equal(withdrawableCents(trader, 0), null)
  assert.equal(withdrawableCents({ ...trader, collateral: 205_009_999 }, mark), 500)
})

test('withdrawable rounds required margin up in lot scale and keeps exact PnL at the cent boundary', () => {
  const boundary = { baseLots: 1_000, entry: 100_000_001, collateral: 10_010_000 }
  assert.equal(withdrawableCents(boundary, boundary.entry), 0)
  assert.equal(withdrawableCents({ ...boundary, collateral: boundary.collateral + 1 }, boundary.entry), 1)
  // With fractional PnL, rounding equity and margin separately would miss these boundaries.
  const fractional = { baseLots: 1, entry: mark - 10, collateral: 20_000 }
  assert.equal(withdrawableCents(fractional, mark + 1), 1)
  assert.equal(withdrawableCents({ ...fractional, entry: mark + 1 }, mark), 0)
})

test('leverage sizing never exceeds the exact on-chain initial margin (adding to a short)', () => {
  const account = { baseLots: -5_000, entry: 100_000_001, collateral: 100_009_756 }
  const mark = 100_000_001
  const fill = quote(mark, 25, 1)
  const equity = account.collateral / 1e6
  const raw = lotsForLeverage(10, equity, account.baseLots, 1, mark, fill)
  const fitted = fitToMargin(account, 1, raw, fill, mark)
  assert.ok(fitted <= raw)
  assert.ok(fitsInitialMargin(account, 1, fitted, fill, mark))
  assert.ok(!fitsInitialMargin(account, 1, fitted + 1, fill, mark) || fitted === raw)
})
