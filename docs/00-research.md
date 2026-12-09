# 00 · Research and evidence

How we got to Shroud, what is verified, and what is still open. Every claim links to its source. Unverified claims are marked **[unverified]**.

## 1. How we got here

We explored and rejected about a dozen ideas for the Solana *Perps and Prediction Markets* hackathon, using three outside models (Codex `gpt-6.2-sol`, pi `gpt-6.2-astra`, pi `grok-4.6`) as brainstormers, debaters and red-teamers.

| Idea | Why it was dropped |
|---|---|
| Glidepath: leveraged perps on event probabilities | Price gaps before the cutoff exceed posted margin, and someone has to fund that gap. It needs capital we don't have. |
| Exit router for the Predict pm-AMM | Real but modest. Routing saves only the 2% fee; price impact from decaying liquidity can't be routed around. Predict has little real volume. |
| Pyth resolver for Predict | Predict's own #1 suggested idea, so it's crowded. |
| Streamer markets | Crowded (CRSHMARKET raised $4.3M; Parti × Polymarket; Betcast; Totem; Billion) and carries gambling, legal and platform risk. |
| Liquidation alerts ("Phoenix Guard") | A feature Phoenix or Solflare can ship in a sprint; third-party tools already exist (LQID Watch, Notifi, Otomato). |
| Venue watchdog after the Drift hack | Rejected by the founder. |
| Dead-man switch, atomic spot+perp, friend bets, 15-minute up/down markets, fee covenant | Already native elsewhere, saturated, or too small. |

**The filter we ended with:** build something incumbents can't add overnight. That means it needs real cryptographic infrastructure, solves a documented pain, runs on existing liquidity, and fits the judges.

## 2. The pain: on-chain perps are a public target list

