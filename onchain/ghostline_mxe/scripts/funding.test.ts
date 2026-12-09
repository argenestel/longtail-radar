// Offline smoke test: npx ts-node scripts/funding.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { utils } from "@anchor-lang/core";
import { Connection, Keypair, LAMPORTS_PER_SOL as SOL, PublicKey, SendTransactionError, SolanaJSONRPCError, SystemInstruction, Transaction } from "@solana/web3.js";
import { Funding, fundingConfig, starterWallet } from "./funding";
import { clientIp, readStarterWallet, StarterBodyTimeout } from "./starter";

const key = () => Keypair.generate().publicKey;

async function starterInputs() {
  const req = (ip?: string, token?: string) => ({ headers: { "x-forwarded-for": ip, "x-shroud-starter-proxy": token },
    socket: { remoteAddress: "::ffff:127.0.0.1" } }) as unknown as IncomingMessage;
  assert.equal(clientIp(req("192.0.2.1, 10.0.0.1", "shared"), " shared \n"), "192.0.2.1");
  assert.equal(clientIp(req("192.0.2.1", "other"), "shared"), null);
  assert.equal(clientIp(req("192.0.2.1"), "shared"), null);
  assert.equal(clientIp(req(undefined, "shared"), "shared"), null);
  assert.equal(clientIp(req("bad ip", "shared"), "shared"), null);
  assert.equal(clientIp(req("192.0.2.1", "shared"), "  "), "127.0.0.1");
  const bucket = (ip: string) => clientIp(req(ip, "shared"), "shared");
  assert.equal(bucket("::FFFF:c000:201"), "192.0.2.1");
  assert.equal(bucket("2001:DB8:ab::1"), bucket("2001:0db8:00ab:0:babe:beef:aaaa:ffff"));
  assert.notEqual(bucket("2001:db8:ab::1"), bucket("2001:db8:ab:1::1"));
  const stream = new PassThrough();
  const reading = readStarterWallet(stream as unknown as IncomingMessage, 20);
  stream.write('{"wallet":');
  await assert.rejects(reading, StarterBodyTimeout);
  stream.destroy();
  for (const [body, expected] of [['{"wallet":"some-address"}', 'some-address'], ['{oops', undefined], [' '.repeat(1025), undefined]]) {
    const input = new PassThrough();
    const wallet = readStarterWallet(input as unknown as IncomingMessage);
    input.end(body);
    assert.equal(await wallet, expected);
  }
}

