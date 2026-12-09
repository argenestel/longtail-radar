# Settling on Phoenix

Shroud runs on Solana devnet today, against its own test venue. The plan is for real trades to settle on [Phoenix](https://phoenix.trade) perps on mainnet, in two tracks:

- **Private stops on Phoenix positions.** A trader's position lives on Phoenix, and Phoenix's order book and margin engine run it. Shroud holds only the stop-loss, encrypted until it fires. The on-chain program is built, and its close path is tested against Phoenix's mainnet programs in a local simulator.
- **Hidden mode, hedged on Phoenix.** Positions stay fully encrypted against Shroud's vault, and only the vault's net exposure trades on Phoenix. This track is a design, not built. The vault, not Phoenix, stays the counterparty and margin engine for hidden traders.

| Stage | Status |
|---|---|
| Marks from Phoenix perps for all 8 devnet markets (posted by Shroud's relayer from `perp-api.phoenix.trade`) | **Live** on shroud.quest |
| `shroud_phoenix` on-chain program: private stops that close Phoenix positions | **Program built**, close path tested in LiteSVM; the MPC check is not yet run |
| Read-only Phoenix terminal: all 115 Phoenix markets with live marks, 24h stats and candles | **Built**, branch `phoenix-mainnet` |
| Client arming flow, keeper, Arcium mainnet run, multisig, audit | **Next** |
| Hidden mode hedged on Phoenix | **Design** (below) |

## 1. Private stops on Phoenix positions (program built)

`onchain/ghostline_mxe/programs/shroud_phoenix`, on the `phoenix-mainnet` branch, is a separate Anchor program and Arcium MXE. The devnet program and its test venue are unchanged.

1. **Arming.** The trader opens a position on Phoenix as usual. To arm a stop, they delegate trading on their Phoenix trader account to a per-trader Shroud PDA, using Phoenix `DelegateTrader`. The stop level is encrypted in the browser, in Phoenix ticks, with a fresh X25519 key for every stop. *The client side of this flow is not built yet.*
2. **Checking.** A keeper asks Arcium to compare the encrypted level with the Hawkeye mark. The mark must be at most 150 slots old, and the program reads it itself: callers never supply a price. While the stop is not hit, its level stays encrypted. Once MPC finds it hit, the level is public in that callback's transaction data, even if the callback is then discarded or the close fails.
3. **Firing.** The PDA places a Phoenix market order that is immediate-or-cancel, reduce-only and all-or-none. The limit is the tighter of the slippage bounds around the fired mark and the current mark, capped by the live slippage limit. The bound is before fees. After the call, the trader account and Hawkeye must both show the position flat.
4. **The trust boundary.** Phoenix itself stops the delegate from withdrawing or re-delegating, and the owner can revoke the delegation at any time. Phoenix would still let the delegate open new exposure: only Shroud's program prevents that, by sending nothing but reduce-only closes. That is why the program must be audited and controlled by a timelocked multisig before mainnet.

### Tested
These tests ran in LiteSVM, loaded with the deployed mainnet Phoenix, Ember and Hawkeye programs:
- closes of a long and of a short
- a trader with resting orders (order placement only)
- stale marks, expired fires and reopened positions
- the all-or-none slippage bound
- pause and guardian rules, and revoked delegation
- canonical trader-index accounts
- transaction size with an address lookup table

A close uses about 132k compute units, or 147k for a trader with resting orders.

### Not tested yet
- `check_stop` and the MPC callback. They can't run in LiteSVM, so the tests write the fired stop directly.
- A real Arcium mainnet run.
- Partial liquidity.
- Liquidations, ADL and market halts while a stop is fired.
- Whether Phoenix keeps the trader account in sync for hot traders in those paths.

The full design and audit questions are in [`docs/08-phoenix-adapter.md` on `phoenix-mainnet`](https://github.com/argenestel/ghostline/blob/phoenix-mainnet/docs/08-phoenix-adapter.md).

## 2. Hidden mode, hedged on Phoenix (design, not built)

On devnet, hidden mode is pool-priced, like GMX or Jupiter Perps. Every fill is at the oracle mark plus or minus a half-spread, against Shroud's house vault, and the market, side, size, stops and PnL are encrypted. Sending each hidden trade to Phoenix would make it public, so only the vault's **net** exposure goes there:

1. **Trading.** Traders trade hidden against the vault as on devnet.
2. **Batch netting.** Each batch, an Arcium circuit updates the vault's net exposure per market from that batch's encrypted changes, and reveals one number per market.
3. **Hedging.** The vault's own Phoenix trader account trades that net amount, to bring the vault back toward delta-neutral.
4. **Settlement.** Hedge PnL and Phoenix funding flow back to the vault. Hidden traders are paid from the vault, as they are today.

### Open problems (each must be solved before this ships)
- **Pricing.** Fills at a fixed mark ± spread, with the hedge only later, invite traders who are faster than the mark to trade against the vault. Large orders also pay a flat spread while the vault crosses real depth. Fees need to scale with size and utilization, or fills should clear at the batch's realized hedge price.
- **Privacy of the aggregate.**
  - Counting "enough accounts per batch" can be faked with throwaway accounts, so the threshold must count notional above a minimum per account.
  - One account that dominates the flow can still be read across batches.
  - Deposits, withdrawals and transaction timing on Solana are public and can be correlated.
- **The revealed hedge can be front-run.** It needs tight limits, randomized slicing and private routing.
- **Privacy vs. solvency.** Rolling a small batch forward leaves the vault unhedged for longer. There must be a hard time and size limit, after which the vault stops taking new net exposure.
- **Two margin pools.**
  - When hidden traders win, the vault's Phoenix account loses margin and can be liquidated or hit by ADL unless collateral is moved across in time.
  - When they lose, the gains sit on Phoenix while withdrawals come from the vault.
  - This needs rebalancing rules, buffers, withdrawal limits and circuit breakers for a Phoenix halt.
- **Stops and liquidations inside batches.** Executing them immediately leaks them, and waiting for the batch risks bad debt. Margins and an insurance fund have to cover the gap.
- **Hedges that don't fill.** Partial fills need carried-over residuals and a pause on new hidden opens when Phoenix depth or status fails.
- **Scope.** The netting circuit and the hedger would join the audit.

## Before mainnet
1. The client arming flow: Phoenix trader discovery, `DelegateTrader`, tick conversion. Then a mainnet indexer, and a keeper with an address lookup table and a dedicated RPC.
2. An Arcium mainnet MXE for `shroud_phoenix`, with the circuit hash checked against the audited one, and an end-to-end run with real MPC.
3. The upgrade authority and admin handed to a Squads multisig with a timelock, and a guardian key that can pause.
4. An audit of `shroud_phoenix`, the circuits and the client encryption.

Shroud is not affiliated with Phoenix. The devnet app uses test funds only.
