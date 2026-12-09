import { getMarketAddress, getPaperPerpsProgram, getProvider, MARKETS } from "./client";

/**
 * Sets each listed market's on-chain half-spread to app/src/markets.json. Idempotent; prints what it would change
 * unless --apply is given. Signer = the venue admin (KEYPAIR, default ~/.config/solana/id.json).
 *   RPC_URL=https://api.devnet.solana.com yarn ts-node scripts/sync-spreads.ts [--apply]
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const provider = getProvider();
  const venue = getPaperPerpsProgram(provider);
  for (const m of MARKETS) {
    const market = getMarketAddress(venue.programId, m.symbol);
    const state = await venue.account.market.fetchNullable(market);
    if (!state) { console.log(`${m.symbol.padEnd(8)} not listed`); continue; }
    if (state.halfSpreadBps === m.halfSpreadBps) { console.log(`${m.symbol.padEnd(8)} ${m.halfSpreadBps} bps, unchanged`); continue; }
    if (!apply) { console.log(`${m.symbol.padEnd(8)} ${state.halfSpreadBps} → ${m.halfSpreadBps} bps (dry run)`); continue; }
    if (!state.admin.equals(provider.wallet.publicKey)) throw new Error(`${m.symbol}: signer is not the market admin ${state.admin.toBase58()}`);
    const signature = await venue.methods.setHalfSpread(m.halfSpreadBps)
      .accountsPartial({ market, admin: provider.wallet.publicKey })
      .rpc({ commitment: "confirmed" });
    console.log(`${m.symbol.padEnd(8)} ${state.halfSpreadBps} → ${m.halfSpreadBps} bps ${signature}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
