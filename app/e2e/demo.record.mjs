// Records the product demo video on devnet: title cards and captions over the real app, driven by the same test
// wallet and signer bridge as the e2e suites. Sends real devnet transactions (deposit, one-click, a hidden trade).
//   npm run build && npx vite preview --port 5230, then
//   DEMO_OUT=/path/to/dir node e2e/demo.record.mjs     → DEMO_OUT/<id>.webm (convert with ffmpeg)
import { BASE, start } from './harness.mjs'

const OUT = process.env.DEMO_OUT ?? '/tmp/shroud-demo'
const MPC = 120_000
const { page, connectWallet, finish } = await start({ viewport: { width: 1600, height: 900 }, video: OUT })
const wait = (ms) => page.waitForTimeout(ms)

// Captions, title cards and a visible cursor, drawn over the app.
await page.addInitScript(() => {
  // Dark from start to finish: no bright frames between scenes.
  localStorage.setItem('shroud:theme', 'dark')
  const css = `
    #demo-cap { position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); z-index: 2147483646; max-width: 1140px;
      padding: 15px 26px; border-radius: 16px; background: rgba(18,20,26,.84); backdrop-filter: blur(16px) saturate(1.3);
      border: 1px solid rgba(255,255,255,.12); color: #F4F3EF; font: 550 25px/1.38 'Instrument Sans Variable', system-ui, sans-serif;
      letter-spacing: -.01em; text-align: center; box-shadow: 0 14px 44px rgba(0,0,0,.32); pointer-events: none; }
    #demo-cap b { color: #A9C3FF; font-weight: 650; }
    #demo-card { position: fixed; inset: 0; z-index: 2147483647; display: flex; flex-direction: column; align-items: center;
      justify-content: center; gap: 26px; color: #fff; font-family: 'Instrument Sans Variable', system-ui, sans-serif; text-align: center;
      padding: 0 160px; background: #0e0f11 center / cover no-repeat; }
    #demo-card::before { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse 75% 65% at 50% 48%, rgba(10,16,26,.66), rgba(10,16,26,.3)); }
    #demo-card > * { position: relative; }
    #demo-card h1 { font-size: 74px; line-height: 1.05; margin: 0; letter-spacing: -.035em; font-weight: 550; text-shadow: 0 4px 30px rgba(0,0,0,.45); }
    #demo-card p { font-size: 33px; line-height: 1.4; margin: 0; color: rgba(255,255,255,.9); max-width: 1180px; text-shadow: 0 2px 18px rgba(0,0,0,.5); }
    #demo-card .k { display: inline-block; padding: 8px 18px; border-radius: 999px; background: rgba(14,15,17,.55); color: #ecebe7; border: 1px solid rgba(255,255,255,.22); backdrop-filter: blur(10px);
      font-size: 20px; letter-spacing: .02em; font-weight: 600; }
    #demo-card b { color: #BFD3FF; }
    #demo-cursor { position: fixed; z-index: 2147483645; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
      background: rgba(44,95,168,.25); border: 2px solid #2C5FA8; box-shadow: 0 0 0 2px rgba(255,255,255,.7); pointer-events: none; transition: transform .12s; }
    #demo-cursor.down { transform: scale(.7); }`
  const mount = () => {
    if (document.getElementById('demo-style')) return
    const style = Object.assign(document.createElement('style'), { id: 'demo-style', textContent: css })
    document.head.append(style)
    const cursor = Object.assign(document.createElement('div'), { id: 'demo-cursor' })
    document.body.append(cursor)
    addEventListener('mousemove', (e) => { cursor.style.left = `${e.clientX}px`; cursor.style.top = `${e.clientY}px` }, true)
    addEventListener('mousedown', () => cursor.classList.add('down'), true)
    addEventListener('mouseup', () => cursor.classList.remove('down'), true)
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', mount); else mount()
  window.__cap = (html) => {
    mount()
    let el = document.getElementById('demo-cap')
    if (!html) { el?.remove(); return }
    if (!el) { el = Object.assign(document.createElement('div'), { id: 'demo-cap' }); document.body.append(el) }
    el.innerHTML = html
  }
  window.__card = (html, art) => {
    mount()
    let el = document.getElementById('demo-card')
    if (!html) { el?.remove(); return }
    if (!el) { el = Object.assign(document.createElement('div'), { id: 'demo-card' }); document.body.append(el) }
    el.innerHTML = html
    el.style.backgroundImage = art ? `url(/airy/${art}.webp)` : ''
  }
})
const cap = (html, ms = 0) => page.evaluate((h) => window.__cap(h), html).then(() => ms && wait(ms))
const card = (html, ms = 0, art = '') => page.evaluate(([h, a]) => window.__card(h, a), [html, art]).then(() => ms && wait(ms))
// Seconds since recording began, per step, so the short cut can be lined up with the narration.
const t0 = Date.now()
const marks = []
const mark = (name) => { marks.push({ name, t: +((Date.now() - t0) / 1000).toFixed(2) }); console.log('mark', name, marks.at(-1).t) }
const ticket = page.locator('.hidden-ticket')
const position = ticket.locator('.hidden-position')
const idle = () => page.waitForFunction(() => !document.querySelector('.hidden-ticket .dark-pending') && !/Confirm in your wallet/.test(document.querySelector('.hidden-footer')?.textContent ?? ''), null, { timeout: MPC })
const collateral = () => page.evaluate(() => Number((document.querySelector('.hidden-footer .ticket-number')?.textContent ?? '0').replace(/[^\d.]/g, '')))
const glide = async (locator) => {
  const box = await locator.boundingBox()
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 })
}
const press = async (locator) => { await glide(locator); await wait(250); await locator.click() }

