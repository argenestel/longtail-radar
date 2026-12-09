# Shroud product checklist: volume and UX

Goal: a devnet perps venue people come back to and trade a lot on, with the best terminal UX we can ship.
Ordered by impact on volume. `[x]` done, `[~]` in progress, `[ ]` to do.

## P0: Stay up (no volume while the venue is down)
- [x] Production frontend on Vercel (root dir `app`, auto-deploys `main`, production public)
- [x] Operator in Docker (`onchain/ghostline_mxe/deploy/docker/up.sh`): isolated container plus a Tailscale Funnel sidecar at `shroud-api.tail1be00b.ts.net`; Vercel `/api` points at it (the Pi went offline on 2026-12-05)
- [ ] Move the operator containers to an always-on host (today they run on a laptop)
- [x] Keeper, oracle and funder topped up from the deployer (2026-12-05)
- [x] Keeper bot-check budget 90 → 6 per hour (bots only; people's stops stay uncapped) (~104 → ~8 SOL/month)
- [x] Operator auto-tops-up keeper and oracle from the funder (it already does this for bots)
- [ ] Alerts: uptime of `/api/health`, stale mark, and low balances (keeper, oracle, funder) to a channel the owner reads
- [x] In-app banner when the price feed, keeper or indexer is degraded (no external status page)

## P1: First trade in under a minute
- [x] Starter SOL: the operator drips a small, one-time amount of devnet SOL to new wallets (per-wallet, per-IP and daily caps), so nobody is sent to faucet.solana.com
- [~] One "Get started" flow in the ticket's main button: connect → starter SOL → create account + claim dUSDC + deposit, as few signatures as possible
- [~] Clear toasts for every action: pending, confirmed (fill price, size, explorer link), failed (plain reason and next step)
- [x] Pre-connect preview: ticket math against a $10,000 preview balance and the cyan private-stop line on the chart, instead of dashes
- [x] Reload test dUSDC whenever equity is low (today the faucet hides once collateral > 0)
- [x] Live updates right after a fill: refresh immediately, account subscriptions, optimistic rows (drop the 2.5 s wait)
- [x] Funnel analytics (visit → connect → funded → first trade → day 2) and browser error reporting
- [x] Leaderboard defaults to people, ranks by volume across all markets

## P2: Terminal UX (Hyperliquid-grade)
Ticket and positions (pure UI, ship first):
- [x] Size presets 25/50/75/100% of buying power, SOL ⇄ USD toggle, leverage chips 1/2/5/10×; fix the leverage figure to include the existing position
- [x] Bid/ask on the Long/Short buttons; slippage setting; reduce-only
- [x] Positions: notional, leverage, ROE %, close 25/50/100%, reverse, inline "edit private stop" (cancel + re-arm in one signature, breakeven chip)
- [x] Positions and equity across all markets (no "where did my position go" on market switch); deposit / withdraw drawer
- [x] Chart: OHLCV crosshair readout, 4h timeframe, drag the stop line to set the trigger, toggle public stops
- [x] Persist ticket preferences across market switches; keyboard shortcuts with a shortcut sheet
- [x] Trade history tab that persists (replaces the ephemeral Activity tab); compact bottom tabs for more chart
One-click trading:
- [x] Session keys: approve once, then trade without a wallet pop-up per order. Needed new paper_perps instructions (`open_session`, `place_market_order_session`, `close_session`), because private stops already hold `delegate_trader`; one-click orders pause while a stop is armed
Mobile:
- [x] Chart / Trade / Positions tabs with a sticky Long/Short bar and bottom-sheet ticket; one-row header
- [x] 44 px touch targets; no auto-focus keyboard in the market picker; tap tooltips; toasts at the top
- [x] Open-in-wallet links for Phantom and Solflare in-app browsers
Later:
- [ ] Private take-profit alongside the private stop-loss (needs a second stop account or a bracket circuit in ghostline_mxe)
- [ ] Private trailing stops (trail distance encrypted)
- [ ] Limit orders: only on the Phoenix (mainnet) path, not paper_perps

## P3: Growth loops
- [x] Trader profiles from the leaderboard (open positions, recent trades)
- [x] Alerts: stop fired, near liquidation, price level (browser notifications)
- [x] Weekly trading seasons on the leaderboard (volume and PnL, people only), with countdown and past winners
- [x] Shareable PnL card (image + link) after closing a trade, with the zero-leak proof; links carry a referral code
- [x] Referrals: `?ref=` recorded by the indexer; referrer leaderboard
- [x] Points for volume and private-stop use, shown in the header and leaderboard

## P4: Speed, quality, insight
- [~] SOL-PERP spread review: target 5 bps (markets.json), admin `set_half_spread` (capped at 100 bps and below maintenance) + `scripts/sync-spreads.ts`; **pending the devnet paper-perps upgrade, then `sync-spreads --apply`**. Spread column in the market picker shows the live on-chain value
- [x] Terminal chunk 590 → 335 KB gz: Arcium client (159 KB) and chart (59 KB) load on demand, Arcium PDAs derived locally (tested against the client); terminal CSS 95 → 72 KB gz (only used Radix colour scales). Wallet adapters still in the terminal chunk
- [x] Accessibility pass (scripted audit: names, labels, ids, headings, contrast, touch targets at 390/1440): one h1 per view, no heading inside the market button, 44 px coarse-pointer targets, LCP 0.4–0.8 s on a local build. Lighthouse itself not run (not installed)
- [x] `pnpm e2e` (app/e2e/trade.e2e.mjs): landing → connect → onboarding → open and close 0.1 SOL on devnet; Node-side signer limited to the app origin and programs; test wallet listed in the operator's test-wallets.json (kept off seasons and points)

## Dark: perps with fully hidden positions (docs/DARK-PERPS.md)
- [x] Circuits: execute / check / withdraw over an `Enc<Mxe>` position and an owner-only `Enc<Shared>` view; market index inside the encryption (all 8 marks in every computation); stops, take-profits and liquidations settle in MPC; 11 eval tests
- [x] Program on devnet (new MXE, cluster 456): accounts, faucet, shared vault, one pending computation per account with timeout, keeper cooldown, withdraw approved in MPC then `claim` (callback size limit)
- [x] Keeper: operator `dark` role, oldest-first checks within an hourly budget, ~5 min per account, clears stale pending, cranks claims
- [x] App `#dark`: wallet-signature viewing key, accounts, encrypted orders, triggers, close, deposit, withdraw + claim, decrypted position (PnL, liquidation, leverage, free collateral), "what the chain sees"; retries an order once when a keeper check holds the account
- [x] Hidden mode inside the trade terminal (replaces the separate `#dark` page, which now redirects): Standard / Hidden switch on the order ticket, auto-picked hidden account per market, post-order leverage and liquidation, Hidden tab in the bottom panel and phone Positions, decrypted levels on the chart in hidden mode only, own side state (nothing hidden goes to storage, URLs or analytics)
- [x] `pnpm e2e:dark` on devnet; devnet smoke script (`onchain/shroud_dark/scripts/smoke.ts`); 5–7 s per computation
- [ ] Localnet `arcium test` (blocked: host ufw drops Docker bridge → validator; needs `ufw allow from 172.20.0.0/16 to any port 8899:8900`)
- [x] One-click hidden orders: `open_session` authorizes a browser-held key (it co-signs, 24 h max, funded for fees in the same instruction) to send `execute_session` on all of the owner's hidden accounts; it cannot open, deposit, withdraw or claim; owner closes any time, anyone after expiry; Turn off returns the key's SOL (devnet test `scripts/session.ts`, e2e checks zero wallet signatures)
- [ ] Per-epoch aggregate open interest and solvency proofs; batching to blur request timing; cross-margin across markets

## P5: Mainnet path (see shroud-mainnet-plan)
- [ ] Audit; Arcium mainnet MXE; Squads for upgrade authority
- [ ] Phoenix trading phase 2 on `phoenix-mainnet`
