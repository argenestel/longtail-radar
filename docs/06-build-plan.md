# 06 · Build plan

Submission closes **Tuesday 8 December 2026, 4pm ET**. Today is Wednesday 2 December. That gives six working days. The plan front-loads the three things that can kill the project, so if one fails we find out on day 1, not day 5.

## Day 1 (Wed 2 Dec): kill tests

Each test has a pass condition and a fallback. If a test fails and its fallback also fails, we stop and rethink.

| # | Test | Pass condition | Fallback if it fails |
|---|---|---|---|
| K1 | **The PDA signs a Phoenix close.** In LiteSVM with `phoenix-rise-litesvm-test`, the authority calls `DelegateTrader` to a Shroud PDA. The program then `invoke_signed`s a reduce-only IOC `PlaceMarketOrder`. | The position goes flat. The same PDA can't call `WithdrawFunds`. | Use `PlaceMarketOrderDelegated` with a keeper-held delegate key whose authority is enforced by our program's pre-check. This is weaker; record it in the threat model. |
| K2 | **Arcium round trip on devnet.** Deploy a minimal `check_triggers` circuit (K=1, no commitment check) and run 30 jobs. | Callback accepted. We record p50/p95 from queue to callback and the fee per job. | If p50 > 20 s, change the pitch to "overnight/away stops" and set the demo market to SOL only. |
| K3 | **Hawkeye mark read.** `ViewBbo` from our program returns `mark_price_ticks` and its update slot inside a CPI. | It matches the API mark within one tick in a fixture. | Read the mark from the orderbook account through the Rise decoder. |
| K4 | **Transaction fits.** Serialize `execute_fired` with every Phoenix account through a v0 ALT. | Under 1,232 bytes with headroom. | Split the Hawkeye read and the order into two instructions behind a short-lived latch. |

## Day 2 (Thu 3 Dec): core program

- Anchor program with the `#[arcium_program]` accounts in architecture §2.1: config, market, registration, delegate, stop, bucket, fired queue.
- `register` (with the owner-signed `DelegateTrader` CPI), `create_stop`, `cancel_stop`, `revoke_user`.
- `check_bucket`, using the Hawkeye mark and by-value arguments to `queue_computation`.
- Full `check_triggers` circuit, K=4, with commitment binding (architecture §4.2).

## Day 3 (Fri 4 Dec): fire and execute

- `check_triggers_callback`: `verify_output`, generation checks, and writing only set bits (silent not-fire, D1).
- `execute_fired`: invariants D7.1–D7.3, the post-CPI flatness check, and the keeper tip.
- `release_stale_fire` and `observe_revocation`.
- LiteSVM tests for the authorisation list in architecture §11 risk 1.

## Day 4 (Sat 5 Dec): keeper and client

- A TypeScript keeper that does discovery, cadence, `check_bucket` and `execute_fired` races.
- Client encryption with `@arcium-hq/client` (x25519 + RescueCipher), the commitment, and the local receipt.
- A web app built from the site prototype (`site/index.html`), wired to devnet: connect, permission review, composer, Spy view, armed monitor and receipt.

## Day 5 (Sun 6 Dec): end-to-end and measurement

- Run a full devnet loop: arm, check, fire, execute. Record the transaction signatures for the demo.
- Run the day-one measurement plan (architecture §8) at a reduced scale of 100 jobs, and publish the raw numbers in `docs/measurements.md`.
- Test the Solflare in-app browser: sign, return, revoke.

## Day 6 (Mon 7 Dec): demo and submission

- Record the three-minute demo (script below).
- Write the README and submission copy. Every number is either measured or labelled as a target.
- Buffer for anything that slipped.

**Tue 8 Dec:** submit by noon ET, four hours before the deadline.

## Demo script (3:00)

| Time | Beat | On screen |
|---|---|---|
| 0:00 | "This is Mara's next sale, before she makes it." | Decode a real Phoenix stop-loss account and highlight the price. |
| 0:20 | "Here's the same stop on Shroud." | The Spy view shows ciphertext, plus the band a watcher can infer. |
| 0:40 | Permission | Run `DelegateTrader` in Solflare and read back the signer: it can close, it can never withdraw. |
| 1:00 | Arm | Drag the stop to $148, see the public catastrophe line at $140, sign. |
| 1:30 | Check | "Checked 3 s ago at $150.10 · not fired." Open the check and callback transactions. |
| 1:55 | Fire and fill | Use a recorded devnet run, labelled as recorded: check, fired, executed, with each transaction linked. |
| 2:25 | What stays public | Size, entry, liquidation and the fill. Honesty is the pitch. |
| 2:45 | Ask | Pilot with SOL/BTC/ETH on Phoenix through Solflare, with measured latency and the sample count. |

## Scope cuts, in order, if time runs short

1. The sealed readback circuit (`read_trigger`). The owner decrypts locally instead.
2. K=4 batching. Ship K=1.
3. The catastrophe stop as one transaction. Ask the user to sign two.
4. The isolated subaccount path. Support cross-margin only.

The commitment binding, silent not-fire, post-CPI flatness check and revocation are never cut.
