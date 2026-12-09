import * as anchor from "@anchor-lang/core";
import {
  deserializeLE,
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
  getRawCircuitAccAddress,
  RescueCipher,
  uploadCircuit,
  x25519,
} from "@arcium-hq/client";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { GhostlineMxe } from "../target/types/ghostline_mxe";
import type { PaperPerps } from "../../paper-perps/target/types/paper_perps";
import { connectionWithFallback } from "./rpc";

const GHOSTLINE_IDL =
  require("../target/idl/ghostline_mxe.json") as GhostlineMxe;
const PAPER_PERPS_IDL =
  require("../../paper-perps/target/idl/paper_perps.json") as PaperPerps;
export const CHECK_STOP_CIRCUIT = "check_stop_bound";
const COMP_DEF_OFFSET = Buffer.from(
  getCompDefAccOffset(CHECK_STOP_CIRCUIT)
).readUInt32LE();
/** Devnet venue markets, shared with the app (app/src/markets.json). */
export type MarketDef = {
  symbol: string; ticker: string; name: string; kind: string; phoenix: string;
  halfSpreadBps: number; priceDecimals: number; sizeDecimals: number; defaultSize: string;
};
export const PHOENIX_API = "https://perp-api.phoenix.trade";
/** The Phoenix perps mark (USD), the Phoenix slot it was last updated in, and Phoenix's current slot. */
export async function phoenixMark(symbol: string): Promise<{ price: number; slot: number; now: number }> {
  const r = await fetch(`${PHOENIX_API}/v1/market/${encodeURIComponent(symbol)}/mark-price`, { signal: AbortSignal.timeout(5_000) });
  if (!r.ok) throw new Error(`Phoenix mark ${symbol}: ${r.status}`);
  const body = (await r.json()) as { slot: number; markPrice: { price: number; slot: number } };
  return { ...body.markPrice, now: body.slot };
}
/** Phoenix marks older than this (slots, ~60 s) are not relayed: the Phoenix market is paused or closed. */
export const PHOENIX_MAX_MARK_AGE_SLOTS = 150;
/** Phoenix mark candles (USD), oldest first. `tf` in seconds: 60, 300, 900 or 3600. */
export async function phoenixCandles(symbol: string, tf: number, limit = 500) {
  const timeframe = ({ 60: "1m", 300: "5m", 900: "15m", 3600: "1h" } as Record<number, string>)[tf] ?? "1m";
  const r = await fetch(`${PHOENIX_API}/v1/candles/${encodeURIComponent(symbol)}?timeframe=${timeframe}&limit=${limit}`, { signal: AbortSignal.timeout(5_000) });
  if (!r.ok) throw new Error(`Phoenix candles ${symbol}: ${r.status}`);
  const rows = (await r.json()) as { time: number; markOpen: number; markHigh: number; markLow: number; markClose: number }[];
  return rows.map((c) => ({ t: c.time / 1000, o: c.markOpen, h: c.markHigh, l: c.markLow, c: c.markClose })).sort((a, b) => a.t - b.t);
}
export const MARKETS: MarketDef[] = require("../../../app/src/markets.json").markets;
export const DEFAULT_SYMBOL = "SOL-PERP";
/** On-chain market symbol: the ASCII name, zero-padded to 8 bytes. */
export const symbolBytes = (symbol: string) => {
  const bytes = Buffer.alloc(8);
  Buffer.from(symbol).copy(bytes, 0, 0, 8);
  return bytes;
};
const COMMITMENT = "confirmed";
const UPLOAD_BATCH_SIZE = Number(process.env.UPLOAD_BATCH_SIZE ?? 8);

export const HALF_SPREAD_BPS = 25;
const MAINTENANCE_MARGIN_BPS = 500;
/** Orders need a mark newer than this (~60 s at 400 ms slots). */
export const MAX_STALENESS_SLOTS = 150;
export const FIRE_TTL_SLOTS = 1_500;
export const USDC = 1_000_000;

export function getProvider(): anchor.AnchorProvider {
  const url = process.env.RPC_URL || "http://127.0.0.1:8899";
  const keypairPath =
    process.env.KEYPAIR || join(homedir(), ".config/solana/id.json");
  const secretKey = JSON.parse(
    readFileSync(keypairPath.replace(/^~(?=\/)/, homedir()), "utf8")
  );
  const wallet = new anchor.Wallet(
    Keypair.fromSecretKey(Uint8Array.from(secretKey))
  );
  return new anchor.AnchorProvider(connectionWithFallback(url, COMMITMENT), wallet, {
    commitment: COMMITMENT,
    preflightCommitment: COMMITMENT,
  });
}

