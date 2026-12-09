import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hoursLeft, SESSION_FALLBACK, SESSION_TTL_SLOTS } from '../src/oneClick.ts'

test('session errors fall back to the wallet, market errors do not', () => {
  for (const log of ['Program log: AnchorError occurred. Error Code: SessionExpired.', 'Error Code: SessionStopActive', 'Error Code: AccountNotInitialized',
    'Attempt to debit an account but found no record of a prior credit.']) assert.ok(SESSION_FALLBACK.test(log), log)
  for (const log of ['Error Code: PriceLimitExceeded', 'Error Code: StaleMark', 'Error Code: InsufficientMargin']) assert.ok(!SESSION_FALLBACK.test(log), log)
})

test('a fresh session shows about 24 hours left and never goes negative', () => {
  assert.equal(Math.round(hoursLeft(1_000 + SESSION_TTL_SLOTS, 1_000)), 24)
  assert.equal(hoursLeft(1_000, 2_000), 0)
})
