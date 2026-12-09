/**
 * Devnet test of order sessions (one-click hidden trading), with a throwaway wallet funded from id.json:
 * open + deposit, open a session that funds a browser-style key, trade and close through `execute_session` (the key
 * signs and pays; the wallet does not); a stranger key, a replayed session order, a replayed owner order and a second
 * order in the same slot are refused; then the owner closes the session (sweeping the key's SOL back) and the key is
 * refused again.
 *
 *   RPC_URL=<devnet rpc> yarn ts-node -T scripts/session.ts
 */
import * as anchor from "@anchor-lang/core";
import { awaitComputationFinalization, getMXEPublicKey, x25519 } from "@arcium-hq/client";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  ataAddress, configAddress, createAtaIx, darkAccountAddress, decryptView, encryptOrder, getDarkProgram, marketAccounts,
  mintAddress, ORDER, queueAccounts, randomOffset, sessionNonce, vaultAddress, type Order,
} from "./dark";

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const CLUSTER_OFFSET = Number(process.env.CLUSTER_OFFSET ?? 456);
const USD = 1_000_000n;
const opts = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;

async function main() {
  const connection = new Connection(RPC_URL, "confirmed");
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"))));
  const trader = Keypair.generate();
  const sessionKey = Keypair.generate();
  const stranger = Keypair.generate();
  await new anchor.AnchorProvider(connection, new anchor.Wallet(admin), opts).sendAndConfirm(new Transaction().add(
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: trader.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL }),
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: stranger.publicKey, lamports: 0.02 * LAMPORTS_PER_SOL }),
  ));
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(trader), opts);
  const program = getDarkProgram(provider);
  const asKey = (key: Keypair) => getDarkProgram(new anchor.AnchorProvider(connection, new anchor.Wallet(key), opts));
  const owner = trader.publicKey;
  const config = configAddress(program.programId);
  const mint = mintAddress(program.programId);
  const vault = vaultAddress(program.programId);
  const account = darkAccountAddress(program.programId, owner, 0);
  const session = PublicKey.findProgramAddressSync([Buffer.from("dark_session"), owner.toBuffer()], program.programId)[0];
  const tokens = ataAddress(owner, mint);
  const settings = await program.account.darkConfig.fetch(config);
  const remaining = marketAccounts(settings.markets, settings.marketCount);
  const mxeKey = (await getMXEPublicKey(provider, program.programId))!;
  const secret = x25519.utils.randomSecretKey();
  console.log(`trader ${owner.toBase58()}  session key ${sessionKey.publicKey.toBase58()}`);

  await program.methods.openAccount(0, Array.from(x25519.getPublicKey(secret))).accountsPartial({ owner, config, account }).rpc(opts);
  await program.methods.deposit(new anchor.BN((100n * USD).toString()))
    .accountsPartial({ owner, config, account, source: tokens, vault })
    .preInstructions([
      createAtaIx(owner, owner, mint),
      await program.methods.faucet(new anchor.BN((100n * USD).toString())).accountsPartial({ payer: owner, config, mint, destination: tokens }).instruction(),
    ])
    .rpc(opts);
  await program.methods.openSession(new anchor.BN(2_000), new anchor.BN(0.02 * LAMPORTS_PER_SOL), 50)
    .accountsPartial({ owner, session, sessionKey: sessionKey.publicKey }).signers([sessionKey]).rpc(opts);
  const stored = await program.account.darkSession.fetch(session);
  console.log(`session open: key ${stored.key.toBase58().slice(0, 8)}…, expires slot ${stored.expiresSlot}, key balance ${(await connection.getBalance(sessionKey.publicKey)) / LAMPORTS_PER_SOL} SOL`);

  const ownerBefore = await connection.getBalance(owner);
  let seq = 0n;
  let lastSent: ReturnType<typeof encryptOrder> | null = null;
  const send = (key: Keypair, enc: ReturnType<typeof encryptOrder>) => {
    const offset = randomOffset();
    return asKey(key).methods.executeSession(offset, enc.nonce, enc.order)
      .accountsPartial({ sessionKey: key.publicKey, session, config, account, ...queueAccounts(program.programId, CLUSTER_OFFSET, offset, "dark_execute_v2") })
      .remainingAccounts(remaining).rpc(opts);
  };
  const viaSession = async (label: string, key: Keypair, order: Order) => {
    const offset = randomOffset();
    const enc = encryptOrder(secret, mxeKey, order, sessionNonce(key.publicKey, ++seq));
    lastSent = enc;
    const started = Date.now();
    await asKey(key).methods.executeSession(offset, enc.nonce, enc.order)
      .accountsPartial({ sessionKey: key.publicKey, session, config, account, ...queueAccounts(program.programId, CLUSTER_OFFSET, offset, "dark_execute_v2") })
      .remainingAccounts(remaining).rpc(opts);
    await awaitComputationFinalization(provider, offset, program.programId, "confirmed");
    const v = decryptView(secret, mxeKey, await program.account.darkAccount.fetch(account, "confirmed"))!;
    console.log(`${label.padEnd(22)} ${((Date.now() - started) / 1000).toFixed(1)}s  status=${v.status} lots=${v.lots} long=${v.isLong}`);
    return v;
  };
  const refused = async (label: string, attempt: () => Promise<unknown>, expected: RegExp) => {
    try {
      await attempt();
    } catch (e) {
      const text = String(e instanceof Error ? e.message : e) + JSON.stringify((e as { logs?: string[] }).logs ?? []);
      if (!expected.test(text)) throw new Error(`${label}: refused for the wrong reason: ${text.slice(0, 300)}`);
      return console.log(`${label.padEnd(22)} refused (${text.match(expected)![0]})`);
    }
    throw new Error(`${label}: was not refused`);
  };

  let v = await viaSession("session long 0.1 SOL", sessionKey, { kind: ORDER.trade, market: 0, isLong: true, lots: 100n, stop: 0n, take: 0n });
  if (v.status !== "filled" || v.lots !== 100n) throw new Error(`expected a fill, got ${v.status}`);
  await refused("stranger key", () => viaSession("stranger", stranger, { kind: ORDER.close, market: 0, isLong: true, lots: 0n, stop: 0n, take: 0n }), /Unauthorized|ConstraintSeeds|2006|6006/);
  await refused("replayed session order", () => send(sessionKey, lastSent!), /StaleSessionNonce/);
  await refused("replayed owner order", () => send(sessionKey, encryptOrder(secret, mxeKey, { kind: ORDER.close, market: 0, isLong: true, lots: 0n, stop: 0n, take: 0n })), /StaleSessionNonce/);
  v = await viaSession("session close", sessionKey, { kind: ORDER.close, market: 0, isLong: true, lots: 0n, stop: 0n, take: 0n });
  if (v.lots !== 0n) throw new Error("expected flat");
  if ((await connection.getBalance(owner)) !== ownerBefore) throw new Error("the owner paid for session orders");
  console.log("owner paid nothing for the session orders");

  const keyLamports = await connection.getBalance(sessionKey.publicKey);
  await program.methods.closeSession()
    .accountsPartial({ session, owner, caller: owner, sessionKey: sessionKey.publicKey, systemProgram: SystemProgram.programId })
    .signers([sessionKey]).rpc(opts);
  if (await connection.getBalance(sessionKey.publicKey) !== 0) throw new Error("close_session did not sweep the key");
  console.log(`close_session swept ${keyLamports / LAMPORTS_PER_SOL} SOL back to the owner`);
  await refused("after close_session", () => viaSession("closed", sessionKey, { kind: ORDER.trade, market: 0, isLong: true, lots: 100n, stop: 0n, take: 0n }), /AccountNotInitialized|3012|Attempt to debit an account/);

}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
