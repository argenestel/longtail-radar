import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const app = resolve(here, '../../../app')
const out = join(app, 'public/concepts/c5')
const scratch = process.env.FRAMES || join(tmpdir(), 'shroud-c5-frames')
const args = new Set(process.argv.slice(2))
const fps = 24, count = fps * 12
const modes = ['landscape', 'portrait'].filter((mode) => !args.has('--portrait') && !args.has('--landscape') || args.has(`--${mode}`))
const samples = [0, 1.76, 2.66, 4.1, 6.96, 7.48, 8.34, 11.96, 12]
const pad = (n) => String(n).padStart(4, '0')
const exists = (file) => stat(file).then(() => true, () => false)
const ffmpeg = (...options) => new Promise((ok, fail) => {
  const child = spawn(process.env.FFMPEG || '/usr/bin/ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-filter_threads', '2', ...options], { stdio: 'inherit' })
  child.on('error', fail)
  child.on('exit', (code) => code === 0 ? ok() : fail(new Error(`ffmpeg exited ${code}`)))
})

if (!args.has('--encode-only')) {
  const require = createRequire(join(app, 'package.json'))
  const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const lib = url.pathname.startsWith('/three/')
    const root = lib ? join(app, 'node_modules/three') : here
    const file = resolve(root, '.' + (lib ? url.pathname.slice(6) : url.pathname))
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return }
    try {
      const data = await readFile(file)
      res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html' : 'text/javascript' }).end(data)
    } catch { res.writeHead(404).end() }
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const preview = args.has('--preview')
  const tasks = []
  try {
    for (const mode of modes) {
      const dir = join(scratch, mode)
      await mkdir(dir, { recursive: true })
      tasks.push(...(preview ? samples : Array.from({length: count+1}, (_, i) => i/fps)).map((time, index) => ({
        mode, time,
        file: join(dir, preview ? `preview-${time.toFixed(2)}.png` : `frame-${pad(index)}.png`),
      })))
    }
    let done = 0
    const workers = Math.min(tasks.length, Number(process.env.WORKERS || 2))
    await Promise.all(Array.from({length: workers}, async () => {
      const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] })
      try {
        const page = await browser.newPage({ viewport: {width: 480, height: 360} })
        let fault, currentMode
        page.on('pageerror', error => { fault = error })
        page.on('console', message => { if (message.type() === 'error' && message.text().includes('THREE.')) fault = new Error(message.text()) })
        for (let job; (job = tasks.shift());) {
          if (!preview && !args.has('--overwrite') && await exists(job.file)) continue
          if (currentMode !== job.mode) {
            const query = new URLSearchParams({scale: process.env.RENDER_SCALE || (preview ? '.5' : '1')})
            if (job.mode === 'portrait') query.set('portrait', '1')
            await page.goto(`http://127.0.0.1:${server.address().port}/scene.html?${query}`)
            if (fault) throw fault
            await page.waitForFunction(() => typeof window.draw === 'function')
            currentMode = job.mode
          }
          const image = await page.evaluate((time) => {
            window.draw(time)
            return document.querySelector('canvas').toDataURL().split(',')[1]
          }, job.time)
          if (fault) throw fault
          await writeFile(job.file, Buffer.from(image, 'base64'))
          if (++done % 24 === 0 || preview) console.log(`Rendered ${done}: ${job.mode} ${job.time.toFixed(2)}s`)
        }
      } finally { await browser.close() }
    }))
  } finally { server.close() }
}

if (!args.has('--preview')) {
  await mkdir(out, {recursive: true})
  const outputColor = ['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709']
  for (const mode of modes) {
    const mobile = mode === 'portrait'
    const dir = join(scratch, mode)
    const size = mobile ? '720:1280' : '1920:1080'
    const input = ['-threads','3','-framerate',`${fps}`,'-i',join(dir,'frame-%04d.png'),'-frames:v',`${count}`,'-an','-vf',`scale=${size}:flags=lanczos:out_color_matrix=bt709`,'-pix_fmt','yuv420p','-g','48',...outputColor]
    const mp4 = join(out, mobile ? 'film-mobile.mp4' : 'film.mp4')
    const webm = join(out,'film.webm')
    await ffmpeg(...input,'-c:v','libx264','-threads','5','-preset','slow','-crf',mobile ? '19' : '18','-maxrate',mobile ? '1200k' : '3350k','-bufsize',mobile ? '850k' : '1700k','-movflags','+faststart',mp4)
    if (!mobile) await ffmpeg(...input,'-c:v','libvpx-vp9','-threads','6','-row-mt','1','-deadline','good','-cpu-used','3','-crf','22','-b:v','3000k','-maxrate','3000k','-bufsize','1400k',webm)
    await ffmpeg('-i',join(dir,'frame-0000.png'),'-vf',`scale=${size}:flags=lanczos`,'-frames:v','1',...(mobile ? ['-q:v','3'] : ['-c:v','libwebp','-quality','89']),join(out,mobile?'poster-mobile.jpg':'poster.webp'))
    for (const [file,limit] of mobile ? [[mp4,2e6]] : [[mp4,6e6],[webm,5e6]]) {
      const bytes=(await stat(file)).size
      if (bytes>limit) throw new Error(`${file}: ${bytes} bytes exceeds ${limit}`)
      console.log(`${file}: ${bytes} bytes`)
    }
    const first=await readFile(join(dir,'frame-0000.png'))
    const cycle=await readFile(join(dir,`frame-${pad(count)}.png`))
    if (!first.equals(cycle)) throw new Error(`${mode} first and cycle-end frame differ`)
    console.log(`${mode}: first and cycle-end frames are byte-identical`)
  }
  if (await exists(join(scratch,'landscape',`frame-${pad(count)}.png`)) && await exists(join(scratch,'portrait',`frame-${pad(count)}.png`))) {
    const moments=[0,2.39,3.13,7.28,8.35]
    const contact=[]
    for (const mode of ['landscape','portrait']) {
      for (const time of moments) contact.push('-i',join(scratch,mode,`frame-${pad(Math.round(time*fps))}.png`))
    }
    const tiles=moments.map((_,i)=>`[${i}:v]scale=320:180,setsar=1[l${i}];[${i+5}:v]scale=160:284,setsar=1,pad=320:284:80:0:0x0e0e0d[p${i}]`).join(';')
    const row=(tag) => moments.map((_,i) => `[${tag}${i}]`).join('')+`hstack=inputs=5,pad=iw:ih+8:0:4:0x0e0e0d[${tag}row]`
    await ffmpeg(...contact,'-filter_complex_threads','2','-filter_complex',`${tiles};${row('l')};${row('p')};[lrow][prow]vstack`,'-frames:v','1','-q:v','2',join(here,'contact-sheet.jpg'))
  }
}
