# Task: Shroud MVP — encrypted stop-loss / take-profit on Arcium, executing on `paper_perps`

Workspace: this folder, scaffolded by `arcium init` (Arcium 0.16.0, Anchor 1.0.2, arcis 0.16.0). Always run commands with:

```bash
export PATH=/tmp/claude-1000/-home-arg-projects-solhack/130ff357-b839-4e3f-b2cb-c3ae9624ffbf/scratchpad/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH
```

(`anchor` on that PATH is 1.0.2; `solana` is 3.1.10.) Build: `arcium build`. Local end-to-end test: `arcium test` (Docker is running; it starts a local validator plus 2 Arx nodes). Read the template files first (`encrypted-ixs/src/lib.rs`, `programs/ghostline_mxe/src/lib.rs`, `tests/ghostline_mxe.ts`) — they show the exact 0.16 API. The full Arcium docs are at `/tmp/claude-1000/-home-arg-projects-solhack/130ff357-b839-4e3f-b2cb-c3ae9624ffbf/scratchpad/refdocs/arc/llms-full.txt` (search it; especially "callback-accs", "input-output", "js-client-library"). Design context: `../../docs/03-architecture.md` and `../../docs/04-decisions.md`. **This is a deliberately reduced MVP** of that spec — follow this file where they differ.

The venue is the mock perps program in `../paper-perps` (read its `README.md` and `programs/paper-perps/src`). Depend on it with `paper-perps = { path = "../../../paper-perps/programs/paper-perps", features = ["cpi"] }` (fix the relative path). Do not modify `../paper-perps` except to fix a genuine bug, and say so if you do.

## Circuit (`encrypted-ixs/src/lib.rs`) — replace the template

```rust
pub struct Trigger { pub price: u64, pub is_tp: bool }   // price in micro-USD, same unit as paper_perps mark

#[instruction]
pub fn check_stop(input: Enc<Shared, Trigger>, mark: u64, is_long: bool) -> bool
```
Fires when: long SL `mark <= price`, long TP `mark >= price`, short SL `mark >= price`, short TP `mark <= price` (i.e. `fires_above = is_long == is_tp`). Data-oblivious; only the bool is revealed. Reject (return false) when `price == 0`. Add unit tests in the circuit crate for all four cases at, above and below the boundary.

## Program (`programs/ghostline_mxe`) — replace the template

Accounts:
- `Config` PDA `["config"]`: `admin`, `venue_program` (paper_perps id), `market` (the paper_perps market it serves), `check_cooldown_slots: u64` (default 2), `pending_timeout_slots: u64` (default 150), `max_slippage_bps: u16` (default 200), `bump`.
- `GhostStop` PDA `["stop", trader]` (one per paper_perps trader in the MVP): `owner`, `trader`, `market`, `client_pubkey [u8;32]`, `nonce u128`, `ct_price [u8;32]`, `ct_is_tp [u8;32]`, `slippage_bps u16`, `status u8` (1 Armed, 2 Pending, 3 Fired, 4 Executed, 5 Canceled, 6 Retired), `created_slot`, `pending_offset u64`, `pending_since_slot`, `pending_mark u64`, `pending_is_long bool`, `checks u32`, `last_check_slot`, `last_check_mark`, `low_checked_mark`, `high_checked_mark` (the public "band": min/max marks that evaluated to not-fired; 0 = none yet), `fired_mark`, `fired_slot`, `exec_price`, `exec_slot`, `bump`.
- Delegate signer PDA `["delegate", trader]` (no data; used only as a signer seed). This address is what the user sets as `position_authority` on paper_perps.

