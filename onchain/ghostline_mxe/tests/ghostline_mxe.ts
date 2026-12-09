import * as anchor from "@anchor-lang/core";
import { strict as assert } from "assert";
import { createHash, randomBytes } from "crypto";
import { expect } from "chai";
import {
  awaitComputationFinalization,
  getArciumEnv,
  getComputationAccAddress,
  getMXEPublicKey,
} from "@arcium-hq/client";
import {
  encryptStopTrigger,
  getCheckStopAccounts,
  getConfigAddress,
  getDelegateAddress,
  getGhostlineProgram,
  getMarketAddress,
  getPaperPerpsProgram,
  getAtaAddress,
  getMintAddress,
  getProofAddress,
  getStopAddress,
  getTraderAddress,
  getVaultAddress,
  HALF_SPREAD_BPS,
  initCheckStopBoundCompDef,
  initMarket,
} from "../scripts/client";

const INITIAL_MARK = 150_000_000;
const TRIGGER_MARK = 145_000_000;
const POSITION_LOTS = 10_000;
const SLIPPAGE_BPS = 200;
const ARMED = 1;
const FIRED = 3;
const EXECUTED = 4;
const CANCELED = 5;
const RETIRED = 6;
const options = {
  commitment: "confirmed",
  preflightCommitment: "confirmed",
} as const;

