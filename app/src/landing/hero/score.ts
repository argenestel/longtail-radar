export const clamp = (x: number) => Math.max(0, Math.min(1, x))
export const ease = (a: number, b: number, x: number) => {
  const u = clamp((x - a) / (b - a))
  return u * u * (3 - 2 * u)
}
export const mix = (a: number, b: number, u: number) => a + (b - a) * u

export const LOOP = 8.4
export const HUNT = 1.5
export const HIT = 4.4
export const RESET = LOOP - .72
export const WICK_X = .535
export const WICK_FROM = .421
export const WICK_TIP = .647
export const PUBLIC = [.493, .569] as const
export const PRIVATE = .703
export const HIT_X = .814

// Screen-space price: the wick crosses both public stops but its low is above
// the private one. Only the subsequent sell-off reaches the cyan seam.
const TRACE: [number, number][] = [
  [.018, .415], [.041, .433], [.065, .400], [.079, .406], [.120, .338],
  [.148, .359], [.166, .324], [.186, .332], [.220, .384], [.247, .365],
  [.277, .400], [.300, .333], [.316, .348], [.348, .305], [.370, .335],
  [.389, .322], [.415, .365], [.433, .351], [.452, .387], [.47, .378],
  [.489, .409], [.507, .398], [WICK_X, WICK_FROM], [.556, .365], [.579, .384],
  [.605, .325], [.619, .343], [.646, .313], [.666, .365], [.682, .352],
  [.7, .403], [.724, .391], [.741, .472], [.757, .452], [.775, .541],
  [.79, .524], [.801, .628], [HIT_X, PRIVATE], [.831, .682], [.851, .719],
  [.868, .664], [.885, .683], [.914, .608], [.933, .636], [.961, .582], [.986, .601],
]

const PLAYHEAD: [number, number][] = [
  [0, .394], [HUNT, WICK_X], [HUNT + .20, WICK_X], [3.05, .697],
  [3.95, .783], [HIT, HIT_X], [HIT + .16, HIT_X], [5.95, .986], [LOOP, .986],
]

export function priceX(t: number) {
  for (let i = 1; i < PLAYHEAD.length; i++) {
    const [b, x1] = PLAYHEAD[i]
    if (t <= b) {
      const [a, x0] = PLAYHEAD[i - 1]
      return mix(x0, x1, (t - a) / (b - a))
    }
  }
  return .986
}

export function traceY(head: number, path?: CanvasRenderingContext2D, w = 1, h = 1) {
  path?.beginPath()
  path?.moveTo(TRACE[0][0] * w, TRACE[0][1] * h)
  for (let i = 1; i < TRACE.length; i++) {
    const [x, y] = TRACE[i]
    if (head <= x) {
      const [a, b] = TRACE[i - 1]
      const tip = mix(b, y, (head - a) / (x - a))
      path?.lineTo(head * w, tip * h)
      return tip
    }
    path?.lineTo(x * w, y * h)
  }
  return TRACE[TRACE.length - 1][1]
}
