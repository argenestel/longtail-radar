/**
 * Client for the Shroud Dark program: addresses, order encryption, view decryption, computation accounts and the
 * computation-definition setup. Used by the tests, the keeper and the scripts.
 */
import * as anchor from "@anchor-lang/core";
import {
  getArciumProgram,
  getArciumSignerAccAddress,
  getCircuitState,
  getClusterAccAddress,
  getCompDefAccAddress,
  getCompDefAccOffset,
  getComputationAccAddress,
  getExecutingPoolAccAddress,
  getLookupTableAddress,
  getMXEAccAddress,
  getMempoolAccAddress,
  RescueCipher,
  uploadCircuit,
  x25519,
} from "@arcium-hq/client";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ShroudDark } from "../target/types/shroud_dark";

export const IDL = require("../target/idl/shroud_dark.json") as ShroudDark;
export type DarkProgram = anchor.Program<ShroudDark>;
export const CIRCUITS = ["dark_execute_v2", "dark_check_v2", "dark_withdraw_v2"] as const;
export type Circuit = (typeof CIRCUITS)[number];

export const NONE = 255;
export const ORDER = { trade: 0, setTriggers: 1, close: 2 } as const;
export const STATUS = [
  "nothing", "filled", "reject_margin", "reject_market", "liquidated", "stop_filled", "take_filled",
  "triggers_set", "withdrawn", "reject_withdraw", "reject_size", "reject_order",
] as const;

export const getDarkProgram = (provider: anchor.AnchorProvider) => new anchor.Program<ShroudDark>(IDL, provider);

const seed = (text: string) => Buffer.from(text);
export const configAddress = (programId: PublicKey) => PublicKey.findProgramAddressSync([seed("dark_config")], programId)[0];
export const mintAddress = (programId: PublicKey) => PublicKey.findProgramAddressSync([seed("dark_mint")], programId)[0];
export const vaultAddress = (programId: PublicKey) => PublicKey.findProgramAddressSync([seed("dark_vault")], programId)[0];
export const darkAccountAddress = (programId: PublicKey, owner: PublicKey, index: number) =>
  PublicKey.findProgramAddressSync([seed("dark"), owner.toBuffer(), Buffer.from([index])], programId)[0];

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const ataAddress = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ATA_PROGRAM_ID)[0];
/** Creates the owner's token account for `mint` if it does not exist. */
export const createAtaIx = (payer: PublicKey, owner: PublicKey, mint: PublicKey) => new TransactionInstruction({
  programId: ATA_PROGRAM_ID,
  keys: [
    { pubkey: payer, isSigner: true, isWritable: true },
    { pubkey: ataAddress(owner, mint), isSigner: false, isWritable: true },
    { pubkey: owner, isSigner: false, isWritable: false },
    { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
  ],
  data: Buffer.from([1]),
});

const compDefOffset = (circuit: Circuit) => Buffer.from(getCompDefAccOffset(circuit)).readUInt32LE();

/** The Arcium accounts every queued computation needs. */
export function queueAccounts(programId: PublicKey, clusterOffset: number, offset: anchor.BN, circuit: Circuit) {
  return {
    signPdaAccount: getArciumSignerAccAddress(programId),
    mxeAccount: getMXEAccAddress(programId),
    mempoolAccount: getMempoolAccAddress(clusterOffset),
    executingPool: getExecutingPoolAccAddress(clusterOffset),
    computationAccount: getComputationAccAddress(clusterOffset, offset),
    compDefAccount: getCompDefAccAddress(programId, compDefOffset(circuit)),
    clusterAccount: getClusterAccAddress(clusterOffset),
  };
}

export const randomOffset = () => new anchor.BN(randomBytes(8), "le");
export const randomNonce = () => new anchor.BN(randomBytes(16), "le");

/** The configured markets as remaining accounts, in market-index order. */
export function marketAccounts(markets: PublicKey[], count: number) {
  return markets.slice(0, count).map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }));
}