export function getGhostlineProgram(provider: anchor.AnchorProvider) {
  return new anchor.Program<GhostlineMxe>(GHOSTLINE_IDL, provider);
}

export function getPaperPerpsProgram(provider: anchor.AnchorProvider) {
  return new anchor.Program<PaperPerps>(PAPER_PERPS_IDL, provider);
}

export function getConfigAddress(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("config_v2")],
    programId
  )[0];
}

/** Each venue trader has two private stop slots (e.g. a take-profit and a stop-loss on one position). */
export const STOP_SLOTS = [0, 1] as const;
export type StopSlot = (typeof STOP_SLOTS)[number];

/** Slot 0 is the original `[stop_v3, trader]` PDA; slot 1 appends the byte 1. */
export function getStopAddress(
  programId: PublicKey,
  trader: PublicKey,
  slot: StopSlot = 0
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("stop_v3"), trader.toBuffer(), ...(slot ? [Buffer.from([slot])] : [])],
    programId
  )[0];
}

export function getStopBind(stop: PublicKey): bigint {
  return deserializeLE(stop.toBytes().subarray(0, 16));
}

export function deriveStopNonce(stop: PublicKey, clientPubkey: Uint8Array): Buffer {
  return createHash("sha256")
    .update("shroud:stop:v3:nonce")
    .update(stop.toBytes())
    .update(clientPubkey)
    .digest()
    .subarray(0, 16);
}

export function encryptStopTrigger(
  mxeKey: Uint8Array,
  stop: PublicKey,
  price: bigint,
  isTp: boolean,
  isLong: boolean
) {
  const secretKey = x25519.utils.randomSecretKey();
  const clientPubkey = x25519.getPublicKey(secretKey);
  const nonce = deriveStopNonce(stop, clientPubkey);
  const cipher = new RescueCipher(x25519.getSharedSecret(secretKey, mxeKey));
  const [ctPrice, ctIsTp, ctIsLong, ctBind] = cipher.encrypt(
    [price, BigInt(isTp), BigInt(isLong), getStopBind(stop)],
    nonce
  );
  return {
    ctPrice: Array.from(ctPrice),
    ctIsTp: Array.from(ctIsTp),
    ctIsLong: Array.from(ctIsLong),
    ctBind: Array.from(ctBind),
    clientPubkey: Array.from(clientPubkey),
    nonce: new anchor.BN(nonce, "le"),
    expectedIsLong: isLong,
  };
}

export function getGhostStops(program: anchor.Program<GhostlineMxe>, market?: PublicKey) {
  // Older stop PDAs have the same discriminator, so exclude them before Anchor decodes.
  const filters = [{ dataSize: program.account.ghostStop.size }];
  return program.account.ghostStop.all(market
    ? [...filters, { memcmp: { offset: 8 + 64, bytes: market.toBase58() } }]
    : filters);
}

export function getDelegateAddress(
  programId: PublicKey,
  trader: PublicKey
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("delegate"), trader.toBuffer()],
    programId
  )[0];
}

export function getMarketAddress(venueProgramId: PublicKey, symbol = DEFAULT_SYMBOL): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), Buffer.from("v2"), symbolBytes(symbol)],
    venueProgramId
  )[0];
}

export function getTraderAddress(venueProgramId: PublicKey, market: PublicKey, owner: PublicKey, index = 0): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("trader"), market.toBuffer(), owner.toBuffer(), Buffer.from([index])],
    venueProgramId
  )[0];
}

export function getMintAddress(venueProgramId: PublicKey, market: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("mint"), market.toBuffer()], venueProgramId)[0];
}

export function getVaultAddress(venueProgramId: PublicKey, market: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], venueProgramId)[0];
}

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export function getAtaAddress(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

export function getProofAddress(programId: PublicKey, index: anchor.BN | number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("proof"), new anchor.BN(index).toArrayLike(Buffer, "le", 8)],
    programId
  )[0];
}

export function getCheckStopAccounts(
  programId: PublicKey,
  clusterOffset: number,
  computationOffset: anchor.BN,
  trader: PublicKey,
  market: PublicKey,
  stop: PublicKey = getStopAddress(programId, trader)
) {
  return {
    config: getConfigAddress(programId),
    stop,
    trader,
    delegate: getDelegateAddress(programId, trader),
    market,
    signPdaAccount: getArciumSignerAccAddress(programId),
    mxeAccount: getMXEAccAddress(programId),
    mempoolAccount: getMempoolAccAddress(clusterOffset),
    executingPool: getExecutingPoolAccAddress(clusterOffset),
    computationAccount: getComputationAccAddress(
      clusterOffset,
      computationOffset
    ),
    compDefAccount: getCompDefAccAddress(programId, COMP_DEF_OFFSET),
    clusterAccount: getClusterAccAddress(clusterOffset),
  };
}

