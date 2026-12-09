import assert from 'node:assert/strict'
import { test } from 'node:test'
import { liquidationDistance, triggered } from '../src/alerts.ts'

test('price alerts fire once the mark reaches the level in their direction', () => {
  const alerts = [
    { id: 'a', symbol: 'SOL-PERP', dir: 'above', price: 60_000_000, at: 0 },
    { id: 'b', symbol: 'SOL-PERP', dir: 'below', price: 50_000_000, at: 0 },
    { id: 'c', symbol: 'BTC', dir: 'above', price: 1, at: 0 },
  ]
  assert.deepEqual(triggered(alerts, new Map([['SOL-PERP', 55_000_000]])).map((a) => a.id), [])
  assert.deepEqual(triggered(alerts, new Map([['SOL-PERP', 60_000_000]])).map((a) => a.id), ['a'])
  assert.deepEqual(triggered(alerts, new Map([['SOL-PERP', 49_000_000], ['BTC', 2]])).map((a) => a.id), ['b', 'c'])
})

test('liquidation distance is a fraction of the mark, either side', () => {
  assert.equal(liquidationDistance(100, 97), 0.03)
  assert.equal(liquidationDistance(100, 104), 0.04)
})
