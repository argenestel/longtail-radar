# Shroud — hackathon submission text

## Project name
Shroud

## Short description (max 280)
Trade perps on Solana without showing your hand. Shroud keeps your position size, direction, stop-loss and liquidation price secret, so nobody can hunt your liquidation or copy your trade. Live on Solana devnet, built with Arcium.

## Full description (markdown, max 5000)

### The problem
On today's on-chain perps exchanges, **everyone can see your trade**: how big it is, which way you bet, where your stop-loss sits and the price that would liquidate you.

That turns traders into targets:
- **Liquidation hunting:** others push the price to your liquidation level to wipe you out.
- **Stop runs:** big players move the price just enough to trigger your stop-loss.
- **Copying:** anyone can copy your strategy or bet against you the moment you open.

On a normal (centralized) exchange, nobody sees this. On-chain, everybody does.

### What Shroud does
Shroud is a perps exchange where **your position stays secret**, but the exchange still works safely.

- **Hidden mode (default):** your market, direction, size, entry price, leverage, stop-loss, take-profit, liquidation price and profit are all encrypted. Only your wallet can read them.
- **Standard mode:** a normal public position, but your **stop-loss and take-profit stay secret** until they trigger.
- Set a **take-profit, a stop-loss, or both** in either mode. When one fires, the other is cancelled.

### How it works (simple version)
1. **You place a trade.** Your browser locks (encrypts) it before it leaves your computer.
2. **Solana stores only the locked version.** Anyone looking at the chain sees random-looking data.
3. **Arcium does the math without unlocking it.** A network of computers checks your margin, fills your order at the market price, and checks stops and liquidations, all while the data stays encrypted.
4. **Only your wallet can unlock it.** Your app decrypts your position on your screen.

A keeper re-checks every account regularly (and sooner when prices move fast), so stops, take-profits and liquidations happen automatically, and nobody, including us, can see where they are.

### What people can still see
We're upfront about this:
- **Hidden:** that your wallet placed a hidden order and when, plus how much you deposit or withdraw. Not your market, direction, size or price.
- **Standard:** your position is public; only your stop-loss and take-profit levels are hidden until they fire.

### Try it (2 minutes)
1. Open **https://shroud.quest** and connect a Solana wallet set to **devnet**.
2. The app gives you free starter SOL and test dollars (dUSDC).
3. Stay on **Hidden**, sign once to unlock your private view, deposit, and buy or sell.
4. Open **"What the chain sees"** to compare your real position with the scrambled data on-chain.

### What's built and live
- Live on **Solana devnet**: 8 markets (SOL, BTC, ETH, NVDA, TSLA, SPY, GOLD, EURUSD) with prices mirrored from Phoenix.
- **Hidden trades** settle in about 6 seconds.
- **One-click mode:** approve once, then trade hidden without a wallet popup each time. The one-click key can never withdraw your money.
- **Private TP/SL** in both modes, with a public **Proof** each time a Standard private stop executes.
- Trades tape, private order flow, leaderboard and an analytics page (volume, fees, hidden activity).
- Demo bots trade on both modes so the market isn't empty. Bot activity is labelled in the analytics.

### Safety
- Margin, liquidations and stops are enforced on the encrypted data; bad orders are rejected without revealing anything.
- Withdrawals can only go back to the owner's own wallet.
- Tested with unit tests, devnet end-to-end tests in a real browser, and repeated independent code reviews. A formal audit is the gate before mainnet.

### Tech
Solana + Anchor programs, **Arcium** MPC (encrypted computation), React app, TypeScript keepers. RPC by **Helius** and Alchemy. Mainnet adapter for **Phoenix** perps on a separate branch.

**Programs on devnet**
- Hidden perps (`shroud_dark`): `G8rNPJTYXfRUmwxJAPnJ39yhfpsaaA6TmLDDHPF6Ez19`
- Private stops (`ghostline_mxe`): `27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej`
- Devnet venue (`paper_perps`): `3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj`

### What's next
Security audit → mainnet on Phoenix with live prices → private limit orders → more markets.

## Links
- GitHub: https://github.com/argenestel/ghostline
- Demo: https://shroud.quest
- Pitch video: (upload `shroud-demo.mp4`, paste URL)
