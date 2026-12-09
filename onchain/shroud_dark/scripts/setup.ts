/**
 * One-time devnet setup for Shroud Dark, after the program is deployed and its MXE initialized
 * (`arcium deploy --skip-deploy ...`, see docs/DARK-PERPS.md). Idempotent: every step is skipped once done.
 *
 *   RPC_URL=<devnet rpc> CIRCUIT_BASE=https://shroud-arguxs-projects.vercel.app/circuits yarn ts-node scripts/setup.ts
 *
 * Signs with ~/.config/solana/id.json (the program's admin). Markets are the paper_perps markets in
 * app/src/markets.json order, so market index i in the circuits is markets.json entry i.
 */
import * as anchor from "@anchor-lang/core";
import { getMXEPublicKey } from "@arcium-hq/client";
import { Connection, Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { getMarketAddress, getPaperPerpsProgram, MARKETS } from "../../ghostline_mxe/scripts/client";
import { CIRCUITS, configAddress, getDarkProgram, initCompDefs, mintAddress, vaultAddress } from "./dark";

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const CIRCUIT_BASE = process.env.CIRCUIT_BASE || "https://shroud-arguxs-projects.vercel.app/circuits";
const SEED_VAULT = 10_000_000n * 1_000_000n; // 10M dUSDC of house liquidity
const opts = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;

async function main() {
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"))));
  const provider = new anchor.AnchorProvider(new Connection(RPC_URL, "confirmed"), new anchor.Wallet(admin), opts);
  const program = getDarkProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const config = configAddress(program.programId);
  const mint = mintAddress(program.programId);
  const vault = vaultAddress(program.programId);

  if (!(await program.account.darkConfig.fetchNullable(config))) {
    const markets = MARKETS.slice(0, 8).map((m) => getMarketAddress(venue.programId, m.symbol));
    await program.methods.initConfig(markets).accountsPartial({ admin: admin.publicKey, config, mint, vault }).rpc(opts);
    await program.methods.seedVault(new anchor.BN(SEED_VAULT.toString())).accountsPartial({ admin: admin.publicKey, config, mint, vault }).rpc(opts);
    console.log("config:", MARKETS.slice(0, 8).map((m) => m.symbol).join(", "));
  }
  const urls = Object.fromEntries(CIRCUITS.map((c) => [c, `${CIRCUIT_BASE}/${c}.arcis`]));
  await initCompDefs(program, provider, urls);
  console.log("comp defs ready:", Object.values(urls).join(", "));

  const settings = await program.account.darkConfig.fetch(config);
  const balance = await provider.connection.getTokenAccountBalance(vault);
  console.log(`config ${config.toBase58()}: ${settings.marketCount} markets, vault ${balance.value.uiAmountString} dUSDC`);

  for (let attempt = 0; attempt < 60; attempt++) {
    const key = await getMXEPublicKey(provider, program.programId).catch(() => null);
    if (key) return console.log("MXE key ready");
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error("MXE key not ready after 5 minutes");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
