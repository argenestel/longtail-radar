import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HIDDEN_ORDERS_PATH, HIDDEN_PAGE, hiddenOrdersLastHour, mergeTape } from '../src/hiddenTape.ts'

const fill = (t, sig = `f${t}`) => ({ t, sig, trader: 'T', owner: null, bot: null, side: 'buy', size: 1, price: 100, notional: 100, pnl: 0, via: 'order', closes: false })
const hid = (t, kind = 'order', sig = `h${t}`) => ({ t, sig, kind, bot: false })
const opts = { tradeLimit: 80, hiddenLimit: 200, limit: 80 }

test('interleaves hidden orders with public fills, newest first', () => {
  const rows = mergeTape([fill(50), fill(30), fill(10)], [hid(40), hid(20), hid(5)], opts)
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.t}`), ['fill:50', 'hidden:40', 'fill:30', 'hidden:20', 'fill:10', 'hidden:5'])
})

test('only encrypted orders reach the tape; deposits, opens, withdrawals and claims do not', () => {
  const rows = mergeTape([fill(10)], [hid(40, 'deposit'), hid(30, 'open'), hid(25, 'withdraw'), hid(22, 'claim'), hid(20)], opts)
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.t}`), ['hidden:20', 'fill:10'])
})

test('no hidden feed leaves the public tape untouched', () => {
  const trades = [fill(3), fill(2), fill(1)]
  assert.deepEqual(mergeTape(trades, null, opts).map((r) => r.trade), trades)
})

test('a fill and a hidden order in the same millisecond keep the fill on top', () => {
  assert.deepEqual(mergeTape([fill(7)], [hid(7)], opts).map((r) => r.kind), ['fill', 'hidden'])
})

test('caps the tape and drops duplicate signatures', () => {
  const rows = mergeTape([fill(9), fill(8)], [hid(7), hid(7), hid(6)], { ...opts, limit: 3 })
  assert.deepEqual(rows.map((r) => r.key), ['f:f9:9', 'f:f8:8', 'h:h7'])
})

test('stops at the horizon of a full page so a cut-off feed does not look empty', () => {
  // The hidden page is full and reaches back only to t=50: older public fills have no hidden rows to compare with.
  const hidden = [hid(90), hid(70, 'deposit'), hid(50)]
  const rows = mergeTape([fill(80), fill(60), fill(40), fill(20)], hidden, { tradeLimit: 80, hiddenLimit: 3, limit: 80 })
  assert.deepEqual(rows.map((r) => r.t), [90, 80, 60, 50])
  // And the other way round: a full public page bounds the hidden rows.
  const other = mergeTape([fill(80), fill(60)], [hid(70), hid(30)], { tradeLimit: 2, hiddenLimit: 200, limit: 80 })
  assert.deepEqual(other.map((r) => r.t), [80, 70, 60])
})

test('counts hidden orders in the last hour and flags a full page that may hold more', () => {
  const now = 10 * 3_600_000
  const page = [hid(now - 1_000), hid(now - 2_000, 'deposit'), hid(now - 3_000_000), hid(now - 4_000_000)]
  assert.deepEqual(hiddenOrdersLastHour(page, now, 200), { count: 2, more: false })
  const full = [hid(now - 1_000), hid(now - 2_000)]
  assert.deepEqual(hiddenOrdersLastHour(full, now, 2), { count: 2, more: true })
  assert.deepEqual(hiddenOrdersLastHour([], now, 200), { count: 0, more: false })
})

test('asks the operator for order requests only, one shared page', () => {
  const url = new URL(HIDDEN_ORDERS_PATH, 'http://x')
  assert.equal(url.pathname, '/hidden')
  assert.equal(url.searchParams.get('kind'), 'order')
  assert.equal(Number(url.searchParams.get('limit')), HIDDEN_PAGE)
})

test('an orders-only page reaches back past bursts of deposits and claims', () => {
  // Server-filtered: a short page of orders is everything there is, so no horizon cuts older public fills.
  const rows = mergeTape([fill(80), fill(20), fill(5)], [hid(60), hid(10)], { tradeLimit: 80, hiddenLimit: 3, limit: 80 })
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.t}`), ['fill:80', 'hidden:60', 'fill:20', 'hidden:10', 'fill:5'])
})

test('an operator that ignores kind=order still gets its other kinds filtered out', () => {
  const now = 10 * 3_600_000
  const page = [hid(now - 1_000, 'claim'), hid(now - 2_000), hid(now - 3_000, 'withdraw')]
  assert.deepEqual(hiddenOrdersLastHour(page, now, 3), { count: 1, more: true })
  assert.deepEqual(mergeTape([], page, opts).map((r) => r.t), [now - 2_000])
})

test('rows are keyed by id: one transaction can carry several requests; ids dedupe, sig is the fallback', () => {
  const a = { t: 50, id: 'tx1:0', sig: 'tx1', kind: 'order', bot: false }
  const b = { t: 50, id: 'tx1:1', sig: 'tx1', kind: 'order', bot: false }
  const rows = mergeTape([fill(40)], [a, b, { ...a }, hid(30)], opts)
  assert.deepEqual(rows.map((r) => r.key), ['h:tx1:0', 'h:tx1:1', 'f:f40:40', 'h:h30'])
  assert.deepEqual(hiddenOrdersLastHour([a, b, { ...a }], 60, 200), { count: 2, more: false })
})