describe("Shroud private stop (reveal-on-fire, proofs)", () => {
  const provider = anchor.AnchorProvider.env();
  const program = getGhostlineProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const clusterOffset = getArciumEnv().arciumClusterOffset;
  const market = getMarketAddress(venue.programId);
  const config = getConfigAddress(program.programId);
  const owner = provider.wallet.publicKey;
  const keeper = anchor.web3.Keypair.generate();
  const keeperProvider = new anchor.AnchorProvider(
    provider.connection,
    new anchor.Wallet(keeper),
    options
  );
  const keeperProgram = getGhostlineProgram(keeperProvider);
  const traderIndex = 0;
  const trader = getTraderAddress(venue.programId, market, owner, traderIndex);
  const mint = getMintAddress(venue.programId, market);
  const vault = getVaultAddress(venue.programId, market);
  let publishTs = Math.floor(Date.now() / 1000);
  const stop = getStopAddress(program.programId, trader);
  const delegate = getDelegateAddress(program.programId, trader);
  const eventParser = new anchor.EventParser(program.programId, program.coder);
  const executeAccounts = async () => ({
    payer: keeper.publicKey,
    config,
    market,
    trader,
    delegate,
    stop,
    proof: getProofAddress(program.programId, (await program.account.config.fetch(config, "confirmed")).proofCount),
    venueProgram: venue.programId,
  });
  let mxePublicKey: Uint8Array;

  before(async () => {
    // The test wallet is also the oracle authority, so it can move the mark like the relayer does.
    await initMarket(venue, market, owner, new anchor.BN(INITIAL_MARK), owner);
    await venue.methods
      .seedHouse(new anchor.BN(1_000_000_000_000))
      .accountsPartial({ market, admin: owner, collateralMint: mint, vault })
      .rpc(options);
    await venue.methods
      .registerTrader(traderIndex)
      .accountsPartial({ market, trader, authority: owner })
      .rpc(options);
    const amount = new anchor.BN(1_000_000_000);
    const ata = getAtaAddress(owner, mint);
    await venue.methods
      .deposit(amount)
      .accountsPartial({ market, trader, authority: owner, collateralMint: mint, vault, ata })
      .preInstructions([await venue.methods.faucet(amount).accountsPartial({ market, collateralMint: mint, ata, wallet: owner }).instruction()])
      .rpc(options);
    await openLong();

    await provider.sendAndConfirm(
      new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: owner,
          toPubkey: keeper.publicKey,
          lamports: anchor.web3.LAMPORTS_PER_SOL,
        })
      ),
      [],
      options
    );

    await program.methods
      .initConfig()
      .accountsPartial({
        admin: owner,
        config,
        market,
        venueProgram: venue.programId,
      })
      .rpc(options);
    const settings = await program.account.config.fetch(config, "confirmed");
    expect(settings.checkCooldownSlots.toNumber()).to.equal(2);
    expect(settings.pendingTimeoutSlots.toNumber()).to.equal(150);
    expect(settings.maxSlippageBps).to.equal(SLIPPAGE_BPS);
    await initCheckStopBoundCompDef(program, provider);
    mxePublicKey = await waitForMxePublicKey(provider, program.programId);
  });

  it("rejects an impersonator, the wrong side, and a stale epoch before arming", async () => {
    const { positionEpoch } = await venue.account.trader.fetch(trader, "confirmed");
    await expectProgramError(
      createStop(keeperProgram, keeper.publicKey, true, positionEpoch).rpc(options),
      "UnauthorizedOwner"
    );
    await expectProgramError(armStop(positionEpoch, false), "SideMismatch");
    await expectProgramError(armStop(positionEpoch.subn(1)), "EpochMismatch");
    expect(
      await program.account.ghostStop.fetchNullable(stop, "confirmed")
    ).to.equal(null);

    await armStop(positionEpoch);
    const armed = await program.account.ghostStop.fetch(stop, "confirmed");
    const position = await venue.account.trader.fetch(trader, "confirmed");
    expect(armed.status).to.equal(ARMED);
    expect(armed.owner.equals(owner)).to.equal(true);
    expect(armed.armedIsLong).to.equal(true);
    expect(armed.armedEpoch.eq(position.positionEpoch)).to.equal(true);
    expect(position.baseLots.toNumber()).to.equal(POSITION_LOTS);
    expect(position.positionAuthority.equals(delegate)).to.equal(true);
    const hash = createHash("sha256")
      .update(Buffer.from(armed.ctPrice))
      .update(Buffer.from(armed.ctIsTp))
      .update(Buffer.from(armed.ctIsLong))
      .update(Buffer.from(armed.ctBind))
      .update(armed.nonce.toArrayLike(Buffer, "le", 16))
      .update(Buffer.from(armed.clientPubkey))
      .digest();
    expect(Buffer.from(armed.ctHash)).to.deep.equal(hash);
  });

  it("checks the venue mark privately and lets an independent keeper execute the fired stop", async () => {
    await expectProgramError(
      keeperProgram.methods
        .executeFired()
        .accountsPartial(await executeAccounts())
        .rpc(options),
      "StopNotFired"
    );

    const safeOffset = randomComputationOffset();
    await checkStop(keeperProgram, safeOffset).rpc(options);
    expect(await callbackEvents(safeOffset)).to.be.empty;

    const armed = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(armed.status).to.equal(ARMED);
    expect(armed.checks).to.equal(1);
    expect(armed.lastCheckMark.toNumber()).to.equal(INITIAL_MARK);
    expect(armed.lowCheckedMark.toNumber()).to.equal(INITIAL_MARK);
    expect(armed.highCheckedMark.toNumber()).to.equal(INITIAL_MARK);
    // A safe check reveals nothing about the level.
    expect(armed.revealedPrice.toNumber()).to.equal(0);

    for (const mark of [148_000_000, 146_000_000, TRIGGER_MARK]) await postMark(mark);
    const settings = await program.account.config.fetch(config, "confirmed");
    await waitForSlot(
      armed.lastCheckSlot.add(settings.checkCooldownSlots).toNumber()
    );

    const firedOffset = randomComputationOffset();
    const queuedSignature = await checkStop(keeperProgram, firedOffset).rpc(options);
    const events = await callbackEvents(firedOffset);
    const fired = await program.account.ghostStop.fetch(stop, "confirmed");

    expect(fired.status).to.equal(FIRED);
    expect(fired.firedMark.toNumber()).to.equal(TRIGGER_MARK);
    expect(fired.lastCheckSlot.toNumber()).to.equal((await fetchTransaction(queuedSignature))?.slot);
    expect(fired.firedSlot.toNumber()).to.be.greaterThan(0);
    const firedEvent = events.find(({ name }) => name === "stopFired");
    assert.ok(firedEvent, "StopFired event missing from callback");
    expect(firedEvent.data.stop.toBase58()).to.equal(stop.toBase58());
    expect(firedEvent.data.trader.toBase58()).to.equal(trader.toBase58());
    expect(firedEvent.data.mark.toString()).to.equal(String(TRIGGER_MARK));
    expect(firedEvent.data.triggerPrice.toString()).to.equal(String(TRIGGER_MARK));
    expect(firedEvent.data.isTp).to.equal(false);
    expect(fired.revealedPrice.toNumber()).to.equal(TRIGGER_MARK);
    expect(firedEvent.data.slot.toString()).to.equal(
      fired.firedSlot.toString()
    );

    const accounts = await executeAccounts();
    const executeSignature = await keeperProgram.methods
      .executeFired()
      .accountsPartial(accounts)
      .rpc(options);
    const executed = await program.account.ghostStop.fetch(stop, "confirmed");
    const position = await venue.account.trader.fetch(trader, "confirmed");
    const expectedFill = Math.floor(
      (TRIGGER_MARK * (10_000 - HALF_SPREAD_BPS)) / 10_000
    );

    expect(position.baseLots.isZero()).to.equal(true);
    expect(executed.status).to.equal(EXECUTED);
    expect(executed.execPrice.toNumber()).to.equal(expectedFill);

    // The permanent public record matches the stop's ciphertext fingerprint and revealed level.
    const proof = await program.account.proof.fetch(accounts.proof, "confirmed");
    expect(proof.triggerPrice.toNumber()).to.equal(TRIGGER_MARK);
    expect(proof.fillPrice.toNumber()).to.equal(expectedFill);
    expect(proof.isLong).to.equal(true);
    expect(Buffer.from(proof.ctHash).equals(Buffer.from(armed.ctHash))).to.equal(true);
    expect(proof.firedSlot.toString()).to.equal(fired.firedSlot.toString());
    const executeEvents = await transactionEvents(
      executeSignature,
      "ExecuteFired"
    );
    const executedEvent = executeEvents.find(
      ({ name }) => name === "stopExecuted"
    );
    assert.ok(executedEvent, "StopExecuted event missing from execution");
    expect(executedEvent.data.stop.toBase58()).to.equal(stop.toBase58());
    expect(executedEvent.data.trader.toBase58()).to.equal(trader.toBase58());
    expect(executedEvent.data.price.toString()).to.equal(String(expectedFill));
    expect(executedEvent.data.slot.toString()).to.equal(
      executed.execSlot.toString()
    );
  });

  it("rejects a fire after the position flips twice and leaves the next Proof PDA free", async () => {
    await postMark(TRIGGER_MARK);
    await armStop(null, true, [await order(0, POSITION_LOTS).instruction()]);
    const offset = randomComputationOffset();
    await checkStop(keeperProgram, offset).rpc(options);
    await callbackEvents(offset);
    const fired = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(fired.status).to.equal(FIRED);

    const retire = () => keeperProgram.methods.retireStop()
      .accountsPartial({ config, trader, delegate, stop });
    await expectProgramError(retire().rpc(options), "StopStillExecutable");

    await postMark(TRIGGER_MARK);
    await order(1, POSITION_LOTS * 2).rpc(options);
    const short = await venue.account.trader.fetch(trader, "confirmed");
    expect(short.baseLots.toNumber()).to.equal(-POSITION_LOTS);
    expect(short.positionEpoch.eq(fired.armedEpoch.addn(1))).to.equal(true);
    await order(0, POSITION_LOTS * 2).rpc(options);
    const long = await venue.account.trader.fetch(trader, "confirmed");
    expect(long.baseLots.toNumber()).to.equal(POSITION_LOTS);
    expect(long.positionEpoch.eq(fired.armedEpoch.addn(2))).to.equal(true);

    const accounts = await executeAccounts();
    await expectProgramError(
      keeperProgram.methods.executeFired().accountsPartial(accounts).rpc(options),
      "StopNotExecutable"
    );
    expect((await executeAccounts()).proof.equals(accounts.proof)).to.equal(true);
    expect(await program.account.proof.fetchNullable(accounts.proof, "confirmed")).to.equal(null);
    expect((await program.account.ghostStop.fetch(stop, "confirmed")).status).to.equal(FIRED);

    await retire().rpc(options);
    expect((await program.account.ghostStop.fetch(stop, "confirmed")).status).to.equal(RETIRED);
  });

  it("re-arms a terminal stop, ignores a late firing callback after cancellation, and closes the stop", async () => {
    await armStop((await venue.account.trader.fetch(trader, "confirmed")).positionEpoch);
    const armed = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(armed.status).to.equal(ARMED);
    expect(armed.checks).to.equal(0);

    // Queue and cancel atomically. The MPC nodes can only see the queue after
    // both instructions commit, so any successful callback is necessarily late.
    const offset = randomComputationOffset();
    const cancel = await program.methods
      .cancelStop()
      .accountsPartial({ owner, stop })
      .instruction();
    await checkStop(program, offset).postInstructions([cancel]).rpc(options);
    const canceled = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(canceled.status).to.equal(CANCELED);

    expect(await callbackEvents(offset)).to.be.empty;
    const afterCallback = await program.account.ghostStop.fetch(
      stop,
      "confirmed"
    );
    expect(afterCallback).to.deep.equal(canceled);

    await program.methods
      .closeStop()
      .accountsPartial({ owner, stop })
      .rpc(options);
    expect(
      await program.account.ghostStop.fetchNullable(stop, "confirmed")
    ).to.equal(null);
  });

  function createStop(
    client: typeof program,
    signer: anchor.web3.PublicKey,
    expectedIsLong: boolean,
    expectedEpoch: anchor.BN | null
  ) {
    const trigger = encryptStopTrigger(
      mxePublicKey, stop, BigInt(TRIGGER_MARK), false, expectedIsLong
    );

    return client.methods
      .createStop(
        trigger.ctPrice,
        trigger.ctIsTp,
        trigger.ctIsLong,
        trigger.ctBind,
        trigger.clientPubkey,
        trigger.nonce,
        SLIPPAGE_BPS,
        trigger.expectedIsLong,
        expectedEpoch
      )
      .accountsPartial({ owner: signer, config, market, trader, delegate, stop });
  }

  async function armStop(
    expectedEpoch: anchor.BN | null,
    expectedIsLong = true,
    openingOrder: anchor.web3.TransactionInstruction[] = []
  ) {
    const delegateTrader = await venue.methods
      .delegateTrader()
      .accountsPartial({ trader, authority: owner, newPositionAuthority: delegate })
      .instruction();
    return createStop(program, owner, expectedIsLong, expectedEpoch)
      .preInstructions([...openingOrder, delegateTrader])
      .rpc(options);
  }

  /** Posts a mark as the oracle authority (strictly increasing publish time, within the 10% bound). */
  async function postMark(mark: number) {
    publishTs += 1;
    await venue.methods
      .updateMark(new anchor.BN(mark), new anchor.BN(publishTs))
      .accountsPartial({ market, oracleAuthority: owner })
      .rpc(options);
  }

  async function openLong() {
    // Orders need a fresh mark; refresh it at the current price first.
    await postMark((await venue.account.market.fetch(market, "confirmed")).markPrice.toNumber());
    await order(0, POSITION_LOTS).rpc(options);
  }

  function order(side: number, lots: number) {
    return venue.methods
      .placeMarketOrder(
        side,
        new anchor.BN(lots),
        new anchor.BN(side === 0 ? 200_000_000 : 1),
        0
      )
      .accountsPartial({ market, trader, signer: owner });
  }

  function checkStop(client: typeof program, offset: anchor.BN) {
    return client.methods.checkStopReveal(offset).accountsPartial({
      ...getCheckStopAccounts(
        program.programId,
        clusterOffset,
        offset,
        trader,
        market
      ),
      payer: client.provider.publicKey,
    });
  }

  async function callbackEvents(offset: anchor.BN) {
    await awaitComputationFinalization(
      provider,
      offset,
      program.programId,
      "confirmed"
    );
    const computation = getComputationAccAddress(clusterOffset, offset);
    // Both Arx nodes can submit callbacks. The newest signature may belong
    // to a redundant transaction that failed after the successful callback.
    for (let attempt = 0; attempt < 20; attempt++) {
      const signatures = await provider.connection.getSignaturesForAddress(
        computation,
        { limit: 10 },
        "confirmed"
      );
      for (const { err, signature } of signatures) {
        if (err) continue;
        const metadata = (await fetchTransaction(signature))?.meta;
        const logs = metadata?.logMessages;
        if (
          metadata?.err === null &&
          logs?.includes("Program log: Instruction: CheckStopBoundCallback")
        ) {
          return [...eventParser.parseLogs(logs)];
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(
      `No successful callback transaction found for ${computation}`
    );
  }

  function fetchTransaction(signature: string) {
    return provider.connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
  }

  async function transactionEvents(signature: string, instruction: string) {
    const transaction = await fetchTransaction(signature);
    const logs = transaction?.meta?.logMessages;
    if (!logs) {
      throw new Error(`Missing logs for transaction ${signature}`);
    }
    expect(transaction.meta.err, `transaction ${signature}`).to.equal(null);
    expect(logs).to.include(`Program log: Instruction: ${instruction}`);
    return [...eventParser.parseLogs(logs)];
  }

  async function waitForSlot(minimum: number) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await provider.connection.getSlot("confirmed")) >= minimum) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Local validator did not reach slot ${minimum}`);
  }
});

function randomComputationOffset() {
  return new anchor.BN(randomBytes(8), "hex");
}

async function expectProgramError(transaction: Promise<string>, code: string) {
  await assert.rejects(
    transaction,
    (error: unknown) =>
      error instanceof anchor.AnchorError && error.error.errorCode.code === code
  );
}

async function waitForMxePublicKey(
  provider: anchor.AnchorProvider,
  programId: anchor.web3.PublicKey
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const key = await getMXEPublicKey(provider, programId);
      if (key) {
        return key;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`MXE public key is unavailable: ${lastError}`);
}
