# Shroud: Product and UX Specification

> **Source:** written by pi `gpt-6.2-astra` from the shared context pack. Where it conflicts with [04-decisions.md](04-decisions.md), the decisions doc wins.


## 1. The promise

**Set a stop on Phoenix without publishing the price where you plan to exit.**

A stop is supposed to be an instruction for later. On Phoenix, a native stop is also information available to other traders now: its trigger is recorded in a readable, per-trader, per-asset account. The problem isn’t that someone can see yesterday’s sale. It’s that they can see tomorrow’s decision.

**The moment of pain — illustrative scenario.** Mara is long 800 SOL from $152. Before boarding a flight, she sets a native stop at $148. A trader watching the market sees her stop among several near that price and sells into the weakness. The mark touches $147.96; Mara’s stop sells into a thin book. By the time she lands, SOL is back at $151. She can verify her fill, but not whether it would have happened without the hunt. Next flight, she considers leaving the position unprotected.

Shroud changes one thing about that story: before the move, a reader cannot look up **$148** in Mara’s stop account. It does not promise a different market path, an exact fill, or immunity from liquidation.

## 2. Who uses it

Willingness to pay below is a hypothesis to test with actual paid exits, not interview evidence.

| User | Job to be done | Buying test |
|---|---|---|
| Mara, mid-size Phoenix trader using Solflare mobile | “Before I put my phone away, set my exit, show me what’s still public, and tell me if the stop is actually being checked.” | Test $1 per successful exit. A surprise network or keeper charge would cost her trust faster than the dollar. |
| Ivo, fund trader evaluating Phoenix after trading on Hyperliquid | “Let me keep my exit level off public dashboards without handing my collateral to another venue. Give risk ops a permission record and a fill receipt.” | Test 0.5 bp of executed notional, capped at $25 per exit. Needs delegation review, latency percentiles and an export before funding a pilot. |
| Ren, prop trader managing directional inventory | “Give me a private overnight inventory exit, not a slower replacement for my intraday quoting engine.” | Test $49/month including 100 successful exits, external costs itemized. Requires machine-readable status and must not displace the desk’s existing trading signer without warning. |

## 3. Positioning and why now

| Alternative | What it buys | Decision against Shroud |
|---|---|---|
| CEX private stop | The public cannot inspect the trigger; the venue can. Familiar, venue-local execution. | Choose it if venue custody is acceptable and speed matters more than staying on Phoenix. |
| Phoenix native stop | Mark-triggered, reduce-only TP/SL without Shroud’s MPC round trip. | Choose it for latency or a public backstop. Its trigger is readable. |
| Hyperliquid | An established perps workflow and liquidity. Public positions and liquidation levels can attract attention. | Shroud is not a reason to migrate if hiding the **position** is the requirement. Liquidation visibility is not evidence about every kind of Hyperliquid stop. |
| No stop | No published instruction or automation fee. | The trader must be present to exit; liquidation is not a risk plan. |
| Split wallets | Makes aggregate exposure harder to attribute. | Each native stop is still readable; collateral and operations fragment. |
| OffMarket-style fresh wallets | Weakens links to a known identity. | An observer need not know the owner to read a trigger. Different privacy objective. |
| Darklake / other Arcium projects | A private venue could conceal more of the trade lifecycle. | Verify live functionality before comparing claims. Shroud uses existing Phoenix liquidity; no private counterparty network is needed for v1. |

