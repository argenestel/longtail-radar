import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { PublicKey } from '@solana/web3.js'
import anchor from '@anchor-lang/core'
const { BN } = anchor
import {
  ARCIUM_PROGRAM_ID, CHECK_STOP_BOUND_OFFSET, DARK_COMP_DEF, clusterAccAddress, compDefAccAddress, computationAccAddress,
  executingPoolAccAddress, mempoolAccAddress, mxeAccAddress,
} from '../src/arcium.ts'

const client = createRequire(import.meta.url)('@arcium-hq/client')

test('local Arcium address derivations match the client', () => {
  const mxe = new PublicKey('27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej')
  const offset = new BN('18446744073709551615')
  const clientOffset = new DataView(Uint8Array.from(client.getCompDefAccOffset('check_stop_bound')).buffer).getUint32(0, true)
  assert.equal(CHECK_STOP_BOUND_OFFSET, clientOffset)
  for (const [name, value] of Object.entries(DARK_COMP_DEF)) {
    assert.equal(value, new DataView(Uint8Array.from(client.getCompDefAccOffset(name)).buffer).getUint32(0, true), name)
  }
  assert.equal(ARCIUM_PROGRAM_ID.toBase58(), client.getArciumProgramId().toBase58())
  for (const cluster of [0, 456, 0xffff_ffff]) {
    assert.ok(mempoolAccAddress(cluster).equals(client.getMempoolAccAddress(cluster)))
    assert.ok(executingPoolAccAddress(cluster).equals(client.getExecutingPoolAccAddress(cluster)))
    assert.ok(clusterAccAddress(cluster).equals(client.getClusterAccAddress(cluster)))
    assert.ok(computationAccAddress(cluster, offset).equals(client.getComputationAccAddress(cluster, offset)))
    assert.ok(computationAccAddress(cluster, new BN(7)).equals(client.getComputationAccAddress(cluster, new BN(7))))
  }
  assert.ok(mxeAccAddress(mxe).equals(client.getMXEAccAddress(mxe)))
  assert.ok(compDefAccAddress(mxe, CHECK_STOP_BOUND_OFFSET).equals(client.getCompDefAccAddress(mxe, clientOffset)))
})