Instructions:
1. `init_config(...)` — admin. `init_check_stop_comp_def` — as in the template (circuit uploaded on-chain via `uploadCircuit` in tests/scripts).
2. `create_stop(ct_price, ct_is_tp, client_pubkey, nonce, slippage_bps)` — owner signs. Validate: trader account owned by venue program, `trader.authority == owner`, `trader.market == config.market`, `trader.position_authority == delegate PDA` (the client sends `paper_perps.delegate_trader(delegate_pda)` as an earlier instruction in the same transaction), position non-zero, `slippage_bps <= max`. Creates `GhostStop` (Armed). If a terminal-state stop exists for this trader, allow re-creating (close+init or reinit; your choice, keep it safe).
3. `check_stop(computation_offset)` — **permissionless** (any payer). Requires Armed (or Pending whose `pending_since_slot + pending_timeout_slots < now`), and `now >= last_check_slot + cooldown`. Reads the **mark from the paper_perps `Market` account on-chain** (deserialize with the venue's account type; verify owner and address == config.market) and `is_long` from the trader's `base_lots` sign (flat ⇒ set Retired, return Ok). The caller never supplies a price. Queue `check_stop` with args `x25519_pubkey(client_pubkey)`, `plaintext_u128(nonce)`, `encrypted_u64(ct_price)`, `encrypted_bool(ct_is_tp)`, `plaintext_u64(mark)`, `plaintext_bool(is_long)` (match the generated interface order — verify against `build/check_stop.idarc`). Pass the stop account as a writable callback account. Set Pending + pending fields.
4. `check_stop_callback` — `verify_output`; ignore (Ok, no state change) if the stop is not Pending or `pending_offset` doesn't match. Not fired ⇒ back to Armed, update `checks`, `last_check_*`, `low/high_checked_mark`. **No event on not-fired** (decision D1: silent not-fire). Fired ⇒ status Fired, `fired_mark = pending_mark`, `fired_slot`; emit `StopFired { stop, trader, mark, slot }`.
5. `execute_fired()` — **permissionless**. Requires Fired. Re-read trader: flat or side changed ⇒ Retired. Else CPI `paper_perps::place_market_order` closing the full `|base_lots|` on the opposite side, `reduce_only = true`, `limit_price` = `fired_mark × (1 − slippage)` for a long close (sell) / `× (1 + slippage)` for a short close (buy), signed by the delegate PDA via `invoke_signed` seeds. After the CPI reload the trader and **require base_lots == 0** (else error — whole tx reverts). Set Executed, `exec_price` (from mark × spread, or read back however paper_perps exposes it), emit `StopExecuted`.
6. `cancel_stop()` — owner only, any non-terminal status ⇒ Canceled (a late callback must then be a no-op). `close_stop()` — owner, terminal states only, returns rent.

Use checked math, clear error codes, and no `unwrap()` in program code.

## Tests (`tests/ghostline_mxe.ts`, run with `arcium test`)
The local validator must also load paper_perps: add it to `Anchor.toml` `[[test.genesis]]` (address = its declared program id, program = path to its built `.so`; build it first with `anchor build` in `../paper-perps`). Write an end-to-end test that:
1. init paper_perps market (mark 150_000000), register trader, demo_deposit, open a long of 10 SOL;
2. init ghostline config + comp def (upload circuit);
3. client encrypts `{price: 145_000000, is_tp: false}` with `RescueCipher` (as in the template) and sends `[delegate_trader(delegate PDA), create_stop(...)]` in one tx;
4. `check_stop` at mark 150 ⇒ callback ⇒ status Armed, checks=1, low=high=150;
5. `demo_move_mark` down in allowed steps to ≤145 ⇒ `check_stop` ⇒ Fired (event received);
6. `execute_fired` ⇒ trader flat, status Executed;
7. negative: owner cannot be impersonated on create; `execute_fired` on an Armed stop fails; cancel then late callback is a no-op (best effort).

Also add `scripts/keeper.ts` (ts-node): loops over all `GhostStop` accounts for the config's market; calls `check_stop` when Armed and either the mark is outside `[low_checked_mark, high_checked_mark]` (or no checks yet) or 30 s have passed since the last check (heartbeat); calls `execute_fired` when Fired. Env vars: `RPC_URL`, `KEYPAIR`, `CLUSTER_OFFSET`. And `scripts/setup.ts`: idempotently, against `RPC_URL` (default `http://127.0.0.1:8899`), init the paper_perps market (symbol "SOL-PERP", initial mark from an argument), the ghostline config, and the comp def + circuit upload. It must work against a persistent `arcium localnet` (which deploys this workspace's programs; make sure paper_perps is deployed there too via `[[test.genesis]]` or equivalent) and later against devnet. Document in README the exact commands to: start `arcium localnet`, run setup, run the keeper. Verify the localnet path works if you can (start it, run setup, run one check, then stop it). Do not run anything against devnet.

## Deliverables
- `arcium build` passes, circuit unit tests pass, and `arcium test` passes end to end (paste the final output). If `arcium test` can't run in your sandbox, say exactly why and what you ran instead.
- `README.md` in this folder: flow, accounts, instructions, what's MVP-reduced vs `docs/03-architecture.md` (no K-batching, no salted commitment binding, one stop per trader, mock venue), and how to run the keeper.
- Don't deploy, don't airdrop, don't change program IDs, don't touch files outside `onchain/`.
