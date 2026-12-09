# Shroud: Threat Model and Privacy Analysis

> **Source:** written by pi `grok-4.6` from the shared context pack. Where it conflicts with [04-decisions.md](04-decisions.md), the decisions doc wins.


Adversarial review of private stops (v1) and private margin (v2). Claims about Phoenix and Arcium are checked against local copies of `docs.phoenix.trade` (`refdocs/phx/`) and `docs.arcium.com` (`refdocs/arc/llms-full.txt`). Anything not in those sources is marked **[unverified]**.

This document attacks the design, not the pitch. The headline finding: **the v1 leakage stance is false as stated.** A public per-stop "not fired at mark \(p\)" bit is a running bound on the hidden trigger. That bound is strictly tighter than the already-public liquidation price whenever \(p\) is still away from liquidation. Batching does not fix it while bucket membership is public. Silent not-fire plus existence decoys that are default-on (not opt-in) are the actual privacy design.

---

## 1. Assets, security goals, non-goals

### 1.1 Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| Encrypted trigger (price, side of inequality, optional size, optional TP vs SL) | Shroud PDA ciphertext + Arcium shares during a check | This is the only thing v1 claims to hide. On Phoenix it is otherwise a public per-trader stop-loss account (`refdocs/phx/phoenix_matching-engine_take-profit-stop-loss.md`; context pack). |
| Fired bitmask / FiredQueue | Shroud state, written by the Arcium callback | Authority to spend the user's position via reduce-only IOC. |
| `position_authority` delegation | Phoenix trader account | Shroud PDA can place/cancel orders and manage conditionals; it cannot withdraw (`refdocs/phx/phoenix_collateral-and-accounts_accounts.md`). |
| User collateral and positions | Phoenix trader PDA `(authority, portfolio_index, subaccount_index)` | Not held by Shroud in v1. Still the blast radius of a Shroud bug, because trading authority is delegated. |
| MXE key shares and cluster BLS/callback signing key | Arx nodes in the bound cluster | Full cluster collusion decrypts every `Enc<Mxe, _>` value and can produce cluster-signed callbacks. |
| Upgrade / MXE / cluster-migration authority | Shroud operator key(s) | Can replace program logic or move the MXE to a cluster the operator controls (`arcium migrate-cluster`; cluster binding is an explicit MXE-authority action). |
| Keeper tips, builder-code fees, fired-stop fees | On-chain fee accounts | Incentive surface: a keeper or operator that is paid on fire is paid to fire. |
| private margin v2 reserve (if shipped) | Program-owned Phoenix accounts and/or a pooled vault | Custodial capital. Different product, different threat model. |

### 1.2 Security goals (ranked)

