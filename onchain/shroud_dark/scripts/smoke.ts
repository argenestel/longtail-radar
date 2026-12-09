/**
 * Devnet smoke test of the whole Shroud Dark flow with a throwaway wallet funded from id.json:
 * open, faucet + deposit, hidden long, stop set above the mark (so the next check fires it), check, withdraw.
 * Prints each computation's round trip and what the chain shows.
 *
 *   RPC_URL=<devnet rpc> yarn ts-node -T scripts/smoke.ts
 */
import * as anchor from "@anchor-lang/core";
import { awaitComputationFinalization, getMXEPublicKey, x25519 } from "@arcium-hq/client";
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  ataAddress, configAddress, createAtaIx, darkAccountAddress, decryptView, encryptOrder, getDarkProgram, marketAccounts,
  mintAddress, ORDER, queueAccounts, randomOffset, vaultAddress, type Circuit, type Order,
} from "./dark";

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const CLUSTER_OFFSET = Number(process.env.CLUSTER_OFFSET ?? 456);
const USD = 1_000_000n;
const opts = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;

async function main() {
  const connection = new Connection(RPC_URL, "confirmed");
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"))));
  const trader = Keypair.generate();
  await new anchor.AnchorProvider(connection, new anchor.Wallet(admin), opts).sendAndConfirm(
    new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: trader.publicKey, lamports: 0.2 * LAMPORTS_PER_SOL })),
  );
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(trader), opts);
  const program = getDarkProgram(provider);
  const owner = trader.publicKey;
  const config = configAddress(program.programId);
  const mint = mintAddress(program.programId);
  const vault = vaultAddress(program.programId);
  const account = darkAccountAddress(program.programId, owner, 0);
  const tokens = ataAddress(owner, mint);
  const settings = await program.account.darkConfig.fetch(config);
  const remaining = marketAccounts(settings.markets, settings.marketCount);
  const mxeKey = (await getMXEPublicKey(provider, program.programId))!;
  const secret = x25519.utils.randomSecretKey();
  const startBalance = await connection.getBalance(owner);
  console.log(`trader ${owner.toBase58()}  dark account ${account.toBase58()}`);

  const run = async (label: string, circuit: Circuit, send: (offset: anchor.BN, q: ReturnType<typeof queueAccounts>) => Promise<string>) => {
    const offset = randomOffset();
    const started = Date.now();
    const sig = await send(offset, queueAccounts(program.programId, CLUSTER_OFFSET, offset, circuit));
    const queued = Date.now();
    await awaitComputationFinalization(provider, offset, program.programId, "confirmed");
    const stored = await program.account.darkAccount.fetch(account, "confirmed");
    const v = decryptView(secret, mxeKey, stored)!;
    console.log(`${label.padEnd(14)} queue ${((queued - started) / 1000).toFixed(1)}s, MPC+callback ${((Date.now() - queued) / 1000).toFixed(1)}s  ` +
      `status=${v.status} event=${v.event} market=${v.market} long=${v.isLong} lots=${v.lots} entry=${v.entry} ` +
      `collateral=${v.collateral} stop=${v.stop} fill=${v.fill}  pending=${stored.pending}  tx ${sig.slice(0, 10)}`);
    return v;
  };
  const execute = (label: string, order: Order) => run(label, "dark_execute_v2", (offset, q) => {
    const enc = encryptOrder(secret, mxeKey, order);
    return program.methods.execute(offset, enc.nonce, enc.order).accountsPartial({ owner, config, account, ...q }).remainingAccounts(remaining).rpc(opts);
  });

  await program.methods.openAccount(0, Array.from(x25519.getPublicKey(secret))).accountsPartial({ owner, config, account }).rpc(opts);
  await program.methods.deposit(new anchor.BN((1_000n * USD).toString()))
    .accountsPartial({ owner, config, account, source: tokens, vault })
    .preInstructions([
      createAtaIx(owner, owner, mint),
      await program.methods.faucet(new anchor.BN((1_000n * USD).toString())).accountsPartial({ payer: owner, config, mint, destination: tokens }).instruction(),
    ])
    .rpc(opts);
  console.log("opened and deposited 1000 dUSDC");

  let v = await execute("long 1 SOL", { kind: ORDER.trade, market: 0, isLong: true, lots: 1_000n, stop: 0n, take: 0n });
  if (v.status !== "filled") throw new Error(`expected filled, got ${v.status}`);
  v = await execute("stop above mark", { kind: ORDER.setTriggers, market: 0, isLong: false, lots: 0n, stop: v.entry * 2n, take: 0n });
  v = await run("check", "dark_check_v2", (offset, q) =>
    program.methods.check(offset).accountsPartial({ payer: owner, config, account, ...q }).remainingAccounts(remaining).rpc(opts));
  if (v.event !== "stop_filled") throw new Error(`expected stop_filled, got ${v.event}`);
  const free = v.collateral;
  v = await run("withdraw", "dark_withdraw_v2", (offset, q) =>
    program.methods.withdraw(offset, new anchor.BN(free.toString()))
      .accountsPartial({ owner, config, account, destination: tokens, ...q }).remainingAccounts(remaining).rpc(opts));
  if (v.status !== "withdrawn") throw new Error(`expected withdrawn, got ${v.status}`);
  await program.methods.claim().accountsPartial({ config, account, vault, destination: tokens }).rpc(opts);
  const received = (await connection.getTokenAccountBalance(tokens)).value.amount;
  console.log(`withdrew ${received} micro-dUSDC; SOL spent ${((startBalance - (await connection.getBalance(owner))) / LAMPORTS_PER_SOL).toFixed(5)}`);
  const raw = await connection.getAccountInfo(account);
  console.log(`what the chain shows: ${raw!.data.length}-byte account, owner + x25519 key + ciphertexts; uncredited ${(await program.account.darkAccount.fetch(account)).uncredited}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
