import assert from 'node:assert/strict'
import { test } from 'node:test'
import { equity, initialMargin, marginShortfall, openingMargin, leverage, liquidationPrice, parseScaled, pnl, projectTrade, quote, withdrawable } from '../src/darkMath.ts'

const USD = 1_000_000n
const long = { collateral: 1_000n * USD, market: 0, isLong: true, lots: 10_000n, entry: 150n * USD, stop: 0n, take: 0n, status: 'filled', event: 'nothing', fill: 0n }
const short = { ...long, isLong: false }

test('quotes and PnL match the circuit', () => {
  assert.equal(quote(150n * USD, 25n, true), 150_375_000n)
  assert.equal(quote(150n * USD, 25n, false), 149_625_000n)
  assert.equal(pnl(long, 151n * USD), 10n * USD)
  assert.equal(pnl(short, 151n * USD), -10n * USD)
  assert.equal(equity(long, 140n * USD), 900n * USD)
})

test('liquidation price sits where equity equals 5% of notional', () => {
  const p = liquidationPrice(long)
  // 10 SOL, $1000 collateral, entry $150: (1500 - 1000) / (0.95 * 10) = 52.63...
  assert.equal(p, 52_631_578n)
  const eq = equity(long, p)
  const mm = 10n * p * 5n / 100n
  assert.ok(eq - mm < 10n && mm - eq < 10n)
  assert.equal(liquidationPrice(short), 238_095_238n)
  assert.equal(liquidationPrice({ ...long, lots: 0n, market: 255 }), null)
})

test('withdrawable is the free collateral the circuit allows', () => {
  assert.equal(withdrawable({ ...long, lots: 0n, market: 255 }, null), 1_000n * USD)
  // Equity 1000, initial margin 150 at $150: 850 free.
  assert.equal(withdrawable(long, 150n * USD), 850n * USD)
  assert.equal(withdrawable(long, null), 0n)
  // A profit cannot be withdrawn beyond the collateral itself.
  assert.equal(withdrawable(long, 300n * USD), 1_000n * USD)
  assert.equal(withdrawable(long, 60n * USD), 40n * USD)
  assert.equal(withdrawable(long, 55n * USD), 0n)
  assert.equal(initialMargin(10_000n, 150n * USD), 150n * USD)
  assert.equal(leverage(long, 150n * USD), 1.5)
})

test('decimal parsing', () => {
  assert.equal(parseScaled('1.5', 3), 1_500n)
  assert.equal(parseScaled('.001', 3), 1n)
  assert.equal(parseScaled('2', 6), 2_000_000n)
  assert.equal(parseScaled('1.0001', 3), null)
  assert.equal(parseScaled('1.0000', 3), 1_000n)
  assert.equal(parseScaled('', 3), null)
  assert.equal(parseScaled('abc', 3), null)
})

test('opening margin includes the spread paid on entry', () => {
  // 10 SOL at a $100 mark, 25 bps half-spread: $100 of margin plus $2.50 of spread.
  assert.equal(openingMargin(10_000n, 100n * USD, 25n), 102_500_000n)
  assert.equal(openingMargin(10_000n, 100n * USD, 0n), 100n * USD)
})

test('projectTrade mirrors the circuit: add, reduce, close and flip', () => {
  const c = 1_000n * USD
  // Flat: a new position at the fill.
  assert.deepEqual(projectTrade(c, null, 0, true, 2_000n, 151n * USD), { ...long, status: 'nothing', lots: 2_000n, entry: 151n * USD })
  // Same side: weighted entry, collateral unchanged.
  const added = projectTrade(c, long, 0, true, 10_000n, 160n * USD)
  assert.equal(added.lots, 20_000n)
  assert.equal(added.entry, 155n * USD)
  // Reduce half at $160: realizes +$50, keeps the side and entry.
  const reduced = projectTrade(c, long, 0, false, 5_000n, 160n * USD)
  assert.deepEqual([reduced.lots, reduced.isLong, reduced.entry, reduced.collateral], [5_000n, true, 150n * USD, 1_050n * USD])
  // Close at $140: realizes −$100 and goes flat.
  const closed = projectTrade(c, long, 0, false, 10_000n, 140n * USD)
  assert.deepEqual([closed.lots, closed.market, closed.collateral], [0n, 255, 900n * USD])
  // Flip at $140: closes 10 (−$100), opens 5 short at the fill.
  const flipped = projectTrade(c, long, 0, false, 15_000n, 140n * USD)
  assert.deepEqual([flipped.lots, flipped.isLong, flipped.entry, flipped.collateral], [5_000n, false, 140n * USD, 900n * USD])
  // A loss past the collateral leaves 0.
  assert.equal(projectTrade(c, long, 0, false, 20_000n, 40n * USD).collateral, 0n)
})

test('marginShortfall is the circuit check after the trade, the closing spread included', () => {
  const mark = 150n * USD
  const spread = 25n
  // Opening: exactly openingMargin is enough, a micro-dollar less is not.
  const lots = 10_000n
  const need = openingMargin(lots, mark, spread)
  const open = (collateral) => projectTrade(collateral, null, 0, true, lots, quote(mark, spread, true))
  assert.equal(marginShortfall(open(need), mark), 0n)
  assert.ok(marginShortfall(open(need - 1n), mark) > 0n)
  // Flip a 10 SOL long at entry = mark into a 10 SOL short: the close pays the spread (−$3.75) and the new short
  // starts $3.75 down, so $150 + $7.50 of collateral is needed, not just the $150 initial margin.
  const at = { ...long, entry: mark }
  const flip = (collateral) => projectTrade(collateral, at, 0, false, 20_000n, quote(mark, spread, false))
  assert.equal(marginShortfall(flip(150n * USD), mark), 7_500_000n)
  assert.equal(marginShortfall(flip(157_500_000n), mark), 0n)
  // Flat: nothing to check.
  assert.equal(marginShortfall(projectTrade(0n, long, 0, false, 10_000n, mark), mark), 0n)
})