1. **User funds safety.** Shroud must not be able to withdraw, cannot open risk-increasing exposure, cannot close at unbounded prices, cannot flip a position, cannot place resting orders. A program bug or a malicious upgrade must have a hard on-chain envelope: reduce-only, mark-bounded slippage, size ≤ current position, short `last_valid_slot`. Collateral remains under the user's Phoenix `authority`.
2. **Confidentiality of trigger parameters until fire.** Ciphertexts and MPC traces must not reveal the trigger. On-chain events other than a successful fire must not give a tighter bound on the trigger than the public position already gives (entry, size, side, mark, leverage, liquidation / maintenance threshold via Hawkeye).
3. **Execution integrity.** If mark crosses the hidden trigger, a reduce-only close (or partial, if that is the user's size policy) is attempted against Phoenix at a precommitted slippage. The cranker cannot supply the comparison price. A failed or stale check must not be convertible into a forged fire.
4. **Liveness, subordinated to (1) and to Phoenix.** Checks and executes make progress under an honest permissionless crank. They will not beat Phoenix's native liquidation path, and they must not try. 180-slot computation expiry, cluster abort, and multi-second MPC latency are accepted failure modes with a public backstop.

### 1.3 Non-goals (v1)

- Hiding that a wallet is a Phoenix trader, or hiding side, size, entry, leverage, funding, or liquidation price. Those are already on the Phoenix trader account and in Hawkeye views (`ViewMargin`, liquidation-price simulation in `sdk_on-chain-programs.md`).
- Hiding that a wallet opted into Shroud, unless decoys are default-on for the whole distribution surface (Solflare). Opt-in decoys do not hide opt-in.
- Sub-slot or even sub-second stops. Arcium queue → execute → callback is **seconds, not milliseconds** in the context pack; no published latency numbers exist in the Arcium copy we have.
- Availability against a dishonest-majority cluster that aborts, against Solana congestion, or against Phoenix pausing a market.
- Making Shroud a mixer, a dark pool, or a hidden-position venue.
- Protecting users who set slippage so wide that the book can legally dump them (Phoenix's own default SL slippage is **10%**, TP **0.25%**, IOC all-or-none — `phoenix_matching-engine_take-profit-stop-loss.md`).
- v2 hidden margin. That is a custody product. It is analyzed in §7 and recommended against as a v1 stretch.

### 1.4 Trust boundaries

```
user wallet  --authority-->  Phoenix trader account (collateral, positions)
     |                              ^
     | DelegateTrader               | CPI PlaceMarketOrder (reduce-only)
     v                              |
Shroud program  --PDA as position_authority--+
     |  ciphertext in GhostStop PDA
     |  queue_computation
     v
Arcium program / MXE  -->  Cluster (Cerberus)  -->  signed callback
     ^
     | permissionless check / execute
keeper / any searcher
```

Phoenix is trusted for matching, margin, and liquidation. Arcium is trusted for "at least one honest Arx node in the bound cluster" (privacy + detect-and-abort integrity). Shroud's program is trusted for the envelope in §5. The operator is **not** trusted with plaintext triggers, and must not be able to choose a cluster that falsifies that.

---

## 2. Adversaries

Capabilities are what the chain actually gives them, not what the whitepaper hopes.

### 2.1 Stop hunters / whale hunters

The Hyperliquid "public target list" pattern (context pack: ~$420–520M BTC short, Mar 2025). They read trader accounts, Hawkeye liquidation estimates, Shroud PDAs, FiredQueue, and every check callback. They have capital. They will move thin books. They do not need to break MPC if the **application** leaks bounds.

Win condition: know \(S\) tightly enough to (a) push mark through \(S\) and sandwich `execute_fired`, or (b) know there is **no** stop above liquidation and size the hunt to \(L\).

### 2.2 MEV searchers

See `execute_fired` in the mempool (or after the callback lands and before execute). They cannot withdraw. They can:

- Back-run or front-run `execute_fired` to capture the keeper tip.
- Sandwich the reduce-only IOC on Phoenix's book inside the slippage bound (Phoenix matching is a fully on-chain order book; self-trade prevention does not apply across distinct trader accounts — `phoenix_matching-engine_order-types.md`: `Abort` / `CancelProvide` / `DecrementTake` on **self**-crosses).
- Insert size at the bound and fade it after the IOC.

Win condition: extract spread from the forced close. User's stop still fires; fill quality dies.

### 2.3 Malicious keeper

Anyone can call permissionless `check` and `execute`. A "malicious keeper" is not a privileged role unless the program accidentally makes it one.

- **Delay execute** after a public fire bit: opens the sandwich window, or waits for a wick to reverse (user gets a bad fill or a fill they no longer want).
- **Starve check** on a bucket: liveness failure. Permissionless fallback is the mitigation; fee/tip design is the incentive.
- **Spam check**: drain whoever pays MPC fees (base CU price × definition CUs + priority + callback reserve — Arcium "Pricing and incentives").
- **Selective checking**: only check buckets whose fire would tip them, skip others. Permissionless competitors close this only if tips exceed cost.

A keeper employed by Shroud that is also paid a **fee per fired stop** has a direct conflict: fire eagerly, including on stale or borderline bits.

### 2.4 Malicious or colluding Arx nodes

Cerberus is dishonest-majority, detect-and-abort (`refdocs/arc/llms-full.txt`, MPC protocols): privacy holds if **at least one** cluster member is honest; on detected fault the computation **aborts** rather than returning a corrupted result. Authenticated shares + cluster-signed callbacks.

| Collusion | Privacy of triggers | Integrity of fire bits | Liveness |
|---|---|---|---|
| \(t < n-1\) dishonest | Holds | Forgery should abort | May abort (liveness hit) |
| All \(n\) dishonest | Broken (they reconstruct) | They hold callback signing key; they can sign arbitrary outputs **[operationally true if the cluster key is a threshold of the members; treat as broken]** | They can also stall |
| Cluster authority invites only operator-owned nodes | Equivalent to all-\(n\) | Equivalent to all-\(n\) | Operator liveness |

Stake gates (1,000 ARX to activate; 1,000–10,000 ARX cluster floor) raise Sybil cost; they do not make an operator-owned permissioned cluster honest.

### 2.5 Shroud operator

Holds, unless explicitly given up:

- Program **upgrade authority**.
- MXE authority (`init-mxe` requires the program's current upgrade authority; immutable programs cannot init a fresh MXE — deployment docs).
- `migrate-cluster` (reconstructs MXE keys on a destination cluster; MXE unavailable during migration).
- Cluster invitation influence if they run or are the cluster authority.
- Fee routing, builder codes, keeper inventory, and the Solflare distribution switch.

This is the Drift-shaped adversary (§5.4): social engineering of admin keys, not a cryptographic break.

### 2.6 Phoenix itself (Ellipsis Labs + protocol)

Phoenix sees every position, mark, liquidation, and the Shroud CPI. It cannot decrypt Arcium ciphertexts. It **can**:

- Change mark construction, slippage clamps (docs already clamp TP/SL during RWA internal pricing periods), liquidation parameters, or CPI account lists.
- Censor at the matching layer only insofar as the chain allows (it is a program, not a sequencer in the CEX sense). **[unverified]** whether any admin freeze exists on Phoenix perps.
- Ship native **private** stops tomorrow. That is a business risk, not a theft risk. It is also why Shroud must not be a thin wrapper around `PlaceStopLoss`.

Treat Phoenix as honest-but-transparent and as a platform-risk counterparty, not as an MPC party.

### 2.7 Chain analysts

`getProgramAccounts` on Shroud, Phoenix trader PDAs, Ember deposits (`EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy`), Flight builder codes, fee payers, computation accounts, callback txs. They correlate create/update/cancel timing with position opens, funding prints, and Twitter. They do not need to move the book.

### 2.8 Regulators

Phoenix/Solflare perps already geofence US/UK (context pack). Shroud inherits that surface. They care about: unlicensed brokerage, facilitation of US persons, whether "hidden triggers" looks like a dark pool or an insider-trading aid, AML on any v2 pooled reserve. They do not need to read ciphertexts if the operator is a US person or the frontend is.

---

## 3. Leakage analysis

Notation for a long stop-loss (the whale-hunt case). Short SL and long/short TP are the same argument with the inequality flipped. Phoenix native rules (`phoenix_matching-engine_take-profit-stop-loss.md`):

| Position | TP fires | SL fires |
|---|---|---|
| Long | mark ≥ TP | mark ≤ SL |
| Short | mark ≤ TP | mark ≥ SL |

Let \(M_t\) be mark at slot \(t\), \(L\) the public liquidation mark (Hawkeye / local margin binary search in `sdk_margin.md`), \(S\) the hidden SL. For a long, any rational \(S\) satisfies \(L < S < M_{\text{now}}\) (strictly: \(S \le M_{\text{now}}\) after a gap-down). The public position already advertises \(L\).

### 3.1 What each on-chain event reveals

Assume GhostStop PDAs are enumerable and fields other than the ciphertext are plaintext (market, owner, status, slippage bps, keeper tip, size policy, bump). If any of those are moved into the ciphertext, say so in the implementation; until then treat them as public.

| Event | Public inputs | Reveals | Worse than the open position? |
|---|---|---|---|
| **Program / MXE init** | cluster_offset, upgrade authority, fee accounts | Who operates Shroud, which cluster, admin keys | N/A (protocol metadata) |
| **register_user / DelegateTrader** | user authority, trader PDA, new `position_authority` = Shroud PDA | Wallet uses Shroud; that trader account's orders may now be signed by the PDA | **Yes.** Opt-in is a flag. Phoenix positions without Shroud are distinguishable. Default-on decoys at Solflare are the only real fix. |
| **create_ghost_stop** | PDA existence, market, ciphertext+nonce+user x25519 pubkey (`Enc<Shared>` layout), rent payer, timestamp | (1) This market has a Shroud record. (2) Ciphertext size / packing. (3) Timing vs the position open. Does **not** by itself reveal \(S\) if encryption and nonces are correct (fresh 16-byte nonce; no reuse — Arcium limitations). | **Existence / timing, yes.** Creating a stop 2 seconds after opening a 25× long is a behavioral leak: the stop is probably tight. Randomized delay and default dummy records reduce this. |
| **update_ghost_stop** | New ciphertext, same PDA | User is online; they changed \(S\) (or size/slippage). If updates cluster when \(M_t\) moves, the update is itself a trailing-stop oracle. | **Yes.** A trail that updates every 0.5% is a public trail with encrypted values — the *cadence and direction of updates* reconstruct the trail. |
| **cancel_ghost_stop** | Close/zero status | They had something they no longer want. Cancelling into a move is equivalent to "I was about to get tagged." | **Yes** if timed with mark. |
| **check_bucket** (queue) | Bucket id, included GhostStop accounts, on-chain mark read, computation_offset, fee payer, priority price, 180-slot expiry | (1) Which stops are co-batched. (2) Exact \(M_t\) used. (3) Who paid. (4) That a comparison is in flight. Cannot inject \(M_t\) if the program reads mark itself — good. | Co-batching is a graph: repeat checks reveal the stable membership set. Fee payer clusters operators vs users. |
| **check callback, no fire** | If it writes a public 0-bit, or writes nothing while membership is known | **Running bound on \(S\).** See §3.2. | **Yes, whenever \(M_t\) is still away from \(L\).** This is the central bug in the context-pack leakage stance. |
| **check callback, fire** | Fired bit / FiredQueue pubkey / market / \(M_t\) | \(S\) is on the fired side of \(M_{\text{check}}\). Combined with the last not-fire, \(S\) is in a bracket of width \(\lvert M_{\text{fire}} - M_{\text{last_ok}}\rvert\). | Unavoidable at fire. Bracket width is a **design choice** (check cadence). |
| **execute_fired** | Phoenix `PlaceMarketOrder` accounts, side, size, bound, fill, tip payment | Confirms the stop was real (not a dummy). Size if not "whole position". Fill vs mark = realized slippage. | Size already public on the trader account if policy is "close all." Partial size policy, if plaintext, is extra. |
| **Failed execute / partial fill** | Error logs, remaining position, consumed flag | Whether the stop is spent. If consumed on partial, remainder is naked. If not consumed, retry. | Operational, not a trigger leak. |
| **Computation expiry (180 slots)** | Fee reclaim, no callback | Check did not run. No new bound, but liveness hole (~72s at 400ms/slot; slot time **[unverified]**). | No extra \(S\) leak. |
| **Aborted computation** | Failure callback (static), half of execution fee not refunded (queue-ordering docs) | Cluster unhappy. Retry pattern may be visible. | No \(S\) leak if abort does not return a partial mask. |
| **Timing of keepers** | Slot of check vs slot of mark move | How close Shroud tracks Phoenix. Predictable cadence = predictable fire slot. | Enables sandwich timing. |
| **Account existence / rent** | `getProgramAccounts` | Set of Shroud users, markets, dummy vs real **if dummies are distinguishable** (different size, never-updated nonce, zero tip). | Dummies that do not look like real accounts are not dummies. |
| **Fee payments** | SOL for rent, MPC charges, tips, builder codes | Graph linking wallets, keepers, operator. | Identity, not \(S\). |
| **Catastrophe public SL** (optional backstop) | Native Phoenix stop account | A public trigger at \(S_{\text{cat}}\). | Intended. Place it at or barely above \(L\), otherwise it re-creates the target list. |

`Enc<Shared, T>` is decryptable by the **client that did the x25519** and by the MXE cluster acting together. It is **not** decryptable by other users. Do not put many users' triggers under one Shared key. `Enc<Mxe, T>` is the right type for any aggregated state (batch permutation, dummy flags). User readback of their own \(S\) should be client-local (they encrypted it) or an explicit re-encryption circuit to `Enc<Shared>` for that user — never `.reveal()` of \(S\).

Arcis will not let you `.reveal()` or `.from_arcis()` inside a secret-dependent branch (both branches run; reveal is a global side effect). The check circuit must select bits data-obliviously and reveal **only** the bits you have already accepted as public. Revealing a K-bit mask is a K-bit leakage budget. Spend it on fires, not on non-fires.

### 3.2 Binary search, walking the mark, and the false leakage stance

**Claim in the context pack:** *"a 'not fired at price \(p\)' result reveals only what the still-open position already reveals."*

**Counterexample (long SL).** Position public data: side long, size \(Q\), entry \(E\), liquidation \(L = 85\,000\), mark \(M = 98\,000\). Hidden \(S = 92\,000\).

A public not-fire at \(M_t\) means \(\neg(M_t \le S)\), i.e. \(S < M_t\). After not-fires at 98k, 96k, 94k, 92.2k the adversary has \(S \in (L, 92.2k) = (85k, 92.2k)\). The open position only gave \(S \in (85k, 98k]\) (and in practice "probably below entry"). The checks removed **72% of that interval**. Information gain in bits, treating \(S\) as uniform on the remaining tick range:

\[
\Delta I = \log_2\frac{M_{\text{now}} - L}{M_{\text{last_ok}} - L}
= \log_2\frac{13000}{7200} \approx 0.85\ \text{bits}
\]

after those four prints — and unbounded as \(M_{\text{last_ok}} \downarrow L\). When \(M_{\text{last_ok}} = L + 1\) tick, non-fire says there is **no stop above liquidation**. That is exactly the whale-hunt question, and the open position did **not** answer it.

**Can they binary-search without trading?** Only if the program accepts a caller-supplied price. The design forbids that (check reads mark on-chain). Good. Do not regress this. Do not let a remaining account or a "test harness" instruction pass `p`.

**Can they binary-search by pushing mark?** They must move Phoenix **mark**, not last trade. Mark is the median of (1) adjusted oracle, (2) book median of best bid, best ask, last trade, (3) weighted median of external perp prices (`phoenix_margin-and-risk_mark-price.md`). Moving (2) alone does not move the median of three if (1) and (3) are intact. On SOL/BTC this is expensive. On thin Phoenix markets (pre-IPO, single-name equities, commodities — context pack: 100+ markets) (1) or (3) may be stale, missing, or themselves thin, so (2) can become the median. Treat **thin-market mark manipulation as in-scope**.

Even without manipulation, **the real market walks**. A keeper that checks every \(N\) slots as BTC trends down is an involuntary binary search at the resolution of the move. Hunters do not need to push; they watch.

**When is non-fire *not* extra leakage?** Only if one of these holds:

1. No public per-stop result is observable (including by omission — see below).
2. The only not-fire you ever emit is at some \(p \le L\), which is useless because Phoenix is already liquidating.
3. The record is an indistinguishable dummy that never fires, **and** the hunter's prior that this user has a real stop is not already ~1.

(3) fails for paying, updating users. (1) is the actual requirement.

**Omission is a result.** If user \(U\) is publicly in bucket \(B\), `check_bucket(B)` runs at \(M_t\), and FiredQueue does not contain \(U\), that **is** not-fire(\(U\), \(M_t\)). Batching across users does not help while the account list on the check instruction is public (it has to be: those accounts are the ciphertexts). K-bit masks with public slot maps are K independent leaks.

### 3.3 Quantifying "worse than the open position"

Let \(I_0 = (L, M_{\text{open}}]\) be the interval implied by a long + public liq. Let \(I_t = (L, M_{\text{last_ok},t})\) after silent-looking checks. Extra leakage exists iff \(\lvert I_t\rvert < \lvert I_0\rvert\), i.e. **any** not-fire at a mark still above \(L\).

Expected extra bits if checks sample the path of \(M_t\) every \(\Delta\) dollars on a monotone move from \(M_{\text{open}}\) to \(S\):

\[
\mathbb{E}[\Delta I] = \log_2\frac{M_{\text{open}} - L}{S - L}
\]

For a stop halfway from mark to liq, that is 1 bit. For a tight stop (\(S - L \ll M_{\text{open}} - L\)), several bits — enough to know the hunt will tag a stop **before** \(L\), which changes whether you hunt at all.

Phoenix's own liquidation path is also public and uses the same mark. Shroud cannot hide "this account dies at \(L\)." It can only hide "this account **chooses** to die earlier, at \(S\)." That is the entire product. Non-fire prints give that away gradually; fire prints give it away at once.

### 3.4 Fixes that actually work (and ones that do not)

**Does not work**

- **Batching with a public membership list.** See omission.
- **Opt-in dummy records.** The dummy-less population is the one hunters care about.
- **"Not fired reveals nothing because the position is still open."** The position being open is exactly the observation. Combined with \(M_t\), it bounds \(S\).
- **Encrypting \(S\) but plaintext `is_stop_loss` / side.** Then hunters only search one ray.
- **Revealing the mask to the keeper only**, off-chain. The keeper is an adversary (§2.3). Also the callback is on-chain.

**Works, in order of leverage**

1. **Silent not-fire.** Callback writes FiredQueue entries **only** for bits that fired. Do not write a public 0-mask. Do not emit per-stop "checked" events. Accept that omission + public membership still leaks (next item).
2. **Break the omission channel.** Either:
   - **Default-on indistinguishable records** for every Solflare/Phoenix user the frontend touches, including users with no stop, with identical account size, nonce distribution, update heartbeat, and tip fields; dummy flag lives in `Enc<Mxe, bool>` and the circuit data-obliviously forces bit=0; or
   - **Secret membership**: bucket composition is `Enc<Mxe, _>` and the check instruction does not list user PDAs (hard on Solana: the ciphertexts must be readable by the MXE). Practical variant: one fat per-market blob of packed ciphertexts (`Pack<[u8; N]>` — Arcis packing docs) so a check touches **one** account, not a user list. Fired output is a list of **opaque tickets** (PRF of slot id under MXE key) that `execute_fired` re-opens in a second tiny circuit or against a preimage the user/keeper presents. Cost: extra computation; 1,232-byte callback budget is the constraint.
3. **Delayed / batched reveal of fires.** Accrue fires inside `Enc<Mxe, _>` for \(T\) slots, then emit tickets in a shuffle. Hunters learn \(S\) in a time bucket, not at the exact slot. Hurts execution (more slippage). Use only as additive defense.
4. **Randomized check cadence + jittered dummy checks** on markets with no real need. Raises cost of using check timing as a signal. Does not stop a monotone walk bound if omission exists.
5. **No public trailing updates.** Re-encrypt on a schedule independent of \(M_t\), or trail **inside** MXE state (`Enc<Mxe>`) with a circuit that takes public \(M_t\) and a hidden offset. An on-chain update-every-tick trailer is a public trailer.
6. **Fee-payer hygiene.** Operator-sponsored checks so user wallets are not on every computation. Standard relayer privacy; not cryptographic.

**Circuit note.** Dummy vs real must not change circuit timing; Arcis already runs both branches. Do not `.reveal()` the dummy flag. `ArcisRNG` can pad dummy fire tickets that `execute_fired` will reject against empty positions — but a dummy fire that hits the chain and fails is distinguishable. Better: never emit a ticket for dummies.

### 3.5 Residual leakage after the fixes

Even with silent not-fire, fat per-market blobs, and default-on dummies:

- Fire + execute reveals a bound on \(S\) and that the record was real. Unavoidable.
- A user who never fires all the way to \(L\) is consistent with dummy **or** \(S \le L\) (economically a missing stop). Hunters still have \(L\).
- Create/cancel without decoy heartbeats leaks liveness of intent.
- Encrypted size that is "always full position" is redundant with the trader account; partial closes should stay encrypted until execute, at which Phoenix sees the size anyway.

That residual is the honest product: **CEX-like private triggers, public positions.**

---

## 4. Execution integrity

### 4.1 Price source

Shroud must compare against the **same mark Phoenix uses for native TP/SL** (`When triggers fire`: "evaluated against the market's mark price"). Do not use last trade, oracle alone, or a keeper-supplied value.

How to read it on-chain in the check instruction is an implementation detail the architecture spec must pin (market account vs Hawkeye). If Shroud reads a different field than the matching engine, hunters will move the one you read. **[unverified in these files:** exact account offset for mark]. Until that is pinned in LiteSVM against a native `PlaceStopLoss` fire, treat source mismatch as P0.

Mark-manipulation hardness is the 3-way median (§3.2). Residual attack: desync oracle vs book vs external perps on a thin listing, or oracle staleness so two of three components freeze and the third (book) becomes king. Phoenix's own write-up lists "oracle delays or network issues" as a thing mark construction tries to blunt — not as a thing it eliminates.

### 4.2 Stale check vs execute price

Two-step firing exists because Arcium callbacks share Solana's **1,232-byte** tx limit with signatures and account keys (`developers/limitations`: `OutputTooLarge` otherwise), and Phoenix `PlaceMarketOrder` account lists are large (`sdk_on-chain-programs.md`: Phoenix program, log authority, global config, PerpAssetMap, trader, orderbook, spline collection, dynamic `global_trader_index` and `active_trader_buffer`, …). So:

1. Check reads \(M_{\text{check}}\), MPC compares, callback writes tickets.
2. Later, `execute_fired` CPIs IOC at \(M_{\text{exec}}\).

MPC latency is unpublished; context pack says assume seconds. Queue expiry is **180 slots** if never promoted (`Lifecycle of an Arcium computation`). Failure is a first-class outcome: half of base+priority execution fee is not refunded; callback reserve is still paid (`queue-ordering-and-fault-handling`).

Failure modes:

| Sequence | User effect |
|---|---|
| Fire at \(M_{\text{check}}\), price reverts before execute | Stop sells the wick. Native Phoenix SL can also do this, but Shroud's delay is larger. |
| Fire at \(M_{\text{check}}\), price runs | IOC walks the bound; more slippage than native. |
| Check expires / aborts, price through \(S\) then \(L\) | Shroud never fires; Phoenix liquidation / backstop / ADL runs (`phoenix_margin-and-risk_liquidations.md`). This is the designed backstop, not a substitute for a working check. |
| Callback fire bit lands, execute starved | Public target with a known bound and a pending IOC. Worst MEV window. |

Mitigations: keep the fire bit **off** the public FiredQueue until execute is in the same atomic tx as the reveal — **you cannot**, because the callback tx cannot fit the Phoenix CPI. Next best: callback writes a PDA ticket; `execute_fired` is Jito-bundled with the sandwich-hedge **[unverified whether keepers will do this]**; short `last_valid_slot` on the IOC so a delayed execute dies instead of filling at a stale bound; **re-check mark at execute** and abort (or re-queue) if \(M_{\text{exec}}\) is no longer on the fired side of \(S\). That last one needs \(S\) again → either trust the ticket's stored \(M_{\text{check}}\) and a max-drift, or a second MPC (adds latency). Practical v1: store \(M_{\text{check}}\) on the ticket, require \(|M_{\text{exec}} - M_{\text{check}}| \le \delta\) with \(\delta\) ≤ user slippage, else re-queue. Drift abort must not consume the stop.

### 4.3 Keeper timing

Permissionless execute means the first searcher after the callback wins the tip. That is good for liveness and bad for the user: the winner is the party best at MEV, not at fill quality. Separate **tip** (paid to whoever lands execute) from **fill** (user's slippage). Do not let the executor choose slippage or size; those are committed on create.

Do not pay the operator a success fee that the operator-keeper can inflate by firing on max-drift tickets.

### 4.4 Front-running `execute_fired` and sandwiching the IOC

Phoenix market orders are IOC; native SL market mode is IOC **all-or-none** with default 10% slippage. Shroud must not be weaker than native:

- **AON / min-fill = full size** (Phoenix FOK is "IOC with minimum fill constraints"). Partial IOC + "mark consumed" is how you strip a stop and leave a stump.
- **Bound from on-chain mark at execute**, user cap, protocol cap (≤ native 10% SL, and much tighter on liquid markets).
- **Reduce-only** flag, always, in program-constructed packets, not in user args.
- Self-trade prevention does not stop an attacker on another trader account.
- Address lookup tables belong on `execute_fired` (v0 tx). Callbacks that cannot use ALTs stay tiny (bitmask / tickets only) — this is the two-step rationale.

A sandwich against a reduce-only sell: attacker lifts bids / plants a new best bid at the bound, stop fills at the bound, attacker dumps. Defense is tightness of the bound and AON (if they cannot fill the whole size at the bound, the order voids and the stop retries). AON + thin book = missed stop. That is the correct trade against theft; the backstop is Phoenix liquidation.

### 4.5 Griefing checks

`check` is permissionless and each call `queue_computation`s. If the **victim** pays, this is a drain. If the **caller** pays base+priority+callback reserve, spam costs the spammer and only hurts liveness by crowding the **cluster mempool** (priority markets are per-cluster, not global — pricing docs).

Required:

- Caller pays computation charges.
- Per-bucket cooldown in Shroud (e.g. cannot queue if a computation is in-flight or last success < \(N\) slots).
- Cap concurrent computations per market.
- On expiry, payer reclaims the computation fee (lifecycle docs); do not also debit the user.

Without cooldown, an attacker with a fat fee payer can crowd the cluster so honest checks hit 180-slot expiry. That is a liveness attack on Shroud, not on Phoenix.

### 4.6 Computation expiry (180 slots) and preprocessing

Queued, never promoted: expire, reclaim, retry. Once execution starts, Cerberus abort ≠ expiry: no corrupted mask, no success callback; failure callback is static. Retry. Cerberus also needs **preprocessing material**; starvation looks like stall, not a wrong bit (`mpc-protocols`).

180 slots is the wrong timescale for a 25× position on a fast market. State this in the UX: Shroud is a **privacy layer with liquidation as the real backstop**, not a replacement for native SL on high leverage. Optional public catastrophe SL at ~\(L\) is not optional for anyone who would otherwise be wrecked by a 72s hole.

### 4.7 Partial fills, position flips, consume semantics

Native: SL executes for **full position size at that moment**; flipping invalidates TP/SL (`take-profit-stop-loss.md`). Shroud should:

- Read current position at execute (not the size at create).
- Reduce-only, so a vanished position no-ops.
- Consume the ticket only on AON success (or on explicit user cancel).
- Treat a position flip as invalidate (user/authority must recreate). Otherwise a long-SL ticket can fire into a short.

Phoenix "bounded number of active conditional orders per market" does not cap Shroud tickets, but Shroud should cap per-trader per-market tickets to 1 SL + 1 TP unless there is a product reason. Multiple tickets are a leakage and an execution-ordering mess.

---

## 5. Authority risk

### 5.1 What `position_authority` can actually do

Phoenix (`phoenix_collateral-and-accounts_accounts.md`, `sdk_accounts.md`):

- `authority`: deposit, withdraw, orders, stops, `DelegateTrader`, subaccount lifecycle.
- `position_authority`: place/cancel orders, manage stops and conditionals. **Cannot** `WithdrawFunds`, `DepositFunds`, `DelegateTrader`. Isolated children copy parent `position_authority` on sync.
- Some same-authority collateral transfers may allow a position-authority signer; they cannot move collateral **out to the wallet**.

`DelegateTrader` is signed by `authority`; the new position authority does **not** sign. Users can be delegated **into** Shroud by their own wallet (expected) and can be delegated **away** by their own wallet (revoke). Shroud cannot re-delegate.

Blast radius of a Shroud bug or hostile upgrade is therefore **trading**, not withdrawal. Trading is enough to steal.

### 5.2 What a bug can do

| Action | Possible with PDA signer? | Steal vector |
|---|---|---|
| `PlaceMarketOrder` without reduce-only | Yes, if the program builds that packet | Open exposure, flip, buy the attacker's ask at unbounded slippage |
| `PlaceLimitOrder` / `PlaceMultiLimitOrder` | Yes, if called | Rest a bid/ask at a stupid price; attacker takes it. Or cancel-worthy risk-increasing orders that push the account toward Phoenix cancel/liq tiers |
| `CancelAll` / `CancelOrdersById` | Yes | Strip the user's maker orders so a hunt has a clean book |
| `PlaceStopLoss` (native, public) | Yes | Publish a stop, defeating the product; or place a native SL that fires against the user |
| `PlaceMarketOrder` reduce-only, slippage 100% | Yes | Dump the full position into a thin book / attacker bid |
| Wash vs **self** | Limited | Phoenix STP: default `CancelProvide` on self-cross. User's own accounts under the same trader PDA will not fill themselves. |
| Wash vs **attacker** | Yes | Not a self-trade. PDA sells, attacker buys. This is the theft. |
| `PhoenixWithdraw` / Ember unwrap | No | Out of scope for the PDA |
| `DelegateTrader` to attacker | No | Authority-only |
| Isolated sync copying a malicious parent `position_authority` | If parent was delegated | Users with isolated subaccounts inherit the PDA; a revoke on parent + sync is required. Forgotten children stay delegated. |

"Trading against itself" in the prompt is the wrong picture. The working picture is **Shroud as the user's taker, attacker as the maker, bound too wide.**

### 5.3 Envelope (non-negotiable in the program)

Hardcode in the execute path, with no admin bypass instruction:

1. Only `PlaceMarketOrder` / delegated equivalent, never limits, never native `PlaceStopLoss`, never cancel-all except in an explicit user-signed `revoke` that also undelegate-preps.
2. Reduce-only bit set in the packet the program constructs. User args cannot clear it.
3. Size = `min(ticket_size_policy, abs(current_position))`. Policy default = full position.
4. Price bound = function of **on-chain mark at execute**, user `slippage_bps ≤ protocol_max`. Protocol max ≤ 10% (native SL default); 1–2% on the liquid markets Solflare actually pushes.
5. `last_valid_slot = current + ε` (small).
6. AON / min-fill as in §4.4.
7. Per-tx one market, one ticket.
8. `revoke`: user-authority signed; sets Shroud status cancelled; does **not** call `DelegateTrader` (Shroud cannot); UX must immediately submit user-signed `DelegateTrader` back to self. Document the race: between revoke and undelegate, the PDA still trades. Make revoke consume all tickets first in the same tx.

Hawkeye `ViewMargin` at execute is useful for assertions; it is not a substitute for (2)–(4).

### 5.4 Upgrade authority, timelock, Drift M (Apr 2026)

Context pack: Drift M used **social-engineered pre-signed durable-nonce transactions** and a **zero-timelock admin migration**. Shroud's corresponding levers are upgrade authority, MXE init/migration, and cluster choice.

Required:

- **No zero-timelock upgrades.** 48–72h timelock on program upgrade, cluster migration, and fee-account mutation. Public announcement. Users can undelegate and cancel inside the window.
- **No admin instruction that places orders.** Envelope in §5.3 is not behind a feature flag.
- **Durable-nonce / pre-signed admin txs are an incident.** Multisig members use fresh blockhashes, hardware keys, and a policy that rejects nonce accounts for admin. This is operational, not on-chain — say so.
- After a freeze audit, **relinquish upgrade authority** or hand it to a program-controlled timelock whose clock cannot skip. MXE complication: an immutable program **cannot init a fresh MXE** (deployment docs). Plan the MXE lifecycle **before** immutability: either accept "no new MXE" or keep a timelocked upgrade path.
- `migrate-cluster` is equivalent to "trust this new set of nodes with every historical `Enc<Mxe>` share they recover." Treat migration as an upgrade: same timelock, same undelegate window. Docs warn not to abort-and-reinit to the same target (DoS surface); operators will be tempted. Put runbooks in the threat model, not in a founder's head.

Until those exist, Shroud's privacy is **revocable by the operator**, and funds-via-trading are **theft-by-upgrade**.

---

## 6. MPC trust

### 6.1 Cerberus assumptions

From Arcium MPC protocol docs:

- Dishonest-majority **detect-and-abort**.
- Secret sharing + authenticated values.
- Privacy if ≥1 honest Arx node in the cluster.
- Abort on detected fault rather than a corrupted output.
- Callbacks carry a cluster-signed outcome; `output.verify_output(cluster_account, computation_account)` is mandatory; `Err` → `AbortedComputation`.
- Preprocessing (trusted dealer **or** distributed Cerberus) is required for online speed. Trusted dealer is a **setup** trust extra; production clusters should use distributed preprocessing (`distributed_preprocessing = true`).
- Constant-time operations claimed against timing side channels; still assume application-level leakage dominates.

Cerberus does **not** give guaranteed output delivery, censorship resistance of the cluster authority, or privacy against a fully operator-owned roster.

### 6.2 Cluster selection

Every cluster is invitation-based (`permissioned-clusters`). Models: internal, mixed, external. Fully-permissioned internal clusters still settle fees on the Arcium program.

**Shroud on an internal cluster is a centralized dark stop server with extra steps.** The operator can decrypt. Do not ship that.

Required roster:

- Mixed cluster: at least one node Shroud does **not** run (Solflare, Phoenix, a public Arx operator, or a user-run node — Arcium explicitly says run your own node to instantiate the "at least one honest" assumption).
- Publish `cluster_offset` and the invited node identities. Users (and judges) should be able to see it is not internal.
- MXE authority timelock on migration (§5.4).
- Do not treat 1,000 ARX stake as independence.

### 6.3 Abort, expiry, and the Phoenix backstop

On abort or 180-slot expiry: no fire. Application retries or migrates. User is naked until then except for:

- Phoenix risk tiers → market liquidation → backstop liquidation → ADL (`phoenix_margin-and-risk_liquidations.md`).
- Optional public catastrophe SL.

UX must say: **privacy stops are best-effort; liquidation is the guarantee.** Selling Shroud as "you no longer need to think about liquidation" is a lie about liveness.

Native Phoenix SL is faster (in-program trigger, no MPC) and public. Shroud is slower and private. The pair is complementary. Shipping Shroud **instead of** a catastrophe SL on a 25× isolated position is user-hostile.

### 6.4 What collusion actually buys

All-\(n\) collusion: plaintext of every trigger currently in a computation, and any `Enc<Mxe>` state the cluster can decrypt; ability to sign a mask of their choice. They can fire stops that should not fire, or never fire ones that should. The envelope in §5.3 still caps **how** a false fire executes (reduce-only, bound), so collusion is **forced closes / missed closes**, not withdrawals. Forced closes at the bound on a sandwiched book **is** theft of expected value.

A single honest node is supposed to prevent both decryption and a forged authenticated output. Shroud's job is to make that honest node exist.

---

## 7. private margin v2

Goal: public \(L\) becomes a decoy because a hidden reserve tops up collateral as mark approaches \(L\).

### 7.1 Why the v1 PDA cannot do this

`DepositFunds` is authority-only. `position_authority` cannot deposit. A Shroud PDA that is only `position_authority` cannot stealth-top-up the user's trader account.

### 7.2 Options, honestly

**A. Program is the Phoenix `authority` (custodial trader accounts)**

Program owns the trader PDA. It can deposit, withdraw, trade, delegate. This is a CEX margin desk with an on-chain matching engine.

- Pooled reserve + encrypted per-user allocations: capital efficient, rug-efficient, hack-efficient.
- Top-up is `PhoenixDeposit` / `TransferCollateral` **on-chain**. Amount, destination trader, and slot are public.
- Inference: a top-up of \(X\) at mark \(M\) when public \(L(M)\) is close says the hidden allocation was at least \(X\), and that the user was near a private risk limit. Repeated top-ups trace the private policy. Dummy top-ups cost real USDC and still leak the dummy schedule if they are periodic.
- Drift-shaped admin risk, but with **withdrawal** in the bug blast radius. §5 envelope does not apply; the program **can** `PhoenixWithdraw`.

**B. `TransferCollateral` between trader accounts of the same authority**

Visible, same-wallet, not hidden. Hunters see the sibling account and the transfer graph. Does not meet the product claim.

**C. User-signed top-up fallbacks**

User must be online / session key. Not a hidden reserve. Fine as "mobile notification to add margin," which is not private margin.

**D. Isolated subaccounts as decoy liq prices**

Park extra collateral on another subaccount and sync/transfer when needed — still public transfers. Isolated liq prices are already public per subaccount.

### 7.3 Inference from top-ups (even if custody is accepted)

Let \(R\) be hidden remaining reserve, \(L(C)\) the public liq as a function of visible collateral \(C\). A top-up \(\Delta C\) when mark is \(M\) reveals \(L(C) \approx M\) was near enough to trigger the policy, hence the policy threshold, and \(R \leftarrow R - \Delta C\) (if pooled, only a bound on that user's slice). A hunter who can force \(M\) toward \(L\) **elicits** top-ups (oracle), then knows when \(R = 0\) because top-ups stop. Then they hunt the now-true \(L\). Dummy top-ups delay this at linear cost in reserve.

Pooled reserve adds **cross-user inference**: aggregate top-ups vs aggregate distance-to-liq of the user set.

### 7.4 Recommendation

Do not ship v2 as custody. It abandons the only clean v1 invariant (Shroud cannot touch collateral) and does not actually hide the thing hunters need (they will probe-and-watch deposits). If a later company wants it: per-user vaults (not pooled), MPC-threshold withdraw, dummy top-up budget disclosed as a fee, and a hard statement that this is a custodial product with CEX trust.

---

## 8. Compliance and optics

### 8.1 What is being hidden

A trigger price. Not the trader's identity, not the position, not deposits/withdrawals, not PnL. Binance, Coinbase, Bybit hold TP/SL on venue servers by default. Phoenix's public stop account is the novelty; Shroud is a regression to CEX normal.

### 8.2 What this is not

- Not a mixer. Ember USDC in/out is 1:1 and public (`phoenix_collateral-and-accounts_collateral.md`).
- Not a hidden-position dark pool (that is a later business line in the context pack; it **would** attract the Polymarket-style insider question and should not be hand-waved into v1).
- Not "on-chain privacy for US persons to evade surveillance." Positions remain public.

### 8.3 Insider trading / Polymarket scrutiny

The political attack writes itself: "encrypted trading instructions on a permissionless venue." The accurate reply: the instruction is a risk limit on an already-public position, the same object every regulated CEX hides, and the fire still prints on a public book. If Shroud later hides **order size / iceberg / dark orders**, that reply dies. Keep v1 in the "hidden stop" box in every public sentence.

### 8.4 Geofencing

Phoenix perps in Solflare: blocked in US/UK (context pack). Shroud's web app, API, and any Solflare integration must use the **same** geo/ToS gates, no "VPN and the RPC will take you anyway" marketing. Builder-code distribution does not change who the user is. A private margin pool is the first thing that looks like an unregistered money-transmitter; another reason not to ship it.

### 8.5 Operator location and cluster

If the operator or the internal cluster is in a banned jurisdiction, the cryptography does not save the company. Mixed clusters with named independent operators are an optics feature as well as a privacy feature.

---

## 9. Risk register

Likelihood / impact: H/M/L. Status is as of this review (design-only; no production code).

| ID | Risk | L | I | Why it is real | Mitigation | Owner | Status |
|---|---|---|---|---|---|---|---|
| R1 | Public not-fire bits / omission bound \(S\) | H | H | Check account lists + FiredQueue complement; §3.2 | Silent not-fire; fat per-market blob or default-on dummies; no per-stop checked events | Protocol | Open — current design is wrong |
| R2 | Hostile upgrade / zero-timelock migration (Drift M shape) | M | H | Upgrade + MXE migrate keys exist by default | 48–72h timelock; no admin place-order; nonce ban; undelegate UX | Operator | Open |
| R3 | Internal / operator-owned cluster decrypts triggers | M | H | Cluster membership is invitation-based | Mixed cluster, published roster, Shroud does not hold \(n-1\) nodes | Operator | Open |
| R4 | `execute_fired` sandwich inside slippage | H | M | Public callback then separate CPI; on-chain book | AON, tight bound, short `last_valid_slot`, mark-drift abort | Protocol + keeper | Open |
| R5 | False envelope: program can place non-reduce-only / wide IOC | M | H | PDA is a general trading signer | Hardcoded packet builder; no limit CPI; tests that a mutated packet fails | Protocol | Open |
| R6 | Check/execute latency vs 25× liq | H | M | Seconds MPC + 180-slot expiry | Default catastrophe public SL near \(L\); UX truth; retry | Product | Open |
| R7 | Check spam / mempool crowding | M | M | Permissionless `queue_computation` | Caller pays; cooldown; concurrency cap | Protocol | Open |
| R8 | Thin-market mark manipulation fires or prevents fire | M | M | Mark is 3-way median; thin listings in 100+ markets | Same source as Phoenix; refuse markets with weak (1)/(3); catastrophe SL | Protocol + listings | Open |
| R9 | Partial fill consumes stop | M | M | IOC without AON | AON; consume only on full success | Protocol | Open |
| R10 | Trailing updates leak a public trail | H | M | Update txs track \(M_t\) | Trail inside MXE or randomized schedule | Protocol + client | Open |
| R11 | Opt-in set is the target list | H | M | `DelegateTrader` + GhostStop PDA enumerable | Solflare default-on indistinguishable records | Distribution | Open |
| R12 | Keeper/operator paid per fire | M | M | Incentive to fire stale tickets | Tip ≠ success fee; drift abort; no operator exclusive execute | Product | Open |
| R13 | Forgotten isolated children stay delegated | M | M | Child copies parent `position_authority` on sync | Revoke UX syncs/undelegates all indexes | Client | Open |
| R14 | All-\(n\) collusion forced-close | L | H | Cluster key | Mixed roster; envelope still caps slippage | Operator | Open |
| R15 | Trusted-dealer preprocessing | M | M | Default in some node configs | Distributed Cerberus preprocessing in prod | Operator | Open |
| R16 | Callback `OutputTooLarge` / missing writable accounts | M | L | 1,232-byte limit; callback account rules (no signers) | Tickets not Phoenix CPI in callback; test max K | Protocol | Open |
| R17 | private margin v2 custody rug/hack + top-up oracle | H (if shipped) | H | `authority` = program; deposits public | Do not ship; if ever: per-user vaults, no pool | Product | Reject for v1 |
| R18 | US/UK user reaches frontend | M | H | Inherited geo; hackathon demo risk | Same geofence as Phoenix/Solflare; no "try it anyway" | Product/legal | Open |
| R19 | Native Phoenix private stops make Shroud redundant | M | H (business) | Venue can add trivially except for MPC | Accept; compete on Solflare UX / later dark orders only if legally clean | Business | Watch |
| R20 | Durable-nonce pre-signed admin tx | L | H | Drift M | Policy + timelock; hardware multisig | Operator | Open |

---

## 10. Critique of the design decisions

### 10.1 private stops v1, PDA as `position_authority` — keep, narrow

Right split: collateral stays with the user; Shroud can fire. Wrong implicit assumption: Phoenix will constrain the PDA to reduce-only stops. It will not. The PDA is a full trading signer. The constraint is Shroud's job (§5.3). Missing pieces: revoke+undelegate race, isolated child sync, no-limit-order allowlist.

Better: same as now, plus a **capability bit** if Phoenix ever adds one (`SetTraderCapabilitiesDelegated` exists in the CPI list — **[unverified]** whether it can forbid limit orders / non-reduce-only). If it can, use it. If it cannot, do not pretend.

### 10.2 Two-step fire because of 1,232 bytes — keep, but the MEV window is the product cost

This is forced by Arcium callback size + Phoenix account fanout. Do not try to CPI Phoenix from the callback. Do not "compress" by letting the keeper pass remaining accounts unsandboxed.

Better: callback writes **opaque tickets**, not a user-indexed bitmask; `execute_fired` uses v0 + ALTs; mark-drift abort; AON. Measure queue-to-callback on mainnet alpha before promising anything to Solflare users. If p50 is 10s, 25× isolated SOL is not a launch market.

### 10.3 Batched checks — keep for cost, discard as a privacy mechanism

K-stop circuits are the right CU amortization. They do not anonymize while the check ix lists K PDAs. The context pack treats batching as a leakage control. It is not.

Better: one packed per-market state account (`Enc<Mxe, [Trigger; K]>` + `Pack`) so check does not publish a user list; output opaque tickets; K dummy slots funded by the protocol.

### 10.4 Leakage stance — reject and replace

"Not fired at \(p\) reveals only what the open position reveals" is false for every \(p > L\) (§3.2). Building on it will produce a public bound oracle with extra steps — i.e. a **better** whale-hunt dashboard than Hyperliquid, because hunters also learn who thought they were private.

Replace with: **silent not-fire + default-on indistinguishable records + no public trail updates.** Fire remains visible. Document that.

Decoys "every Shroud position gets a ghost record (possibly dummy)" is too weak. The population is already Shroud users. Decoys must be **every distribution-surface trader**, or they are costume.

### 10.5 Backstop — make the catastrophe SL default, not optional

"Phoenix native liquidation always remains" is true and insufficient. Liquidation is a different price, a different counterparty (backstop / ADL), and a different UX. A far public SL at ~maintenance is cheap, honest, and matches CEX "hidden SL + exchange liq." Optional means the users who need it will turn it off.

### 10.6 private margin v2 — reject as stretch

The three options in the context pack are correctly identified; the honest evaluation is that only (A) meets the secrecy claim and (A) is custody. Top-ups leak the policy. Pooled reserve is how you get a headline hack. This also collides with "avoid capital pools" in Previous lessons. Do not burn the hackathon's "could this be a real product" question on a trust regression.

### 10.7 Fee per fired stop — conflicted

A privacy product that earns on fire will be accused, correctly, of firing. Charge **subscription / per-check / builder-code rev share on ordinary volume**, not on the hidden SL fill. Keeper tip for `execute_fired` is fine if it is a race anyone can win.

### 10.8 Later "private order layer"

Out of scope for v1 threat model except as a landmine: hidden size/iceberg **does** change the AML/insider story (§8). Do not commit to it in v1 materials.

### 10.9 What is missing entirely from the context pack

- Consume/AON semantics and position-flip invalidation.
- Mark-drift between check and execute.
- Cluster governance (internal vs mixed) as a **user-trust** choice.
- Timelock / Drift M.
- Omission channel (non-fire by silence).
- Isolated subaccount delegation copy.
- Measurement plan for MPC latency as a **safety** input, not just a perf number.

---

## Appendix: doc anchors

- Phoenix TP/SL trigger vs mark, IOC AON, 0.25% / 10% defaults, reduce-only, bounded conditionals: `refdocs/phx/phoenix_matching-engine_take-profit-stop-loss.md`
- Mark = median(adjusted oracle, book, external perps): `refdocs/phx/phoenix_margin-and-risk_mark-price.md`
- Risk tiers, market / backstop / ADL liquidation: `refdocs/phx/phoenix_margin-and-risk_liquidations.md`, `account-health.md`
- Authority vs `position_authority`, `DelegateTrader`, isolated copy-on-sync: `refdocs/phx/phoenix_collateral-and-accounts_accounts.md`, `sdk_accounts.md`
- Order families, reduce-only, `last_valid_slot`, STP: `refdocs/phx/phoenix_matching-engine_order-types.md`
- CPI surface including `PlaceMarketOrder`, `DelegateTrader`, Hawkeye: `refdocs/phx/sdk_on-chain-programs.md`
- Cerberus dishonest-majority detect-and-abort; ≥1 honest node: `refdocs/arc/llms-full.txt` (MPC protocols, Thinking in MPC)
- 180-slot expiry, abort fee treatment, per-cluster priority: lifecycle + queue-ordering + pricing sections
- Callback 1,232 bytes / `OutputTooLarge`; no `.reveal()` in secret branches; `Enc<Shared>` vs `Enc<Mxe>`: limitations, input/output, operations
- Permissioned / internal clusters; migrate-cluster; init-mxe needs upgrade authority: clusters + deployment
