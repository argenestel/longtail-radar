// End-to-end on devnet for hidden mode (Shroud Dark) in the trade terminal: connect → #dark opens the ticket in hidden
// mode → sign the viewing-key message → faucet dUSDC → open a hidden account → deposit → encrypted 0.1 SOL long (MPC)
// → the Hidden tab shows it and its on-chain record shows only ciphertext → close → withdraw everything → claim.
// With one-click on (a session key in the browser), the order and the close need no wallet signature.
// Uses the same devnet test wallet as trade.e2e.mjs (it needs ~0.01 SOL for the account and token account rent).
//   pnpm build && pnpm preview --port 5230, then pnpm e2e:dark   (or E2E_BASE=https://… for the deployed site)
// E2E_SHOTS=<dir> saves screenshots of each stage.
import { join } from 'node:path'
import { BASE, start } from './harness.mjs'

const MPC = 120_000
const { page, step, connectWallet, finish, signatures } = await start()
const ticket = page.locator('.hidden-ticket')
const position = ticket.locator('.hidden-position')
const idle = () => page.waitForFunction(() => !document.querySelector('.hidden-ticket .dark-pending') && !/Confirm in your wallet/.test(document.querySelector('.hidden-footer')?.textContent ?? ''), null, { timeout: MPC })
const money = (text) => Number((text.match(/([\d,]+\.\d+)/)?.[1] ?? '0').replace(/,/g, ''))
const shot = (name) => process.env.E2E_SHOTS ? page.screenshot({ path: join(process.env.E2E_SHOTS, `${name}.png`) }) : undefined
const collateral = () => page.evaluate(() => Number((document.querySelector('.hidden-footer .ticket-number')?.textContent ?? '0').replace(/[^\d.]/g, '')))
const openFunds = async () => {
  await ticket.getByRole('button', { name: 'Deposit / withdraw' }).click()
  return page.getByRole('dialog')
}

let failed = false
try {
  await connectWallet()
  await step('#dark opens the ticket in hidden mode and unlocks', async () => {
    await page.goto(`${BASE}/#dark`, { waitUntil: 'domcontentloaded' })
    await ticket.waitFor({ timeout: 30_000 })
    if (!page.url().endsWith('#trade')) throw new Error(`expected the redirect, at ${page.url()}`)
    await shot('1-locked')
    await page.getByRole('button', { name: 'Sign to unlock' }).first().click({ timeout: 30_000 })
    await page.getByRole('combobox', { name: 'Hidden account' }).waitFor({ timeout: 30_000 })
  })

  await step('has test dUSDC', async () => {
    await page.waitForFunction(() => /Wallet [\d,]+\.\d+ dUSDC/.test(document.querySelector('.dark-wallet')?.textContent ?? ''), null, { timeout: 30_000 })
    if (money(await ticket.locator('.dark-wallet').getByText(/^Wallet/).innerText()) >= 100) return
    await ticket.getByRole('button', { name: 'Get 1,000 test dUSDC' }).click()
    await page.waitForFunction(() => {
      const match = (document.querySelector('.dark-wallet')?.textContent ?? '').match(/Wallet ([\d,]+\.\d+)/)
      return match && Number(match[1].replace(/,/g, '')) >= 100
    }, null, { timeout: 60_000 })
  })

  await step('has an open hidden account', async () => {
    const open = ticket.getByRole('button', { name: 'Open hidden account' })
    if (await open.count()) {
      await open.click()
      await page.locator('#dark-size').waitFor({ timeout: 60_000 })
    }
  })

  await step('starts flat', async () => {
    await idle()
    if (!await position.count()) return
    await position.getByRole('button', { name: 'Close position' }).click()
    await position.waitFor({ state: 'detached', timeout: MPC })
  })

  await step('deposits 100 dUSDC', async () => {
    const before = await collateral()
    const dialog = await openFunds()
    await dialog.locator('#dark-amount').fill('100')
    await dialog.getByRole('button', { name: 'Deposit', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.waitForFunction((floor) => Number((document.querySelector('.hidden-footer .ticket-number')?.textContent ?? '0').replace(/[^\d.]/g, '')) >= floor, before + 99, { timeout: 60_000 })
  })

  await step('turns on one-click hidden orders', async () => {
    const off = ticket.getByRole('button', { name: 'Turn off' })
    if (await off.count()) return
    await ticket.getByRole('switch', { name: 'One-click hidden orders' }).click()
    await ticket.getByText(/One-click on/).waitFor({ timeout: 60_000 })
  })

  let walletSignatures = 0
  await step('opens a hidden 0.1 SOL long (no wallet prompt)', async () => {
    walletSignatures = signatures()
    await page.getByRole('radio', { name: /Long/ }).click()
    await page.locator('#dark-size').fill('0.1')
    await shot('2-ticket')
    await ticket.getByRole('button', { name: /^Buy 0\.1 SOL hidden$/ }).click()
    await position.waitFor({ timeout: MPC })
    if (!/0\.1 SOL long/.test(await position.innerText())) throw new Error('expected a 0.1 SOL long')
    if (signatures() !== walletSignatures) throw new Error('the wallet signed a one-click order')
    await shot('3-position')
  })

  await step('the Hidden tab lists it; the chain shows only ciphertext', async () => {
    await page.getByRole('tab', { name: /^Hidden/ }).click()
    const row = page.locator('.hidden-positions tbody tr').filter({ hasText: 'SOL-PERP' })
    await row.waitFor({ timeout: 30_000 })
    await shot('4-hidden-tab')
    await row.getByRole('button', { name: 'On-chain' }).click()
    const chain = await page.locator('.dark-chain').innerText()
    if (/SOL|Long|0\.1/.test(chain.replace(/dUSDC/g, ''))) throw new Error(`plaintext in the public record: ${chain.slice(0, 200)}`)
    if ((chain.match(/encrypted/g) ?? []).length < 4) throw new Error('expected the encrypted fields')
    await page.keyboard.press('Escape')
  })

  await step('closes it (no wallet prompt)', async () => {
    await idle()
    await position.getByRole('button', { name: 'Close position' }).click()
    await position.waitFor({ state: 'detached', timeout: MPC })
    if (signatures() !== walletSignatures) throw new Error('the wallet signed a one-click close')
  })

  await step('turns off one-click (returns the session SOL)', async () => {
    await idle()
    await ticket.getByRole('button', { name: 'Turn off' }).click()
    await ticket.getByRole('switch', { name: 'One-click hidden orders' }).waitFor({ timeout: 60_000 })
    // The key is forgotten only after its SOL went back to the wallet.
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('shroud.dark-session.')), null, { timeout: 30_000 })
  })

  await step('withdraws everything and claims it', async () => {
    await idle()
    const dialog = await openFunds()
    await dialog.getByRole('button', { name: 'Free max' }).click()
    await dialog.getByRole('button', { name: 'Withdraw', exact: true }).click()
    const claim = dialog.getByRole('button', { name: 'Claim to wallet' })
    await claim.waitFor({ timeout: MPC })
    await claim.click()
    await claim.waitFor({ state: 'detached', timeout: 60_000 })
    await page.keyboard.press('Escape')
  })
} catch {
  failed = true
} finally {
  await finish(failed)
}
