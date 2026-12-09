# Task: implement `paper_perps`, a mock perps venue for the Shroud devnet demo

You are working in an Anchor **1.0.2** workspace (already scaffolded; `anchor build` uses the pinned toolchain). Use the Solana CLI at `~/.local/share/solana/install/active_release/bin` (3.1.10): prepend it to PATH in every shell command. Build with `~/.avm/bin/anchor-1.0.2 build`. Tests use LiteSVM in `programs/paper-perps/tests/` (template already present) and run with `cargo test` after building the .so.

Read `../../docs/03-architecture.md` §1 and §3.5 and `../../docs/04-decisions.md` D7 for context. Shroud itself is a separate Arcium program (written later) that will CPI into this one. This program stands in for Phoenix perps on devnet, where Phoenix has no deployment. It must **copy Phoenix's permission model** so the Shroud adapter for Phoenix later swaps in cleanly.

## Requirements

Keep it small, readable and correct. One market is enough, but don't hard-code that in a way that prevents a second.

**Accounts**
- `Market` PDA `["market", symbol_bytes(8)]`: `admin`, `symbol [u8;8]`, `mark_price: u64` (USD with 6 decimals, i.e. micro-USD), `mark_updated_slot: u64`, `half_spread_bps: u16` (fill = mark ± spread), `max_mark_move_bps: u16` (per `demo_move_mark` call), `maintenance_margin_bps: u16`, `bump`.
- `Trader` PDA `["trader", authority, [index u8]]`: `authority`, `position_authority: Pubkey` (default = authority), `market`, `collateral: u64` (micro-USDC, mock), `base_lots: i64` (signed; 1 lot = 0.001 SOL; long > 0), `entry_price: u64` (micro-USD, volume-weighted), `realized_pnl: i64`, `sequence: u64` (increments on every position change), `bump`.
- `NativeStop` PDA `["stop", trader]`: `trader`, `trigger_price: u64`, `kind: u8` (1 = stop-loss, 2 = take-profit), `slippage_bps: u16`, `active: bool`, `bump`. **This is deliberately public**: it is the problem Shroud solves, and the demo decodes it.

**Instructions**
1. `init_market(symbol, initial_mark, half_spread_bps, max_mark_move_bps, maintenance_margin_bps)`: admin signs.
2. `demo_move_mark(new_mark)`: **permissionless** on purpose (demo market), but each call can move the mark at most `max_mark_move_bps` from the current mark. Updates `mark_updated_slot`. Emit an event.
3. `admin_set_mark(new_mark)`: admin only, no bound (to resync with real SOL price).
4. `register_trader(index)`: authority signs, creates `Trader`.
5. `demo_deposit(amount)`: authority signs; mints mock collateral (cap 100,000 USDC per call). Mock: no token transfer.
6. `withdraw(amount)`: **authority only** (position_authority must fail). Must keep equity ≥ initial margin if a position is open (use 10% initial margin; equity = collateral + unrealized PnL at mark).
7. `delegate_trader(new_position_authority)`: **authority only**. Sets `position_authority`. Passing the authority's own key resets it.
8. `place_market_order(side: u8 (0 buy, 1 sell), base_lots: u64, limit_price: u64, reduce_only: bool)`: signer must be `authority` **or** `position_authority`. Fill price = mark × (1 ± half_spread). Reject if the fill is worse than `limit_price` (buy: fill > limit; sell: fill < limit). If `reduce_only`, the order must reduce an existing position on the opposite side and may not exceed its size. Update entry price (VWAP on increase, unchanged on reduce), realized PnL on reduce (credited to collateral), `sequence += 1`. After any trade that increases exposure require equity ≥ 10% of notional. All-or-nothing (no partial fills). Emit a `Fill` event with trader, side, lots, price, remaining base_lots.
9. `place_native_stop(trigger_price, kind, slippage_bps)` and `cancel_native_stop()`: signer authority or position_authority.
10. `crank_native_stop()`: permissionless. If active and the mark has crossed (long SL: mark ≤ trigger; long TP: mark ≥ trigger; mirror for shorts), close the full position reduce-only at fill price bounded by `slippage_bps` from the trigger, deactivate. Else error `NotTriggered`.

Provide a pure helper module (`math.rs`) for PnL, equity, liquidation price (for a long: price at which equity = maintenance margin; for a short, mirrored), with unit tests. Use checked math everywhere (`i128` intermediates); no panics.

**CPI**: keep the default `cpi` feature working so another Anchor 1.0.2 program can depend on `paper-perps = { path = ..., features = ["cpi"] }` and call `place_market_order` with a PDA signer as `position_authority`.

**Tests (LiteSVM, Rust)**: at minimum
- delegate can place orders, cannot withdraw, cannot re-delegate;
- reduce-only rejects increases and oversize;
- limit price bound rejects bad fills;
- `demo_move_mark` bound enforced;
- native stop cranks only when crossed, and closes fully;
- PnL/entry math for a long round trip and a short round trip.

## Deliverables
- Code compiles with `anchor build`; `cargo test` passes. Paste the final test summary at the end of your answer.
- A short `README.md` in this folder: accounts, instructions, units, and "this is a mock venue; it is not Phoenix".
- Do **not** deploy anything, do not touch files outside `onchain/paper-perps/`, do not run `solana airdrop`, and do not change the program ID.
