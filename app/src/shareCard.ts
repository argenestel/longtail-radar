/** 1200×630 PnL share card drawn on a canvas (Open Graph size). */
import { STOP_RULE, VEIL } from './components/logoMark'

export type ShareTrade = {
  market: string; side: 'Long' | 'Short'; pnl: number; roe: number | null; entry: string; exit: string
  exitLabel: 'Exit' | 'Mark'; leverage: number | null; privateStop: boolean; link: string
}

const C = { ground: '#0e0e0d', panel: '#161514', rule: '#32302b', text: '#edebe6', muted: '#a1a7ad', long: '#62cba0', short: '#ec8a92', private: '#4ccce6' }
const FONT = "'Instrument Sans Variable', system-ui, sans-serif"
export const SHARE_WIDTH = 1200
export const SHARE_HEIGHT = 630

const signed = (value: number, digits = 2) => `${value < 0 ? '−' : '+'}${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`

export async function loadShareFonts() {
  if (!document.fonts) return
  await Promise.all(['400', '600', '700'].map((weight) => document.fonts.load(`${weight} 40px 'Instrument Sans Variable'`))).catch(() => undefined)
}

/** Draws the card; fonts must be loaded first (see loadShareFonts). */
export function drawShareCard(canvas: HTMLCanvasElement, trade: ShareTrade) {
  canvas.width = SHARE_WIDTH
  canvas.height = SHARE_HEIGHT
  const g = canvas.getContext('2d')!
  const up = trade.pnl >= 0
  const accent = up ? C.long : C.short

  g.fillStyle = C.ground
  g.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT)
  // Soft glow behind the result.
  const glow = g.createRadialGradient(300, 330, 20, 300, 330, 520)
  glow.addColorStop(0, `${accent}22`)
  glow.addColorStop(1, `${accent}00`)
  g.fillStyle = glow
  g.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT)
  // Faint grid, like the chart.
  g.strokeStyle = '#ffffff08'
  g.lineWidth = 1
  for (let x = 0; x <= SHARE_WIDTH; x += 60) { g.beginPath(); g.moveTo(x + .5, 0); g.lineTo(x + .5, SHARE_HEIGHT); g.stroke() }
  for (let y = 0; y <= SHARE_HEIGHT; y += 60) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(SHARE_WIDTH, y + .5); g.stroke() }

  // Wordmark.
  g.save()
  g.translate(72, 62)
  g.scale(40 / 24, 40 / 24)
  g.fillStyle = C.text
  g.globalAlpha = .61
  g.fill(new Path2D(STOP_RULE))
  g.globalAlpha = 1
  g.fill(new Path2D(VEIL))
  g.restore()
  g.fillStyle = C.text
  g.font = `600 34px ${FONT}`
  g.textBaseline = 'middle'
  g.fillText('Shroud', 124, 83)
  g.font = `500 20px ${FONT}`
  g.fillStyle = C.muted
  g.textAlign = 'right'
  g.fillText('Perps with private stops · devnet', SHARE_WIDTH - 72, 83)
  g.textAlign = 'left'

  // Market and side.
  g.textBaseline = 'alphabetic'
  g.font = `600 40px ${FONT}`
  g.fillStyle = C.text
  g.fillText(trade.market, 72, 200)
  const marketWidth = g.measureText(trade.market).width
  const sideColor = trade.side === 'Long' ? C.long : C.short
  const pill = `${trade.side}${trade.leverage ? ` ${trade.leverage.toFixed(trade.leverage < 10 ? 1 : 0)}×` : ''}`
  g.font = `600 24px ${FONT}`
  const pillWidth = g.measureText(pill).width + 32
  roundRect(g, 72 + marketWidth + 20, 170, pillWidth, 40, 20)
  g.fillStyle = `${sideColor}22`
  g.fill()
  g.fillStyle = sideColor
  g.fillText(pill, 72 + marketWidth + 36, 199)

  // Result.
  g.fillStyle = accent
  g.font = `700 132px ${FONT}`
  const dollars = `${trade.pnl < 0 ? '−' : '+'}$${Math.abs(trade.pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  g.fillText(trade.roe === null ? dollars : `${signed(trade.roe)}%`, 66, 340)
  if (trade.roe !== null) {
    g.font = `600 40px ${FONT}`
    g.fillText(`${dollars} PnL`, 72, 400)
  }

  // Entry → exit.
  // Exit sits after the entry price's measured width, with an arrow between.
  g.font = `600 32px ${FONT}`
  const entryWidth = g.measureText(trade.entry).width
  const exitX = Math.max(332, 72 + entryWidth + 90)
  const rows: [string, string][] = [['Entry', trade.entry], [trade.exitLabel, trade.exit]]
  rows.forEach(([label, value], i) => {
    const x = i ? exitX : 72
    g.font = `500 20px ${FONT}`
    g.fillStyle = C.muted
    g.fillText(label, x, 470)
    g.font = `600 32px ${FONT}`
    g.fillStyle = C.text
    g.fillText(value, x, 510)
  })
  g.font = `400 32px ${FONT}`
  g.fillStyle = C.muted
  g.fillText('→', 72 + entryWidth + 30, 510)

  // Private stop note.
  if (trade.privateStop) {
    roundRect(g, 640, 440, 488, 86, 12)
    g.fillStyle = `${C.private}14`
    g.fill()
    g.strokeStyle = `${C.private}55`
    g.stroke()
    lock(g, 664, 466, C.private)
    g.fillStyle = C.private
    g.font = `600 22px ${FONT}`
    g.fillText('Closed by a private stop', 704, 476)
    g.font = `500 19px ${FONT}`
    g.fillStyle = C.text
    g.fillText('Trigger never revealed before it fired. Proof linked.', 664, 508)
  }

  // Footer link.
  g.fillStyle = C.rule
  g.fillRect(72, 560, SHARE_WIDTH - 144, 1)
  g.font = `500 20px ${FONT}`
  g.fillStyle = C.muted
  // The printed link is the referral landing; the shared link also opens the profile.
  g.fillText(trade.link.replace(/^https?:\/\//, '').split('#')[0], 72, 598, 640)
  g.textAlign = 'right'
  g.fillText('Paper trading on Solana devnet', SHARE_WIDTH - 72, 598)
  g.textAlign = 'left'
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
}

function lock(g: CanvasRenderingContext2D, x: number, y: number, color: string) {
  g.save()
  g.strokeStyle = color
  g.fillStyle = color
  g.lineWidth = 2.5
  g.beginPath()
  g.arc(x + 11, y + 4, 7, Math.PI, 0)
  g.lineTo(x + 18, y + 10)
  g.moveTo(x + 4, y + 10)
  g.lineTo(x + 4, y + 4)
  g.stroke()
  roundRect(g, x, y + 9, 22, 16, 3)
  g.fill()
  g.restore()
}

export const canvasBlob = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not render the card')), 'image/png'))
