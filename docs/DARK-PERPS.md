# Shroud Dark: perps with fully hidden positions

Goal: a perps venue where nobody (other traders, keepers, the operator, Arcium node operators acting alone) can see a
trader's market, side, size, entry, leverage, liquidation price, stops, take-profits or PnL. Privacy comparable to a
centralized exchange's internal ledger, with no party holding the ledger's key.

Devnet only. Program `shroud_dark` (new Arcium MXE, separate from `ghostline_mxe` so the live private stops are not
touched). Prices come from the existing `paper_perps` market accounts (oracle mark, posted by the relayer).

## Model

- **Pool-priced, like GMX or Jupiter Perps.** Every fill is at the market's oracle mark plus or minus its half-spread,
  against the house vault. No order book, so there are no public orders or fills to hide.
- **One collateral token for every market** (a dark-venue dUSDC mint with its own devnet faucet). Deposits all go to one
  vault, so a deposit does not reveal which market it is for.
- **A dark account** (`["dark", owner, index]`) holds one isolated position. Its market is *inside* the encryption: the
  circuits receive all 8 marks and select one with an encrypted index, so the account does not reveal which market it
  trades. A trader opens more accounts for more simultaneous positions.

## What is stored

Per dark account, on-chain:

| Field | Who can read it |
|---|---|
| `state`: collateral, market, side, size (lots), entry, stop, take-profit | MXE only (`Enc<Mxe>`); used as the next computation's input |
| `view`: the same fields plus the last result code and fill price | The owner only (`Enc<Shared>`, the owner's x25519 key) |
| `uncredited`: deposits not yet credited | Public (token transfers are public anyway) |
| owner, index, x25519 public key, pending computation | Public |

The owner's x25519 key is derived in the browser from a wallet signature of a fixed message, so the same wallet
decrypts its view on any device without storing a secret.

Every ciphertext gets a fresh nonce drawn inside MPC (`Mxe::get()` for the state, `Shared::new(key)` for the view).
No output nonce is derived from a caller-chosen nonce: with one key per owner, a repeated nonce would let anyone
subtract two views and read the difference.

## Circuits

All three take the stored state, a `Shared` viewer (the owner's key), the 8 marks, 8 "market open" flags (mark is
fresh), the 8 half-spreads and the deposits to credit. All three first **settle**: credit deposits, then fire a crossed
stop or take-profit, then liquidate below maintenance margin, all at the mark, inside MPC.

| Circuit | Extra input | Output | Revealed |
|---|---|---|---|
| `dark_execute` | `Enc<Shared, Order>`: kind (trade / set triggers / close), market, side, lots, stop, take | new state, new view | nothing |
| `dark_check` | none (keeper) | new state, new view | nothing |
| `dark_withdraw` | amount (public: it becomes a token transfer) | new state, new view, ok | `ok` |

Rejections (insufficient margin, closed market, wrong market for this account, size cap) leave the state unchanged
and are reported only in the owner's view.

Margin: 10% initial (10x), 5% maintenance, 1% liquidation penalty to the house, per-position notional cap ($1M) and
order size cap (10^12 lots, so sums of sizes never wrap). Below maintenance, liquidation takes priority over a crossed
stop or take-profit, so a trigger cannot dodge the penalty. Prices are micro-USD, size is in lots of 0.001 unit, as in
`paper_perps`.

## Keeper

The keeper runs `dark_check` on every funded dark account on a schedule (and sooner after large mark moves). It cannot
tell which accounts have positions, so it checks all of them; the checks reveal nothing. This is what makes stops,
take-profits and liquidations both automatic and invisible.

## Concurrency and failure

- One pending computation per dark account. While pending, new requests for that account are refused; a pending
  computation that does not finish within a timeout can be cleared and retried.
- Deposits are transferred to the vault immediately and added to `uncredited`; the next successful computation of any
  kind credits them. A failed computation never loses a deposit.
- A withdrawal's callback records an approved payout only when the circuit says `ok`; `claim` (anyone may send it,
  the app sends it right away and the keeper cranks leftovers) moves the tokens to the owner's associated dUSDC
  account (only that account is accepted, so a closed one can always be recreated and the payout cannot get stuck). The payout is not in the callback itself because an Arcium callback must fit in one transaction, and the
  encrypted state plus view leave no room for the token accounts.

## What still leaks

- Deposit and withdrawal amounts and times (like deposits to a centralized exchange).
- That a wallet sent a dark transaction, and which kind (trade, check, withdraw), and when.
- The number of dark accounts a wallet has.
- A rejected withdrawal (visible as no payout). The circuit rejects a withdrawal while the position's market is
  closed, so a rejection during, say, US equity off-hours hints that the account holds a stock position. The app does
  not offer a withdrawal while the owner's own market is closed.
- The vault's token balance.

Not yet built (later batches): aggregate open-interest and solvency proofs published per epoch, batching to blur
timing, cross-margin across markets in one account.

## Devnet

