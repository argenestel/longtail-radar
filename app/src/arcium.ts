/**
 * Arcium account addresses without the Arcium client, so the terminal can load before it. The client (encryption and
 * the computation-definition decoder) is loaded on demand with loadArcium(). Matches @arcium-hq/client 0.16; checked
 * against it in test/arcium.test.mjs.
 */
import { PublicKey } from '@solana/web3.js'
import type { BN } from '@anchor-lang/core'

export const ARCIUM_PROGRAM_ID = new PublicKey('Arcj82pX7HxYKLR92qvgZUAd7vGS1k4hQvAFcPATFdEQ')
/** First four bytes of sha256("check_stop_bound"), little-endian: the circuit's computation-definition offset. */
export const CHECK_STOP_BOUND_OFFSET = 0xf41d194d
/** The same for Shroud Dark's circuits. */
export const DARK_COMP_DEF = { dark_execute_v2: 0x3627c65d, dark_check_v2: 0xf0ac6540, dark_withdraw_v2: 0x98d18d16 } as const

const enc = new TextEncoder()
const pda = (seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, ARCIUM_PROGRAM_ID)[0]
const u32 = (value: number) => {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, true)
  return bytes
}

export const mxeAccAddress = (mxeProgram: PublicKey) => pda([enc.encode('MXEAccount'), mxeProgram.toBytes()])
export const mempoolAccAddress = (cluster: number) => pda([enc.encode('Mempool'), u32(cluster)])
export const executingPoolAccAddress = (cluster: number) => pda([enc.encode('Execpool'), u32(cluster)])
export const clusterAccAddress = (cluster: number) => pda([enc.encode('Cluster'), u32(cluster)])
export const computationAccAddress = (cluster: number, offset: BN) =>
  pda([enc.encode('ComputationAccount'), u32(cluster), Uint8Array.from(offset.toArray('le', 8))])
export const compDefAccAddress = (mxeProgram: PublicKey, offset: number) =>
  pda([enc.encode('ComputationDefinitionAccount'), mxeProgram.toBytes(), u32(offset)])

type ArciumClient = typeof import('@arcium-hq/client')
let loading: Promise<ArciumClient> | null = null
let loaded: ArciumClient | null = null
let failed = false

/** The Arcium client, loaded once (its own chunk). A failed load is retried on the next call. */
export function loadArcium() {
  loading ??= import('@arcium-hq/client').then(
    (client) => { failed = false; return (loaded = client) },
    (error) => { failed = true; loading = null; throw error },
  )
  return loading
}
/** The client if it has loaded; otherwise starts loading it and returns null. */
export function arciumNow() {
  if (!loaded) void loadArcium().catch(() => undefined)
  return loaded
}
/** Whether the last attempt to load the client failed (offline, or a stale deploy's chunk is gone). */
export const arciumFailed = () => failed
