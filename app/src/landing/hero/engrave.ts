import { STOP_RULE, VEIL } from '../../components/logoMark'
import { ease, HUNT, HIT, HIT_X, mix, PUBLIC, PRIVATE, traceY, WICK_FROM, WICK_TIP, WICK_X } from './score'
import { GROUND, type Beat, type Lens } from './weave'

const CYAN = '#9ed9de'
const CORAL = '#ee9486'
const markRule = new Path2D(STOP_RULE)
const markVeil = new Path2D(VEIL)
const sealFrame = new Path2D('M-10 -16H10L16 -10V10L10 16H-10L-16 10V-10Z')
const RIM = [[3.32, 4.71, 1, '#bcaa8d'], [.37, 1.73, 1, '#a18c70'], [3.67, 4.36, 1.065, '#614e3e']] as const

function stroke(g: CanvasRenderingContext2D, color: string | CanvasGradient, weight: number, x0: number, y0: number, x1: number, y1: number) {
  g.strokeStyle = color
  g.lineWidth = weight
  g.beginPath()
  g.moveTo(x0, y0)
  g.lineTo(x1, y1)
  g.stroke()
}

function dot(g: CanvasRenderingContext2D, color: string, x: number, y: number, r: number, hollow = false) {
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fillStyle = hollow ? GROUND : color
  g.fill()
  if (hollow) {
    g.strokeStyle = color
    g.lineWidth = 1.55
    g.stroke()
  }
}

export function aperture(g: CanvasRenderingContext2D, w: number, h: number, lens: Lens) {
  const x = lens.x * w, y = lens.y * h
  const rx = lens.rx * w, ry = lens.ry * h
  g.globalAlpha = lens.power * .66
  g.lineWidth = .85
  for (const [start, end, inset, ink] of RIM) {
    g.strokeStyle = ink
    g.beginPath()
    g.ellipse(x, y, rx * inset, ry * inset, .075, start, end)
    g.stroke()
  }
  g.globalAlpha = 1
}

function makeLabel(g: CanvasRenderingContext2D, size: number, dpr: number, text: string, color: string) {
  const font = `500 ${size}px ui-monospace, monospace`
  g.font = font
  const pad = 4, width = Math.ceil(g.measureText(text).width) + pad * 2, height = size + 6
  const sprite = document.createElement('canvas')
  const ink = sprite.getContext('2d')
  if (!ink) return () => {}
  sprite.width = Math.ceil(width * dpr)
  sprite.height = Math.ceil(height * dpr)
  ink.scale(sprite.width / width, sprite.height / height)
  ink.fillStyle = GROUND
  ink.beginPath()
  ink.roundRect(0, 0, width, height, 3)
  ink.fill()
  ink.font = font
  ink.textAlign = 'right'
  ink.textBaseline = 'middle'
  ink.fillStyle = color
  ink.fillText(text, width - pad, height / 2)
  return (x: number, y: number) => g.drawImage(sprite, x - width + pad, y - height / 2, width, height)
}