export async function initMarket(
  venue: anchor.Program<PaperPerps>,
  market: PublicKey,
  admin: PublicKey,
  initialMark: anchor.BN,
  oracleAuthority: PublicKey,
  symbol = DEFAULT_SYMBOL,
  halfSpreadBps = HALF_SPREAD_BPS
): Promise<string> {
  return venue.methods
    .initMarket(
      Array.from(symbolBytes(symbol)),
      initialMark,
      halfSpreadBps,
      MAINTENANCE_MARGIN_BPS,
      new anchor.BN(MAX_STALENESS_SLOTS),
      oracleAuthority
    )
    .accountsPartial({
      market,
      admin,
      collateralMint: getMintAddress(venue.programId, market),
      vault: getVaultAddress(venue.programId, market),
    })
    .rpc({ commitment: COMMITMENT });
}

export async function initCheckStopBoundCompDef(
  program: anchor.Program<GhostlineMxe>,
  provider: anchor.AnchorProvider
): Promise<void> {
  const arcium = getArciumProgram(provider);
  const compDefAccount = getCompDefAccAddress(
    program.programId,
    COMP_DEF_OFFSET
  );
  let definition =
    await arcium.account.computationDefinitionAccount.fetchNullable(
      compDefAccount
    );
  if (!definition) {
    const mxeAccount = getMXEAccAddress(program.programId);
    const mxe = await arcium.account.mxeAccount.fetch(mxeAccount);
    await program.methods
      .initCheckStopBoundCompDef()
      .accountsPartial({
        compDefAccount,
        payer: provider.wallet.publicKey,
        signPdaAccount: getArciumSignerAccAddress(program.programId),
        mxeAccount,
        addressLookupTable: getLookupTableAddress(
          program.programId,
          mxe.lutOffsetSlot
        ),
      })
      .rpc({ commitment: COMMITMENT });
    definition = await arcium.account.computationDefinitionAccount.fetch(
      compDefAccount
    );
  }

  if (definition.deactivationSlot !== null) {
    throw new Error(`${CHECK_STOP_CIRCUIT} computation definition is deactivated`);
  }
  if (getCircuitState(definition.circuitSource) !== "OnchainPending") return;

  const circuit = readFileSync(join(__dirname, `../build/${CHECK_STOP_CIRCUIT}.arcis`));
  if (circuit.length !== definition.definition.circuitLen) {
    throw new Error(
      `The local ${CHECK_STOP_CIRCUIT} circuit length differs from the on-chain definition`
    );
  }
  await resumeAllocatedCircuitBuffers(
    arcium,
    provider,
    program.programId,
    compDefAccount,
    circuit
  );
  await uploadCircuit(
    provider,
    CHECK_STOP_CIRCUIT,
    program.programId,
    circuit,
    false,
    UPLOAD_BATCH_SIZE,
    {
      skipPreflight: true,
      preflightCommitment: COMMITMENT,
      commitment: COMMITMENT,
    }
  );
}

async function resumeAllocatedCircuitBuffers(
  arcium: ReturnType<typeof getArciumProgram>,
  provider: anchor.AnchorProvider,
  programId: PublicKey,
  compDef: PublicKey,
  circuit: Buffer
): Promise<void> {
  // Arcium 0.16's uploader skips preallocated buffers based on size alone.
  // Restore any missing writes left by an interrupted upload before it finalizes.
  const headerSize = 9;
  const maxBufferBytes = 10 * 1024 * 1024 - headerSize;
  const uploadBytes = 814;
  for (let start = 0; start < circuit.length; start += maxBufferBytes) {
    const index = start / maxBufferBytes;
    const part = circuit.subarray(start, start + maxBufferBytes);
    const account = await provider.connection.getAccountInfo(
      getRawCircuitAccAddress(compDef, index)
    );
    if (!account || account.data.length < headerSize + part.length) continue;
    for (let offset = 0; offset < part.length; offset += uploadBytes) {
      const bytes = part.subarray(offset, offset + uploadBytes);
      const existing = account.data.subarray(
        headerSize + offset,
        headerSize + offset + bytes.length
      );
      if (bytes.equals(existing)) continue;

      const payload = Buffer.alloc(uploadBytes);
      payload.set(bytes);
      await arcium.methods
        .uploadCircuit(
          COMP_DEF_OFFSET,
          programId,
          index,
          Array.from(payload),
          offset
        )
        .accountsPartial({ signer: provider.wallet.publicKey })
        .rpc({ commitment: COMMITMENT });
    }
  }
}
