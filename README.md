# Shroud

**Perps on Solana where nobody can see your position: not to hunt your liquidation, not to copy your trade.**

Live on devnet: **https://shroud.quest** (connect a devnet wallet; starter SOL and test dUSDC are
handed out in the app).

On-chain perps publish everything: your side, size, entry, liquidation price and the exact levels of your stops. Shroud
keeps them encrypted, and the checks that need them (fills, margin, stops, take-profits, liquidations) run inside an
[Arcium](https://docs.arcium.com) MPC cluster that never decrypts them.

## Two ways to trade

| | **Hidden** (default) | **Standard** |
|---|---|---|
| What's encrypted | Market, side, size, entry, leverage, liquidation price, stop-loss, take-profit, PnL | Your stop-loss and take-profit levels (and which is which) |
| What's public | That your wallet sent an order and when; deposit and withdrawal amounts | Your position, entry, liquidation price and fills |
| How it fills | At the oracle mark ± spread, inside MPC, against the house vault | On the venue's order book |
| Program | `shroud_dark` ([docs/DARK-PERPS.md](docs/DARK-PERPS.md)) | `ghostline_mxe` private stops on `paper_perps` |

Both modes support a take-profit, a stop-loss, or both (one cancels the other). Stops, take-profits and liquidations run
automatically through keepers that can trigger the encrypted checks but can't read them.

**Hidden mode** gives each position its own dark account whose state is ciphertext only the MXE and the owner can read.
The owner's viewing key comes from a wallet signature, so any device can decrypt it without storing a secret.
One-click sessions let a temporary key place orders without a wallet prompt; it can never deposit, withdraw or read positions.

**Standard private stops** encrypt the trigger in the browser and bind it to the stop account and position. A keeper
asks MPC whether the mark has crossed it. Only when it fires is the level revealed, and a bounded reduce-only close runs
that must leave the position flat. Each execution writes a public Proof (see the Proofs page).

## What a watcher can still learn

We say this up front because it's the product.
- **Hidden:** that a wallet sent a hidden order, deposited or withdrew (with amounts), and when. Not the market,
  side, size or price.
- **Standard stops:** for a long stop-loss, that the level lies between your liquidation price and the lowest mark
  checked since you armed it. The exact level becomes public only when it fires. A native on-chain stop publishes it
  from the moment you set it.

Details: [threat model](docs/05-threat-model.md), [hidden perps: what still leaks](docs/DARK-PERPS.md#what-still-leaks).

## Devnet deployment

| Program | Address |
|---|---|
| `shroud_dark` (hidden perps, Arcium cluster 456) | `G8rNPJTYXfRUmwxJAPnJ39yhfpsaaA6TmLDDHPF6Ez19` |
| `ghostline_mxe` (private stops, Arcium cluster 456) | `27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej` |
| `paper_perps` (devnet venue, marks mirrored from Phoenix) | `3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj` |

8 markets: SOL, BTC, ETH, NVDA, TSLA, SPY, GOLD, EURUSD. An operator (`onchain/ghostline_mxe/scripts/operator.ts`)
posts marks, runs the keepers, serves the API (tape, analytics, starter SOL) and runs demo bots on both venues. Bot
activity is labeled as such in the API and on the Analytics page. Addresses and build notes: [onchain/DEVNET.md](onchain/DEVNET.md).

`paper_perps` stands in for Phoenix on devnet. The mainnet adapter for Phoenix's order book is on the
`phoenix-mainnet` branch; [docs/07-mainnet-readiness.md](docs/07-mainnet-readiness.md) lists what an audit and launch need.

## Run it

```sh
cd app && npm install
npm run dev            # http://localhost:5173, against devnet
npm test               # unit tests
npm run build && npx vite preview --port 5230
E2E_BASE=http://localhost:5230 npm run e2e:dark   # hidden flow on devnet with a funded test wallet
E2E_BASE=http://localhost:5230 npm run e2e        # standard flow
```

Programs build with Arcium and the Agave SBPF v3 toolchain; see [onchain/DEVNET.md](onchain/DEVNET.md).

## Docs

| Doc | What it covers |
|---|---|
| [Hidden perps](docs/DARK-PERPS.md) | Shroud Dark: model, circuits, keeper, sessions, what still leaks |
| [00 · Research](docs/00-research.md) | The pain, the evidence, competitors, rejected ideas |
| [01 · Product and UX](docs/01-product-ux.md) | Users, flows, microcopy, business model, demo |
| [03 · Architecture](docs/03-architecture.md) | Accounts, instructions, Arcis circuits, venue CPI, keeper |
| [04 · Decisions](docs/04-decisions.md) | Where the specs disagreed and what we chose |
| [05 · Threat model](docs/05-threat-model.md) | Adversaries, leakage, authority risk, MPC trust |
| [07 · Mainnet readiness](docs/07-mainnet-readiness.md) | What's production-grade, what blocks mainnet |

## Stack

Solana · Anchor · Arcium (Arcis circuits, MPC) · React + Vite + Radix · TypeScript operator (relayer, keepers, API, bots) ·
Phoenix Rise SDK on the mainnet branch.

## License

[Apache-2.0](LICENSE)
