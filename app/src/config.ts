import { PublicKey } from '@solana/web3.js'

import { isDevnet, venueAddress, shroudAddress } from './deployment'
import { LOTS_PER_UNIT, MICRO } from './units'
export { isDevnet, API_BASE, ARCIUM_CLUSTER_OFFSET, deploymentConfigured } from './deployment'

export const CLUSTER = isDevnet ? 'devnet' : 'mainnet'
export const RPC_URL: string = import.meta.env.VITE_RPC_URL || (isDevnet ? 'https://api.devnet.solana.com' : 'https://api.mainnet-beta.solana.com')
/** Used when RPC_URL rate-limits or is down (see rpc.ts). */
export const RPC_FALLBACK_URL: string = import.meta.env.VITE_RPC_FALLBACK_URL || ''
export const PAPER_PERPS_ID = venueAddress ? new PublicKey(venueAddress) : PublicKey.default
export const GHOSTLINE_ID = shroudAddress ? new PublicKey(shroudAddress) : PublicKey.default
export const PRIVATE_STOPS_UNAVAILABLE = isDevnet ? 'Private stops are being upgraded.' : 'Private stops are currently unavailable.'

export { LOTS_PER_UNIT, MICRO } from './units'

export const ORDER_SOL_MIN = 0.002
export const solFeeReason = (balance: number | null) => balance === null ? 'Checking your SOL balance.' : balance < ORDER_SOL_MIN
  ? isDevnet ? 'Get devnet SOL to cover transaction fees.' : 'Add SOL to cover transaction fees.' : ''

const explorerCluster = isDevnet ? '?cluster=devnet' : ''
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}${explorerCluster}`
export const explorerAddr = (addr: string) => `https://explorer.solana.com/address/${addr}${explorerCluster}`

export const usd = (micro: number | bigint) => '$' + (Number(micro) / MICRO).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Size in base units of the traded asset (1 lot = 0.001). */
export const units = (lots: number) => (lots / LOTS_PER_UNIT).toLocaleString('en-US', { maximumFractionDigits: 3 })
