import { BN } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import { getMarketAddress, getMintAddress, getPaperPerpsProgram, getProvider, getVaultAddress, initMarket, MARKETS, phoenixMark, USDC } from "./client";

/**
 * Idempotent: lists every market in app/src/markets.json on the devnet venue, at its current Phoenix mark, with
 * the given oracle authority, and seeds each new vault so the venue can pay winners.
 * Usage (signer = the venue admin, which must also be the Shroud config admin):
 *   yarn ts-node scripts/add-markets.ts <oracle-authority> [house-dusdc]
 */
async function main() {
  const [oracleArg, houseArg] = process.argv.slice(2);
  if (!oracleArg) throw new Error("Usage: yarn ts-node scripts/add-markets.ts <oracle-authority> [house-dusdc]");
  const oracle = new PublicKey(oracleArg);
  const provider = getProvider();
  const venue = getPaperPerpsProgram(provider);
  const admin = provider.wallet.publicKey;
  for (const m of MARKETS) {
    const market = getMarketAddress(venue.programId, m.symbol);
    if (await venue.account.market.fetchNullable(market)) {
      console.log(`${m.symbol.padEnd(8)} exists ${market.toBase58()}`);
      continue;
    }
    const { price } = await phoenixMark(m.phoenix);
    if (!(price > 0)) throw new Error(`No Phoenix mark for ${m.symbol}`);
    await initMarket(venue, market, admin, new BN(Math.round(price * 1e6)), oracle, m.symbol, m.halfSpreadBps);
    const house = new BN(houseArg || "5000000").mul(new BN(USDC));
    await venue.methods.seedHouse(house)
      .accountsPartial({ market, admin, collateralMint: getMintAddress(venue.programId, market), vault: getVaultAddress(venue.programId, market) })
      .rpc({ commitment: "confirmed" });
    console.log(`${m.symbol.padEnd(8)} listed at $${price} ${market.toBase58()}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