| | |
|---|---|
| Program (MXE on Arcium cluster 456) | `G8rNPJTYXfRUmwxJAPnJ39yhfpsaaA6TmLDDHPF6Ez19` (circuits `*_v2`) |
| Config | `4fme9tobYZd1r1K3JH44EPeDgUMJTqty7fu1S4dEj2ez` |
| Markets (index order) | SOL-PERP, BTC, ETH, NVDA, TSLA, SPY, GOLD, EURUSD (the paper_perps markets, `app/src/markets.json` order) |
| Circuits | served from the app at `/circuits/*.arcis`, hash-pinned in the program |

Deploy (SBPF v3, see `onchain/DEVNET.md`), then from `onchain/shroud_dark`:

```sh
arcium deploy --skip-deploy --cluster-offset 456 --recovery-set-size 4 --keypair-path ~/.config/solana/id.json \
  --program-keypair target/deploy/shroud_dark-keypair.json --program-name shroud_dark -u "$RPC_URL"
RPC_URL=... yarn ts-node -T scripts/setup.ts   # comp defs (off-chain circuits), config, 10M dUSDC house vault
RPC_URL=... yarn ts-node -T scripts/smoke.ts   # whole flow with a throwaway wallet
```

Measured on devnet (2026-12-05): each computation (open trade, set triggers, check with a stop firing, withdraw)
finishes in 5 to 7 s from sending the transaction (about 2.5 s to land, 3 to 4 s of MPC and callback). The full
smoke flow costs about 0.013 SOL, mostly rent for the dark account and token account.

The operator's opt-in `dark` role is the keeper (`onchain/ghostline_mxe/scripts/dark-keeper.ts`).

The opt-in `darkbots` role (`scripts/dark-bots.ts`) runs a few devnet wallets that trade the hidden venue, so hidden
mode has live activity. Each bot derives its own viewing key from its wallet and encrypts its orders like a person
would. The operator can read the bots' positions only because it holds their keys; it logs only that an order was
sent. Settings: `DARK_BOTS` (3) and `DARK_BOT_ORDERS_PER_HOUR` (8 across all of them, about 0.6 SOL a day in Arcium
fees). Their keypairs live in `KEYS_DIR/dark-bots/dark-N.json`, which must exist on the host because Docker mounts
the keys read-only.

The API indexes what the chain shows of the hidden venue (`GET /api/hidden`): when encrypted orders, openings,
deposits, withdrawals and claims happened, which wallets signed them (only to label bots), and the public deposit and
claim amounts. It never sees a market, side, size or price. The app shows these orders on the trades tape as
"Hidden" rows and counts them under the order book. Hidden orders never rest on the book: they fill against the
oracle mark plus or minus the spread inside MPC. `GET /api/analytics` adds the hidden counts to the protocol totals.
The vault balance includes the house liquidity that pays hidden traders' profits, so it is not user TVL.

## Batches

1. Circuits with unit tests (Arcis `eval`, no network).
2. Program: config, faucet, vault, dark accounts, queue + callbacks, locking, timeouts; localnet end-to-end with
   `arcium test`.
3. Devnet: deploy as a new MXE on cluster 456, circuits hosted off-chain (hash-pinned), keeper in the operator,
   latency and cost measured.
4. App: key derivation, deposit, encrypted orders, decrypted position, triggers, "what the chain sees" panel. It now
   lives in the trade terminal as hidden mode (Standard / Hidden switch on the order ticket, a Hidden tab with
   every hidden account); `#dark` redirects there. In the browser, hidden state stays in memory: the order side, the
   account picked and the decrypted views are never written to storage, URLs or analytics, and locking the viewing key
   clears them. Decrypted levels are drawn on the chart only in hidden mode.
5. Review, hardening, E2E.

## One-click hidden orders (sessions)

`open_session(ttl_slots, top_up_lamports)` (owner signs, and so does the session key, which must be an empty system
account) records `DarkSession { owner, key, expires_slot }` at `["dark_session", owner]` and moves up to 0.1 SOL to the
key for fees. `execute_session` queues exactly the computation `execute` does, signed and paid for by the key, for any
of the owner's accounts until `expires_slot` (at most ~24 h). The key cannot open accounts, deposit, withdraw or claim, so
funds only ever leave to the owner's own token account, and it cannot read positions (that takes the viewing key). The
owner closes the session any time; anyone can close an expired one, and the rent returns to the owner. In the app the
key lives in localStorage per wallet, orders fall back to the wallet once if the session refuses them, and Turn off
closes the session and sweeps the key's SOL back. On-chain, a session links the key to the owner, which is no new
information (every dark account names its owner). Each hidden order costs the key about 0.003 SOL (devnet).

Limits on a session key: one order per slot; an owner-set order budget (the app uses 200, the program allows 1,000;
a top-up resets it); and replay protection. Each session order's nonce must carry the key's tag (its first 8 bytes) in
the high 64 bits and a sequence above every earlier one in the low 64 bits, so a stolen key cannot resend ciphertexts
from the owner's public history, and nonces stay unique under the owner's encryption key. The app uses microseconds
since the epoch as the sequence. A stolen key alone cannot build new orders (that takes the viewing key); with both,
it can trade the owner's hidden accounts within the global caps until the owner closes the session. Not covered: an
order whose transaction failed on-chain can be resent once, until the next session order. That order was one the owner
already chose to send. There are no per-order size caps for sessions, because they would need a new circuit version.
`close_session` takes the session key as an optional signer and returns its SOL to the owner in the same instruction.
