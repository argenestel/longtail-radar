# Paper Perps

This is a mock venue for the Shroud devnet demo. It is not Phoenix. It uses simulated collateral and fills every accepted order in full against a configurable spread around the mark.

## Accounts and units

| Account | PDA seeds | State |
| --- | --- | --- |
| `Market` | `"market"`, eight symbol bytes | Admin, mark price and update slot, half spread, demo move limit, maintenance margin |
| `Trader` | `"trader"`, authority public key, one-byte index | Owner authority, position authority, market, collateral, signed lots, average entry, realized PnL, position sequence |
| `NativeStop` | `"stop"`, trader public key | Public trigger price, kind, slippage, and active flag |

Prices are micro-USD per SOL. Collateral uses mock micro-USDC, and PnL uses micro-USD at the same scale. Each lot is 0.001 SOL. Positive lots are long and negative lots are short. Spreads, price bounds, and margin rates use basis points, with 10,000 bps equal to 100%. Fills and average entry round down to whole micro-USD. Realized PnL truncates toward zero. Margin checks use unrounded unrealized PnL and mark notional.

## Instructions

| Instruction | Authorization and effect |
| --- | --- |
| `init_market` | Admin creates a market and sets its initial mark and risk parameters. |
| `demo_move_mark` | Anyone can move the mark within the market's per-call bound. |
| `admin_set_mark` | Market admin can set any positive mark. Both mark update instructions record the slot and emit `MarkUpdated`. |
| `register_trader` | Owner registers a trader for a market and starts as its position authority. |
| `demo_deposit` | Owner credits up to 100,000 mock USDC per call. |
| `withdraw` | Owner debits mock collateral. An open position must retain equity of at least 10% of mark notional. |
| `delegate_trader` | Owner sets the position authority. Passing the owner's key resets delegation. |
| `place_market_order` | Owner or position authority signs. A buy (`0`) fills at mark plus half spread and a sell (`1`) fills at mark minus half spread, subject to the order's limit. Reduce-only orders must oppose the position and fit within its size. New or increased exposure must meet 10% initial margin. Each fill increments the trader's sequence and emits `Fill`. |
| `place_native_stop` | Owner or position authority creates or replaces the public stop. Kind `1` is stop-loss and `2` is take-profit. The signer funds account creation. |
| `cancel_native_stop` | Owner or position authority deactivates the stop. |
| `crank_native_stop` | Anyone can close the full live position when the mark reaches the active trigger on the appropriate side. Execution must stay within the trigger's adverse slippage bound. A successful fill deactivates the stop. |

Orders that would realize a loss larger than available collateral are rejected. The checked `math` module provides PnL, equity, and maintenance liquidation prices for display. The venue has no liquidation instruction.

An Anchor 1.0.2 caller can enable the `cpi` feature and use `paper_perps::cpi::place_market_order` with a PDA signer delegated as `position_authority`. For local verification, use the Solana 3.1.10 CLI on `PATH`, run `~/.avm/bin/anchor-1.0.2 build`, then run `cargo test`.
