# 04 · Design decisions

Three specs were written independently: architecture (Codex `gpt-6.2-sol`), product and UX (pi `gpt-6.2-astra`), and threat model (pi `grok-4.6`). They disagree in places. This file records each conflict, the decision, and why. Where this file and another doc disagree, this file wins.

---

## D1. The privacy contract: what a watcher can learn

**The conflict.** The original context pack claimed that a "not fired at price p" result reveals nothing beyond what the open position already shows. The threat model (§3.2) shows that's false. Every check that doesn't fire at a mark above the liquidation price narrows the range where the stop can be. As the market walks toward the stop, the range keeps shrinking. "Omission is a result": even a check that writes nothing still tells observers the stop didn't fire at that mark.

**Decision.** We state the contract in terms of what a watcher can *know*, and we show it live in the product.

> For a long stop-loss, a watcher can know only that your stop sits somewhere between your public liquidation price and the lowest mark Shroud has checked since you armed it. Nothing narrower, until it fires. (For a take-profit it is mirrored: above the highest mark checked.)

Today, by contrast, a Phoenix native stop gives the watcher the exact price.

**Why this is the honest product.** A hunter profits only if they know how far to push. A public stop tells them exactly. A private stop leaves them the whole band between liquidation and the lowest checked mark. When the band is wide, pushing is a gamble. When the market has already walked most of the way there, the band is narrow, but by then the market got there on its own. The entropy left in the band, not the change in it, is the protection. The UI shows this band in the **Spy view** as a shaded zone, so the user sees exactly what a watcher could infer.

**Consequences for v1:**
- **Silent not-fire.** The callback writes queue entries only for set bits. There are no per-stop "checked" events and no published zero masks beyond what the Arcium callback payload itself contains. Silent and explicit zeros carry the same information because of the omission channel, but silence avoids handing out a ready-made dashboard.
- **The comparator stays encrypted.** `is_tp` and the comparison direction are hidden inside the circuit (already in the architecture §4.2), so a watcher doesn't know whether to search above or below the mark.
- **No public trailing stops** in v1. A trailing stop that re-encrypts every tick is a public trail. A trailing stop computed inside the MXE is v2.
- We do **not** market decoys or anonymity in v1. Decoys only work when records are default-on for every trader on a distribution surface, such as Solflare (threat model §10.4).

## D2. Batching is for cost, not privacy

**The conflict.** The context pack treated batched checks (K stops per computation) as a privacy mechanism. The threat model says that while the check instruction lists the stop accounts, the batch is K separate leaks.

**Decision.** v1 keeps the architecture's K=4 by-value bucket design, for cost and simplicity. **v1.5** moves to a packed per-market ciphertext blob plus opaque fire tickets, so a check touches one account and doesn't publish a user list. Membership is already public in v1 through each user's `create` transaction, so packing only helps together with sponsored or relayed creates and default-on records. It ships together with the Solflare integration.

## D3. The public catastrophe stop

**The conflict.** The product spec says never place a public backstop silently, so it's opt-in. The threat model says to make it the default, because "optional means the users who need it will turn it off."

**Decision.** **On by default, never silent.** The composer pre-fills a public Phoenix-native stop a fixed distance beyond the private stop (default: halfway between the private stop and liquidation). It's drawn as its own solid line labelled public, and the review screen lists it as a separate Phoenix transaction the user signs. The user can remove it with one tap. Rationale: MPC latency and missed crossings are real (architecture §8), and a CEX-style "hidden stop plus exchange-side hard stop" is the safe norm.

## D4. Fee model

**The conflict.** The product spec charges per confirmed exit and never on checks. The threat model says that earning on fires is a conflict of interest that will be called out.

**Decision.** **No fee that depends on a stop firing.** Shroud can't influence firing (it's a deterministic circuit over the user's own encrypted level and an on-chain mark), but perception matters for a privacy product, and the real cost driver is *checking*, not firing.
- **Pilot:** free, with sponsored checks and visible sponsorship limits.
- **Launch:** a flat price per armed stop-day (covers the MPC check budget), plus Phoenix Flight builder-code revenue share on ordinary volume. Executor tips stay an open race anyone can win.
- We'll run the product spec's pricing cohorts against per-armed-day pricing and keep whichever gives sustainable cost per armed hour.

## D5. Private margin is research, not v1 or v2 scope

Both the architecture (§10) and the threat model (§7, §10.6) reject a pooled or custodial reserve. A private effective liquidation price would need Phoenix to recognise private collateral inside its own risk engine, and no such interface exists.

**Decision.** Private margin becomes **"private top-up policy"**: a per-user, capped native-SOL reserve with permissionless `SyncNative` (architecture §10), plus a user-signed USDC fallback. Research track only. We never claim a "fake" or "decoy" liquidation price; the public liquidation price is real under current collateral.

## D6. Market scope for launch

The threat model (§3.2) shows that on thin Phoenix markets (pre-IPO, single-name equities, commodities) the book component can become the median of the mark price, making it pushable. Phoenix mark = median(adjusted oracle, book price, external exchange price) ([Phoenix: Mark price](https://docs.phoenix.trade/phoenix/margin-and-risk/mark-price.md)).

**Decision.** Launch markets are **SOL, BTC and ETH only**. Each new market needs a mark-parity check (architecture §11 risk 3) and an oracle/exchange-component health check.

## D7. Authority envelope

The Phoenix `position_authority` is a full trading signer. Phoenix won't restrict it to reduce-only; Shroud must (threat model §5).

**Decision.** These are program invariants, enforced in `execute_fired` and covered by tests:
1. It only ever issues `PlaceMarketOrder` with reduce-only, IOC and all-or-none at full live size, on the opposite side of the live position.
2. The price bound is the intersection of the sampled-mark bound and the fresh-mark bound, and is never wider than the configured `max_slippage_bps`.
3. Post-CPI, the position must be flat or the whole transaction reverts.
4. There's no instruction that places limit orders, opens positions, or cancels user orders.
5. The upgrade authority is a multisig behind a **timelock** of at least 72 hours. A guardian can pause but not upgrade. This answers the Drift hack, which ran on pre-signed admin transactions and a zero-timelock migration.
6. If `SetTraderCapabilitiesDelegated` can restrict the delegate to reduce-only on the deployed build **[unverified]**, use it as defence in depth.

## D8. Visual direction

The product spec proposed warm paper with a book serif and monospace numbers. That's a widely used default look, so we won't use it. We keep its strongest idea: **solid lines are public levels, dashed lines are private**, and state is never shown by colour alone. The site uses a **cyanotype** language: a cyanotype print only shows what was exposed to light, which suits a product about what stays unexposed.

## D9. Language

Use the product spec's verbs consistently: **armed, checked, fired, filled**. "Fired" never means "filled". A fired stop that doesn't fill is shown as "Fired · not filled", with the reason.