**Why now:** Phoenix offers both the problem—a [readable stop account](https://docs.phoenix.trade/sdk/orders)—and the means to address it: delegated trading and a program-callable order path. Arcium makes an encrypted comparison possible without giving a keeper the plaintext. Solflare offers a distribution path to traders already using Phoenix. The [reported Hyperliquid whale hunt](https://cointelegraph.com/news/traders-targeting-hyperliquid-whales-significant-positions-trigger-liquidations-10x-research) demonstrates attention to visible risk levels, **not** proven demand for private Phoenix stops. The commercial test is whether traders repeatedly pay for privacy after seeing the added delay.

## 4. Product scope and privacy contract

| Release | Commitment | Boundary / release gate |
|---|---|---|
| **v1 · private stops** | Encrypt a stop-loss, take-profit, or paired bracket on-device. For a long, SL fires on sampled mark ≤ threshold and TP on mark ≥ threshold; reverse for shorts. Close the remaining position up to the armed quantity, reduce-only. A successful exit consumes its bracket. | One bracket per supported trader account and market. Position, size, entry, public liquidation level, delegation, stop record, check results and executions remain observable. No continuous price monitoring guarantee. |
| **v1.5 · Cover and backstop** | Opt-in, uniformly shaped records for participating positions, including dummy records; optionally add a distant **public catastrophe stop** through Phoenix. | Cover only helps insofar as creation, funding and check patterns are indistinguishable. The catastrophe stop is real, readable and may fire first. Show it on a separate chart line; never place one silently. |
| **v2 · Private margin** | Explore a hidden reserve that can top up margin before liquidation, making today’s public liquidation estimate a poor forecast of the final exit. | The published liquidation level is **real under current collateral**, not a fake price. The v1 delegate cannot deposit. A program-authority reserve changes custody; same-authority transfers leave a trail; a user-signed top-up requires availability. No launch until custody, transfer visibility and failed top-ups are independently reviewed. |
| **v3 · Private order layer** | Test hidden parent size and iceberg releases onto Phoenix before considering privately matched dark orders. | Child orders and Phoenix fills are public and may be correlated. Dark matching needs counterparties and separate market-integrity review. No v1 liquidity-pool dependency. |

**What actually fires:** A permissionless check reads the on-chain Phoenix mark, not a keeper-supplied quote. Arcium compares a batch of encrypted levels with that sample. A verified callback writes a compact fired mask. A separate permissionless execution transaction submits a bounded reduce-only IOC to Phoenix: the callback has a 1,232-byte transaction envelope and Phoenix needs many accounts. A fired bit is permission to attempt execution, not a fill.

**Persistent in-product disclosure:** “Hidden: your trigger price. Public: your position size, entry, liquidation level and Shroud activity. Check results can narrow the trigger range. Fills are public.”

## 5. UX principles

- **Make privacy inspectable.** Put **What you see | What the world sees** beside the position, not in Settings. The world view renders from public account data, not a blurred screenshot. Include the account link.
- **Separate knowledge from inference.** Show “Trigger: encrypted,” not “Invisible.” A non-fire at one mark and a fire at the next can bracket a threshold. Timing, record existence and position changes also convey information.
- **Identify whom the trader trusts.** Encryption happens on-device. Arcium’s privacy assumption requires at least one honest node in the cluster; computation can stall or abort. The Shroud program controls a trading delegate. Neither encryption nor a withdrawal restriction prevents losses from bad trades.
- **Use chain events as verbs.** “Armed,” “checked,” “fired” and “filled” mean different things. Display the sample timestamp and mark separately from callback time and current mark. Show measured median and p95 delay with window and sample count; before enough observations, say “Not enough samples.” Never animate an estimated fill.
- **Design for leaving.** Checking does not require an open browser. A new device without the private local receipt can still display public status, cancel or revoke. Offer encrypted receipt export; never send trigger inputs to analytics, crash reports or push notifications.

## 6. Screen flows and states

Desktop uses a position rail, chart and inspector. Solflare’s in-app browser uses the same state machine, one task per screen, with a sticky action above the safe area. After wallet approval or app suspension, re-read the signature and account state before offering a retry.

| Screen | Empty → loading → success | Error / recovery | Desktop / mobile treatment |
|---|---|---|---|
| **Connect** | “Explore a sample” or “Connect wallet.” Wallet selection → awaiting connection → abbreviated address and network. Connection requests no trading permission. | Rejection returns to read-only. Wrong network names the required network. | Desktop wallet picker; mobile opens Solflare’s provider or offers “Open in Solflare.” No automatic signature on return. |
| **Permission review** | Select Phoenix trader account; fetch authority, current trading signer and affected synced child accounts. Preview `DelegateTrader`: wallet authority signs; Shroud PDA becomes `position_authority`. Wait for confirmation, then verify the signer by reading the account. | If another delegate exists, name it and require explicit replacement approval. If scope cannot be verified, disable signing. Rejection leaves the existing signer intact. | Desktop before/after permission table; mobile full-page review with account identifiers above the sign button. |
| **Positions** | No positions: “Open a position on Phoenix.” While fetching, show placeholders, not zeros. Loaded rows show market, side, size, entry, mark, estimated liquidation, stop status and last check. | On stale data retain timestamped values, disable arming and offer refresh. Missing local receipt is “Level unavailable on this device,” not “No stop.” | Sortable rows / stacked cards; one **Set private stop** action per eligible position. |
| **Stop composer** | Choose SL, TP or both. Drag a chart line or enter price, % move from entry, or $ position P&L before fees/funding. For 800 SOL long from $152, −$3,200 = −2.63% ≈ $148. Price in market ticks is canonical; show rounding before signing. Review size, slippage cap, tip, estimated external costs and maximum service fee. Encrypt locally → sign registration → confirm record → **Armed · awaiting first check**. | Reject wrong-side/already-crossed levels, stale marks, unfunded tip or position change. Encryption/signature failure creates no active stop; on uncertain confirmation, look up the record before resubmission. | Desktop line handles plus numeric inspector; mobile drag after explicit “Move line,” with stepper, numeric keyboard and full-screen review. No drag ever signs. |
| **Spy view** | Before registration: public position only. Fetch public record → show ciphertext, trader link, mark samples, results, delegate, public parameters and any native stop. Owner view restores private local lines. | If RPC fails: “Public view unavailable,” never “Nothing visible.” | Side-by-side comparison / segmented switch. World mode removes private values from accessible labels as well. |
| **Armed monitor** | Before first verified result: “Awaiting first check.” Pending computation shows queue age. Example after callback: **“Checked 3s ago at $150.10 · not fired.”** Detail shows sampled slot and callback time. | Missed cadence or stale mark gets an amber age label; loss of RPC gets “Status unknown.” Never advance “checked” on a keeper heartbeat. | Desktop chart annotation / mobile status card with large last-sample age. |
| **Fired receipt** | Empty timeline before checks. Append **Check sampled → Fired → Execute submitted → Executed**, each confirmed event linked to its transaction; pending submission is labeled unconfirmed. Show sample mark, actual filled quantity, average price, fees and remaining position. | A failed execution ends in **Fired · not filled**, with chain reason and remaining exposure. No green check until confirmed fill. | Timeline drawer / standalone receipt with copyable transaction links. |
| **Edit, cancel, revoke** | Edit creates an encrypted replacement revision. Until confirmed, old terms remain live. Cancel invalidates the stop revision; it does not close the position. Revoke resets the Phoenix trading signer to the wallet authority and disables affected private stops. Verify on-chain before reporting success. | Stale callbacks cannot authorize a replacement revision. If execution wins the race, show the fill instead of “Canceled.” If signature is rejected, display unchanged state. | Desktop actions beside each stop; mobile action sheet. Account-wide revocation stays accessible from Permissions even without a receipt. |

**Execution rules and recovery**

- **MPC delayed:** Show age of the pending sample; reject expired samples. An unpicked Arcium computation expires after 180 slots. Queue a fresh mark check rather than treating expiry as a negative result. A price crossing between samples can be missed.
- **Keeper down:** Distinguish “No recent check” from “Fired · awaiting executor.” Offer permissionless **Request check** or **Submit execution** as appropriate, with network cost preview; either action can still fail. Never accept a user-entered mark.
- **Slippage exceeded:** Bind the cap to the sampled firing mark. For a long exit sampled at $148 with a 0.50% cap, do not sell below $147.26. Require the whole intended remaining quantity within bounds or no fill. Do not silently widen or re-anchor; offer new terms or a link to Phoenix to close manually.
- **Position resized, flipped or reopened:** Never increase the armed quantity. Revalidate side, position continuity, delegation and freshness before execution. Invalidate on flip, close/reopen or unverified continuity; require re-arming for the new position. Deduplicate concurrent executions.
- **Phoenix liquidated first:** Read Phoenix state; show “Liquidated before private stop execution” only with supporting event evidence, otherwise “Position closed outside Shroud.” Invalidate the record; no Shroud fill fee. A public catastrophe fill gets its own Phoenix receipt.

## 7. Microcopy

| Surface | Exact string |
|---|---|
| Website CTA | **Inspect a sample position** |
| Permission headline | **Shroud can close positions, never withdraw.** |
| Permission detail | “Phoenix grants trading authority, including placing and canceling orders. Shroud’s program uses it for bounded, reduce-only exits. It cannot deposit, withdraw or re-delegate. Trading can still lose collateral.” |
| Permission CTA | **Review DelegateTrader in wallet** |
| Existing signer | “This replaces your current trading signer: {address}. Its trading automation may stop.” |
| Trigger tooltip | “Compared with sampled Phoenix mark prices—not the last trade. A brief crossing can be missed.” |
| Slippage tooltip | “Worst price you accept relative to the sampled firing mark. A tighter cap can mean no fill.” |
| Tip tooltip | “Paid to the executor on a confirmed fill. A larger tip does not guarantee faster checks.” |
| Arm / success | **Encrypt & arm stop** / “Armed on-chain. Waiting for the first check.” |
| Delay warning | “Check overdue. Your position is still open. Last sample: {price} at {time}.” |
| Fired, no fill | “Your condition was met. No fill was confirmed within your price limit.” |
| Cancel confirmation | “Cancel this stop? Your position stays open. A transaction already in flight may execute first.” / **Cancel stop** |
| Revoke confirmation | “Remove Shroud as trading signer for {account}? {count} private stops will lose execution permission. Your Phoenix position stays open.” / **Revoke trading permission** |
| Verified revocation | “Revoked on-chain. Your wallet is the trading signer.” |

## 8. Visual direction

An annotated risk ledger, not a trading arcade. Warm paper `#F5F2E9`, ink `#192522`, deep teal `#185B52` for confirmed facts, ochre `#81530C` for delays and brick `#983D32` for exposure requiring action. Use a humanist sans for controls, a book serif for the website headline, and tabular monospace for prices, slots and signatures. Solid lines mean public levels; dashed lines labeled **PRIVATE** mean owner-only levels. Never encode state by color alone.

The landing page opens on the same sample position twice: one copy has Mara’s handwritten-style exit annotation, the public copy has the actual encrypted record. One 150 ms dissolve changes views; reduced-motion mode swaps immediately. Chart updates do not move the focused control.

```text
DESKTOP / COMPOSE
SOL-PERP  LONG 800       [What you see ●] [What the world sees]
152.00 ───────── ENTRY   │ Stop-loss          [148.00] USD
150.10 ────────● MARK    │ [Price] [%] [$ P&L]    −$3,200
148.00 - - - - ◇ PRIVATE │ Slippage [0.50%]   Tip [quote]
                         │ Worst exit at $148 sample: $147.26
Public: size, entry, liq │ [Review stop]

MOBILE / PUBLIC VIEW        MOBILE / EXECUTION RECEIPT
┌──────────────────────┐    ┌─────────────────────────┐
│ You | ● World        │    │ SOL-PERP · Executed     │
│ SOL-PERP  long 800   │    │ Check   $147.96  [tx ↗] │
│ Entry        $152.00 │    │ Fired   SL       [tx ↗] │
│ Est. liq     $132.40 │    │ Filled  800 SOL  [tx ↗] │
│ Trigger    encrypted │    │ Avg sale     $147.80    │
│ Record       [tx ↗]  │    │ Position left    0 SOL  │
│ Check result: public │    │ [View fee breakdown]    │
└──────────────────────┘    └─────────────────────────┘
```

## 9. Business model and distribution

**Charge for an exit, not a bit.** Quote a service fee when arming, charge once on confirmed execution, never on false checks, failed fills, cancel or liquidation. Itemize Phoenix fees, network fees, MPC checking budget and executor tip separately. Sponsor bounded checks in the pilot; show when sponsorship expires rather than silently stopping checks. Quote and reserve any service fee/tip outside Phoenix collateral with wallet approval; return unused amounts on cancel or expiry. Do not imply the trading delegate can debit the margin account.

**Pricing experiment:** Offer comparable cohorts $1 flat versus 0.5 bp capped at $25; disclose the plan before arming and honor it through the stop’s lifetime. Track repeat paid use and contribution after compute, including checks on stops that never fire. Test subscriptions only with desks firing often enough to benefit. Pursue Phoenix Flight builder-code attribution and revenue share subject to approval and verified support on delegated exits; model zero rebate until reconciled against real fills. Do not double-charge an undisclosed markup.

**First 100 funded users:** Recruit 30 active Phoenix traders via opt-in risk walkthroughs, 50 Solflare mobile traders via a browser pilot, and 20 desk users via design partners. Count an individual once, after a real position is armed and checked—not at wallet connect. Start with one liquid market, capped size and opt-in fees.

**Solflare path:** Working mobile-web flow → reviewed transaction previews, deep-link return and revocation on real devices → opt-in discovery placement → proposed “Private trigger” entry in the embedded Phoenix position sheet. No dependency on native placement for launch.

**Scorecard:** Weekly eligible traders → delegated → first verified check → second armed position within 30 days. Report check gaps, sample-to-callback and fire-to-fill p50/p95, fired-but-unfilled fraction by reason, effective slippage, fee per filled notional, subsidy per armed hour, revocations and mobile signature abandonment. Measure in aggregate without collecting plaintext thresholds. Expansion requires positive repeat paid use and sustainable cost per armed hour, not just high armed notional.

## 10. Three-minute demo

| Time | Beat | Evidence on screen |
|---|---|---|
| 0:00–0:20 | “Here is Mara’s next sale before she makes it.” | Open a native Phoenix stop account; highlight the readable price. Switch to the equivalent Shroud public record. |
| 0:20–0:50 | Connect in Solflare and grant permission. | Show account, previous signer, before/after powers and actual wallet preview. Return from signing without losing position context. |
| 0:50–1:20 | Set $148 on the chart; review the cap and tip; arm. | Owner sees the line; Spy view shows ciphertext **and** public size, entry and liquidation. Open the account link. |
| 1:20–1:50 | Watch a check without pretending it is a fill. | Show sampled mark, sample age, MPC pending state and verified result. Explain why a phone can be offline and why a crossing can still be missed. |
| 1:50–2:25 | Follow a crossed stop to its receipt. | Use a labeled recorded test run if the live market does not cross. Open distinct check, callback and Phoenix execution transactions; compare sample with fill. Never pass replay latency off as live. |
| 2:25–2:45 | Show the counterexample. | Replay a cap-exceeded receipt: position open, fee zero. Revoke in the live pilot account and read back the signer. |
| 2:45–3:00 | Ask for the pilot. | Show proposed fee, recruitment target and measured latency with sample count. Label all unmeasured numbers as targets. |

**Judge lens:** Phoenix sees a delegated reduce-only exit on its existing book, not an invented venue. Solflare sees a complete mobile signature, return and revocation loop. World sees that personal trading intent can stay private without identifying the trader; no World ID integration or uniqueness claim is needed for a stop. The Solana Foundation sees verifiable transactions, a credible first market and a repeat-use metric that tests whether this should exist.

## 11. Adoption risks and product responses

| Reason not to adopt | Response and decision rule |
|---|---|
| “I need an immediate exit.” | Show measured check gaps and fill delays beside the composer. Recommend a Phoenix native stop for latency-sensitive users. Suspend new arms on stale feeds or persistent queue delays; retain cancellation and manual exit links. |
| “Trading delegation is too powerful.” | Surface displaced signers and child-account scope before signing. Publish program identity, upgrade controls and independent review; cap the pilot. Do not onboard accounts whose permission scope cannot be explained. |
| “Observers can still work out my level.” | Make Spy view the primary proof. Disclose inference from checks and execution. Do not market anonymity or deploy dummy records until an external observer test supports the narrower cover claim. |
| “I lost my phone.” | Explain receipt backup at creation. On reconnect distinguish unavailable private details from inactive protection. Cancellation and wallet-authority revocation must work without local plaintext. |
| “My keeper or MPC cluster failed during volatility.” | Independent keepers, permissionless submission, overdue alerts, bounded freshness and a visible manual exit. Never route a private stop to a public one without a separate signature. |
| “Keeping a distant stop armed costs more than the exit earns.” | Track costs by armed hour, batch comparisons, bound sponsorship and quote renewals explicitly. Drop unviable markets rather than reducing cadence without notice. |
| “Phoenix may build this itself.” | Compete on demonstrated reliability, permission clarity, wallet distribution and auditable receipts. If traders prefer a native encrypted stop, offer the monitoring and wallet UX as an integration rather than adding a redundant delegate. |