/** A session order's nonce: the sequence (little-endian) in the low 8 bytes, the session key's first 8 bytes above. */
export function sessionNonce(key: PublicKey, seq: bigint) {
  const bytes = new Uint8Array(16);
  new DataView(bytes.buffer).setBigUint64(0, seq, true);
  bytes.set(key.toBytes().slice(0, 8), 8);
  return bytes;
}

export type Order = { kind: number; market: number; isLong: boolean; lots: bigint; stop: bigint; take: bigint };

/** Encrypts an order with the owner's x25519 secret; returns the nonce and the six ciphertexts. */
export function encryptOrder(secret: Uint8Array, mxeKey: Uint8Array, order: Order, nonce: Uint8Array = randomBytes(16)) {
  const cipher = new RescueCipher(x25519.getSharedSecret(secret, mxeKey));
  const ciphertexts = cipher.encrypt(
    [BigInt(order.kind), BigInt(order.market), BigInt(order.isLong), order.lots, order.stop, order.take],
    nonce,
  );
  return { nonce: new anchor.BN(nonce, "le"), order: ciphertexts.map((c) => Array.from(c)) };
}

export type View = {
  collateral: bigint; market: number; isLong: boolean; lots: bigint; entry: bigint; stop: bigint; take: bigint;
  status: (typeof STATUS)[number]; event: (typeof STATUS)[number]; fill: bigint;
};

/** The owner's decrypted copy of a dark account, or null before its first update. */
export function decryptView(
  secret: Uint8Array,
  mxeKey: Uint8Array,
  account: { initialized: boolean; viewNonce: anchor.BN; view: number[][] },
): View | null {
  if (!account.initialized) return null;
  const cipher = new RescueCipher(x25519.getSharedSecret(secret, mxeKey));
  const nonce = account.viewNonce.toArrayLike(Buffer, "le", 16);
  const [collateral, market, isLong, lots, entry, stop, take, status, event, fill] =
    cipher.decrypt(account.view, nonce);
  return {
    collateral, market: Number(market), isLong: isLong === 1n, lots, entry, stop, take,
    status: STATUS[Number(status)] ?? "nothing", event: STATUS[Number(event)] ?? "nothing", fill,
  };
}

/**
 * Initializes the three computation definitions. With `urls`, circuits are fetched off-chain (and checked against the
 * hash compiled into the program); without, they are uploaded on-chain (localnet).
 */
export async function initCompDefs(
  program: DarkProgram,
  provider: anchor.AnchorProvider,
  urls: Partial<Record<Circuit, string>> = {},
) {
  const arcium = getArciumProgram(provider);
  const mxeAccount = getMXEAccAddress(program.programId);
  for (const circuit of CIRCUITS) {
    const compDefAccount = getCompDefAccAddress(program.programId, compDefOffset(circuit));
    let definition = await arcium.account.computationDefinitionAccount.fetchNullable(compDefAccount);
    if (!definition) {
      const mxe = await arcium.account.mxeAccount.fetch(mxeAccount);
      const accounts = {
        payer: provider.wallet.publicKey,
        mxeAccount,
        compDefAccount,
        addressLookupTable: getLookupTableAddress(program.programId, mxe.lutOffsetSlot),
      };
      const url = urls[circuit] ?? null;
      const method = circuit === "dark_execute_v2"
        ? program.methods.initExecuteCompDef(url).accountsPartial({ ...accounts, signPdaAccount: getArciumSignerAccAddress(program.programId) })
        : circuit === "dark_check_v2"
          ? program.methods.initCheckCompDef(url).accountsPartial(accounts)
          : program.methods.initWithdrawCompDef(url).accountsPartial(accounts);
      await method.rpc({ commitment: "confirmed" });
      definition = await arcium.account.computationDefinitionAccount.fetch(compDefAccount, "confirmed");
    }
    if (getCircuitState(definition.circuitSource) !== "OnchainPending") continue;
    const bytes = readFileSync(join(__dirname, `../build/${circuit}.arcis`));
    await uploadCircuit(provider, circuit, program.programId, bytes, true, 500, {
      skipPreflight: true,
      preflightCommitment: "confirmed",
      commitment: "confirmed",
    });
  }
}
