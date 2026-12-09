import { ease, PRIVATE, PUBLIC } from './score'

export const GLYPHS = 'AEKNRSTVXYΓΛΞΣ∴·−:+/'
export const TILE = 32
export const TILE_PAD = 1
export const INKS = ['#cdb18a', '#eee0c6', '#87cbd3', '#ee9486']
export const GROUND = '#0e0e0d'

export type Lens = { x: number; y: number; rx: number; ry: number; power: number }
export type Beat = { t: number; flow: number; reset: number; seal: number; wake: number }

export function makeAtlas() {
  const atlas = document.createElement('canvas')
  atlas.width = TILE * GLYPHS.length
  atlas.height = TILE * INKS.length
  const g = atlas.getContext('2d')
  if (!g) {
    atlas.width = atlas.height = 1
    return null
  }
  g.font = '23px Georgia, "Times New Roman", serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  INKS.forEach((color, row) => {
    g.fillStyle = color
    for (let i = 0; i < GLYPHS.length; i++) {
      // Keep a clear border even if a platform's fallback font has wider glyphs.
      g.save()
      g.beginPath()
      g.rect(i * TILE + TILE_PAD, row * TILE + TILE_PAD, TILE - 2 * TILE_PAD, TILE - 2 * TILE_PAD)
      g.clip()
      g.fillText(GLYPHS[i], (i + .5) * TILE, (row + .52) * TILE)
      g.restore()
    }
  })
  return atlas
}

function seed(i: number) {
  let n = Math.imul(i + 1, 0x45d9f3b)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return (n ^ (n >>> 16)) >>> 0
}

// The weave is typeset on resize. Only populated cells make it into the static VBO.
export function makeWeave(w: number, h: number, compact: boolean) {
  const cell = compact ? 9.5 : 10.8
  const cols = Math.min(108, Math.floor(w / cell))
  const rows = Math.min(58, Math.floor(h / (cell * 1.27)))
  const data = new Float32Array(cols * rows * 6)
  let next = 0
  const warp = Array.from({ length: cols }, (_, c) => {
    const u = (c + .5) / cols
    const fold = Math.sin(u * 8.4 - 2)
    const lift = .065 * Math.sin(u * 6.7 + .45) + .011 * Math.sin(u * 17)
    const edge = ease(0, .19, u) * (1 - ease(.90, 1.01, u))
    return { u, fold, lift, edge }
  })
  for (let r = 0; r < rows; r++) {
    const v = (r + .5) / rows
    const loft = Math.sin(v * Math.PI)
    const hem = Math.min(v, 1 - v)
    for (let c = 0; c < cols; c++) {
      const { u, fold, lift, edge } = warp[c]
      const key = seed(r * cols + c)
      const x = u + .019 * loft * fold
      const y = .092 + v * .808 + lift * (.45 + .55 * (1 - loft)) + .047 * loft * fold
        + .145 * (1 - u) ** 2 * (1 - v) - .062 * (1 - u) * v
      const ribbon = .5 + .5 * Math.cos(v * 18 - u * 6 + 1.3 * fold)
      const selvedge = 1 - ease(.012, .087, hem)
      const seam = (1 - ease(.006, .040, Math.abs(y - PRIVATE - .014 * fold))) * ease(.23, .54, x) * edge
      if ((key % 256) / 255 > .30 + .40 * ribbon + .22 * selvedge + .25 * seam) continue
      const opacity = (.10 + .32 * ribbon ** 2 + .24 * selvedge) * edge * (.57 + .65 * ((key >>> 8) % 256) / 255)
      if (opacity < .018 && seam < .05) continue
      data[next++] = x
      data[next++] = y
      data[next++] = opacity
      data[next++] = seam
      data[next++] = key % 4093
      data[next++] = key % GLYPHS.length
    }
  }
  return { cells: data.subarray(0, next), size: cell * 1.43 }
}

const DUST = Array.from({ length: 38 }, (_, i) => {
  const n = seed(i + 8701)
  const u = (n % 1024) / 1023
  const v = ((n >>> 12) % 128) / 127
  return { code: n % GLYPHS.length, x: .32 + .46 * u, y: PUBLIC[i % PUBLIC.length], drop: .026 + .102 * v,
    drift: .015 * Math.sin(u * 31 + n % 31), delay: .08 + .33 * u, duration: .58 + .56 * v, opacity: .29 + .48 * v }
})

export function dust(g: CanvasRenderingContext2D, atlas: HTMLCanvasElement, w: number, h: number, age: number) {
  if (age < 0 || age > 1.6) return
  for (const { code, x, y, drop, drift, delay, duration, opacity } of DUST) {
    const life = (age - delay) / duration
    if (life <= 0 || life >= 1) continue
    g.globalAlpha = ease(0, .19, life) * (1 - ease(.36, 1, life)) * opacity
    g.drawImage(atlas, code * TILE, 3 * TILE, TILE, TILE, (x + drift * life) * w - 6, (y + drop * life) * h - 6, 12, 12)
  }
  g.globalAlpha = 1
}