- **Visible liquidation levels get hunted.** In March 2025, crowds organised a public hunt against a ~$420–520M BTC short on Hyperliquid, whose entry, leverage and liquidation price were all public ([Cointelegraph / 10x Research](https://cointelegraph.com/news/traders-targeting-hyperliquid-whales-significant-positions-trigger-liquidations-10x-research), [Decrypt](https://decrypt.co/310220/crypto-traders-hunting-521-million-bitcoin-whale?amp=1)).
- **Analysts call it out explicitly.** The public tape becomes a "public target list", and large traders respond by fragmenting exposure or moving to less transparent venues ([CryptoSlate](https://cryptoslate.com/why-viral-public-whale-liquidations-are-becoming-a-real-trading-signal-on-hyperliquid/)).
- **Stops are private on a CEX and public on Phoenix.** A centralized exchange holds your stop-loss privately. On Phoenix, "position stop losses use a per-trader, per-asset stop-loss account" ([Phoenix docs: Orders](https://docs.phoenix.trade/sdk/orders.md)): an on-chain account anyone can read.
- **Prediction markets have the same problem.** Polymarket positions are trackable by anyone ([Orbscan](https://cryptobriefing.com/orbscan-tracks-polymarket-trader-positions/), [Arkham](https://info.arkm.com/polymarket-analytics)). StarkWare shipped [OffMarket](https://cryptobriefing.com/starkware-offmarket-private-polymarket-trading/) to unlink identities, which is evidence of demand for privacy in on-chain trading.

## 3. Why now, and why these judges

| Signal | Evidence |
|---|---|
| Phoenix perps are live and growing | Launched Dec 2025; $5B+ cumulative volume and 100+ markets by Nov 2026; SOL and cbBTC accepted as collateral ([Solana Compass](https://solanacompass.com/projects/phoenix), [Crypto Briefing](https://cryptobriefing.com/phoenix-enables-sol-as-collateral-for-perpetual-futures-trading/)) |
| Solflare embeds Phoenix perps | Aug 2026, 65+ markets, up to 25×, $15M in six days ([Solana Compass](https://solanacompass.com/news/solflare-perps-hits-15m-in-six-days-as-phoenix-trades-wallet-channel-gains-traction)) |
| Solflare is pushing privacy | Private Mode, Nov 2026, built on Helius Privacy Rings ([Solana Compass](https://solanacompass.com/news/solflare-launches-private-mode-with-helius-hiding-wallet-balances-and-payment-amounts)); Private Send, Mar 2026 ([FF News](https://ffnews.com/news/solflare-launches-solanas-first-wallet-native-privacy-aggregator)) |
| Encrypted compute is live on Solana | Arcium Mainnet Alpha since Feb 2026 ([The Block](https://www.theblock.co/post/387564/)); Benchdot private prediction market, Aug 2026 ([Solana Compass](https://solanacompass.com/news/arciums-benchdot-markets-goes-live-on-solana-with-767m-in-alpha-stake-volume)) |
| The gap is open | Arcium: no dark pools exist on Solana today ([Arcium RFP](https://www.arcium.com/articles/request-for-products)) |
| Security is front of mind | The Drift hack, Apr 2026, ~$285M, used social-engineered pre-signed durable-nonce transactions and a zero-timelock admin migration ([TRM Labs](https://www.trmlabs.com/resources/blog/north-korean-hackers-attack-drift-protocol-in-285-million-heist), [The Hacker News](https://thehackernews.com/2026/04/drift-loses-285-million-in-durable.html)) |

Hackathon brief: one judging question, "could this be a real product that people will actually use?" Main-track partner judges are **World, Phoenix and Solflare**. The $50K main track is split across six places.

## 4. Verified building blocks

### Phoenix ([docs.phoenix.trade](https://docs.phoenix.trade))
- **`position_authority`** is a trading-only delegate recorded on the trader account. It can place and cancel orders and manage stops, but **cannot withdraw** collateral or call `DepositFunds`, `WithdrawFunds` or `DelegateTrader`. It is set with `DelegateTrader`, signed by the authority ([Accounts](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts.md), [SDK Accounts](https://docs.phoenix.trade/sdk/accounts.md)).
- **CPI-ready Rust SDK** `phoenix-rise` (feature `cpi`, Pinocchio helpers). Typed contexts include `PlaceMarketOrder`, `PlaceLimitOrder`, `PlaceMarketOrderDelegated`, `CancelAll`, `PlaceStopLoss`, `PhoenixDeposit`, `TransferCollateral` and `hawkeye::ViewMargin`. There is a public example program and LiteSVM fixtures ([On-Chain Programs](https://docs.phoenix.trade/sdk/on-chain-programs.md), [rise-public](https://github.com/Ellipsis-Labs/rise-public)).
- **Native TP/SL** is reduce-only and triggers on mark price. Its market mode is IOC all-or-none with default slippage of 0.25% (TP) and 10% (SL) ([TP/SL](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss.md)).

### Arcium ([docs.arcium.com](https://docs.arcium.com))
- Arcis Rust circuits; Anchor `#[arcium_program]`; `queue_computation(...)` with callback instructions; `#[arcium_callback]` with verified signed outputs.
- `Enc<Shared,T>` can be decrypted by both the user and the MXE; `Enc<Mxe,T>` only by the MXE. `.reveal()` makes a value public. Control flow is data-oblivious.
- Queued computations **expire after 180 slots**, and the fee is reclaimable.
- **Callback transaction limit: 1,232 bytes.**
- MPC protocol "Cerberus": privacy holds if at least one cluster node is honest, and it aborts on detected faults.

## 5. Competitive landscape

| Who | What | Overlap with Shroud |
|---|---|---|
| Phoenix native TP/SL | Public on-chain stops | The thing we make private |
| Hyperliquid | Fully transparent perps; whale hunts | The cautionary tale |
| CEXs (Binance, OKX) | Private stops held by the venue | The UX bar, but custodial |
| Darklake | Claims "zk-Perps" on Arcium **[unverified]** | Closest; must check status |
| StarkWare OffMarket | Fresh wallets per Polymarket position | Hides identity, not stops; not Solana |
| Arcium Benchdot | Private hiring prediction market | The same stack proven on mainnet |

## 6. Open questions, to be resolved on day 1

1. Arcium queue-to-callback **latency** and **fee per computation** on mainnet and devnet. Not published.
2. Can a Shroud PDA act as Phoenix `position_authority` and sign `PlaceMarketOrder` through `invoke_signed`? The docs imply any pubkey works; we need to prove it in LiteSVM.
3. Which **mark price** source our check should read on-chain, so it matches what Phoenix uses for its own triggers.
4. Can Phoenix's account list plus our accounts fit in one transaction with address lookup tables?
5. Darklake's actual status.
