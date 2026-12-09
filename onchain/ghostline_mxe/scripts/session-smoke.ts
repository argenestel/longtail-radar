/**
 * Devnet smoke test for one-click sessions on the deployed paper_perps program. A throwaway wallet, funded by
 * KEYPAIR, claims test dUSDC, opens a session, trades through the session key (open, then a reduce-only close),
 * closes the session and returns its SOL. Usage: RPC_URL=https://api.devnet.solana.com npx tsx scripts/session-smoke.ts
 */
import * as anchor from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { getAtaAddress, getMarketAddress, getMintAddress, getPaperPerpsProgram, getProvider, getTraderAddress, getVaultAddress, USDC } from "./client";

const BN = anchor.BN;
const REDUCE_ONLY = 128;

async function main() {
  const funder = getProvider();
  const connection = funder.connection;
  const user = Keypair.generate();
  const key = Keypair.generate();
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(user), { commitment: "confirmed" });
  const program = getPaperPerpsProgram(provider);
  const market = getMarketAddress(program.programId, "SOL-PERP");
  const mint = getMintAddress(program.programId, market);
  const trader = getTraderAddress(program.programId, market, user.publicKey);
  const session = PublicKey.findProgramAddressSync([Buffer.from("session"), trader.toBuffer()], program.programId)[0];
  const ata = getAtaAddress(user.publicKey, mint);
  const step = (label: string, signature: string) => console.log(`${label.padEnd(24)} ${signature}`);

  step("fund wallet", await funder.sendAndConfirm(new Transaction().add(
    SystemProgram.transfer({ fromPubkey: funder.wallet.publicKey, toPubkey: user.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }))));
  try {
    step("faucet + deposit", await provider.sendAndConfirm(new Transaction().add(
      await program.methods.faucet(new BN(1_000 * USDC)).accountsPartial({ market, collateralMint: mint, ata, wallet: user.publicKey }).instruction(),
      await program.methods.registerTrader(0).accountsPartial({ market, trader, authority: user.publicKey }).instruction(),
      await program.methods.deposit(new BN(1_000 * USDC)).accountsPartial({
        market, trader, authority: user.publicKey, collateralMint: mint, vault: getVaultAddress(program.programId, market), ata }).instruction(),
    )));
    step("open session", await provider.sendAndConfirm(new Transaction().add(
      await program.methods.openSession(key.publicKey, new BN(216_000), new BN(0), new BN(0.01 * LAMPORTS_PER_SOL), new BN(0))
        .accountsPartial({ trader, authority: user.publicKey, session, sessionKey: key.publicKey }).instruction()), [key]));

    const keyProvider = new anchor.AnchorProvider(connection, new anchor.Wallet(key), { commitment: "confirmed" });
    const keyProgram = getPaperPerpsProgram(keyProvider);
    const order = async (side: number, lots: number, flags: number) => {
      const { markPrice } = await program.account.market.fetch(market);
      const limit = side === 0 ? markPrice.muln(103).divn(100) : markPrice.muln(97).divn(100);
      return keyProgram.methods.placeMarketOrderSession(side, new BN(lots), limit, flags)
        .accountsPartial({ market, trader, session, signer: key.publicKey }).rpc();
    };
    step("session buy 100 lots", await order(0, 100, 0));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    step("session reduce-only close", await order(1, 100, REDUCE_ONLY));
    const after = await program.account.trader.fetch(trader);
    if (!after.baseLots.isZero()) throw new Error(`position not flat: ${after.baseLots}`);

    const left = await connection.getBalance(key.publicKey, "confirmed");
    step("close session + sweep", await provider.sendAndConfirm(new Transaction().add(
      await program.methods.closeSession().accountsPartial({ trader, session, authority: user.publicKey, caller: user.publicKey }).instruction(),
      SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: user.publicKey, lamports: left })), [key]));
    if (await connection.getAccountInfo(session)) throw new Error("session account still open");
    console.log("OK: session opened, traded, closed");
  } finally {
    const balance = await connection.getBalance(user.publicKey, "confirmed");
    if (balance > 5_000) await provider.sendAndConfirm(new Transaction().add(
      SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: funder.wallet.publicKey, lamports: balance - 5_000 })));
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
