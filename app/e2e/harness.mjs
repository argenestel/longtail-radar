// Shared E2E harness: a real devnet test keypair kept outside the repo, a Wallet Standard wallet injected into the
// page, and a Node-side signer bridge. The secret never enters the page, and the bridge signs only for the app's own
// top-level page, only transactions that call the app's programs, and only the dark venue's fixed viewing-key message.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import { createPrivateKey, sign } from 'node:crypto'

const IDL = (name) => JSON.parse(readFileSync(new URL(`../src/idl/${name}.json`, import.meta.url), 'utf8')).address
/** Programs the app's own transactions use. A transaction must call one of these; the helpers only alongside. */
const APP_PROGRAMS = new Set([IDL('paper_perps'), IDL('ghostline_mxe'), IDL('shroud_dark')])
const SYSTEM_PROGRAM = '11111111111111111111111111111111'
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const HELPER_PROGRAMS = new Set([
  '11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
])
/** The only message the bridge signs: src/dark.ts KEY_MESSAGE. */
const KEY_MESSAGE = 'Shroud Dark viewing key v1\n\nSigning creates the key that decrypts your hidden positions in this browser. It does not approve any transaction or transfer.'

export const BASE = process.env.E2E_BASE ?? 'http://localhost:5230'
const WALLET = process.env.E2E_WALLET ?? join(homedir(), '.config/shroud-e2e/wallet.json')
const CHROMIUM = process.env.E2E_CHROMIUM ?? '/usr/bin/chromium'

export function testWallet() {
  if (!existsSync(WALLET)) {
    mkdirSync(dirname(WALLET), { recursive: true, mode: 0o700 })
    writeFileSync(WALLET, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 })
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET, 'utf8'))))
}

/** A Wallet Standard wallet whose signTransaction and signMessage call back into Node. Runs in the page. */
function walletScript({ address, publicKey }) {
  const account = { address, publicKey: new Uint8Array(publicKey), chains: ['solana:devnet'], features: ['solana:signTransaction', 'solana:signMessage'] }
  const listeners = []
  const wallet = {
    version: '1.0.0', name: 'Shroud E2E', icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=',
    chains: ['solana:devnet'], accounts: [],
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { wallet.accounts = [account]; listeners.forEach((l) => l({ accounts: wallet.accounts })); return { accounts: wallet.accounts } } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { wallet.accounts = []; listeners.forEach((l) => l({ accounts: [] })) } },
      'standard:events': { version: '1.0.0', on: (_event, listener) => { listeners.push(listener); return () => {} } },
      'solana:signTransaction': {
        version: '1.0.0', supportedTransactionVersions: ['legacy', 0],
        signTransaction: async (...inputs) => Promise.all(inputs.map(async ({ transaction }) =>
          ({ signedTransaction: new Uint8Array(await window.__e2eSign(Array.from(transaction))) }))),
      },
      'solana:signMessage': {
        version: '1.0.0',
        signMessage: async (...inputs) => Promise.all(inputs.map(async ({ message }) =>
          ({ signedMessage: message, signature: new Uint8Array(await window.__e2eSignMessage(Array.from(message))) }))),
      },
    },
  }
  const register = ({ register }) => register(wallet)
  window.addEventListener('wallet-standard:app-ready', ({ detail }) => register(detail))
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register })) } catch { /* no registry yet */ }
  localStorage.setItem('walletName', JSON.stringify('Shroud E2E'))
}

