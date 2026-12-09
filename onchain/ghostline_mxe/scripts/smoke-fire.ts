/**
 * Devnet end-to-end check of the private-stop loop, run against the live operator's keeper.
 * Opens a small long on a fresh test trader with a private stop-loss set just above the mark,
 * so the first MPC check must fire, and a private take-profit far above it in the second stop slot (OCO).
 * Then waits for the keeper to execute the stop-loss, write a Proof and retire the take-profit, which no
 * longer matches the (now flat) position.
 *   RPC_URL=... FUNDER=.keys/funder.json yarn ts-node scripts/smoke-fire.ts
 */
import * as anchor from "@anchor-lang/core";
import { getMXEPublicKey } from "@arcium-hq/client";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  encryptStopTrigger, getConfigAddress, getDelegateAddress, getGhostlineProgram, getMarketAddress,
  getMintAddress, getPaperPerpsProgram, getProofAddress, getStopAddress, getTraderAddress, getVaultAddress, USDC,
} from "./client";

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const OPTS = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const STATUS = ["", "Armed", "Pending", "Fired", "Executed", "Canceled", "Retired"];

const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const connection = new Connection(RPC_URL, { commitment: "confirmed" });
const provider = (kp: Keypair) => new anchor.AnchorProvider(connection, new anchor.Wallet(kp), OPTS);
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function main() {
  const funder = load(process.env.FUNDER!);
  const keyPath = process.env.TEST_KEY!;
  const kp = existsSync(keyPath) ? load(keyPath) : Keypair.generate();
  if (!existsSync(keyPath)) writeFileSync(keyPath, JSON.stringify(Array.from(kp.secretKey)));
  log("test trader wallet", kp.publicKey.toBase58());

  if ((await connection.getBalance(kp.publicKey)) < 0.05 * LAMPORTS_PER_SOL) {
    await provider(funder).sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: kp.publicKey, lamports: 0.12 * LAMPORTS_PER_SOL })), [], OPTS);
    log("funded 0.12 SOL");
  }
  const venue = getPaperPerpsProgram(provider(kp));
  const ghost = getGhostlineProgram(provider(kp));
  const market = getMarketAddress(venue.programId);
  const mint = getMintAddress(venue.programId, market);
  const vault = getVaultAddress(venue.programId, market);
  const trader = getTraderAddress(venue.programId, market, kp.publicKey);
  const ata = PublicKey.findProgramAddressSync([kp.publicKey.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
  const stop = getStopAddress(ghost.programId, trader);
  const takeProfit = getStopAddress(ghost.programId, trader, 1);
  const delegate = getDelegateAddress(ghost.programId, trader);
  const config = getConfigAddress(ghost.programId);

  let t = await venue.account.trader.fetchNullable(trader);
  if (!t) {
    await venue.methods.registerTrader(0).accountsPartial({ market, trader, authority: kp.publicKey }).rpc(OPTS);
    t = await venue.account.trader.fetch(trader);
    log("registered trader", trader.toBase58());
  }
  if (t.collateral.lt(new anchor.BN(500 * USDC))) {
    const amount = new anchor.BN(10_000 * USDC);
    const faucet = await venue.methods.faucet(amount).accountsPartial({ market, collateralMint: mint, ata, wallet: kp.publicKey }).instruction();
    await venue.methods.deposit(amount).accountsPartial({ market, trader, authority: kp.publicKey, collateralMint: mint, vault, ata }).preInstructions([faucet]).rpc(OPTS);
    log("deposited 10,000 dUSDC");
  }
  if (!t.baseLots.isZero()) throw new Error("test trader already has a position; close it first");

  const startCount = (await ghost.account.config.fetch(config)).proofCount.toNumber();
  const m = await venue.account.market.fetch(market);
  const mark = m.markPrice.toNumber();
  const level = Math.round(mark * 1.004); // long SL above the mark: crossed at the first check
  const mxeKey = await getMXEPublicKey(provider(kp), ghost.programId);
  if (!mxeKey) throw new Error("MXE key unavailable");
  const enc = encryptStopTrigger(mxeKey, stop, BigInt(level), false, true);
  const tpLevel = Math.round(mark * 1.5); // never reached during the test
  const tp = encryptStopTrigger(mxeKey, takeProfit, BigInt(tpLevel), true, true);
  const lots = new anchor.BN(2_000); // 2 SOL
  const tx = new Transaction().add(
    await venue.methods.placeMarketOrder(0, lots, new anchor.BN(Math.floor(mark * 1.02)), 0).accountsPartial({ market, trader, signer: kp.publicKey }).instruction(),
    await venue.methods.delegateTrader().accountsPartial({ authority: kp.publicKey, trader, newPositionAuthority: delegate }).instruction(),
    await ghost.methods.createStop(enc.ctPrice, enc.ctIsTp, enc.ctIsLong, enc.ctBind, enc.clientPubkey, enc.nonce, 150, enc.expectedIsLong, null)
      .accountsPartial({ owner: kp.publicKey, config, market, trader, delegate, stop }).instruction(),
    await ghost.methods.createStopSlot(1, tp.ctPrice, tp.ctIsTp, tp.ctIsLong, tp.ctBind, tp.clientPubkey, tp.nonce, 150, tp.expectedIsLong, null)
      .accountsPartial({ owner: kp.publicKey, config, market, trader, delegate, stop: takeProfit }).instruction(),
  );
  const armSig = await provider(kp).sendAndConfirm(tx, [], OPTS);
  log(`armed: long 2 SOL at mark $${(mark / 1e6).toFixed(3)}, private SL $${(level / 1e6).toFixed(3)} + TP $${(tpLevel / 1e6).toFixed(3)} (encrypted)  tx ${armSig}`);

  let last = "";
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    await delay(5_000);
    const s = await ghost.account.ghostStop.fetchNullable(stop).catch(() => null);
    if (!s) continue;
    const line = `${STATUS[s.status]} checks=${s.checks} revealed=$${(s.revealedPrice.toNumber() / 1e6).toFixed(3)}`;
    if (line !== last) { log("stop", line); last = line; }
    if (s.status === 4) {
      const proof = await ghost.account.proof.fetch(getProofAddress(ghost.programId, startCount));
      log(`PROOF #${startCount + 1} (index ${startCount}) ${getProofAddress(ghost.programId, startCount).toBase58()}`);
      log(`  trigger $${(proof.triggerPrice.toNumber() / 1e6).toFixed(3)} isTp=${proof.isTp} firedMark $${(proof.firedMark.toNumber() / 1e6).toFixed(3)} fill $${(proof.fillPrice.toNumber() / 1e6).toFixed(3)} lots ${proof.baseLots.toString()} checks ${proof.checks}`);
      const after = await venue.account.trader.fetch(trader);
      log(`  trader lots after close: ${after.baseLots.toString()}`);
      // The take-profit's position is gone: the keeper retires it, and it can never close a later position.
      while (Date.now() < deadline) {
        const sibling = await ghost.account.ghostStop.fetchNullable(takeProfit).catch(() => null);
        if (sibling && sibling.status !== 1 && sibling.status !== 2) {
          log(`  take-profit slot: ${STATUS[sibling.status]}`);
          if (sibling.status !== 6) throw new Error(`take-profit ended as ${STATUS[sibling.status]}, expected Retired`);
          return;
        }
        await delay(5_000);
      }
      throw new Error("timed out waiting for the take-profit to be retired");
    }
    if (s.status === 5 || s.status === 6) throw new Error(`stop ended as ${STATUS[s.status]}`);
  }
  throw new Error("timed out waiting for execution");
}

main().catch((e) => { console.error(e); process.exit(1); });
