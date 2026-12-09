# Shroud: Architecture and Protocol Specification

> **Source:** written by Codex `gpt-6.2-sol` from the shared context pack. Where it conflicts with [04-decisions.md](04-decisions.md), the decisions doc wins.


**Version:** v1 implementation specification, with a v2 feasibility assessment  
**Scope:** Private stop-loss and take-profit triggers for existing Phoenix perp positions on Solana  
**Verification status:** Phoenix and Arcium interfaces below were checked against the supplied documentation and public source. The Shroud circuit, account layouts, and end-to-end flows are proposed. Items marked **[unverified]** require build, fixture, or deployment evidence.

## 1. System overview

Shroud keeps a trigger price and its comparison direction encrypted until an Arcium computation evaluates the trigger against an authenticated Phoenix mark. The computation reveals a bitmask. A separate permissionless instruction can use a set bit to close the current position through Phoenix, subject to the owner’s slippage limit and the freshness of the observation. The owner retains the Phoenix account authority and controls collateral. Phoenix continues to determine margin, account health, and liquidation. [Phoenix account authorities](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts#authority-and-position-authority) · [Phoenix margin math](https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math) · [Phoenix liquidation tiers](https://docs.phoenix.trade/phoenix/margin-and-risk/liquidations)

```mermaid
flowchart LR
    U["Trader wallet and web app"]
    K["Sponsored, independent, or user-run keeper"]
    I["Optional indexer"]
    subgraph S["Solana"]
        G["Shroud Anchor program and state"]
        A["Arcium program, Shroud MXE, and computation definitions"]
        H["Phoenix Hawkeye read-only views"]
        P["Phoenix matching engine and trader accounts"]
    end
    M["Arcium cluster running Arcis circuits"]
    U -->|"Owner signature and encrypted trigger"| G
    U -->|"Owner trades, collateral, and direct revoke"| P
    K -->|"Queue check or execute fired stop"| G
    G -->|"Read market mark and signed position lots"| H
    H -->|"Read canonical market and trader state"| P
    G -->|"Queue fixed-size snapshot"| A
    A -->|"Dispatch computation"| M
    M -->|"Signed output"| A
    A -->|"Authenticated callback"| G
    G -->|"Bounded reduce-only IOC with PDA signature"| P
    G -->|"Public state and events"| I
    I -.->|"Discovery and notifications"| K
```

| Component | Responsibility and trust boundary |
|---|---|
| Web app and wallet | The wallet authorizes delegation and stop changes. The client holds a separate X25519 secret, converts the user’s price to Phoenix ticks, and encrypts locally. Plaintext triggers, salts, and encryption keys stay out of RPC arguments, analytics, error reporting, and the indexer. |
| Shroud Anchor program | Validates owner consent, market and trader identities, expiry, nonce and ciphertext shape, callback identity, and execution bounds. Its delegate signer is scoped to a trader and registration epoch. Code upgrades can change what that signer authorizes. |
| Arcium MXE and Arcis | The check definition decrypts to secret shares, evaluates a fixed circuit, and reveals a mask. A second definition seals an owner-authorized readback. Privacy and integrity rely on the target cluster’s Cerberus trust assumptions and preprocessing configuration. Availability also depends on the cluster and callback landing. |
| Keeper | Submits checks and executions, pays fees, and can choose when to submit within on-chain limits. It cannot supply the mark, choose a wider price bound, change the close size, or generate an accepted callback. |
| Phoenix and Hawkeye | Supply canonical trade state and mark data, and enforce matching and risk rules. Phoenix can liquidate or otherwise change the position while a Shroud check is in flight. |
| Optional indexer | Discovers buckets and tracks progress from public state, transactions, and events. Wallets and keepers can reconstruct actionable state from RPC. |

Cerberus documents privacy with at least one honest participating node and abort on detected protocol faults. Confirm the target cluster’s preprocessing configuration before assigning that guarantee to a deployment **[unverified]**. Shroud upgrades and MXE administration also sit inside the security boundary. Put production upgrade and MXE authorities under separately documented controls and record the deployed program IDs, circuit hashes, and cluster. [Arcium MPC protocols](https://docs.arcium.com/multi-party-execution-environments-mxes/mpc-protocols) · [Arcium release notes](https://docs.arcium.com/developers/release-notes) · [Arcium deployment and MXE authority](https://docs.arcium.com/developers/deployment)

### v1 contract and privacy

- **One stop authorizes one full close of the current same-side position** on the specified trader and market, until expiry. The close side is opposite the live position. A flat or opposite-side position observed at execution retires the stop without trading. A position that closed and reopened on the same side between observations is within this authorization. The UI must say so and offer cancel-and-rearm when closing or flipping through Shroud. Phoenix exposes a position sequence field, but its lifecycle semantics and wrap behavior are **[unverified]** for use as a durable position identity. Phoenix native TP/SL has its own flip invalidation behavior. [Rise trader decoder](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/accounts/src/trader/mod.rs) · [Phoenix TP/SL, “Position flips”](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss#position-flips)
- **The private fields are trigger ticks, TP/SL kind, and the real-versus-decoy flag.** `GhostStop.side` mirrors the public position direction and pins what Shroud may close. The circuit keeps the actual `≥` versus `≤` comparator secret. Trader identity, position, market, stop membership, slippage, tip, timing, and eventual order are public. Phoenix’s liquidation thresholds remain based on its public risk state. [Phoenix SDK accounts](https://docs.phoenix.trade/sdk/accounts) · [Phoenix account health](https://docs.phoenix.trade/phoenix/margin-and-risk/account-health)
- **A zero bit leaks information.** For a known real stop and known comparator, every zero at a public mark gives an inequality. A series of zeros, followed by a one, can narrow the trigger range. When the comparator or decoy status is unknown, the series still constrains possible triggers. Decoys use the same format, cadence, and funding policy to make their existence less informative. Public lifecycle differences or the absence of a fire can make decoys distinguishable over time.
- **A submitted callback can publish its mask even when Shroud discards it.** Cancellation, update, and revocation prevent use of an obsolete result. Earlier ciphertext, sampled prices, and callback payloads remain in transaction history. [Arcium callback account and output flow](https://docs.arcium.com/developers/program/callback-accs)
- **Trigger semantics are sampled and latched.** A valid hit authorizes execution until the fire expires. Price can recover in that interval. The execution price must satisfy both the sampled and current mark bounds. A crossing between accepted samples can be missed. A user can independently maintain a distant public Phoenix catastrophe stop, which has Phoenix’s native trigger and matching behavior. [Phoenix TP/SL](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss)

## 2. Accounts and state

### 2.1 Shroud-owned PDAs

All listed allocations include the 8-byte Anchor discriminator. Fields use fixed-width Anchor/Borsh serialization in the order shown. There is no Rust alignment padding, variable-length vector, or `Option` tag. `key` is a 32-byte Solana public key. `LE32` and `LE64` are fixed-width little-endian PDA seeds. Every PDA uses its canonical bump, retained in `bump`. All accounts below are owned by the Shroud program, including `ArciumSignerAccount`.

| PDA | Seeds before bump | Ordered payload fields | Bytes |
|---|---|---|---:|
| `GhostConfig` | `["config"]` | `schema:u8`, `bump:u8`, `flags:u8`, `admin:key`, `guardian:key`, `phoenix_program:key`, `phoenix_config:key`, `perp_asset_map:key`, `hawkeye_program:key`, `arcium_program:key`, `mxe:key`, `cluster:key`, `check_def:key`, `readback_def:key`, `min_check_gap_slots:u16`, `callback_max_age_slots:u16`, `fire_ttl_slots:u16`, `max_mark_age_slots:u16`, `max_slippage_bps:u16`, `config_epoch:u64`, `max_stop_lifetime_slots:u64`, `min_mpc_price_micro:u64`, `max_mpc_price_micro:u64`, `max_keeper_tip:u64`, `dummy_cipher:Cipher` | 525 |
| `GhostMarket` | `["market", config, LE32(asset_id)]` | `schema:u8`, `bump:u8`, `enabled:u8`, `config:key`, `orderbook:key`, `spline_collection:key`, `asset_id:u32`, `tick_size:u64`, `base_lot_decimals:i8`, `match_limit:u64` | 128 |
| `GhostRegistration` | `["registration", config, phoenix_trader]` | `schema:u8`, `bump:u8`, `active:u8`, `config:key`, `phoenix_trader:key`, `owner:key`, `pda_index:u8`, `subaccount_index:u8`, `epoch:u64`, `next_stop_id:u64` | 125 |
| `GhostDelegate` | `["delegate", registration, LE64(epoch)]` | `schema:u8`, `bump:u8`, `registration:key`, `epoch:u64` | 50 |
| `GhostStop` | `["stop", registration, LE64(stop_id)]` | `schema:u8`, `bump:u8`, `status:u8`, `side:u8`, `size_policy:u8`, `cell_index:u8`, `owner:key`, `registration:key`, `market:key`, `bucket:key`, `stop_id:u64`, `version:u64`, `registration_epoch:u64`, `expires_slot:u64`, `keeper_tip:u64`, `readback_seq:u64`, `slippage_bps:u16`, `trigger:Cipher`, `commitment:[u8;32]` | 336 |
| `GhostBucket` | `["bucket", market, LE32(bucket_id)]` | `schema:u8`, `bump:u8`, `market:key`, `bucket_id:u32`, `last_queued_slot:u64`, `cells:[Cell;4]`, `pending:PendingCheck` | 319 |
| `FiredQueue` | `["fired", bucket]` | `schema:u8`, `bump:u8`, `bucket:key`, `entries:[FiredEntry;4]` | 394 |
| `ReadbackReceipt` | `["readback", stop, LE64(readback_seq)]` | `schema:u8`, `bump:u8`, `status:u8`, `config:key`, `stop:key`, `owner:key`, `computation:key`, `recipient_x25519:[u8;32]`, `readback_seq:u64`, `stop_version:u64`, `queued_slot:u64`, `deadline_slot:u64`, `output_nonce:[u8;16]`, `ciphertext:[u8;32]` | 251 |
| `ArciumSignerAccount` | `[SIGN_PDA_SEED]`, SDK seed `ArciumSignerAccount` | `bump:u8`. Used by the generated Arcium queue context. | 9 |

The Arcium signer layout and seed follow the SDK. Keep it distinct from the signer delegated on Phoenix. [Arcium Solana program overview, queue accounts](https://docs.arcium.com/developers/program) · [Arcium Anchor seeds and macros](https://docs.rs/arcium-anchor/latest/src/arcium_anchor/lib.rs.html)

| Embedded type | Ordered fields | Bytes |
|---|---|---:|
| `Cipher` | `owner_x25519:[u8;32]`, `nonce:[u8;16]`, `ciphertexts:[[u8;32];2]` | 112 |
| `Cell` | `stop:key`, `generation:u64` | 40 |
| `PendingCheck` | `computation:key`, `config_epoch:u64`, `queued_slot:u64`, `mark_ticks:u64`, `mark_slot:u64`, `deadline_slot:u64`, `submitted_mask:u8`, `generations:[u64;4]` | 105 |
| `FiredEntry` | `stop:key`, `generation:u64`, `config_epoch:u64`, `mark_ticks:u64`, `mark_slot:u64`, `sampled_slot:u64`, `verified_slot:u64`, `expires_slot:u64` | 88 |

`GhostStop.side` is `Long = 1` or `Short = 2`. `size_policy` is `WholeLivePosition = 1`. Stored status values are `Armed = 1`, `Canceled = 2`, `Consumed = 3`, and `Retired = 4`. **Fired is a derived status**: an `Armed` stop has a usable `FiredQueue` entry matching its cell and generation, configuration epoch, and expiry. A receipt is `Pending = 1` or `Ready = 2`. Reject unknown discriminants. Empty cells and queue entries have a zero stop key. An empty pending record has a zero computation key. A vacant cell retains its generation.

There are four cells per bucket and one queue entry per cell. There is no shared queue head or tail. Create, update, cancel, and terminal removal advance the cell generation with checked addition. Update also increments the stop version. A callback can latch a bit only against the generation it sampled. A cell freed and subsequently allocated to a different stop cannot inherit the earlier result. `next_stop_id` increases on every create and survives revocation and re-registration. Registration and delegate records persist in v1.

The stop account holds its rent reserve and exact `keeper_tip` in lamports. Owner-signed `SystemProgram` transfers fund the tip. A successful close pays the keeper from the program-owned account. Cancel or retirement refunds the tip to the stored owner. Extra lamports sent to a stop do not increase the tip. `close_stop` returns remaining lamports to the stored owner after terminal state, queue unlink, and settlement of the tip. Bucket and queue accounts are preallocated and remain available for late callbacks.

### 2.2 External accounts

External layouts are versioned by their programs. Use the pinned SDK decoder, derivation, and account-length checks. Shroud allocates none of the Phoenix accounts in this table and hard-codes none of their variable account sizes.

| External state | Address, owner, and data used |
|---|---|
| Phoenix trader | Phoenix-owned PDA derived from `["trader", owner, [pda_index, subaccount_index]]`, with the indices in one two-byte seed. Decode the `TraderHeader` prefix, 224 bytes in the cited Rise source, and validate the authority, position authority, trader key, and indices. The full trader allocation depends on capacity and other state. Read current signed lots via Hawkeye. |
| Phoenix configuration, log authority, and asset map | Pin the deployment’s Phoenix executable and SDK global configuration and log authority. Validate the config’s asset-map and arena-header references. The Phoenix-owned `PerpAssetMap` contains asset metadata, market keys, and tick/lot configuration. The log authority is an SDK-identified authority address, with no Shroud allocation. |
| Phoenix market and spline collection | `orderbook` is the canonical Phoenix-owned market account referenced by the asset metadata. Validate the Phoenix-owned spline collection against the SDK `["spline", orderbook]` derivation and the market. Decode the allocated layouts using the pinned SDK. |
| Phoenix GTI and ATB | Global trader index and active trader buffer headers and overflow arenas are Phoenix-owned. Supply the full lists in canonical page order. Read live header references and reject omissions, replacements, or unrelated duplicates. Account counts and lengths depend on the deployment. |
| Arcium MXE and cluster | Arcium-owned `["MXEAccount", ghostline_program]` and `["Cluster", LE32(cluster_offset)]`. Decode MXE cluster, encryption-key state, and cluster verification data. Pin the active MXE/cluster relationship. |
| Arcium mempool, execpool, and computation | Arcium-owned `["Mempool", LE32(cluster_offset)]`, `["Execpool", LE32(cluster_offset)]`, and `["ComputationAccount", LE32(cluster_offset), LE64(computation_offset)]`. Pool layouts and computation allocation are SDK-managed. Check computation owner, MXE program, definition offset, queue slot, and account identity. The computation also records payer, status, fees, argument list, and callback descriptors. |
| Arcium computation definitions and circuit storage | Arcium-owned `["ComputationDefinitionAccount", ghostline_program, LE32(name_offset)]` for `check_triggers` and `read_trigger`, where `name_offset` is the first four SHA-256 bytes of the instruction name interpreted little-endian. Definition state holds metadata, interface, and source. For an on-chain source, Arcium owns raw chunk PDAs under `["ComputationDefinitionRaw", comp_def, chunk_index]` with chunk encoding and size determined by the pinned toolchain. |
| Arcium fee pool and clock | Arcium-owned fixed SDK addresses `ARCIUM_FEE_POOL_ACCOUNT_ADDRESS` and `ARCIUM_CLOCK_ACCOUNT_ADDRESS`, derived with `FeePool` and `ClockAccount`. Use the SDK queue context. Shroud’s application deadlines use the Solana Clock. |
| Address lookup tables | Owned by the Solana Address Lookup Table program. If initializing the Arcium MXE LUT, use SDK `derive_mxe_lut_pda!(mxe.lut_offset_slot)`. Keeper tables use the standard authority and recent-slot derivation. Their addresses and contents are transport inputs, with no authorization role. |

Phoenix external references are specified in the account decoders and CPI fixture. Arcium layouts, raw circuit storage, and lifecycle come from the SDK and computation-definition documentation. [Rise trader header](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/accounts/src/trader/mod.rs) · [Rise global configuration](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/accounts/src/global_config.rs) · [Rise PDA derivations](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/accounts/src/pda.rs) · [Rise example fixture](https://github.com/Ellipsis-Labs/rise-public/blob/master/programs/example-program/tests/common/mod.rs) · [Arcium Anchor PDA macros](https://docs.rs/arcium-anchor/latest/src/arcium_anchor/lib.rs.html) · [Arcium computation account type](https://docs.rs/arcium-client/latest/arcium_client/idl/arcium/accounts/struct.ComputationAccount.html) · [Arcium computation definitions](https://docs.arcium.com/developers/program/computation-def-accs) · [Solana address lookup tables](https://solana.com/developers/guides/advanced/lookup-tables)

## 3. Instructions

All account lists below are outer Shroud contexts unless labeled CPI. `W` means writable and `S` means transaction signer. Validate each program ID, executable bit where applicable, account owner, discriminator, canonical PDA, and stored relationship before acting. Never treat remaining accounts as an arbitrary CPI target or instruction. Common failures are `Unauthorized`, `WrongAccount`, `WrongProgram`, `UnsupportedLayout`, `StaleVersion`, and `ArithmeticOverflow`. A downstream instruction error rolls back Shroud writes in that transaction.

### 3.1 Configuration and enrollment

| Instruction | Accounts and arguments | Checks, transition, and errors |
|---|---|---|
| `init_config` | Bootstrap authority and rent payer `S/W`, config `W`, System Program, pinned Phoenix/Hawkeye accounts, Arcium program, MXE, cluster and definitions. Args are the roles, operational limits, and fixed dummy envelope. | Require the deployment’s compiled bootstrap authority and a new config. Validate Phoenix identity and map link, Arcium ownership and MXE/definition derivations, and live cluster/key readiness. Set `config_epoch = 1` and start paused. Require `min_check_gap > 0`, `0 < callback_max_age < fire_ttl`, finite nonzero stop lifetime, `max_slippage_bps < 10_000`, and ordered priority bounds. Validate dummy input shape. Errors `AlreadyInitialized`, `InvalidConfig`, `ClusterMismatch`, `DefinitionMismatch`. |
| `init_market` | Admin `S`, payer `S/W`, config, market `W`, System Program, Phoenix config/map/book/splines. Args `asset_id:u32`, `match_limit:u64`. | Match a live perp entry by full asset ID and canonical book, confirm splines and valid tick/lot parameters, and store them. Start disabled. Require a nonzero bounded `match_limit`. Errors `MarketMismatch`, `UnsupportedMarket`, `InvalidMatchLimit`. |
| `init_bucket` | Admin `S`, payer `S/W`, market, bucket `W`, queue `W`, System Program. Arg `bucket_id:u32`. | Initialize both PDAs atomically. Start with empty cells and zero generations. Duplicate IDs fail `AlreadyInitialized`. |
| `register_user` | Owner `S/W`, config, registration `W`, new delegate `W`, Phoenix executable, log authority, Phoenix config, trader `W`, System Program. Args `pda_index:u8`, `subaccount_index:u8`, `expected_previous_authority:key`. | Require unpaused config, owner equal to validated Phoenix `authority`, the expected current position authority, and an inactive or new registration. v1 enables cross-margin `subaccount_index = 0`. Allocate a fresh delegate for the next registration epoch. CPI Phoenix `DelegateTrader` with the user’s inherited signature and the new PDA as replacement. Reload trader and verify the new authority before setting `active`. Preserve `next_stop_id` on re-registration. Errors `Paused`, `AlreadyRegistered`, `UnsupportedSubaccount`, `DelegateChanged`, `DelegationFailed`. |

The Phoenix `DelegateTrader` CPI accounts in order are Phoenix executable, log authority, global configuration, current authority signer, writable trader PDA, and replacement position authority as a read-only nonsigner. The Rust builder supplies the discriminator and account metas. The user sees the authority being replaced before signing. Delegation is broader at Phoenix than Shroud’s close-only policy, which is enforced by Shroud code. Isolated children can copy their parent’s position authority on sync. Shroud v1 rejects child execution even if a child inherits its parent’s PDA. An owner whose child inherited the PDA can reset that child directly on Phoenix. [Rise `delegate_trader.rs`](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/delegate_trader.rs) · [Phoenix SDK accounts, “Set position authority”](https://docs.phoenix.trade/sdk/accounts#set-position-authority) · [Phoenix authority and position authority](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts#authority-and-position-authority)

### 3.2 Stop management

| Instruction | Accounts and arguments | Checks, transition, and errors |
|---|---|---|
| `create_ghost_stop` | Owner `S/W`, config, registration `W`, active delegate, market, bucket/queue `W`, new stop `W`, System Program, Phoenix trader and Hawkeye position-view accounts. Args `stop_id`, `cell_index`, `expected_side`, `size_policy`, `slippage_bps`, `keeper_tip`, `expires_slot`, `trigger:Cipher`, `commitment`. | Require current delegation, enabled market, free cell and empty queue entry, `stop_id == next_stop_id`, and live nonzero position with the owner-signed side. Require supported policy, bounded slippage and tip, and `now < expires_slot ≤ now + max_stop_lifetime_slots`. Validate X25519 and ciphertext encoding and reject all-zero commitment. Store version 1 and the registration epoch, escrow the tip, set the cell, increment its generation and the registration’s stop ID. Errors `NoPosition`, `SideMismatch`, `CellOccupied`, `WrongStopId`, `InvalidCipherEncoding`, `InvalidTerms`, `DelegateChanged`. |
| `update_ghost_stop` | Owner `S/W`, config, registration, active delegate, market, stop/bucket/queue `W`, System Program, live trader and Hawkeye position-view accounts. Args `expected_version`, fresh `trigger`, fresh `commitment`, new `slippage_bps`, `keeper_tip`, `expires_slot`. | Require effective authorization, `Armed` state, and same live side. Permit update while a check or fire is pending. Increment version and cell generation, clear that cell’s fire, and settle the exact escrow delta. Keep owner, trader, market, side, size policy, and registration epoch fixed. The new commitment binds the new version. Errors `StaleVersion`, `InactiveStop`, `DelegateChanged`, `SideMismatch`, `InvalidTerms`, `InvalidCipherEncoding`. |
| `cancel_ghost_stop` | Owner `S/W`, stop/bucket/queue `W`. Arg `expected_version`. | Require ownership, accepted version, and `Armed` state. Clear the cell and fire, advance generation, set `Canceled`, and refund escrow. No Phoenix or Arcium availability dependency. If execution committed first, return `InactiveStop`, with the trade already final. |
| `retire_stale_stop` | Caller, config, registration, stop/bucket/queue `W`, stored owner `W`. Arg `expected_version`. | Permissionless when the stop expired or its recorded registration epoch is inactive or obsolete. Clear, advance generation, mark `Retired`, and refund the owner. Errors `StillActive`, `WrongRefundRecipient`, `StaleVersion`. |
| `close_stop` | Caller, terminal stop `W`, stored owner `W`. No args. | Require terminal status and zero unsettled tip, then close to the owner. Terminal transitions atomically unlink the stop from the bucket. The stop PDA will not be reused. Errors `StillActive`, `UnsettledTip`, `WrongRefundRecipient`. |

Create and update accept a structurally valid ciphertext before private semantic verification. The web app locally decrypts its own proposed envelope, recomputes the commitment, and verifies price, kind, side, and version before asking for a signature. An envelope that fails the circuit’s private validation contributes a zero. Readback lets the owner distinguish a valid trigger from an invalid envelope privately. Malformed typed inputs that could abort a shared computation are a release blocker **[unverified]**, covered in §§4, 9, and 11.

### 3.3 `check_bucket`

**Accounts:** Keeper payer `S/W`, config, market, bucket `W`, fired queue read-only, the canonical stop and registration for each occupied cell in increasing cell order, the Hawkeye BBO context in §6.1, and the Arcium queue context. Identical registration keys may be used for multiple cells. Validate each stop/registration/cell relationship from stored state.

**Args:** `computation_offset:u64`, `cu_price_micro:u64`, and exact GTI/ATB slice lengths for parsing remaining accounts. The keeper supplies neither a mark nor a slot-selection mask.

1. Require an enabled market, unpaused config, the minimum check gap, and no pending application job still within its deadline under the current config epoch. Permit replacement of an expired or old-epoch pending job. Require priority within the configured bounds.
2. Read `Clock.slot`. Call Hawkeye `ViewBbo` using the validated Phoenix market context. Take `ViewBboReturn.mark_price_ticks` and `mark_price_last_updated_slot`. Reject zero mark, a future update slot, or `now - mark_slot > max_mark_age_slots`. Native Phoenix TP/SL evaluates against the Phoenix market mark. `ViewBbo` supplies the mark and its update slot. Aggregate `ViewMargin` supplies neither. Pyth, index price, latest trade, and keeper quotes are outside the trigger input path. [Phoenix TP/SL, “When triggers fire”](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss#when-triggers-fire) · [Phoenix mark-price calculation](https://docs.phoenix.trade/phoenix/margin-and-risk/mark-price) · [Rise `ViewBboReturn` and `ViewMarginReturn`](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/hawkeye.rs)
3. Build four inputs in cell order. An eligible cell has a canonical `Armed` stop with unexpired terms, active matching registration epoch, and no queue entry. Copy its envelope, domain, and commitment from state. Set the eligibility and long-side bits as appropriate. Fill all other inputs with the deploy-time dummy envelope, zero binding, and clear eligibility bit. A user-created decoy is an ordinary eligible cell whose encrypted `enabled` bit is zero. Reject an all-padding batch.
4. Store pending computation key, config epoch, sample slot, mark and mark-update slot, deadline `now + callback_max_age_slots`, submitted mask, and cell generations. Pass the arguments by value to Arcium in the queue CPI. This copies the snapshot into the computation inputs. The nodes need no later read of mutable stop bytes. Commit `last_queued_slot` only if queueing succeeds.

**Arcium queue context:** Keeper payer `S/W`, MXE signer PDA, MXE, writable mempool, execpool and computation accounts, pinned definition, writable cluster, writable fee pool and Arcium clock, System Program, and Arcium executable. Use `#[queue_computation_accounts("check_triggers", payer)]`, `derive_*` constraints, and `queue_computation` with the generated callback instruction, one callback transaction, validated `cu_price_micro`, and initial `callback_cu_limit = 0` for simulation-derived sizing. Confirm the generated argument and account limits on the target release **[unverified]**. [Arcium Solana program overview](https://docs.arcium.com/developers/program) · [Arcium `ArgBuilder` source](https://docs.rs/arcium-anchor/latest/src/arcium_anchor/arg_builder.rs.html)

**Errors:** `Paused`, `MarketDisabled`, `CheckTooSoon`, `CheckInFlight`, `NoEligibleStops`, `PriorityOutOfRange`, `StaleMark`, `InvalidHawkeyeReturn`, `ArenaMismatch`, and `QueueRejected`. Offset collisions are retryable with a new offset.

An owner’s direct Phoenix redelegation immediately blocks execution. Checks use the Shroud registration snapshot and can continue until `observe_revocation` records that out-of-band change. The app’s normal revoke path records both changes atomically.

### 3.4 `check_triggers_callback`

**Accounts in order:** Arcium program, pinned check definition, MXE, computation, cluster, Instructions sysvar, then `config` read-only, `bucket W`, and `fired_queue W`. These custom accounts must exist before queueing. The callback has no Shroud payer or Phoenix accounts. Queue it with the generated `callback_ix()` as the first callback instruction. [Arcium callback account requirements](https://docs.arcium.com/developers/program/callback-accs)

**Args:** `SignedComputationOutputs<CheckTriggersOutput>` generated from the Arcis definition.

1. Use `#[arcium_callback(encrypted_ix = "check_triggers")]`. Validate the configured Arcium program, definition, MXE, cluster, owned computation account, and stored bucket/queue relation. Call `verify_output(cluster, computation)`. Check the computation’s MXE program and definition offset and, for the current pending record, the queue slot. Only a verified success supplies a mask. A verification error or abort leaves state unchanged.
2. A verified output for a different current computation is a successful no-op. A verified current output whose deadline or config epoch is obsolete clears its own pending record and does not write a fire. Use `now > deadline` for expiry. No callback may clear another computation’s pending record.
3. Require output bits to be a subset of the submitted mask. For each set bit, require the live cell generation to match and the queue entry to be empty. Latch the current cell’s stop key, generation, config epoch, mark, mark slot, sample slot, callback slot, and `expires_slot = sampled_slot + fire_ttl_slots`. Clear the matching pending record on valid completion. A zero result advances monitoring with no queue entries.
4. Emit an event with the bucket, computation, sample slot, and accepted latch mask. The callback needs no per-stop writes. Expiry and revocation are checked again before execution.

**Errors:** `InvalidCallback`, `UnverifiedComputation`, `UnexpectedMask`, and `WrongAccount`. A valid late callback or a canceled cell is an expected no-op, with the earlier output still potentially visible in the callback payload. The generated output struct exposes the single result in `field_0`. [Arcium callback type generation](https://docs.arcium.com/developers/program/callback-type-generation) · [Arcium verification source](https://docs.rs/arcium-anchor/latest/src/arcium_anchor/lib.rs.html)

### 3.5 `execute_fired`

**Accounts:** Executor and tip recipient `S/W`, config, market, registration, epoch delegate, stop/bucket/queue `W`, stored owner `W` for terminal refunds, and the Phoenix/Hawkeye accounts in §6. **Args:** `expected_version:u64`, `expected_generation:u64`, and GTI/ATB slice lengths. Size, price, recipient other than the signer, and Phoenix instruction data are derived on-chain.

1. Require unpaused config, enabled market, matching stop version, registration epoch, cell generation, queue entry, config epoch, and unexpired stop and fire. Validate the live Phoenix trader header, including Phoenix owner wallet and `position_authority == GhostDelegate PDA`. Require the canonical trader, asset, and market.
2. Read live signed lots via Hawkeye `ViewMarginForAsset`. For zero lots or the opposite side, clear and retire the stop and refund the owner. For a matching nonzero position, derive the full absolute size and the opposing side.
3. Read a fresh Hawkeye BBO mark. Intersect the price bounds from that mark and the fired sample as in §6.3. Invoke the standard Phoenix `PlaceMarketOrder` reduce-only IOC with full-size minimum fill, using the `GhostDelegate` seeds via `invoke_signed`.
4. Re-read live position lots after the CPI. Require the position to be flat before consuming the stop, clearing its cell and fire, and paying the tip. Return an error for a successful CPI with a nonzero residual. This rolls back the CPI and preserves the fire. A failed or unfilled attempt pays no tip. [Phoenix order types and IOC minimum fills](https://docs.phoenix.trade/phoenix/matching-engine/order-types) · [Rise signed CPI helper](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/cpi.rs) · [Rise Hawkeye per-asset view](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/hawkeye.rs)

**Errors:** `Paused`, `MarketDisabled`, `StaleVersion`, `FireNotFound`, `StaleFire`, `DelegateChanged`, `StaleMark`, `InvalidPriceBound`, `InvalidHawkeyeReturn`, `PhoenixOrderRejected`, and `CloseIncomplete`. The stop, bucket, queue, and trader writable locks serialize competing attempts. A successful full close makes all later attempts for that fire ineligible.

### 3.6 Revocation, recovery, and emergency

| Instruction | Accounts and arguments | Checks and transition |
|---|---|---|
| `revoke_user` | Owner `S`, config, registration `W`, current delegate, Phoenix executable/log/config and trader `W`. Arg `expected_epoch`. | If the trader still delegates to the recorded PDA, CPI `DelegateTrader` with the owner signature and set the replacement to the wallet, then reload. If the owner already replaced the delegate directly, preserve the current Phoenix choice. Disable registration and advance its epoch. Stop records can be refunded and retired one at a time. Errors `StaleEpoch`, `Unauthorized`, `DelegationFailed`. |
| `observe_revocation` | Any caller, config, registration `W`, current delegate, canonical live Phoenix trader. Arg `expected_epoch`. | Require an active registration and a live position authority different from its delegate. Disable registration and advance epoch. Errors `DelegateStillActive`, `StaleEpoch`, `WrongAccount`. |
| `set_pause` | Guardian or admin `S`, config `W`. Arg `paused:bool`. | Guardian may pause. Admin may pause or resume. On a change advance `config_epoch`, invalidating older pending checks and fires. Owner cancellation, revocation, and refunds remain available. Errors `Unauthorized` and `ArithmeticOverflow`. |
| `set_market_enabled` | Admin `S`, config `W`, market `W`, canonical market references. Arg `enabled:bool`. | Revalidate metadata on enable. Advance global `config_epoch` on a change. Market identities and tick/lot units are immutable within the release. |
| `release_stale_fire` | Any caller, config, bucket, fired queue `W`. Args `cell_index`, `expected_generation`. | Clear a matching fire after its expiry or invalidation by config epoch or cell generation. Keep a still-authorized, unexpired stop armed for a new sample. Errors `FireStillLive`, `StaleGeneration`. |

The wallet can send `DelegateTrader` directly to Phoenix even when Shroud is unavailable. For durable Shroud revocation after a direct change, call `observe_revocation` or `revoke_user`. A wallet that changes away from a PDA and restores that same PDA before Shroud observes either change can restore eligibility under the old epoch. Normal onboarding always creates a new delegate epoch. Clients must never restore a previous Shroud delegate through the raw Phoenix instruction. [Phoenix SDK accounts, “Set position authority”](https://docs.phoenix.trade/sdk/accounts#set-position-authority) · [Rise `delegate_trader.rs`](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/delegate_trader.rs)

## 4. Arcis circuits and owner readback

### 4.1 Encoding and binding

The app constructs a Rescue `Enc<Shared, Trigger>` using the MXE X25519 public key, a separate client X25519 key, and a fresh 16-byte nonce. Use a fresh client key for each write version by default. The two ciphertext limbs encode the following plaintext fields in order.

- `word:u128`: bits `0..63` are positive Phoenix price ticks, bit `64` is `is_long`, bit `65` is `is_tp`, and bit `66` is `enabled`. Bits `67..127` are zero.
- `salt:u128`: cryptographically random and kept secret. The client checks its ciphertext locally before submission.

The public binding is:

```text
domain = SHA-256(
    ASCII("ghostline:trigger:v1:scope")
    || ghostline_program_pubkey
    || stop_pda
    || LE64(stop_version)
    || owner_x25519_pubkey
)

commitment = SHA3-256(domain || LE128(word) || LE128(salt))
```

The program computes the domain from canonical state. The circuit recomputes the salted commitment before producing a fire or sealing a readback. Rescue uses counter mode. A wallet signature alone would allow a third party to copy a public ciphertext and owner-key wrapper into another stop and use Shroud as a comparison oracle. The salted binding makes a copied or modified ciphertext fail under another stop or version. Treat that property as an explicit security review and adversarial-vector requirement. Reusing a nonce with the same shared key can defeat confidentiality. The client must keep input and output nonces distinct, including Arcium’s output nonce derived from its input nonce. [Arcium encryption overview](https://docs.arcium.com/developers/encryption) · [Arcium client encryption](https://docs.arcium.com/developers/js-client-library/encryption) · [Arcis SHA3 primitives](https://docs.arcium.com/developers/arcis/primitives#sha3-hashing)

### 4.2 Fixed-size check and sealing circuits

The code below specifies the circuit and byte order. Build it under the pinned Arcis release and compare the generated `.idarc` and Anchor callback types before initializing definitions **[unverified]**. If the pinned compiler rejects an array of `Enc` parameters, use four named `Enc<Shared, Trigger>` parameters and construct the local four-element plaintext-share array after `.to_arcis()`. This preserves fixed work and the mask contract. [Arcis types](https://docs.arcium.com/developers/arcis/types) · [Arcis operations](https://docs.arcium.com/developers/arcis/operations) · [Arcis fixed-size and data-oblivious execution](https://docs.arcium.com/developers/arcis/mental-model)

```rust
use arcis::*;

#[encrypted]
mod ghostline {
    use arcis::*;

    const K: usize = 4;

    #[derive(Copy, Clone)]
    pub struct Trigger {
        word: u128,
        salt: u128,
    }

    #[derive(Copy, Clone)]
    pub struct Binding {
        domain: [u128; 2],
        commitment: [u128; 2],
    }

    fn commitment_matches(trigger: Trigger, binding: Binding) -> bool {
        let mut input = [0u8; 64];

        for i in 0..16 {
            let shift = i * 8;
            input[i] = (binding.domain[0] >> shift) as u8;
            input[16 + i] = (binding.domain[1] >> shift) as u8;
            input[32 + i] = (trigger.word >> shift) as u8;
            input[48 + i] = (trigger.salt >> shift) as u8;
        }

        let digest = SHA3_256::new().digest(&input);
        let mut valid = true;

        for i in 0..16 {
            let shift = i * 8;
            let expected_lo = (binding.commitment[0] >> shift) as u8;
            let expected_hi = (binding.commitment[1] >> shift) as u8;
            valid = valid & (digest[i] == expected_lo);
            valid = valid & (digest[16 + i] == expected_hi);
        }

        valid
    }

    fn valid_word(word: u128, ticks: u64, public_long: bool) -> bool {
        let encrypted_long = ((word >> 64) & 1) != 0;
        ((word >> 67) == 0) & (ticks != 0) & !(encrypted_long ^ public_long)
    }

    #[instruction]
    pub fn check_triggers(
        mark_ticks: u64,
        eligible_mask: u8,
        long_mask: u8,
        bindings: [Binding; K],
        inputs: [Enc<Shared, Trigger>; K],
    ) -> u8 {
        let mut fire_mask = 0u8;

        for i in 0..K {
            let trigger = inputs[i].to_arcis();
            let ticks = (trigger.word & (u64::MAX as u128)) as u64;
            let is_long = ((trigger.word >> 64) & 1) != 0;
            let is_tp = ((trigger.word >> 65) & 1) != 0;
            let enabled = ((trigger.word >> 66) & 1) != 0;
            let eligible = ((eligible_mask >> i) & 1) != 0;
            let public_long = ((long_mask >> i) & 1) != 0;

            let fires_above = !(is_long ^ is_tp);
            let hit = (fires_above & (mark_ticks >= ticks))
                | (!fires_above & (mark_ticks <= ticks));
            let valid = commitment_matches(trigger, bindings[i])
                & valid_word(trigger.word, ticks, public_long);

            fire_mask = fire_mask | (((eligible & enabled & valid & hit) as u8) << i);
        }

        fire_mask.reveal()
    }

    #[instruction]
    pub fn read_trigger(
        recipient: Shared,
        public_long: bool,
        binding: Binding,
        input: Enc<Shared, Trigger>,
    ) -> Enc<Shared, u128> {
        let trigger = input.to_arcis();
        let ticks = (trigger.word & (u64::MAX as u128)) as u64;
        let valid = commitment_matches(trigger, binding)
            & valid_word(trigger.word, ticks, public_long);
        let result = if valid { trigger.word } else { 0 };
        recipient.from_arcis(result)
    }
}
```

The comparator is inclusive on equality in all four cases. Long TP and short SL use `mark ≥ trigger`. Long SL and short TP use `mark ≤ trigger`. Both comparisons execute on shares. The only revealed output is the one-byte mask, whose high four bits are zero. Invalid, padded, and disabled cells contribute zero. `from_arcis` runs once after the secret selection and returns an encrypted `word`, with zero reserved as the invalid-envelope sentinel. The threshold convention matches the documented Phoenix native comparisons. [Phoenix TP/SL comparison table](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss#when-triggers-fire) · [Arcis reveal/encryption placement](https://docs.arcium.com/developers/arcis/mental-model#reveal-and-encryption-placement) · [Arcium sealing](https://docs.arcium.com/developers/encryption/sealing)

Flatten the check inputs into `ArgBuilder` in generated interface order:

1. `.plaintext_u64(mark_ticks)`, `.plaintext_u8(eligible_mask)`, `.plaintext_u8(long_mask)`.
2. For each of the four bindings, `.plaintext_u128(domain_lo)`, `.plaintext_u128(domain_hi)`, `.plaintext_u128(commitment_lo)`, `.plaintext_u128(commitment_hi)`. Split each 32-byte array into two little-endian limbs.
3. For each of the four inputs, `.x25519_pubkey(key)`, `.plaintext_u128(nonce)`, `.encrypted_u128(ciphertexts[0])`, `.encrypted_u128(ciphertexts[1])`. Use the SDK’s generated interface check and a byte-for-byte client/program vector. CPI argument bytes constructed from state do not have to be included in the keeper’s outer instruction data. [Arcium queue argument rules](https://docs.arcium.com/developers/program) · [Arcium `ArgBuilder` source](https://docs.rs/arcium-anchor/latest/src/arcium_anchor/arg_builder.rs.html)

Validate canonical Rescue field bytes and reject invalid or low-order X25519 inputs with a vetted validator. Structural validation does not prove that a maliciously supplied ciphertext decrypts to a valid typed `u128`. Confirm malformed inputs can be rejected or isolated without blocking neighboring users **[unverified]**. Until that test passes, use separate buckets per trust domain for the pilot. If necessary, move validation and sealing into an owner-funded admission computation and batch only authenticated envelopes admitted by its verified callback. [Arcium encryption field and nonce format](https://docs.arcium.com/developers/encryption) · [Arcis type constraints](https://docs.arcium.com/developers/arcis/types)

### 4.3 Readback instructions

The source X25519 key holder can decrypt their stored envelope locally. Use sealed readback when the owner wants the result at a different device or newly generated key.

| Instruction | Accounts, arguments, and behavior |
|---|---|
| `request_readback` | Owner `S/W`, config, retained stop `W`, new receipt `W`, System Program and Arcium queue context for `read_trigger`. Args `expected_version`, `readback_seq`, `recipient_x25519`, `recipient_nonce`, `computation_offset`, `cu_price_micro`. Require the stored wallet owner, exact version and next sequence, valid recipient key, and a nonce whose output increment does not overflow. Store the authorized recipient, expected output nonce, computation identity, and a 240-slot application deadline. Increment `readback_seq`, queue by-value input with the exact stored envelope, public side, and binding. Pass recipient `Shared` as X25519 key and nonce first, followed by the boolean, binding, and source envelope. Errors `Unauthorized`, `StaleVersion`, `WrongReadbackSequence`, `InvalidRecipient`, `QueueRejected`. |
| `read_trigger_callback` | The standard six Arcium callback accounts for `read_trigger`, followed by config and receipt `W`. Arg `SignedComputationOutputs<ReadTriggerOutput>`. Verify output and bind the computation, definition, queue slot, receipt identity, deadline, recipient key, and expected nonce. Write `field_0.ciphertexts[0]` and set `Ready` for the authorized receipt. Handle a valid late callback with no live receipt as a no-op after SDK verification. Errors `InvalidCallback`, `UnverifiedComputation`, `ReadbackRecipientMismatch`. |
| `close_readback` | Stored owner `S/W`, receipt `W`. Close after `Ready` or after the deadline. Errors `Unauthorized`, `ReadbackPending`. |

The owner signs the exact source version and destination key. A queued readback may complete for that authorized historical version after update, cancel, or revoke. The recipient uses the returned nonce and a local X25519 shared secret to decrypt. The request does not rotate the stored trigger key. Rotation requires an owner-signed `update_ghost_stop` with a fresh commitment and envelope. [Arcium sealing](https://docs.arcium.com/developers/encryption/sealing) · [Arcium generated shared-encryption outputs](https://docs.arcium.com/developers/program/callback-type-generation) · [Arcium nonce behavior](https://docs.arcium.com/developers/encryption)

## 5. Protocol sequences

### Onboarding

```mermaid
sequenceDiagram
    actor U as Owner
    participant W as Web app
    participant G as Shroud
    participant P as Phoenix
    W->>P: Read canonical trader and current position authority
    W->>U: Show trader and replacement delegate PDA
    U->>G: Sign register_user
    G->>P: DelegateTrader with inherited owner signature
    P-->>G: New position authority committed within transaction
    G->>P: Reload trader header and verify
    G-->>W: Active registration and epoch
```

### Create stop

```mermaid
sequenceDiagram
    actor U as Owner
    participant W as Web app
    participant G as Shroud
    participant H as Hawkeye
    W->>W: Convert price to ticks, generate key and salt, encrypt, self-check
    U->>G: Sign create_ghost_stop with envelope, terms, and tip escrow
    G->>H: Read canonical signed position lots
    H-->>G: Live side and size
    G->>G: Verify delegation and assign bucket cell
    G-->>W: Armed stop, version 1
```

### Check, no fire

```mermaid
sequenceDiagram
    actor K as Keeper
    participant G as Shroud
    participant H as Hawkeye
    participant A as Arcium and cluster
    K->>G: check_bucket with fee and fresh computation offset
    G->>H: ViewBbo on canonical market
    H-->>G: Phoenix mark ticks and update slot
    G->>A: Queue four-input snapshot
    A-->>G: Authenticated output mask 0
    G->>G: Verify output and clear matching pending record
    G-->>K: No fire entry
```

### Check, fire, and execute

```mermaid
sequenceDiagram
    actor K as Any keeper
    participant G as Shroud
    participant H as Hawkeye
    participant A as Arcium and cluster
    participant P as Phoenix
    K->>G: check_bucket
    G->>H: Read mark and update slot
    H-->>G: Authenticated mark observation
    G->>A: Queue checks against sampled mark
    A-->>G: Authenticated mask with a set bit
    G->>G: Latch matching cell generation in FiredQueue
    K->>G: execute_fired for that generation
    G->>H: Read current signed lots and fresh mark
    G->>P: PDA-signed reduce-only IOC with full-size minimum fill
    G->>H: Re-read signed lots
    alt Position is flat after CPI
        G-->>K: Consume fire and pay tip atomically
    else Order rejected or position remains nonzero
        G-->>K: Roll back and leave fire eligible until expiry
    end
```

### Cancel

```mermaid
sequenceDiagram
    actor U as Owner
    participant G as Shroud
    participant A as Arcium and cluster
    U->>G: Sign cancel_ghost_stop with expected version
    G->>G: Clear cell and fire, advance generation
    G-->>U: Refund tip and record Canceled
    opt Earlier computation returns
        A-->>G: Authenticated earlier mask
        G->>G: Skip canceled cell because its generation changed
    end
```

### Revoke

```mermaid
sequenceDiagram
    actor U as Owner
    participant G as Shroud
    participant P as Phoenix
    alt Normal revoke
        U->>G: Sign revoke_user
        G->>P: DelegateTrader back to owner
        G->>G: Disable registration and advance epoch
    else Direct Phoenix revoke
        U->>P: Sign DelegateTrader with replacement authority
        Note over G,P: Live trader now fails the old delegate check
        U->>G: Record change with observe_revocation
        G->>G: Disable registration and advance epoch
    end
    G-->>U: Old stops become eligible for retirement and refund
```

## 6. Phoenix CPI and Solana transaction construction

### 6.1 Mark and position adapters

**Mark:** Build `create_hawkeye_view_bbo_ix(HawkeyeBboViewAccounts)` and CPI to the pinned Hawkeye program. Inner accounts, all read-only, are Phoenix executable, Phoenix global config, GTI header and overflow pages, ATB header and overflow pages, `PerpAssetMap`, market orderbook, and spline collection. The invoke target is the Hawkeye executable. Immediately retrieve `get_return_data()` before another CPI, require the configured Hawkeye program as producer, decode with `decode_hawkeye_return_data`, and require `HawkeyeReturnData::Bbo` and explicit `version == HAWKEYE_RETURN_VERSION`. Apply the mark validity and age checks from §3.3. This CPI is built from the public Rise instruction builder. The typed on-chain `ViewMargin` helper is for the aggregate view. [Rise `hawkeye.rs`, BBO builder and decoder](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/hawkeye.rs) · [Phoenix SDK, “Hawkeye Views”](https://docs.phoenix.trade/sdk/on-chain-programs#hawkeye-views)

**Position:** Build `create_hawkeye_view_margin_for_asset_ix(HawkeyeTraderViewAccounts, asset_id)`. Inner accounts are the same read-only Phoenix base prefix through `PerpAssetMap`, followed by the canonical trader. Require the Hawkeye producer, `HawkeyeReturnData::Asset`, pinned version, and matching returned asset ID. Read `ViewAssetReturn.base_lots: i64`. Use the same adapter before and after the order so hot and cold positions are read consistently. Test the deployed view’s return behavior for a flat trader with and without orders **[unverified]**. A failed or unrecognized view fails execution closed. [Rise `hawkeye.rs`, per-asset builder and return type](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/hawkeye.rs) · [Rise account arenas](https://github.com/Ellipsis-Labs/rise-public/tree/master/rust/accounts/src)

**Direct-read optimization:** The published `PerpAssetMap` decoder exposes active perp metadata and `oracle_price().mark_price.price.{ticks,slot}`. It also exposes a separate `finalized_mark_price`. Test parity among the chosen BBO mark, raw stored fields, and the native trigger path before using the raw map for checks, especially during RWA internal-pricing regimes **[unverified]**. Initially enable only markets for which the parity and execution fixtures pass. Validate the asset’s full ID, perp type, canonical orderbook, and tick/lot parameters on every price path. [Rise asset-map layout](https://github.com/Ellipsis-Labs/rise-public/tree/master/rust/accounts/src/perp_asset_map) · [Phoenix native TP/SL and RWA price bounds](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss#execution-style)

### 6.2 Exact order CPI accounts

Rise’s `programs/example-program/src/market.rs` outer wrapper uses the fixed prefix Phoenix, Hawkeye, log authority, config, trader signer, trader account, `PerpAssetMap`, orderbook, splines, then GTI and ATB tails. The **inner** account order comes from `PlaceMarketOrder::write_accounts`:

| Order | Account | Inner privilege |
|---:|---|---|
| 1 | Phoenix executable, also the invoke target | Read-only |
| 2 | Phoenix log authority | Read-only |
| 3 | Phoenix global configuration | Writable |
| 4 | Shroud epoch delegate in the `trader` signer slot | Read-only, CPI signer |
| 5 | Canonical user Phoenix trader account | Writable |
| 6 | `PerpAssetMap` | Writable |
| 7… | All `global_trader_index` accounts, header then pages | Writable |
| next | All `active_trader_buffer` accounts, header then pages | Writable |
| next | Market orderbook | Writable |
| last | Spline collection | Writable |

Use `phoenix-rise` with the `cpi` feature or the equivalent pinned `phoenix-rise-ix` builder. The example wrapper checks an outer trader signature because its wallet signs directly. Shroud instead validates a read-only non-transaction-signer PDA and elevates it only in the CPI using `[b"delegate", registration.key().as_ref(), &epoch.to_le_bytes(), &[bump]]`. Use `PlaceMarketOrder::invoke_signed` with the Pinocchio adapter or construct the canonical SDK instruction and call Solana `invoke_signed` from Anchor, preserving metas and argument encoding. The standard `PlaceMarketOrder` uses the trader’s recorded position authority. `PlaceMarketOrderDelegated` is a separate permission-account entry point. [Rise example `market.rs`](https://github.com/Ellipsis-Labs/rise-public/blob/master/programs/example-program/src/market.rs) · [Rise `PlaceMarketOrder` CPI source](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/cpi.rs) · [Rise market-order builders](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/market_order.rs) · [Phoenix SDK delegated signer guidance](https://docs.phoenix.trade/sdk/accounts#set-position-authority)

### 6.3 Size, price, and completion

Let `s` be signed live position lots and `b` be the stop’s slippage bps. Compute `n = abs(s)` with checked arithmetic. Use `Ask` for `s > 0` and `Bid` for `s < 0`. Let `F` be the fire’s sampled mark and `M` the fresh execution mark.

```text
sell_min(p) = ceil(p * (10_000 - b) / 10_000)
buy_max(p)  = floor(p * (10_000 + b) / 10_000)

Ask price_in_ticks = max(sell_min(F), sell_min(M))
Bid price_in_ticks = min(buy_max(F), buy_max(M))
```

Use widened `u128` intermediates and checked conversion to `u64`. Reject zero or out-of-range ticks. The two-mark bound preserves the user’s tolerance from the observation that triggered the stop and from current conditions. It can prevent a fill after a gap. The public UI should display which mark constrained the latest attempt.

Set `price_in_ticks = Some(bound)`, `num_base_lots = n`, `num_quote_lots = None`, `min_base_lots_to_fill = n`, `min_quote_lots_to_fill = 0`, `order_flags = ReduceOnly`, `self_trade_behavior = Abort`, `cancel_existing = false`, `match_limit = Some(market.match_limit)`, and `last_valid_slot = Some(min(stop.expires_slot, fire.expires_slot))`. Set a deterministic `client_order_id` from the stop key and generation for tracing. The Rise market builder encodes an IOC, and a minimum base fill equal to the order size makes this attempt fill-or-kill. Existing resting orders can later reopen exposure. A self-cross, shallow book, market restriction, or match-limit cap can prevent completion. Validate the exact fill boundary and no-fill behavior on the deployed build **[unverified]**. [Rise `market_order.rs`](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/market_order.rs) · [Phoenix order types, match limits, and self-trade behavior](https://docs.phoenix.trade/phoenix/matching-engine/order-types)

### 6.4 Wire size and compute

- Use a **Solana v0 message** and serialize the complete signed transaction. Enforce `≤ 1,232` bytes for `check_bucket`, `execute_fired`, and the Arcium callback path. Put recurring nonsigner accounts into lookup tables, including applicable Shroud state, Phoenix config, map, book, splines, and arena pages. Use the same transaction’s static keys for payer, signers, and top-level programs. The Shroud delegate is an inner signer only and can be a lookup address in the outer message. Create and extend tables in separate transactions, then wait for address activation. Refresh tables when Phoenix adds arena pages. Independently verify Arcium’s actual callback serialization and lookup-table behavior **[unverified]**. [Solana v0 transaction format](https://solana.com/developers/docs/core/transactions/versioned-transactions) · [Solana transaction size](https://solana.com/developers/docs/core/transactions/transaction-structure) · [Arcium callback size limit](https://docs.arcium.com/developers/limitations)
- Keep one order per `execute_fired` transaction. Compile the largest supported GTI/ATB account set with both compute-budget instructions and all signatures. Test loaded account limits and data size separately from wire size. Lookup tables compress addresses. The account loads and writable locks still apply. Initial release supports only arena counts proven by those tests. [Solana versioned transactions](https://solana.com/developers/docs/core/transactions/versioned-transactions) · [Solana compute and account budgets](https://solana.com/developers/docs/core/fees/compute-budget)
- Use `SetComputeUnitLimit` and `SetComputeUnitPrice`. Start fixture probes at the v0 ceiling of **1,400,000 CU**. Set production limits from measured distributions plus headroom, using separate profiles for mark/queue and execute. Measure both Hawkeye position reads, the mark read, Phoenix CPI, and Shroud overhead. Set `match_limit` and market coverage so the worst supported execution fits the ceiling. The Rise example’s 1.4M-CU test setting establishes a test budget, with actual consumption to be measured **[unverified]**. [Solana compute-budget limits](https://solana.com/developers/docs/core/fees/compute-budget) · [Rise example test helpers](https://github.com/Ellipsis-Labs/rise-public/blob/master/programs/example-program/tests/common/mod.rs)

## 7. Keeper design

1. **Discovery and cadence.** Subscribe to config, bucket, fire, computation, and market changes. Reconcile from RPC on restart or subscription loss. Use market updates as a scheduling hint and maintain a periodic sweep so dropped notifications cannot strand work. Queue at most one current job per bucket. Start lab measurements with a minimum gap of **4 slots**, maximum mark age of **8 slots**, callback deadline of **24 slots**, and fire lifetime of **48 slots from sample**. These are experimental settings **[unverified]**. Calibrate per deployment against observed mark heartbeats, callback delay, and time left to land the close. Schedule uniformly across eligible stops, including decoys.
2. **Submission and contention.** Build canonical cells and arena metas from live state, choose a fresh random `u64` computation offset, and retry collisions. Rank fired work by expiry, tip, and estimated chance of filling at the stored bounds. Use recent Solana priority-fee samples for contended writable accounts, bounded by keeper policy. Separately set Arcium `cu_price_micro` within Shroud’s allowed range. Arcium priority prices are scoped to the cluster’s mempool. Track both fee markets because a queued job and a subsequent Solana transaction have different bottlenecks. [Solana recent prioritization fees](https://solana.com/docs/rpc/http/getrecentprioritizationfees) · [Arcium queue ordering and pricing](https://docs.arcium.com/computations/queue-ordering-and-fault-handling)
3. **Expiry and retry.** Track queue, promotion, callback, and application acceptance independently. Arcium’s **180 slots** applies to jobs left in the mempool without promotion. When the shorter Shroud deadline passes, any keeper can queue a fresh sample with a fresh offset. A previously promoted computation can still publish a result and cannot authorize the replacement fire. Check actual Arcium status before reclaiming: the original payer reclaims expired queued fees using the SDK’s expired-computation instruction and finalized computation rent through `claimComputationRent` where eligible. A recorded execution fault follows different fee rules. Record outcomes and cap retry spend. [Arcium queue expiry and faults](https://docs.arcium.com/computations/queue-ordering-and-fault-handling) · [Arcium JS client, computation rent](https://docs.arcium.com/developers/js-client-library)
4. **Who pays.** The check payer fronts its Solana fee, Arcium computation and callback charges, and computation-account rent. The pilot sponsor funds routine checks from an off-chain keeper budget. Users fund their stop rent and execution tips. Any executor can compete for a tip, which is earned only after proven full closure. Readback users pay their own queue fees and receipt rent. An execution tip cannot fund continuous zero-result checks by itself. The launch budget must cover zero-fire workloads and retries.
5. **Permissionless fallback.** Publish the keeper binary, deployment manifest, account-derivation helpers, and a command to run it against selected buckets using the operator’s own funded keypair and RPC. It can operate with accounts and transactions alone. An indexer can speed discovery. Expose each stop’s last accepted sample and furthest confirmed progress. Users can run a keeper for their own bucket, cancel, revoke directly through Phoenix, or close directly as the Phoenix authority. Monitor queue monopolization and account contention. A paid caller can still occupy a check window, so use the queue floor, short replacement deadline, and bounded bucket sizes in the liveness tests. [Phoenix authority capabilities](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts#authority-and-position-authority) · [Arcium queue ordering](https://docs.arcium.com/computations/queue-ordering-and-fault-handling)

## 8. Latency and cost

A triggered close has four distinct waits:

```text
time to close =
    wait for the next eligible mark sample
  + queue submission and inclusion
  + Arcium mempool wait, execution, and callback inclusion
  + keeper pickup, Phoenix transaction inclusion, and any fill retries
```

The protocol has one asynchronous MPC round trip between sampling and eligibility. The Arcium mempool expiry rule is not a latency service level. Sustained queue-to-callback distributions, adverse-market fill rates, and Phoenix CPI consumption for this flow are **[unverified]**. Budget for seconds as an initial planning assumption, with tails and missed crossings measured before launch. [Arcium computation lifecycle](https://docs.arcium.com/computations/lifecycle-of-an-arcium-computation)

For a normal check, measure the on-chain cluster base and MPC priority charges for the definition’s MPC CU amount, callback priority cost, fixed callback submission reserve, and the outer Solana transaction fee. Track rent separately as working capital with collection costs. Add unrefunded fault costs and abandoned or unsuccessful submissions at the workload level. Solana priority charges depend on the requested CU limit and unit price. MPC definition CU and Solana transaction CU are separate quantities. [Arcium pricing and incentives](https://docs.arcium.com/computations/pricing-and-incentives) · [Solana fees](https://solana.com/developers/docs/core/fees)

```text
cost per evaluated active stop =
    net check and retry spend / eligible stop evaluations in accepted callbacks

sponsor spend per day =
    sum of check and retry spend across all scheduled buckets

executor net on a full close =
    tip - successful transaction fee - fees from its failed attempts
```

Because `K = 4` and the circuit always performs four decryptions and four commitment checks, batch utilization matters. Padding reduces cost efficiency when occupancy is low. Measure a separately compiled `K = 2` definition if circuit latency or capacity is the binding constraint.

### Day-one measurement plan

| Measurement | Procedure and output |
|---|---|
| MPC timing | Record client send time, queue signature and landed slot, observed promotion slot when available, callback signature and landed slot, and whether Shroud accepted it. Run at least 100 jobs per selected baseline and priority profile with one and four populated cells. Report p50/p95/p99, counts, and timeout or fault rates. Include timeouts in the denominator. Record RPC observation time separately from slots and avoid treating approximate block times as precise latency. |
| MPC charge and rent | Sample `getComputationFee` from `@arcium-hq/reader` while the account is open, persist queue transaction and balance deltas, and record reclaim transactions. Test completed, unpromoted-expired, and recorded-fault cases. `getComputationFeeFromQueueTx` can reconstruct raw inputs with archive RPC after close. Reconcile those against actual debits and refunds. |
| Phoenix CPI CU | Simulate and land representative long and short closes. Measure per-CPI CU and total CU for Hawkeye views and Phoenix matching using a fixture or instrumented build. Vary FIFO and spline depth, open orders, active or cold trader state, inventory size, no-fill, and reduce-only/self-cross cases. Record signed v0 bytes, lookup counts, loaded bytes, and CU cap headroom. |
| Crossings and execution | Replay a known mark path containing brief crossings, reversals, and gaps. Count missed samples, rejected stale callbacks, fired-to-filled time, retries, slip-bound rejections, and executions that lose a race to a close, revoke, or liquidation. |

Publish raw measurements with circuit hash, program revisions, cluster, slot range, compute and priority settings, account counts, and workload. Use Arcium’s finalization helper for tracking, then verify Shroud account state to distinguish a delivered result from an accepted fire. [Arcium computation tracking](https://docs.arcium.com/developers/js-client-library/callback) · [Arcium fee reader and rent recovery](https://docs.arcium.com/developers/js-client-library)

## 9. Testing and deployment

### Phoenix and Shroud in LiteSVM

Use `phoenix-rise-litesvm-test`, the `SdkLocalnetContext::new_with_programs` fixtures, and real Phoenix and Hawkeye binaries for integration tests. Load Ember where the fixture funds via USDC. Require the fixture programs in CI with `RISE_SDK_LOCALNET_REQUIRE_PROGRAMS=1`, and seed orderbook levels, spline liquidity, and oracle/mark state with the documented helpers. Assert success and unauthorized cases for user delegation, PDA-signed IOC, raw revoke, position sizing from hot and cold state, post-CPI flatness, all-or-none fill, and both rounded price bounds. Add multi-arena, flat-with-resting-orders, self-cross, margin/risk status, and market pause cases. Use deterministic transition fixtures for stale masks, race ordering, repeated callback handling, wrong account substitution, and exact escrow conservation. [Phoenix LiteSVM testing](https://docs.phoenix.trade/sdk/litesvm-testing) · [Rise example market-order tests](https://github.com/Ellipsis-Labs/rise-public/blob/master/programs/example-program/tests/market_orders.rs) · [Rise fixture configuration](https://github.com/Ellipsis-Labs/rise-public/blob/master/programs/example-program/tests/common/mod.rs)

### Arcium localnet

Pin matching CLI, Rust, TypeScript, and node image releases. Run `arcium build`, inspect definition inputs and generated callback types, then run `arcium test`. Use real encrypted client inputs and callbacks. Test every side/kind comparison above, below, and at equality, decoys and padding, copied or modified envelopes, invalid salts, wrong keys and versions, malicious values outside typed ranges, and whether malformed input can abort other users’ checks. Include owner re-encryption and wrong-recipient rejection, late callback after update or cancel, application timeout before Arcium expiry, old callback after replacement, callback account-order mismatch, and wrong computation, definition, or cluster. Verify the production callback rejects unauthenticated output. Exercise a nonzero mask through an actual Phoenix close in a combined environment before mainnet. [Arcium versioning](https://docs.arcium.com/developers/versioning) · [Arcium Hello World build and test](https://docs.arcium.com/developers/hello-world) · [Arcium callback accounts](https://docs.arcium.com/developers/program/callback-accs)

### Devnet and mainnet rollout

- **Devnet:** Deploy Shroud and its MXE with the documented devnet deployment procedure. Run the keeper against real MPC, test fee reclaim and callback faults, and record latency and wire size. Confirm Phoenix and Hawkeye devnet deployment availability and fixture parity **[unverified]**. If no equivalent venue is available, run the cross-program path on a local environment with authorized fixtures and mark devnet Phoenix coverage incomplete. [Arcium deployment](https://docs.arcium.com/developers/deployment) · [Phoenix LiteSVM testing](https://docs.phoenix.trade/sdk/litesvm-testing)
- **Mainnet shadow mode:** Pin approved program identities and circuit hashes, verify MXE cluster, warm lookup tables, and start paused. Use synthetic or operator-owned stops to measure live MPC behavior before granting execution to users. Validate read-only Hawkeye results and complete one small authorized close and direct-revoke drill. Confirm executable versions and worst-case arena counts against the public source used for these adapters **[unverified]**. [Arcium mainnet deployment](https://docs.arcium.com/developers/deployment#deploying-to-mainnet) · [Phoenix on-chain programs](https://docs.phoenix.trade/sdk/on-chain-programs)
- **Constrained beta:** Enable a small set of validated markets, cross-margin registrations, capped open-stop lifetime and sponsor spend, and an independent fallback keeper. Require demonstrable callback and execution headroom in the latency and compute budgets, working rent recovery, and no open authorization or ciphertext-isolation blockers. Revalidate before adding markets or changing the deployment manifest.

## 10. private margin v2

A hidden reserve can change how much capital may become available later. Phoenix liquidates using collateral it currently recognizes, along with its margin and risk state. A top-up only changes that state after it lands and is credited. Observers can still calculate the current liquidation boundary. Historical funding actions and credited amounts remain observable. The credible v2 product claim is **private top-up policy and bounded reserve automation**. [Phoenix margin math](https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math) · [Phoenix account health](https://docs.phoenix.trade/phoenix/margin-and-risk/account-health) · [Phoenix liquidations](https://docs.phoenix.trade/phoenix/margin-and-risk/liquidations)

| Option | Feasibility and leakage |
|---|---|
| **Program-controlled trader authority and pooled reserve** | The program as Phoenix authority could invoke the normal deposit path and administer its traders. Encrypted allocations could hide internal accounting, while Phoenix trader funding and collateral would still be public. This introduces custody, pooled solvency and withdrawals, concentration of upgrade authority, and a new accounting system. An encrypted balance alone does not prove aggregate solvency or prevent double use. Keep this outside v2. [Phoenix account authorities](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts#authority-and-position-authority) · [Phoenix collateral CPI](https://docs.phoenix.trade/sdk/on-chain-programs#collateral-cpis) |
| **Same-authority `TransferCollateral`** | A pre-funded reserve trader and target trader under compatible owner/index rules can support visible redistribution. Phoenix documents that selected same-authority transfers can allow position-authority signing. Exact authorization, supported source/destination shapes, and risk checks need a fixture against the deployed build **[unverified]**. Transfer amounts, addresses, and pre-funded balances remain visible. [Phoenix account authorities](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts#authority-and-position-authority) · [Phoenix SDK subaccount and collateral flows](https://docs.phoenix.trade/sdk/accounts) · [Rise transfer collateral source](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/transfer_collateral.rs) |
| **User-signed USDC fallback** | Notify the wallet on a private-policy hit and prepare an owner-signed collateral transaction. Standard `DepositFunds` requires the account authority, so a v1 Shroud delegate cannot sign it. This minimizes new custody and authorization but depends on the wallet being online and quick enough. The deposit becomes public. [Phoenix account authorities](https://docs.phoenix.trade/phoenix/collateral-and-accounts/accounts#authority-and-position-authority) · [Phoenix SDK USDC collateral](https://docs.phoenix.trade/sdk/collateral) |
| **Per-user native SOL reserve with permissionless sync** | Phoenix documents a normal deposit as capacity reservation via `ReallocTrader`, lamport transfer, and permissionless `SyncNative`. A user can pre-provision capacity, authorize a capped per-user lamport reserve, and retain Phoenix account authority. Prototype an atomic reserve transfer and `SyncNative`, with a postcondition on newly credited collateral. Exact CPI privileges, account eligibility, caps, and postconditions need a deployed fixture **[unverified]**. Reserve balance and landed amount are visible, and SOL’s price and Phoenix’s haircut affect its value as protection. [Phoenix native SOL collateral, “Available instructions” and “Deposit SOL”](https://docs.phoenix.trade/sdk/native-sol-collateral) |
| **Configured SPL spot collateral reserve** | Rise exposes spot deposit and `SyncSpot` building blocks. A per-user reserve could deliver a configured token to the canonical custody account and sync it. Verify mint availability, destination identity, permissionless CPI, collateral caps, and successful credit on the deployment **[unverified]**. The delivery and credited balance are visible. [Rise spot collateral instructions](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/spot.rs) · [Phoenix spot collateral valuation](https://docs.phoenix.trade/phoenix/collateral-and-accounts/collateral#spot-collateral-margin-value) |

**Recommendation:** Ship v1 first. For v2, prototype a per-user capped native SOL reserve and a user-signed USDC fallback. Keep reserve authorization independent of the trade delegate. Fix the Phoenix recipient, set a per-top-up and lifetime cap, allow immediate user revocation of unused funds, sample on-chain health, and require an atomic credit postcondition. Measure whether the effective collateral arrives early enough under liquidation stress, including SOL/PnL correlation and collateral discounts. Use the same-authority transfer route if its deployed authorization and timing outperform native SOL for the intended accounts. A private *effective* liquidation price would require Phoenix to recognize private or committed collateral inside its own risk engine. The public Rise interfaces reviewed here provide no such integration.

## 11. Ranked open questions and release risks

| Rank | Risk or open question | Resolution and release condition |
|---:|---|---|
| 1 | **Authorization and order containment.** Can any supplied account, stale delegate epoch, substitute callback, slippage rounding, or no-fill branch produce an unauthorized trade or tip? | Run account-substitution and adversarial ordering tests, deployed Phoenix `DelegateTrader` and PDA execution fixtures, full-close postcondition tests, and independent review of every signer-seed use. Release only after cancel/revoke, address substitutions, forged mask, replay, and failed CPI tests pass. [Rise delegation source](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/delegate_trader.rs) · [Rise signed order CPI](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/cpi.rs) |
| 2 | **Arcis input isolation and cost.** Four secret commitment checks, mixed-owner inputs, generated interfaces, and malformed typed ciphertext behavior are **[unverified]**. | Compile on the pinned toolchain, publish input/output vectors, test ciphertext copy and modification across stop IDs, and fuzz malformed neighbors. Measure circuit cost and latency. Require admission validation or demonstrated fault isolation before enabling shared buckets for untrusted users. [Arcis input/output](https://docs.arcium.com/developers/arcis/input-output) · [Arcis performance guidance](https://docs.arcium.com/developers/arcis/best-practices) |
| 3 | **Canonical mark and deployed-version parity.** BBO layout is published. Mark parity under all Phoenix risk modes, RWA pricing, disabled markets, and oracle fault rules is **[unverified]**. | Compare BBO return data, asset-map state, and native trigger behavior in controlled fixtures. Replay real mark updates. Require exact ticks and a usable update slot for each enabled market. [Rise BBO ABI](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/ix/src/hawkeye.rs) · [Phoenix native trigger rules](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss) |
| 4 | **Latency, available liquidity, and liquidation races.** A sampled crossing may be missed and a valid fire may fail to fill. Tail delay and fill rates are **[unverified]**. | Publish the day-one timing profile and stress results. Pick measured deadlines and market scope. Track accepted samples, remaining fire lifetime, and successful closes separately. Use position limits and an explicit catastrophe-stop option in the beta. [Arcium lifecycle](https://docs.arcium.com/computations/lifecycle-of-an-arcium-computation) · [Phoenix liquidation tiers](https://docs.phoenix.trade/phoenix/margin-and-risk/liquidations) |
| 5 | **Wire and compute headroom.** Callback construction, maximum arena growth, and full-close CU within the v0 envelope are **[unverified]**. | Serialize every production-shaped transaction at the largest supported account count, test the actual callback executor, and exercise the most expensive supported match fixture. Stop enrolling markets when they exceed tested bounds. [Arcium callback limitations](https://docs.arcium.com/developers/limitations) · [Solana transaction size](https://solana.com/developers/docs/core/transactions/transaction-structure) · [Solana CU limits](https://solana.com/developers/docs/core/fees/compute-budget) |
| 6 | **Market-intent lifetime and direction inference.** A same-side reopen can remain within scope. Public zero bits and cadence can reveal more than users expect. | Validate wallet copy against replayed examples. Add explicit expiry and cancel-and-rearm UX. Quantify interval narrowing with and without decoys. Investigate stronger position identity only after proving the Phoenix sequence semantics and wrap behavior. [Rise trader state](https://github.com/Ellipsis-Labs/rise-public/blob/master/rust/accounts/src/trader/mod.rs) |
| 7 | **Keeper economics and availability.** Idle checks cost money, low-priority submissions can occupy a window, and tip coverage depends on execution conditions. | Measure subsidy per continuously monitored stop, monitor expired and superseded jobs, and require a second working keeper with its own payer and RPC. Run a sponsor-off drill and test recovery with a delayed or underpriced first submission. [Arcium queue ordering and fault handling](https://docs.arcium.com/computations/queue-ordering-and-fault-handling) · [Arcium computation pricing](https://docs.arcium.com/computations/pricing-and-incentives) |
| 8 | **Cluster/key lifecycle and administration.** Target preprocessing trust, key continuity on migration, and recovery timing are **[unverified]**. | Pin the cluster and circuit definitions in v1. Rehearse pause, revoke, migration, and user re-encryption with fixture keys before any live rotation. Preserve the owner’s direct Phoenix escape path throughout. [Arcium cluster migration](https://docs.arcium.com/clusters/cluster-migration) · [Arcium MXE deployment and recovery](https://docs.arcium.com/developers/deployment) |