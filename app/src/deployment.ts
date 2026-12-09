// Network settings shared by the terminal and the read-only market feed. No Solana client here.
export const isDevnet = (import.meta.env.VITE_CLUSTER || 'devnet') === 'devnet'
const validCluster = isDevnet || import.meta.env.VITE_CLUSTER === 'mainnet'
export const API_BASE: string = (import.meta.env.VITE_API_BASE || (isDevnet ? '/api' : '')).replace(/\/+$/, '')
export const ARCIUM_CLUSTER_OFFSET = Number(import.meta.env.VITE_ARCIUM_CLUSTER_OFFSET || (isDevnet ? '456' : 'NaN'))
export const venueAddress: string = import.meta.env.VITE_VENUE_PROGRAM_ID || (isDevnet ? '3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj' : '')
export const shroudAddress: string = import.meta.env.VITE_GHOSTLINE_PROGRAM_ID || (isDevnet ? '27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej' : '')
/** Shroud Dark (fully hidden positions). Devnet only for now. */
export const darkAddress: string = import.meta.env.VITE_DARK_PROGRAM_ID || (isDevnet ? 'G8rNPJTYXfRUmwxJAPnJ39yhfpsaaA6TmLDDHPF6Ez19' : '')
// Missing mainnet addresses allow a build, but never start polling or enable trading.
export const deploymentConfigured = validCluster && (isDevnet || (!!venueAddress && !!shroudAddress && !!API_BASE)) &&
  Number.isInteger(ARCIUM_CLUSTER_OFFSET) && ARCIUM_CLUSTER_OFFSET >= 0 && ARCIUM_CLUSTER_OFFSET <= 0xffff_ffff
