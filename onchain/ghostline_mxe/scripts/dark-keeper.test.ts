import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import { HourlyBudget, pickDue, type DarkSummary } from "./dark-keeper";

const row = (over: Partial<DarkSummary>): DarkSummary => ({
  address: Keypair.generate().publicKey, initialized: true, uncredited: 0n, pending: 0, pendingSince: 0, lastUpdateSlot: 0, ...over,
});

test("checks active, idle, cooled accounts oldest first, within the limit", () => {
  const old = row({ lastUpdateSlot: 10 });
  const newer = row({ lastUpdateSlot: 40 });
  const deposit = row({ initialized: false, uncredited: 5n, lastUpdateSlot: 0 });
  const empty = row({ initialized: false });
  const pending = row({ pending: 1, pendingSince: 90 });
  const warm = row({ lastUpdateSlot: 80 });
  const { check, clear } = pickDue([newer, empty, pending, warm, old, deposit], 100, 50, 300, 10);
  assert.deepEqual(check, [deposit.address, old.address, newer.address]);
  assert.deepEqual(clear, []);
  assert.deepEqual(pickDue([newer, old], 100, 50, 300, 1).check, [old.address]);
  assert.deepEqual(pickDue([newer, old], 100, 50, 300, 0).check, []);
});

test("clears only computations pending past the timeout", () => {
  const stale = row({ pending: 2, pendingSince: 100 });
  const fresh = row({ pending: 2, pendingSince: 300 });
  assert.deepEqual(pickDue([stale, fresh], 400, 50, 300, 10).clear, [stale.address]);
});

test("the hourly budget refills after an hour", () => {
  const budget = new HourlyBudget(2);
  budget.spend(0);
  budget.spend(1_000);
  assert.equal(budget.available(2_000), 0);
  assert.equal(budget.available(3_600_500), 1);
  assert.equal(budget.available(3_601_000), 2);
});
