import { BN } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import {
  CHECK_STOP_CIRCUIT,
  USDC,
  getConfigAddress,
  getGhostlineProgram,
  getMarketAddress,
  getMintAddress,
  getPaperPerpsProgram,
  getProvider,
  getVaultAddress,
  initCheckStopBoundCompDef,
  initMarket,
} from "./client";

/**
 * Idempotent devnet setup for the v2 venue and the bound stop circuit.
 * Usage: yarn ts-node scripts/setup.ts <initial-mark-micro-usd> [oracle-authority] [house-dusdc]
 */
async function main() {
  const [mark, oracleArg, houseArg] = process.argv.slice(2);
  if (!mark || !/^\d+$/.test(mark)) {
    throw new Error("Usage: yarn ts-node scripts/setup.ts <initial-mark-micro-usd> [oracle-authority] [house-dusdc]");
  }
  const provider = getProvider();
  const ghostline = getGhostlineProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const admin = provider.wallet.publicKey;
  const oracle = oracleArg ? new PublicKey(oracleArg) : admin;
  const market = getMarketAddress(venue.programId);
  const config = getConfigAddress(ghostline.programId);
  const [existingMarket, existingConfig] = await Promise.all([
    venue.account.market.fetchNullable(market),
    ghostline.account.config.fetchNullable(config),
  ]);
  if (existingConfig && !existingConfig.market.equals(market)) {
    throw new Error("The existing Shroud config serves a different market");
  }

  if (!existingMarket) {
    await initMarket(venue, market, admin, new BN(mark), oracle);
    // The venue is the counterparty, so its vault needs liquidity to pay winning traders.
    const house = new BN(houseArg || "5000000").mul(new BN(USDC));
    await venue.methods
      .seedHouse(house)
      .accountsPartial({ market, admin, collateralMint: getMintAddress(venue.programId, market), vault: getVaultAddress(venue.programId, market) })
      .rpc({ commitment: "confirmed" });
  } else if (!existingMarket.oracleAuthority.equals(oracle) && oracleArg) {
    await venue.methods.setOracleAuthority(oracle).accountsPartial({ market, admin }).rpc({ commitment: "confirmed" });
  }
  if (!existingConfig) {
    await ghostline.methods
      .initConfig()
      .accountsPartial({ admin, config, market, venueProgram: venue.programId })
      .rpc({ commitment: "confirmed" });
  }

  await initCheckStopBoundCompDef(ghostline, provider);
  console.log(`SOL-PERP v2 market ${market.toBase58()}`);
  console.log(`dUSDC mint ${getMintAddress(venue.programId, market).toBase58()}`);
  console.log(`Oracle authority ${oracle.toBase58()}`);
  console.log(`Shroud config ${config.toBase58()}`);
  console.log(`${CHECK_STOP_CIRCUIT} circuit ready`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
