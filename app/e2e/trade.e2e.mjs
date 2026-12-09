// End-to-end on devnet, standard mode: landing → terminal → connect → #standard (the ticket opens in hidden mode by
// default) → onboarding (starter SOL, account, test collateral) → open a small SOL position → close it. The test wallet is a real devnet keypair kept outside the repo; it signs in Node, so
// its secret never enters the page. It is reused across runs, so starter SOL is claimed once. List its address in the
// operator's data/test-wallets.json ({"wallets": ["…"]}) to keep it off seasons and points.
//
// A new test wallet needs starter SOL, which only the deployed site can request (its /api/starter adds the server-side
// token), so the first run should target it:
//   E2E_BASE=https://shroud-arguxs-projects.vercel.app pnpm e2e
// Once funded, a local build works too: pnpm build && pnpm preview --port 5230, then pnpm e2e.
// Also: E2E_WALLET, E2E_CHROMIUM, E2E_HEADED=1, E2E_DEBUG=1 (console).
import { BASE, start } from './harness.mjs'

const SIZE = '0.1'
const { page, step, connectWallet, finish } = await start()

let failed = false
try {
  await step('landing opens the terminal', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: /open terminal/i }).first().click()
    await page.getByRole('button', { name: 'Connect wallet' }).first().waitFor({ timeout: 30_000 })
  })

  await connectWallet()
  await step('wallet connects in standard mode', async () => {
    // #standard switches the ticket to standard mode (stored for later loads), then lands on #trade.
    await page.goto(`${BASE}/?market=SOL#standard`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.location.hash === '#trade', null, { timeout: 30_000 })
    await page.locator('aside.ticket:not(.hidden-ticket)').first().waitFor({ timeout: 30_000 })
    await page.locator('.submit-wrap').getByRole('button', { name: 'Connect wallet' }).waitFor({ state: 'detached', timeout: 30_000 })
  })

  await step('onboarding funds the account', async () => {
    const order = page.locator('.submit-wrap button').last()
    // The ticket shows while balances load; then either Get started replaces it or (a returning, funded test wallet)
    // the order button enables.
    const first = await page.waitForFunction(() => {
      if (document.querySelector('.get-started-ticket')) return 'setup'
      const button = [...document.querySelectorAll('.submit-wrap button')].at(-1)
      return button && !button.disabled ? 'ticket' : null
    }, null, { timeout: 60_000, polling: 250 }).then((handle) => handle.jsonValue())
    if (first === 'setup') {
      const ready = /^(Set up trading|Add test collateral|Retry setup)/
      await page.waitForFunction((source) => [...document.querySelectorAll('button')].some((b) => new RegExp(source).test(b.textContent ?? '') && !b.disabled), ready.source, { timeout: 90_000 })
        .catch(async (error) => {
          const note = await page.locator('.get-started-ticket').innerText().catch(() => '')
          throw new Error(`setup never became available: ${note.replace(/\s+/g, ' ').slice(-200) || error.message}`)
        })
      await page.getByRole('button', { name: ready }).click()
      await order.waitFor({ timeout: 120_000 })
    }
  })

  await step('starts flat', async () => {
    const leftover = page.locator('.position-actions button').filter({ hasText: '100%' }).first()
    if (!await leftover.count()) return
    await page.waitForFunction(() => [...document.querySelectorAll('.position-actions button')].some((b) => b.textContent === '100%' && !b.disabled), null, { timeout: 60_000 })
    await leftover.click()
    const confirm = page.locator('.position-actions button').filter({ hasText: 'Confirm' })
    if (await confirm.count()) await confirm.first().click()
    await page.locator('.position-actions').first().waitFor({ state: 'detached', timeout: 120_000 })
  })

  await step(`opens ${SIZE} SOL long`, async () => {
    // A plain market order: no private stop, so runs do not use Arcium or the keeper.
    const stop = page.locator('#private-stop-toggle')
    if (await stop.getAttribute('aria-checked') === 'true') await stop.click()
    await page.locator('#order-size').fill(SIZE)
    const order = page.locator('.submit-wrap button').last()
    await page.waitForFunction(() => { const b = [...document.querySelectorAll('.submit-wrap button')].at(-1); return b && !b.disabled }, null, { timeout: 60_000 })
    await order.click()
    await page.locator('.position-actions button').filter({ hasText: '100%' }).first().waitFor({ timeout: 120_000 })
  })

  await step('closes the position', async () => {
    const close = page.locator('.position-actions button').filter({ hasText: '100%' }).first()
    await page.waitForFunction(() => [...document.querySelectorAll('.position-actions button')].some((b) => b.textContent === '100%' && !b.disabled), null, { timeout: 60_000 })
    await close.click()
    if (await page.locator('.position-actions button').filter({ hasText: 'Confirm' }).count()) await page.locator('.position-actions button').filter({ hasText: 'Confirm' }).first().click()
    await page.locator('.position-actions').first().waitFor({ state: 'detached', timeout: 120_000 })
  })
} catch {
  failed = true
} finally {
  await finish(failed)
}
