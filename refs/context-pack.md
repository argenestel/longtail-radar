# Shroud: context pack (read fully before writing)

Working name: **Shroud**, "Private stops and private margin for Solana perps." Built on **Phoenix perps** (Ellipsis Labs, fully on-chain order book) and **Arcium** (MPC encrypted compute on Solana mainnet). Target: the Solana "Perps and Prediction Markets" hackathon (main track judged by Solana Foundation; partner judges World, Phoenix, Solflare; judging question: "could this be a real product people will actually use?"). It should also become a real startup. Time is not a constraint for the docs; quality and correctness are.

## The pain (evidence)
- On-chain perps are fully transparent: entry, leverage, liquidation price and stops are readable. On Hyperliquid, crowds organised public "whale hunts" against visible liquidation levels (a ~$420-520M BTC short, Mar 2025): https://cointelegraph.com/news/traders-targeting-hyperliquid-whales-significant-positions-trigger-liquidations-10x-research . Analysis calls the public tape a "public target list" and notes whales move to less transparent venues: https://cryptoslate.com/why-viral-public-whale-liquidations-are-becoming-a-real-trading-signal-on-hyperliquid/
- On CEXs, stops are private by default (held by the venue). On Phoenix they are on-chain: "Position stop losses use a per-trader, per-asset stop-loss account" (docs.phoenix.trade/sdk/orders). Anyone can read the trigger price.
- Solflare (judge) is pushing privacy: Private Mode (Nov 2026, built on Helius "Privacy Rings", hides balances and amounts) and Private Send (Mar 2026, unlinks sender and recipient via Houdini Swap). Solflare embeds Phoenix perps in its wallet (Aug 2026, 65+ markets, up to 25x, $15M in 6 days).
- Arcium says no dark pools exist on Solana yet (arcium.com/articles/request-for-products). Darklake claims "zk-Perps" on Arcium (unverified). Arcium ran Benchdot, a private hiring prediction market, on mainnet (Aug 2026).
- Phoenix stats: $5B+ cumulative perps volume by Nov 2026, 100+ markets including equities, commodities and pre-IPO perps; SOL and cbBTC accepted as collateral.

## Phoenix facts (verified from docs.phoenix.trade; local copies in refdocs/phx/)
- Trader account = PDA derived from (wallet authority, portfolio_index, subaccount_index). Cross-margin account at index (0,0); isolated subaccounts exist.
- **authority vs position_authority**: authority has full control (deposit, withdraw, orders, stops, `DelegateTrader`). `position_authority` is a trading signer recorded on the trader account. It can place and cancel orders and manage stops and conditionals, but CANNOT withdraw collateral or call DepositFunds, WithdrawFunds or DelegateTrader. Set with the on-chain `DelegateTrader` instruction, signed by the authority; the new position authority need not sign. Isolated child accounts copy the parent's position_authority on sync.
- Rise SDK: TS `@ellipsis-labs/rise`, Rust `phoenix-rise` (feature `cpi`, Pinocchio CPI helpers), REST/WS API at perp-api.phoenix.trade. Public repo github.com/Ellipsis-Labs/rise-public has an example on-chain program with CPI for PlaceMarketOrder, PlaceLimitOrder, PlaceStopLoss, CancelStopLoss, deposits and withdrawals, subaccount register/sync/transfer, and Hawkeye margin reads (`hawkeye::ViewMargin`). LiteSVM test fixtures: `phoenix-rise-litesvm-test`.
- Phoenix order CPI needs: Phoenix program id, log authority, global config, PerpAssetMap, trader signer (or delegated authority), trader account, orderbook, spline collection, plus dynamic `global_trader_index` and `active_trader_buffer` accounts. These are many accounts, so the transaction is large.
- Supported CPI contexts include RegisterTrader, SetTraderCapabilitiesDelegated, PlaceMarketOrder, PlaceLimitOrder, PlaceMarketOrderDelegated, PlaceMultiLimitOrder, CancelAll, CancelOrdersById, CancelAllPlusConditional, PhoenixDeposit, PhoenixWithdraw, TransferCollateral, TransferCollateralChildToParent, and stop-loss and conditional contexts.
- Native TP/SL: reduce-only, triggered on mark price. Market mode is IOC all-or-none with default slippage of 0.25% (TP) and 10% (SL). A bounded number of conditional orders per market.
- Margin, health and liquidation are documented in refdocs/phx/ (margin-math, account-health, liquidations, mark-price). Isolated vs cross margin.
- Order flags include reduce-only; market orders support last_valid_slot and min fill.

