import { Connection, Keypair, PublicKey, VersionedTransaction, type Transaction } from '@solana/web3.js'
import { AnchorProvider } from '@anchor-lang/core'
import type { AnchorWallet } from '@solana/wallet-adapter-react'
import { RPC_URL } from './config'
import { CONNECTION_CONFIG } from './rpc'

// Preserve the browser's existing keeper key and its devnet SOL balance.
const KEEPER_KEY = 'ghostline.burner.v1'

export function loadKeeperKey(): Keypair {
  try {
    const raw = localStorage.getItem(KEEPER_KEY)
    if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)))
  } catch { /* fall through and create a new one */ }
  const kp = Keypair.generate()
  try { localStorage.setItem(KEEPER_KEY, JSON.stringify(Array.from(kp.secretKey))) } catch { /* storage unavailable */ }
  return kp
}

function keeperWallet(kp: Keypair) {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([kp])
    else tx.partialSign(kp)
    return tx
  }
  return {
    publicKey: kp.publicKey,
    payer: kp,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) => sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]) => txs.map(sign),
  }
}

export const connection = new Connection(RPC_URL, CONNECTION_CONFIG)

const OPTS = { commitment: 'confirmed', preflightCommitment: 'confirmed', skipPreflight: false } as const
const rejectSigning = async (): Promise<never> => { throw new Error('Connect a wallet to sign transactions.') }
export const readonlyProvider = new AnchorProvider(connection, {
  publicKey: PublicKey.default,
  signTransaction: rejectSigning,
  signAllTransactions: rejectSigning,
}, OPTS)

export function makeKeeperProvider(kp: Keypair) {
  return new AnchorProvider(connection, keeperWallet(kp), OPTS)
}
/** Provider for a connected browser wallet (Phantom, Solflare, Backpack, Jupiter…). */
export function makeWalletProvider(w: AnchorWallet) {
  return new AnchorProvider(connection, w, OPTS)
}
