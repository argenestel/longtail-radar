import * as anchor from "@anchor-lang/core";
import { expect } from "chai";
import { awaitComputationFinalization, getArciumEnv, getMXEPublicKey, x25519 } from "@arcium-hq/client";
import {
  ataAddress, configAddress, createAtaIx, darkAccountAddress, decryptView, encryptOrder, getDarkProgram, initCompDefs, marketAccounts,
  mintAddress, ORDER, queueAccounts, randomOffset, vaultAddress, type Order, type View,
} from "../scripts/dark";
import { getMarketAddress, getPaperPerpsProgram, initMarket } from "../../ghostline_mxe/scripts/client";

const USD = 1_000_000n;
const options = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;

describe("Shroud Dark: hidden positions", () => {
  const provider = anchor.AnchorProvider.env();
  const program = getDarkProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const clusterOffset = getArciumEnv().arciumClusterOffset;
  const owner = provider.wallet.publicKey;
  const config = configAddress(program.programId);
  const mint = mintAddress(program.programId);
  const vault = vaultAddress(program.programId);
  const account = darkAccountAddress(program.programId, owner, 0);
  const ownerTokens = ataAddress(owner, mint);
  const markets = [getMarketAddress(venue.programId, "SOL-PERP"), getMarketAddress(venue.programId, "BTC")];
  const remaining = marketAccounts(markets, markets.length);
  const secret = x25519.utils.randomSecretKey();
  const keeper = anchor.web3.Keypair.generate();
  const keeperProgram = getDarkProgram(new anchor.AnchorProvider(provider.connection, new anchor.Wallet(keeper), options));
  const timings: string[] = [];
  let mxeKey: Uint8Array;
  let publishTs = Math.floor(Date.now() / 1000);

  async function postMark(market: anchor.web3.PublicKey, price: bigint) {
    publishTs += 1;
    await venue.methods
      .updateMark(new anchor.BN(price.toString()), new anchor.BN(publishTs))
      .accountsPartial({ market, oracleAuthority: owner })
      .rpc(options);
  }

  async function finish(offset: anchor.BN, label: string, started: number) {
    await awaitComputationFinalization(provider, offset, program.programId, "confirmed");
    timings.push(`${label}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }

  async function view(): Promise<View> {
    const state = await program.account.darkAccount.fetch(account, "confirmed");
    expect(state.pending).to.equal(0);
    return decryptView(secret, mxeKey, state)!;
  }

  async function execute(order: Order, label: string) {
    const offset = randomOffset();
    const encrypted = encryptOrder(secret, mxeKey, order);
    const started = Date.now();
    await program.methods
      .execute(offset, encrypted.nonce, encrypted.order)
      .accountsPartial({ owner, config, account, ...queueAccounts(program.programId, clusterOffset, offset, "dark_execute_v2") })
      .remainingAccounts(remaining)
      .rpc(options);
    await finish(offset, label, started);
    return view();
  }

  async function check(client = program, label = "check") {
    const offset = randomOffset();
    const started = Date.now();
    await client.methods
      .check(offset)
      .accountsPartial({ payer: client.provider.publicKey, config, account, ...queueAccounts(program.programId, clusterOffset, offset, "dark_check_v2") })
      .remainingAccounts(remaining)
      .rpc(options);
    await finish(offset, label, started);
    return view();
  }

  async function withdraw(amount: bigint) {
    const offset = randomOffset();
    const started = Date.now();
    await program.methods
      .withdraw(offset, new anchor.BN(amount.toString()))
      .accountsPartial({ owner, config, account, destination: ownerTokens, ...queueAccounts(program.programId, clusterOffset, offset, "dark_withdraw_v2") })
      .remainingAccounts(remaining)
      .rpc(options);
    await finish(offset, "withdraw", started);
    const v = await view();
    if (v.status === "withdrawn") {
      // A second withdrawal waits for the claim.
      await expectError(withdraw(1n), "UnclaimedPayout");
      await program.methods.claim().accountsPartial({ config, account, vault, destination: ownerTokens }).rpc(options);
    }
    return v;
  }

  const tokens = async () => BigInt((await provider.connection.getTokenAccountBalance(ownerTokens, "confirmed")).value.amount);
  const trade = (market: number, isLong: boolean, lots: bigint, stop = 0n, take = 0n): Order =>
    ({ kind: ORDER.trade, market, isLong, lots, stop, take });

  before(async () => {
    // The test wallet is the oracle, like the relayer on devnet.
    await initMarket(venue, markets[0], owner, new anchor.BN(150_000_000), owner, "SOL-PERP", 25);
    await initMarket(venue, markets[1], owner, new anchor.BN(40_000_000_000), owner, "BTC", 5);
    await program.methods.initConfig(markets).accountsPartial({ admin: owner, config, mint, vault }).rpc(options);
    await program.methods.seedVault(new anchor.BN(1_000_000_000_000)).accountsPartial({ admin: owner, config, mint, vault }).rpc(options);
    await provider.sendAndConfirm(
      new anchor.web3.Transaction().add(anchor.web3.SystemProgram.transfer({ fromPubkey: owner, toPubkey: keeper.publicKey, lamports: anchor.web3.LAMPORTS_PER_SOL })),
      [], options,
    );
    await initCompDefs(program, provider);
    for (let attempt = 0; attempt < 60 && !mxeKey; attempt++) {
      mxeKey = await getMXEPublicKey(provider, program.programId).catch(() => undefined) as Uint8Array;
      if (!mxeKey) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    expect(mxeKey).to.not.equal(undefined);
  });

  it("opens an account, funds it and opens a hidden long", async () => {
    await program.methods.openAccount(0, Array.from(x25519.getPublicKey(secret))).accountsPartial({ owner, config, account }).rpc(options);
    await program.methods
      .deposit(new anchor.BN((1_000n * USD).toString()))
      .accountsPartial({ owner, config, account, source: ownerTokens, vault })
      .preInstructions([
        createAtaIx(owner, owner, mint),
        await program.methods.faucet(new anchor.BN((1_000n * USD).toString())).accountsPartial({ payer: owner, config, mint, destination: ownerTokens }).instruction(),
      ])
      .rpc(options);
    expect((await program.account.darkAccount.fetch(account)).uncredited.toString()).to.equal((1_000n * USD).toString());

    // 10 SOL long at $150 + 25 bps; the deposit is credited by the same computation.
    const v = await execute(trade(0, true, 10_000n), "open long");
    expect(v.status).to.equal("filled");
    expect([v.collateral, v.market, v.isLong, v.lots, v.entry]).to.deep.equal([1_000n * USD, 0, true, 10_000n, 150_375_000n]);
    const stored = await program.account.darkAccount.fetch(account);
    expect(stored.uncredited.toNumber()).to.equal(0);
    // Nothing about the position is in the clear.
    expect(JSON.stringify(stored)).to.not.include("150375000");
  });

  it("refuses a second request while one is pending, and a non-owner check during the cooldown", async () => {
    const offset = randomOffset();
    const encrypted = encryptOrder(secret, mxeKey, trade(0, true, 1n));
    await program.methods.execute(offset, encrypted.nonce, encrypted.order)
      .accountsPartial({ owner, config, account, ...queueAccounts(program.programId, clusterOffset, offset, "dark_execute_v2") })
      .remainingAccounts(remaining).rpc(options);
    const second = randomOffset();
    const again = program.methods.check(second)
      .accountsPartial({ payer: owner, config, account, ...queueAccounts(program.programId, clusterOffset, second, "dark_check_v2") })
      .remainingAccounts(remaining).rpc(options);
    await expectError(again, "Pending");
    await finish(offset, "add 0.001", Date.now());
    const cooled = randomOffset();
    await expectError(
      keeperProgram.methods.check(cooled)
        .accountsPartial({ payer: keeper.publicKey, config, account, ...queueAccounts(program.programId, clusterOffset, cooled, "dark_check_v2") })
        .remainingAccounts(remaining).rpc(options),
      "CheckCooldown",
    );
  });

  it("rejects an order on another market without revealing it", async () => {
    const v = await execute(trade(1, true, 1n), "wrong market");
    expect(v.status).to.equal("reject_market");
    expect(v.lots).to.equal(10_001n);
  });

  it("fires a hidden stop in a keeper check", async () => {
    let v = await execute({ kind: ORDER.setTriggers, market: 0, isLong: false, lots: 0n, stop: 145n * USD, take: 0n }, "set stop");
    expect([v.status, v.stop]).to.deep.equal(["triggers_set", 145n * USD]);
    await program.methods.setParams(new anchor.BN(0), new anchor.BN(300)).accountsPartial({ admin: owner, config }).rpc(options);
    v = await check(keeperProgram, "keeper check (no fire)");
    expect([v.event, v.lots]).to.deep.equal(["nothing", 10_001n]);
    await postMark(markets[0], 144n * USD);
    v = await check(keeperProgram, "keeper check (stop)");
    expect(v.event).to.equal("stop_filled");
    expect([v.lots, v.market]).to.deep.equal([0n, 255]);
    // Sold 10.001 SOL at $144 - 25 bps from an entry near $150.375.
    expect(v.collateral < 1_000n * USD - 60n * USD).to.equal(true);
  });

  it("withdraws only what is free", async () => {
    const before = await tokens();
    let v = await withdraw(1_000_000n * USD);
    expect(v.status).to.equal("reject_withdraw");
    expect(await tokens()).to.equal(before);
    const free = v.collateral;
    v = await withdraw(free);
    expect([v.status, v.collateral]).to.deep.equal(["withdrawn", 0n]);
    expect(await tokens()).to.equal(before + free);
  });

  after(() => console.log(`\n  Computation round trips (localnet):\n    ${timings.join("\n    ")}`));
});

async function expectError(promise: Promise<unknown>, code: string) {
  try {
    await promise;
  } catch (error) {
    expect(String(error)).to.include(code);
    return;
  }
  throw new Error(`expected ${code}`);
}