## Arcium facts (verified from docs.arcium.com; full copy at refdocs/arc/llms-full.txt)
- MPC network (Cerberus protocol, dishonest-majority: privacy holds if at least one node in the cluster is honest; aborts on detected fault). Live on Solana mainnet (Mainnet Alpha since Feb 2026; ARX token).
- Dev stack: Arcis (Rust circuits, `#[encrypted] mod`, `#[instruction]`), Anchor program with `#[arcium_program]`, `queue_computation(ctx.accounts, computation_offset, args, vec![Callback::callback_ix(...)], ...)`, `#[arcium_callback(encrypted_ix = "...")]` with `SignedComputationOutputs<T>` and `output.verify_output(cluster_account, computation_account)`. TS client `@arcium-hq/client` (x25519 key exchange + Rescue cipher, `RescueCipher`), `awaitComputationFinalization`, `subscribeComputations`.
- Types: `Enc<Shared, T>` (user + MXE can decrypt), `Enc<Mxe, T>` (only the MXE). `.to_arcis()` gives secret shares, `.from_arcis()` re-encrypts, `.reveal()` gives plaintext. Reveal and from_arcis cannot be inside conditionals; MPC control flow is data-oblivious (both branches execute). `Pack<[u8;N]>` for compact storage.
- Computations are queued to a cluster mempool and expire after 180 slots if not picked up (fee reclaimable). There is a priority fee (cu_price_micro). The callback CU limit is derived by simulation.
- **Callback transaction size limit: 1,232 bytes total** (Solana tx limit, shared with signatures and account keys). Large outputs must be kept small.
- Callback accounts can be passed (see "Callback accounts" docs). Computation definition accounts store compiled circuits.
- No published latency numbers. Assume seconds, not milliseconds, from queue to callback [unknown; must be measured].

## Design decisions already taken (challenge them if wrong, with reasons)
1. **Private stops (v1, core).** The user encrypts the trigger price client-side for the MXE and stores the ciphertext in a Shroud program account. The user's Phoenix trader account sets `position_authority` = the Shroud PDA (trading-only; it cannot withdraw).
2. **Two-step firing** (because of the 1,232-byte callback limit and Phoenix's big account lists):
   - (a) A permissionless `check` instruction reads the on-chain mark price itself (the cranker can't supply the price) and queues an MPC computation comparing the encrypted triggers with that price. The callback writes a revealed fired bitmask into Shroud state.
   - (b) A permissionless `execute` instruction, callable by anyone, CPIs a reduce-only IOC market order on Phoenix signed by the Shroud PDA with stored, bounded slippage, then marks the stop consumed. A keeper tip incentivises it.
3. **Batched checks:** one computation evaluates up to K encrypted triggers against the price and outputs a K-bit mask.
4. **Leakage stance:** a "not fired at price p" result reveals only what the still-open position already reveals. Only firing reveals the trigger region, and that is unavoidable. Decoys: every Shroud position gets a ghost record (possibly a dummy) so its existence reveals nothing.
5. **Backstop:** Phoenix's native liquidation always remains. Optionally keep a far-away public "catastrophe" stop.
6. **Private margin (v2 / stretch):** make public liquidation prices into decoys with a hidden reserve that tops up margin when price approaches liquidation. Problem: DepositFunds is authority-only and position_authority can't deposit. Options:
   - program-controlled trader accounts (custody vault; the program is the authority) with a pooled reserve and encrypted per-user allocations, or
   - TransferCollateral between trader accounts of the same authority (visible), or
   - user-signed fallbacks.
   Evaluate honestly.
7. Distribution: Solflare wallet integration and Phoenix Flight builder codes (fees). Business: a fee per fired stop and/or a builder-code rev share, later a private order layer (hidden size/iceberg, dark orders).

## Previous lessons
Avoid features a venue can add trivially, cold-start two-sided markets, capital pools, and legally toxic gambling. Privacy needs real cryptographic infrastructure; that is the moat. Be honest about the limits: positions and liquidation prices stay public in v1, and MPC latency and stale prices create slippage risk.