// Cache rule inks, label bitmaps and seal geometry until the next fit().
export function makeEngraving(g: CanvasRenderingContext2D, w: number, h: number, compact: boolean, dpr: number) {
  const stopStart = .11 * w, stopEnd = .962 * w, wickX = WICK_X * w
  const stopInk = g.createLinearGradient(stopStart, 0, stopEnd, 0)
  stopInk.addColorStop(0, 'transparent')
  stopInk.addColorStop(.27, CORAL)
  stopInk.addColorStop(1, CORAL)
  const stopGround = g.createLinearGradient(stopStart, 0, stopEnd, 0)
  stopGround.addColorStop(0, 'transparent')
  stopGround.addColorStop(.27, GROUND)
  stopGround.addColorStop(1, GROUND)
  const priceInk = g.createLinearGradient(0, 0, w * .32, 0)
  priceInk.addColorStop(0, 'transparent')
  priceInk.addColorStop(.28, 'rgba(243,231,210,.26)')
  priceInk.addColorStop(1, '#f3e7d2')
  const seamStart = .19 * w, seamEnd = .98 * w, hitX = HIT_X * w
  const seamInk = g.createLinearGradient(seamStart, 0, seamEnd, 0)
  seamInk.addColorStop(0, 'transparent')
  seamInk.addColorStop(.58, CYAN)
  seamInk.addColorStop(1, '#c2e7e8')
  const sealSize = Math.min(compact ? 27 : 36, h * .115)
  const stopYs = PUBLIC.map((v) => v * h)
  const labelSize = compact ? 10 : 11
  const visibleStops = makeLabel(g, labelSize, dpr, 'VISIBLE STOPS', CORAL)
  const sweptStops = makeLabel(g, labelSize, dpr, 'STOPS SWEPT', CORAL)
  const privateStop = makeLabel(g, labelSize, dpr, 'PRIVATE STOP', CYAN)

  return (beat: Beat, head: number) => {
    const { t, reset, seal } = beat
    const alpha = 1 - reset
    const fall = t - HUNT
    for (let i = 0; i < stopYs.length; i++) {
      const y = stopYs[i]
      const gap = ease(.06 + i * .05, .51 + i * .05, fall)
      const left = wickX - w * (.038 + .018 * i) * gap
      const right = wickX + w * (.042 + .014 * i) * gap
      g.globalAlpha = alpha * .92
      stroke(g, stopGround, 4.2, stopStart, y, left, y)
      stroke(g, GROUND, 4.2, right, y, stopEnd, y)
      stroke(g, GROUND, 4.0, stopEnd, y - 2.6, stopEnd, y + 2.6)
      g.globalAlpha = alpha * mix(.83, .62, gap)
      stroke(g, stopInk, 1.65, stopStart, y, left, y)
      stroke(g, CORAL, 1.65, right, y, stopEnd, y)
      stroke(g, CORAL, 1.35, stopEnd, y - 2.6, stopEnd, y + 2.6)
    }

    const tip = traceY(head, g, w, h)
    g.globalAlpha = alpha * .9
    g.lineJoin = 'round'
    g.strokeStyle = GROUND
    g.lineWidth = 4.8
    g.stroke()
    g.globalAlpha = alpha
    g.strokeStyle = priceInk
    g.lineWidth = 2.05
    g.stroke()

    if (fall > 0) {
      const y = mix(WICK_FROM, WICK_TIP, ease(0, .17, fall)) * h
      const fresh = 1 - ease(.19, 1.12, fall)
      g.globalAlpha = alpha * (.69 + .31 * fresh)
      stroke(g, GROUND, 4.1, wickX, WICK_FROM * h, wickX, y)
      stroke(g, CORAL, 1.75, wickX, WICK_FROM * h, wickX, y)
      stroke(g, CORAL, 1.65, wickX - 4.5, y, wickX + 4.5, y)
      for (const stop of stopYs) {
        if (y >= stop) dot(g, CORAL, wickX, stop, 2.55 + 1.5 * fresh, true)
      }
    }
    g.globalAlpha = alpha
    dot(g, '#f7ebd7', head * w, tip * h, 2.45)
    const publicLabel = fall > .16 ? sweptStops : visibleStops
    publicLabel(stopEnd, stopYs[0] - 11)

    if (seal > 0) {
      const y = PRIVATE * h
      const unfurl = ease(HIT, HIT + .55, t)
      const left = mix(hitX, seamStart, unfurl), right = mix(hitX, seamEnd, unfurl)
      g.globalAlpha = alpha * seal
      stroke(g, GROUND, 4.6, left, y, right, y)
      stroke(g, seamInk, 1.95, left, y, right, y)
      dot(g, '#c2e7e8', hitX, y, 3.3, true)

      const showMark = ease(HIT + .08, HIT + .56, t)
      const center = y + sealSize * mix(.54, .99, showMark)
      g.globalAlpha *= showMark
      stroke(g, CYAN, 1.25, hitX, y + 4.1, hitX, center - sealSize / 2)
      privateStop(hitX - sealSize / 2 - 9, center)
      g.save()
      g.translate(hitX, center)
      g.scale(sealSize / 32, sealSize / 32)
      g.fillStyle = '#172325'
      g.fill(sealFrame)
      g.strokeStyle = CYAN
      g.lineWidth = 1.3
      g.stroke(sealFrame)
      g.translate(-10.5, -10.5)
      g.scale(.875, .875)
      g.fillStyle = '#609298'
      g.fill(markRule)
      g.fillStyle = '#bce6e7'
      g.fill(markVeil)
      g.restore()
    }
    g.globalAlpha = 1
  }
}
