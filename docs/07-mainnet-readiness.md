# 07 · Mainnet readiness

Status on 2026-12-04, after the v3 stop upgrade on devnet. This document lists what an audit covers and what must change before Shroud can launch on mainnet.

## What is production-grade today (v3)

| Area | State |
|---|---|
| Trigger privacy | The level, the TP/SL kind and the comparison direction are encrypted in the browser and evaluated by Arcium MPC (`check_stop_bound`). The ciphertext is bound to its stop PDA and armed side inside the circuit, so a copied ciphertext cannot be evaluated against another position. The program derives the nonce from the stop PDA and a fresh client X25519 key. |
| Authorization | One stop authorizes one full reduce-only close of the armed side within the armed position epoch. A flipped, re-opened, flat or revoked position retires the stop (`retire_stop`). The owner signs the expected side and epoch at creation. |
| Execution bounds | Checks and executions require a fresh mark. A fire expires 1,500 slots after its sample. The close limit is the tighter of the sampled-mark and current-mark bounds. The program asserts a flat position after the CPI. |
| Callbacks | Arcium-verified output only. A late callback (past the pending timeout) or an aborted callback re-arms the stop without firing. |
| Proofs | `execute_fired` writes a `Proof` only on a successful close. Retirement never allocates one, so the Proof index cannot be orphaned. |
| Keepers | Checks and executions are permissionless. The operator and the in-tab keeper back off failed actions. |

## Blocking for mainnet

### 1. Real venue: Phoenix instead of `paper_perps`

`paper_perps` is a devnet venue: an oracle key we control posts the mark, a house vault is the counterparty, and a faucet mints dUSDC. None of it ships to mainnet. The mainnet program must:

- read the mark and its update slot from Phoenix (Hawkeye `ViewBbo`), and the signed position from `ViewMarginForAsset`; never from a Shroud-run oracle;
- close through Phoenix: the Shroud delegate PDA (set with Phoenix `DelegateTrader`) signs a reduce-only, IOC, all-or-none `PlaceMarketOrder` for the full live size within the slippage bound;
- map position lifetime to Phoenix state (position sequence or equivalent) for the armed-epoch check. Its wrap and reset semantics are unverified (architecture §1);
- convert prices to Phoenix ticks and lots per market (`GhostMarket` in architecture §2).

Tooling: `phoenix-rise-ix` (CPI layouts), `phoenix-rise-math`, `phoenix-rise-litesvm-test` (fixtures). Kill tests K1–K4 in the build plan still apply: the PDA must be able to close but never withdraw, and `execute_fired` must fit in one transaction with an ALT.

### 2. Devnet scaffolding stays out of mainnet builds

Mainnet builds must not contain the faucet, dUSDC, house seeding, the price relayer, the bots, or the Coinbase reference chart. Cluster selection (RPC, program IDs, markets) comes from build-time config, and the app build fails if a devnet-only module is imported in a mainnet build.

### 3. Governance (decision D7)

- Program upgrade authority and MXE authority are held by a multisig (Squads), with a published timelock of 48–72 h for upgrades and config changes.
- A guardian key can pause new arms and checks. It can never move funds or widen bounds.
- `init_config` must be bound to the deployer and the canonical markets. Today it trusts the supplied market's admin.
- Record deployed program hashes, the circuit hash (`check_stop_bound`: `3a85d13e…4413a`), the Arcium cluster, and the authorities in the repo for every release.

### 4. Arcium on mainnet

Deploy the MXE on a mainnet cluster. Verify the finalized circuit bytes against the audited hash before enabling arming. Document the cluster's Cerberus trust assumption (privacy holds if at least one node is honest; availability depends on the cluster) and its preprocessing configuration.

### 5. Keeper economics (decision D4)

Who pays for checks? The options are a per-stop tip escrow refunded on cancel, or a protocol-funded keeper with a published budget. The checking cadence decides how wide the publicly checked band is (D1), so it must be published as part of the privacy contract.

### 6. Operations

- Dedicated RPC (the public endpoint rate-limits), redundant keepers, and an indexer on infrastructure that is not a single 1 GB VM.
- Alerts for mark age, pending-check latency (one devnet check sat about 2 minutes), keeper balance, failed executions and retirements.
- Keys in a KMS or on hardware wallets. No plaintext keypairs on servers.

## Known residual leakage (document for users and auditors)

- Every non-firing check is public, so the checked price band narrows what a watcher can infer about the level (D1). Fewer, randomized checks widen it.
- A fired level is public from the callback onwards, even if execution fails or the fire is discarded as late.
- The browser keeps the plaintext level in local storage until the stop ends, so the user can see it. It never stores the encryption secret.
- A public catastrophe stop at a fixed fraction between the private level and liquidation would reveal the private level (D3). The default must not be derivable.

## Audit package

| Item | Where |
|---|---|
| Programs | `onchain/ghostline_mxe` (and the Phoenix adapter once built). `paper_perps` is out of scope; it is devnet-only. |
| Circuit | `onchain/ghostline_mxe/encrypted-ixs` (`check_stop_bound`); the legacy circuits must be removed before audit. |
| Client encryption | `app/src/ghost.ts`, `onchain/ghostline_mxe/scripts/client.ts` (key freshness, nonce derivation, receipt handling) |
| Invariants | No Proof without a flat close; no fire from a stale or late sample; no fire for a mismatched bind, side or epoch; close never exceeds the live size or the tighter bound; the delegate can never withdraw |
| Tests | Arcis unit tests; `cargo test` for program logic; Arcium localnet end-to-end; Phoenix LiteSVM fixtures (to build); devnet run log with transaction signatures |
| Threat model | `docs/05-threat-model.md` needs a v3 update: binding, epochs, late-callback policy, residual leakage above |
