# Shroud MXE

Shroud provides encrypted stop-loss and take-profit orders for the `paper_perps` mock SOL perpetual market. Price values use micro-USD per SOL and each venue lot represents 0.001 SOL.

The owner uses the MXE's X25519 public key and Rescue encryption to encrypt the trigger price and take-profit flag with a fresh nonce. In one transaction, the owner delegates the trader's position authority to Shroud and creates the stop. Any payer can then queue a check. Shroud reads the mark and position side directly from the venue. The Arcis circuit reveals one boolean and fires at equality as well as beyond the trigger in the applicable direction. A zero trigger price always evaluates to false.

A false result returns the stop to Armed, updates the public min/max band of marks that did not fire, and emits no Shroud event. A true result emits `StopFired` and records the sampled mark and side. Any caller can then execute a reduce-only market order against the full live position, bounded by the slippage allowance from the fired mark. The transaction emits `StopExecuted` only after the venue reports a flat position. The public mark samples and result history can narrow the range of possible trigger prices.

## Accounts

| PDA seeds | Account | Purpose |
| --- | --- | --- |
| `["config"]` | `Config` | Records the market admin, venue, and market. The defaults are a 2-slot check cooldown, 150-slot pending timeout, and 200 bps maximum slippage. |
| `["stop", trader]` | `GhostStop` | Holds the owner, trader, market, encrypted trigger and its encryption metadata, slippage allowance, and the check, fire, and execution records. |
| `["delegate", trader]` | Delegate signer | Data-free PDA used to sign the venue CPI after the owner delegates position authority. |

Stop status values are 1 Armed, 2 Pending, 3 Fired, 4 Executed, 5 Canceled, and 6 Retired. Executed, Canceled, and Retired are terminal.

## Instructions

| Instruction | Authority and behavior |
| --- | --- |
| `init_config` | The venue market admin initializes the singleton configuration. |
| `init_check_stop_comp_def` | Initializes the Arcium computation definition. Setup then uploads and finalizes the compiled circuit. |
| `create_stop` | The trader owner arms a stop for a nonzero position delegated to the trader-specific PDA. A terminal stop can be replaced. |
| `check_stop` | Any payer can check an Armed stop after cooldown or retry a timed-out Pending stop. A flat position retires the stop. |
| `check_stop_callback` | Applies the verified result to the matching Pending computation. A late callback for a canceled, replaced, or closed stop leaves state unchanged. |
| `execute_fired` | Any caller can execute a Fired stop. A flat position or changed side retires it. A rejected or incomplete close leaves the stop Fired. |
| `cancel_stop` | The owner can cancel an Armed, Pending, or Fired stop. |
| `close_stop` | The owner can close a terminal stop account and reclaim its rent. |

## Build and test locally

Use Arcium 0.16.0, Anchor 1.0.2, Solana 3.1.10, and a running Docker daemon with Docker Compose. Run these commands from this directory with those tools on `PATH`.

```bash
yarn install --frozen-lockfile
(cd ../paper-perps && anchor build)
arcium build
cargo test -p encrypted-ixs
arcium test
```

Arcium also supports Surfpool as a local validator. Use `arcium test --validator surfpool` and add `--validator surfpool` to the localnet command below when using that backend.

The local validator loads `paper_perps.so` at the venue program address through `[[test.genesis]]` in `Anchor.toml`. The integration suite checks the encrypted trigger through the local Arx nodes and executes the resulting order from an independent keeper wallet.

## Persistent localnet and keeper

After building both programs and installing the JavaScript dependencies, start the validator and Arx nodes in the first terminal. The circuit upload runs from setup against this validator.

```bash
arcium localnet --skip-build --skip-local-circuit
```

In a second terminal, initialize the `SOL-PERP` market, Shroud config, and check computation definition. The mark argument is in micro-USD. Setup can be rerun on the same validator. The signer needs SOL for transactions and account rent. If the market already exists and the Shroud config is missing, run setup with the market admin keypair.

A new demo market uses a 25 bps half-spread, a 200 bps per-call mark movement limit, and a 500 bps maintenance margin.

```bash
RPC_URL=http://127.0.0.1:8899 KEYPAIR="$HOME/.config/solana/id.json" \
  yarn ts-node scripts/setup.ts 150000000
```

In a third terminal, run the keeper from the same directory. The primary cluster on localnet uses offset `0`.

```bash
RPC_URL=http://127.0.0.1:8899 KEYPAIR="$HOME/.config/solana/id.json" \
  CLUSTER_OFFSET=0 yarn ts-node scripts/keeper.ts
```

The keeper checks Armed stops for the configured market when they have no completed check, the venue mark leaves the recorded band, or 30 seconds have elapsed since the last check. It retries timed-out Pending stops and submits orders for Fired stops. `Ctrl+C` stops the keeper or localnet process. The scripts use the supplied RPC URL and keypair, so the same commands can target an already running MXE on another cluster by changing those values and the keeper's cluster offset.

## MVP scope

The MVP uses one stop PDA per trader and one stop per MPC computation. `paper_perps` provides a single mock venue market and deterministic spread-based fills. K-batching and salted commitment binding from the full architecture are omitted. [Shroud architecture](../../docs/03-architecture.md)