let failed = false
try {
  await connectWallet()
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
  await wait(1500)
  mark('title')
  await card(`<div class="k">Shroud</div><h1>Trade perps on Solana<br>without showing your hand.</h1>`, 4500, 'night/hero-wide')
  mark('problem')
  await card(`<div class="k">The problem</div><h1>On-chain, everyone can see your trade.</h1>
    <p>Your size. Your direction. Your stop-loss. <b>The exact price that liquidates you.</b></p>`, 6000, 'exposed-night')
  mark('hunted')
  await card(`<div class="k">Why it hurts</div><h1>So traders get hunted.</h1>
    <p>Others push the price to your liquidation, trigger your stop-loss on purpose, or copy your trade.</p>`, 6000, 'trader-night')
  mark('fix')
  await card(`<div class="k">The fix</div><h1>Shroud keeps your position secret.</h1>
    <p>Encrypted on your device. Checked by <b>Arcium</b> computers that never decrypt it. Only your wallet can read it.</p>`, 6500, 'shrouded-night')
  await card('')
  // A short tour of the landing page: the hero, the markets, then what the chain can see.
  mark('landing')
  await wait(2500)
  mark('markets')
  await page.evaluate(() => document.getElementById('markets')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  await wait(2800)
  mark('exposure')
  await page.evaluate(() => document.getElementById('transparency')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  await wait(4500)
  mark('devnet')
  await cap('Live on <b>Solana devnet</b>. Let’s trade.', 3500)

  mark('terminal')
  // Into the terminal, hidden mode (the default).
  await page.goto(`${BASE}/?market=SOL#hidden`, { waitUntil: 'domcontentloaded' })
  await ticket.waitFor({ timeout: 30_000 })
  await cap('<b>Hidden</b> is the default mode. Sign once to unlock your private view. It’s a signature, not a transaction.', 1500)
  await press(page.getByRole('button', { name: 'Sign to unlock' }).first())
  await page.getByRole('combobox', { name: 'Hidden account' }).waitFor({ timeout: 30_000 })
  await wait(2500)
  await idle()
  // Start flat (a previous run may have left a position open).
  if (await position.count()) {
    await cap('Closing an old position first…')
    await position.getByRole('button', { name: 'Close position' }).click()
    await position.waitFor({ state: 'detached', timeout: MPC })
  }

  // Top up test dUSDC off-camera when earlier runs left the wallet short of the deposit.
  const walletUsd = async () => Number(((await ticket.getByText(/^Wallet [\d,.]+ dUSDC$/).first().textContent().catch(() => '')) ?? '').replace(/[^\d.]/g, '')) || 0
  if (await walletUsd() < 400) {
    await ticket.getByRole('button', { name: 'Get 1,000 test dUSDC' }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('*')].some((el) => el.children.length === 0 && /^Wallet ([\d,]+(\.\d+)?) dUSDC$/.test(el.textContent ?? '') && Number(el.textContent.replace(/[^\d.]/g, '')) >= 400), null, { timeout: 60_000 })
    await wait(800)
  }
  mark('deposit')
  await cap('Add test dollars to your hidden account. Deposits are public, like sending money to an exchange.', 1200)
  const before = await collateral()
  await press(ticket.getByRole('button', { name: 'Deposit / withdraw' }))
  const dialog = page.getByRole('dialog')
  await dialog.locator('#dark-amount').fill('400')
  await wait(800)
  await press(dialog.getByRole('button', { name: 'Deposit', exact: true }))
  await page.keyboard.press('Escape')
  await page.waitForFunction((floor) => Number((document.querySelector('.hidden-footer .ticket-number')?.textContent ?? '0').replace(/[^\d.]/g, '')) >= floor, before + 399, { timeout: 60_000 })
  await wait(1500)

  await idle()
  if (!await ticket.getByRole('button', { name: 'Turn off' }).count()) {
  mark('oneclick')
    await cap('Turn on <b>one-click</b>: approve once, then trade with no wallet pop-ups. That key can never withdraw your money.', 1500)
    await press(ticket.getByRole('switch', { name: 'One-click hidden orders' }))
    await ticket.getByText(/One-click on/).waitFor({ timeout: 60_000 })
    await wait(1500)
  }

  mark('order')
  await cap('Pick a side and a size: <b>long 2 SOL</b>.', 800)
  await press(page.getByRole('radio', { name: /Long/ }))
  await glide(page.locator('#dark-size'))
  await page.locator('#dark-size').pressSequentially('2', { delay: 120 })
  await wait(1500)
  mark('triggers')
  await cap('Add a <b>take-profit and a stop-loss</b>. Both are encrypted too: nobody can see or hunt them.', 800)
  const toggle = page.locator('#dark-triggers-toggle')
  if (await toggle.getAttribute('aria-checked') !== 'true') await press(toggle)
  await wait(600)
  await press(page.getByRole('group', { name: /Take-profit: distance/ }).getByRole('button', { name: '+5%' }))
  await press(page.getByRole('group', { name: /Stop-loss: distance/ }).getByRole('button', { name: '−2%' }))
  await wait(2000)

  mark('submit')
  await cap('Your browser encrypts the order. <b>Arcium</b> fills it at the market price <b>without ever decrypting it</b>. About 6 seconds.')
  await press(ticket.getByRole('button', { name: /^Buy 2 SOL hidden$/ }))
  await position.waitFor({ timeout: MPC })
  await wait(1200)
  mark('filled')
  await cap('Done. <b>Only you</b> can see this: size, entry, liquidation price, profit, take-profit and stop-loss.', 6000)

  await page.getByRole('tab', { name: /^Hidden/ }).click()
  const row = page.locator('.hidden-positions tbody tr').filter({ hasText: 'SOL-PERP' })
  await row.waitFor({ timeout: 30_000 })
  mark('question')
  await cap('Now the question that matters: <b>what does everyone else see?</b>', 2500)
  await press(row.getByRole('button', { name: 'On-chain' }))
  await page.locator('.dark-chain').waitFor()
  mark('onchain')
  await cap('This. Your account on the blockchain is <b>scrambled data</b>. No market, no side, no size, no price.', 7000)
  await page.keyboard.press('Escape')
  await wait(800)

  mark('tape')
  await cap('On the public trades list, your order is just <b>“Hidden”</b>. It never sits on the order book to be hunted.', 6000)

  mark('standard')
  await cap('Prefer a normal position? <b>Standard</b> mode trades on the order book, but your <b>take-profit and stop-loss stay secret</b> until they fire.', 1200)
  await press(page.locator('.mode-switch').getByRole('radio', { name: /Standard/ }))
  await wait(5500)
  await press(page.locator('.mode-switch').getByRole('radio', { name: /Hidden/ }))
  await idle()
  await wait(800)

  mark('close')
  await cap('Close in one click. Still private.', 800)
  await press(position.getByRole('button', { name: 'Close position' }))
  await position.waitFor({ state: 'detached', timeout: MPC })
  mark('closed')
  await wait(1500)

  mark('analytics')
  await page.goto(`${BASE}/#analytics`, { waitUntil: 'domcontentloaded' })
  await wait(2500)
  await cap('Everything is live on devnet: <b>8 markets</b>, hidden trading, private stops and open analytics.', 6000)
  await cap('')
  mark('outro')
  await card(`<div class="k">Shroud</div><h1>Trade on-chain.<br>Keep your position to yourself.</h1>
    <p>Try it now: <b>shroud.quest</b><br>Code: <b>github.com/argenestel/ghostline</b></p>`, 7000, 'night/final-wide')
  mark('end')
  // After the outro (cut from the video): turn one-click off so the key's unspent SOL returns to the test wallet.
  await page.goto(`${BASE}/?market=SOL#hidden`, { waitUntil: 'domcontentloaded' })
  const off = ticket.getByRole('button', { name: 'Turn off' })
  if (await off.waitFor({ timeout: 30_000 }).then(() => true, () => false)) {
    await off.click()
    await ticket.getByRole('switch', { name: 'One-click hidden orders' }).waitFor({ timeout: 60_000 }).catch(() => {})
    await wait(3000)
  }
} catch (error) {
  console.error(error)
  failed = true
} finally {
  const video = page.video()
  await finish(failed)
  if (video) console.log('video', await video.path())
  const { writeFileSync } = await import('node:fs')
  writeFileSync(`${OUT}/marks.json`, JSON.stringify(marks, null, 1))
}