/** Launches the browser and returns the page with the signer bridge, plus step bookkeeping. */
export async function start({ viewport = { width: 1440, height: 900 }, video } = {}) {
  const keypair = testWallet()
  // Ed25519 PKCS#8 wrapping of the 32-byte seed, for node:crypto.
  const signingKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(keypair.secretKey.slice(0, 32))]), format: 'der', type: 'pkcs8' })
  const browser = await chromium.launch({ executablePath: CHROMIUM, headless: process.env.E2E_HEADED !== '1' })
  const page = await browser.newPage({ viewport, ...(video ? { recordVideo: { dir: video, size: viewport } } : {}) })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  // Toasts vanish after a few seconds: keep their text for the report.
  const toasts = []
  page.on('console', (message) => { if (message.text().startsWith('[toast] ')) toasts.push(message.text().slice(8, 300)) })
  await page.addInitScript(() => {
    const seen = new WeakSet()
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('.transaction-toast')) {
        if (seen.has(node)) continue
        seen.add(node)
        setTimeout(() => console.log(`[toast] ${node.textContent?.replace(/\s+/g, ' ').trim()}`), 50)
      }
    }).observe(document, { childList: true, subtree: true })
  })
  if (process.env.E2E_DEBUG) page.on('console', (message) => console.log(`[${message.type()}] ${message.text().slice(0, 300)}`))
  const origin = new URL(BASE).origin
  const stats = { signatures: 0 }
  const fromApp = (frame) => {
    if (frame !== page.mainFrame() || new URL(frame.url()).origin !== origin) throw new Error(`refused to sign for ${frame.url()}`)
  }
  await page.exposeBinding('__e2eSign', ({ frame }, bytes) => {
    fromApp(frame)
    const tx = VersionedTransaction.deserialize(Uint8Array.from(bytes))
    if (tx.message.addressTableLookups?.length) throw new Error('refused to sign: address lookup tables')
    const keys = tx.message.staticAccountKeys.map((key) => key.toBase58())
    const programs = tx.message.compiledInstructions.map((ix) => keys[ix.programIdIndex])
    const unknown = programs.filter((id) => !APP_PROGRAMS.has(id) && !HELPER_PROGRAMS.has(id))
    if (unknown.length || !programs.some((id) => APP_PROGRAMS.has(id))) throw new Error(`refused to sign: programs ${programs.join(', ')}`)
    // Helpers only as the app uses them: no top-level SOL transfers and no direct token instructions.
    for (const ix of tx.message.compiledInstructions) {
      const program = keys[ix.programIdIndex]
      if (program === SYSTEM_PROGRAM && ix.data.length >= 4 && Buffer.from(ix.data).readUInt32LE(0) === 2) throw new Error('refused to sign: SOL transfer')
      if (program === TOKEN_PROGRAM) throw new Error('refused to sign: direct token instruction')
    }
    tx.sign([keypair])
    stats.signatures++
    return Array.from(tx.serialize())
  })
  await page.exposeBinding('__e2eSignMessage', ({ frame }, bytes) => {
    fromApp(frame)
    if (new TextDecoder().decode(Uint8Array.from(bytes)) !== KEY_MESSAGE) throw new Error('refused to sign an unknown message')
    stats.signatures++
    return Array.from(sign(null, Uint8Array.from(bytes), signingKey))
  })
  const connectWallet = () => page.addInitScript(walletScript, { address: keypair.publicKey.toBase58(), publicKey: Array.from(keypair.publicKey.toBytes()) })

  const steps = []
  const step = async (name, run) => {
    const started = Date.now()
    try {
      await run()
      steps.push(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
    } catch (error) {
      steps.push(`FAIL ${name}: ${error.message.split('\n')[0]}`)
      throw error
    }
  }
  const finish = async (failed) => {
    if (failed) await page.screenshot({ path: join(process.env.TMPDIR ?? '/tmp', 'shroud-e2e-failure.png') }).catch(() => undefined)
    await browser.close()
    console.log(`Test wallet ${keypair.publicKey.toBase58()} · ${stats.signatures} signatures`)
    for (const line of steps) console.log(line)
    if (errors.length) console.log(`Page errors:\n  ${errors.join('\n  ')}`)
    if (toasts.length) console.log(`Toasts:\n  ${toasts.join('\n  ')}`)
    process.exitCode = failed || errors.length ? 1 : 0
  }
  return { page, keypair, step, connectWallet, finish, signatures: () => stats.signatures }
}