async function main() {
  await starterInputs();
  const dir = mkdtempSync(join(tmpdir(), "shroud-funding-test-"));
  let service: Funding | undefined;
  try {
    const funder = Keypair.generate(), keeper = key(), oracle = key();
    const balances = new Map<string, number>([[funder.publicKey.toBase58(), 12 * SOL]]);
    const set = (w: PublicKey, n: number) => balances.set(w.toBase58(), n);
    const get = (w: PublicKey) => balances.get(w.toBase58()) ?? 0;
    const landed = new Map<string, unknown>();
    let sendCount = 0, height = 10, slot = 100;
    let outcome: "confirm" | "ambiguous" | "error" = "confirm";
    let lagging = false, retriedWithoutSlot = 0;
    let awaitBalance: (() => Promise<number>) | undefined;
    const batchSizes: number[] = [];
    const context = (config?: { minContextSlot?: number }) => {
      if (lagging && config?.minContextSlot) throw new SolanaJSONRPCError({ code: -32016, message: "Minimum context slot has not been reached" });
      if (lagging) retriedWithoutSlot++;
      return { slot: lagging ? slot - 2 : slot };
    };
    const rpc = {
      getGenesisHash: async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      getBalance: async (w: PublicKey) => get(w),
      getBalanceAndContext: async (w: PublicKey, config?: { minContextSlot?: number }) => ({
        context: context(config), value: awaitBalance && w.equals(funder.publicKey) ? await awaitBalance() : get(w),
      }),
      getBlockHeight: async () => height,
      getMinimumBalanceForRentExemption: async (size: number) => (128 + size) * 6960,
      getLatestBlockhash: async (config?: { minContextSlot?: number }) => {
        context(config);
        return { blockhash: key().toBase58(), lastValidBlockHeight: height + 100 };
      },
      getFeeForMessage: async () => ({ value: 5000 }),
      sendRawTransaction: async (bytes: Buffer, config?: { minContextSlot?: number }) => {
        if (lagging && config?.minContextSlot) throw new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "Minimum context slot has not been reached" });
        context(config);
        sendCount++;
        const tx = Transaction.from(bytes);
        const signature = utils.bytes.bs58.encode(tx.signature!);
        const { toPubkey, lamports } = SystemInstruction.decodeTransfer(tx.instructions[0]);
        if (outcome !== "error") {
          set(funder.publicKey, get(funder.publicKey) - Number(lamports) - 5000);
          set(toPubkey, get(toPubkey) + Number(lamports));
        }
        landed.set(signature, { slot: ++slot, confirmationStatus: "finalized", err: outcome === "error" ? { InstructionError: [0, 1] } : null });
        return signature;
      },
      confirmTransaction: async () => {
        if (outcome !== "confirm") throw new Error("RPC timed out");
        return { context: { slot }, value: { err: null } };
      },
      getSignatureStatuses: async (sigs: string[]) => {
        batchSizes.push(sigs.length);
        assert.ok(sigs.length <= 256);
        return { value: sigs.map((s) => landed.get(s) ?? null) };
      },
    } as unknown as Connection;
    const settings = { ...fundingConfig(), reserve: SOL, perDay: 6, keeper: { min: 2 * SOL, target: 5 * SOL }, oracle: { min: 0.3 * SOL, target: SOL } };
    const open = () => new Funding(rpc, funder, dir, settings, () => {}, { keeper, oracle });
    const path = join(dir, "funding.json");
    const sizes = [175, 16, 165, 165, 434, 0];
    // A pre-upgrade journal has no attempted set yet.
    writeFileSync(path, JSON.stringify({ pending: [], grants: [] }));
    service = open();
    assert.throws(open, /Could not lock/);
    await service.init(sizes);
    const nominal = Math.ceil((sizes.reduce((sum, n) => sum + (128 + n) * 6960, 0) + 250000) * 1.25);
    if (!process.env.STARTER_SOL?.trim()) assert.equal(service.amount, nominal);
    const first = key(), ip = "192.0.2.1", otherIp = "192.0.2.2";
    assert.equal(starterWallet(first.toBase58())?.toBase58(), first.toBase58());
    assert.equal(starterWallet("not a wallet"), null);
    assert.equal(starterWallet(PublicKey.default.toBase58()), null);
    assert.equal((await service.starter(first, ip, false)).eligible, true);
    assert.equal(sendCount, 0);
    const [grant, duplicate] = await Promise.all([service.starter(first, ip, true), service.starter(first, ip, true)]);
    assert.ok(grant.signature);
    assert.equal(duplicate.reason, "already_claimed");
    assert.equal(get(first), service.amount);
    assert.equal(sendCount, 1);
    const funded = key(); set(funded, service.amount);
    assert.equal((await service.starter(funded, ip, true)).reason, "already_funded");
    const uncertain = key(); outcome = "ambiguous";
    assert.equal((await service.starter(uncertain, ip, true)).reason, "grant_pending");
    await service.close();
    service = open(); await service.init(sizes);
    assert.equal((await service.starter(uncertain, ip, false)).reason, "grant_pending");
    assert.equal((await service.starter(uncertain, ip, true)).reason, "already_claimed");
    assert.equal((await service.starter(first, otherIp, true)).reason, "already_claimed");

    const pruned = key();
    const pending = await service.starter(pruned, ip, true);
    assert.equal(pending.reason, "grant_pending");
    assert.equal(get(pruned), service.amount);
    set(pruned, 0); // Recipient already spent the grant before RPC history was pruned.
    landed.delete(pending.signature!);
    height += 101;
    outcome = "confirm";
    const beforePruned = sendCount;
    assert.equal((await service.starter(pruned, otherIp, true)).reason, "grant_unverified");
    assert.equal(sendCount, beforePruned);
    assert.equal((await service.starter(key(), ip, true)).reason, "rate_limited");
    assert.equal(service.health().starter.remainingDailyGrants, 3);
    await service.close();
    service = open(); await service.init(sizes);
    assert.equal((await service.starter(pruned, otherIp, true)).reason, "grant_unverified");

    const failed = key(); outcome = "error";
    assert.equal((await service.starter(failed, otherIp, true)).reason, "grant_pending");
    outcome = "confirm";
    lagging = true;
    await service.checkRoles(); // Reconciles the finalized failure and populates the funder snapshot.
    lagging = false;
    await service.checkRoles();
    lagging = true;
    assert.ok((await service.starter(failed, otherIp, true)).signature); // A finalized error can be retried.
    assert.ok(retriedWithoutSlot >= 3, "minimum context slot failures should retry on a lagging RPC");
    lagging = false;
    set(funder.publicKey, SOL + service.amount + 4999);
    assert.equal((await service.starter(key(), otherIp, true)).reason, "funder_low");
    set(funder.publicKey, 12 * SOL);

    // Block maintenance's balance check. Status must still respond, and canceled/expired queued claims must never send.
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => { unblock = resolve; });
    let blockedOnce = false;
    awaitBalance = async () => {
      if (!blockedOnce) { blockedOnce = true; await gate; }
      return get(funder.publicKey);
    };
    const maintenance = service.checkRoles();
    const beforeAbort = sendCount;
    const deadline = Date.now() + 40;
    const abort = new AbortController();
    const canceled = Array.from({ length: 7 }, () => service!.starter(key(), otherIp, true, { deadline: Date.now() + 10_000, signal: abort.signal }));
    const expired = service.starter(key(), otherIp, true, { deadline });
    assert.equal((await service.starter(key(), otherIp, true)).reason, "starter_busy");
    assert.equal((await service.starter(key(), otherIp, false)).eligible, true);
    abort.abort();
    await new Promise((resolve) => setTimeout(resolve, 50));
    unblock();
    await maintenance;
    for (const result of await Promise.all([...canceled, expired])) assert.equal(result.reason, "starter_busy");
    assert.equal(sendCount, beforeAbort);
    awaitBalance = undefined;

    assert.ok((await service.starter(key(), otherIp, true)).signature);
    assert.ok((await service.starter(key(), otherIp, true)).signature);
    assert.equal((await service.starter(key(), "192.0.2.3", true)).reason, "daily_cap");
    assert.equal(service.health().starter.remainingDailyGrants, 0);
    assert.equal(get(keeper), 5 * SOL);
    assert.equal(get(oracle), SOL);
    assert.deepEqual(service.health().low, []);
    set(funder.publicKey, 2 * SOL);
    set(keeper, 0);
    await service.checkRoles();
    assert.equal(get(keeper), SOL - 5000);
    assert.equal(get(funder.publicKey), SOL);
    assert.equal(service.health().balances.keeper, (SOL - 5000) / SOL);
    set(funder.publicKey, SOL - 1);
    await service.checkRoles();
    assert.deepEqual(service.health().low, ["funder", "keeper"]);

    await service.close();
    const journal = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(journal.attempted.length, 1);
    journal.pending = Array.from({ length: 257 }, (_, i) => ({ to: keeper.toBase58(), signature: `sig-${i}`, lastValidBlockHeight: height - 1, cost: 5000 }));
    writeFileSync(path, JSON.stringify(journal));
    service = open();
    batchSizes.length = 0;
    await service.checkRoles();
    assert.deepEqual(batchSizes, [256, 1]);
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).pending, []);
    console.log("Funding smoke test passed (mocked RPC)");
  } finally {
    await service?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
