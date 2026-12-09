// Run from anywhere: node brand/render-icons.mjs
// Set PLAYWRIGHT_CORE to a module path if Playwright isn't installed in the repo.
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const repoRequire = createRequire(new URL('../app/package.json', import.meta.url))
const scratch = '/tmp/claude-1000/s/902365107397/scratchpad/pw/node_modules/playwright-core'
const { chromium } = repoRequire(process.env.PLAYWRIGHT_CORE || (() => {
  try { return repoRequire.resolve('playwright-core') } catch { return scratch }
})())
const output = new URL('../app/public/', import.meta.url)
const favicon = await readFile(new URL('favicon.svg', output), 'utf8')
const [, mark] = favicon.match(/<g id="shroud-mark"[^>]*>([\s\S]*?)<\/g>/)
const brand = await readFile(new URL('../app/src/brand.css', import.meta.url), 'utf8')
const token = (name) => brand.match(new RegExp(`--shroud-${name}:\\s*([^;]+);`))[1]
const ground = token('ground')
const panel = token('panel')
const ink = token('text')
const cyan = token('private')
const rule = token('rule')
const fontPath = repoRequire.resolve('@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2')
const font = (await readFile(fontPath)).toString('base64')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox'] })

try {
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  async function render(name, width, height, markup, styles = '') {
    await page.setViewportSize({ width, height })
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
      html,body{margin:0;width:100%;height:100%}body>svg{display:block;width:100%;height:100%}${styles}
      </style>${markup}`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: fileURLToPath(new URL(name, output)), omitBackground: true })
  }
  await render('favicon-32.png', 32, 32, favicon)
  await render('apple-touch-icon.png', 180, 180, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
    <rect width="180" height="180" fill="${panel}"/><g transform="translate(33 33) scale(4.75)" fill="${cyan}">${mark}</g>
    </svg>`)
  await render('og-image.png', 1200, 630, `<main>
    <svg class="backdrop" viewBox="0 0 1200 630" fill="none" aria-hidden="true">
      <rect x="32" y="32" width="1136" height="566" rx="4" stroke="${rule}"/>
      <path d="M652 32v566" stroke="${rule}"/>
      <g transform="translate(713 118) scale(16.5)" fill="${cyan}">${mark}</g>
    </svg>
    <div class="content"><div class="wordmark">Shroud</div><p>Private stop-losses<br>for perpetuals on Solana</p></div>
    </main>`, `@font-face{font-family:Instrument;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:400 700}
    body{background:${ground};color:${ink};font-family:Instrument,system-ui,sans-serif}
    .backdrop{position:absolute;inset:0;width:100%;height:100%}.content{position:absolute;inset:0 0 0 91px;display:flex;flex-direction:column;justify-content:center}
    .wordmark{font-size:113px;font-weight:600;line-height:1;letter-spacing:-.025em}p{font-size:33px;color:#b7b3aa;margin:24px 0 0}`)
} finally {
  await browser.close()
}
