import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '../../app');
const out = join(app, 'public/hero');
const require = createRequire(import.meta.url);
const win = [1920, 1080];
const portrait = [720, 1280];
const fps = 30, frames = 12 * fps;
const beats = [0, 51, 93, 110, 122, 150, 198, 237, 259, 270, 302, 359];
const preview = process.argv.includes('--preview');

function playwright() {
  const paths = [
    join(app, 'node_modules'),
    '/tmp/claude-1000/s/902365107397/scratchpad/pw/node_modules',
  ];
  for (const dir of paths) {
    let entry;
    try { entry = require.resolve(join(dir, 'playwright-core')); }
    catch (error) { if (error.code === 'MODULE_NOT_FOUND') continue; throw error; }
    return require(entry);
  }
  throw new Error('playwright-core is missing. Install it in app/node_modules and retry.');
}

function pipe(exe, args, capture = false) {
  const child = spawn(exe, args, {stdio: ['pipe', capture ? 'pipe' : 'inherit', 'inherit']});
  const chunks = [];
  if (capture) child.stdout.on('data', chunk => chunks.push(chunk));
  let inputError;
  child.stdin.on('error', err => { inputError = err; });
  const done = new Promise((fulfill, reject) => {
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0 && !inputError) fulfill(Buffer.concat(chunks));
      else reject(inputError ?? new Error(`${exe} exited with code ${code}: ${args.join(' ')}`));
    });
  });
  // Surface failures at write/end without leaving a rejected child promise unattended.
  done.catch(() => {});
  return {
    write(data) { return new Promise((fulfill, reject) => child.stdin.write(data, err => err ? reject(err) : fulfill())); },
    end() { child.stdin.end(); return done; },
    stop() { if (child.exitCode === null) child.kill(); },
  };
}
const ffmpeg = (args, capture) => pipe('/usr/bin/ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], capture);
const pngIn = rate => ['-f', 'image2pipe', '-framerate', String(rate), '-c:v', 'png', '-threads', '2', '-i', 'pipe:0'];
const tile = 'tile=4x3:padding=4:margin=4:color=0x211E1A';
const video = ['-map', '0:v:0', '-an', '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p',
  '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-g', '120'];
const h264 = (crf, name) => [...video, '-c:v', 'libx264', '-preset', 'slow', '-tune', 'film',
  '-profile:v', 'high', '-crf', String(crf), '-threads', '6', '-movflags', '+faststart', name];
const vp9 = name => [...video, '-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '4', '-crf', '22', '-b:v', '0',
  '-threads', '6', '-tile-columns', '2', '-row-mt', '1', name];

async function pixels(page, frame, mime = 'image/png', quality, small) {
  const url = await page.evaluate(({time, mime, quality, small}) => {
    window.drawFrame(time);
    const canvas = document.getElementById('hero');
    if (!small) return canvas.toDataURL(mime, quality);
    const thumb = document.createElement('canvas');
    [thumb.width, thumb.height] = small;
    const ctx = thumb.getContext('2d', {alpha:false});
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, ...small);
    return thumb.toDataURL(mime, quality);
  }, {time: frame / fps, mime, quality, small});
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

async function render(page, mobile, staging) {
  await page.evaluate(m => window.setComposition(m), mobile);
  const label = `shroud-hero${mobile ? '-mobile' : ''}`;
  const target = ext => join(staging, `${label}.${ext}`);
  const thumb = mobile ? [216, 384] : [480, 270];
  const sheetPath = join(staging, mobile ? 'contact-sheet-mobile.jpg' : 'contact-sheet.jpg');
  const sheet = preview ? ffmpeg([...pngIn(1), '-vf', tile, '-frames:v', '1', '-q:v', '2', sheetPath]) : null;
  let encode;
  try {
    const first = await pixels(page, 0);
    const wrapped = await pixels(page, frames);
    if (!first.equals(wrapped)) throw new Error(`${label}: drawFrame(0) and drawFrame(12) differ`);
    if (!preview) {
      await writeFile(join(staging, `${label}-poster.jpg`), await pixels(page, 0, 'image/jpeg', .83));
      if (!mobile) await writeFile(join(staging, `${label}-poster.webp`), await pixels(page, 0, 'image/webp', .82));
      encode = ffmpeg(['-filter_threads', '2', ...pngIn(fps),
        ...h264(mobile ? 22 : 20, target('mp4')), ...(mobile ? [] : vp9(target('webm')))]);
    }
    for (const frame of preview ? beats : Array.from({length: frames}, (_, i) => i)) {
      if (encode) await encode.write(frame === 0 ? first : await pixels(page, frame));
      if (sheet) await sheet.write(await pixels(page, frame, 'image/png', undefined, thumb));
      if (!preview && (frame + 1) % 60 === 0) console.log(`${label}: ${frame+1}/${frames} frames`);
    }
    await Promise.all([sheet?.end(), encode?.end()]);
  } finally {
    sheet?.stop(); encode?.stop();
  }
}

async function probe(path) {
  const run = pipe('/usr/bin/ffprobe', ['-v', 'error', '-count_frames', '-show_format', '-show_streams', '-of', 'json', path], true);
  return JSON.parse(await run.end());
}
const assets = [
  ['shroud-hero.webm', 'vp9', win, 4e6],
  ['shroud-hero.mp4', 'h264', win, 5e6],
  ['shroud-hero-mobile.mp4', 'h264', portrait, 1.8e6],
  ['shroud-hero-poster.jpg', 'mjpeg', win],
  ['shroud-hero-poster.webp', 'webp', win],
  ['shroud-hero-mobile-poster.jpg', 'mjpeg', portrait],
];
async function verify(staging) {
  for (const [name, codec, [w,h], limit] of assets) {
    const path = join(staging,name), size = (await stat(path)).size;
    const {streams, format} = await probe(path), s = streams[0];
    if (streams.length !== 1 || s.codec_name !== codec || s.width !== w || s.height !== h) {
      throw new Error(`Unexpected format: ${name}`);
    }
    let result = `${name}: ${codec} ${w}x${h}, ${size.toLocaleString('en-US')} bytes`;
    if (limit) {
      if (size > limit || s.r_frame_rate !== `${fps}/1` || Number(s.nb_read_frames) !== frames || Number(format.duration) !== frames/fps ||
          s.pix_fmt !== 'yuv420p' || (codec === 'h264' && s.profile !== 'High')) {
        throw new Error(`Video out of spec: ${name} ${JSON.stringify(s)} ${size} bytes`);
      }
      const selected = await ffmpeg(['-threads', '4', '-i', path, '-vf', `select=eq(n\\,0)+eq(n\\,${frames-1})`,
        '-fps_mode', 'passthrough', '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo', 'pipe:1'], true).end();
      const half = w*h*1.5;
      if (selected.length !== 2*half) throw new Error(`Missing loop frames: ${name}`);
      let sum = 0;
      for (let i = 0; i < w*h; i++) sum += Math.abs(selected[i] - selected[half+i]);
      const mae = sum/(w*h);
      if (mae > 1.75) throw new Error(`Visible loop seam: ${name} luma MAE ${mae.toFixed(3)}`);
      result += `, ${fps} fps, ${format.duration}s, seam luma MAE ${mae.toFixed(3)}/255`;
    }
    console.log(result);
  }
}

const {chromium} = playwright();
await mkdir(out, {recursive:true});
const staging = await mkdtemp(join(out, '.render-'));
try {
  const browser = await chromium.launch({executablePath: '/usr/bin/chromium', args: ['--disable-gpu']});
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => console.error(error));
    await page.goto(pathToFileURL(join(here, 'scene.html')).href);
    await render(page, false, staging);
    await render(page, true, staging);
  } finally {
    await browser.close();
  }
  if (!preview) {
    await verify(staging);
    const select = beats.map(n => `eq(n\\,${n})`).join('+');
    await ffmpeg(['-i', join(staging, 'shroud-hero.mp4'), '-vf', `select=${select},scale=480:270:flags=lanczos,${tile}`,
      '-frames:v', '1', '-q:v', '2', join(staging, 'contact-sheet.jpg')]).end();
    for (const [name] of assets) await rename(join(staging, name), join(out, name));
  }
  await rename(join(staging, 'contact-sheet.jpg'), join(here, 'contact-sheet.jpg'));
  if (preview) await rename(join(staging, 'contact-sheet-mobile.jpg'), join(here, 'contact-sheet-mobile.jpg'));
} finally {
  await rm(staging, {recursive:true, force:true});
}
