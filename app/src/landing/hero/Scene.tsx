import { useEffect, useRef } from 'react'
import { aperture, makeEngraving } from './engrave'
import { makeGlyphs } from './glyphs'
import { portraitQuery } from './layout'
import { ease, HIT, HUNT, LOOP, mix, priceX, RESET, traceY } from './score'
import { dust, makeAtlas, makeWeave, type Lens } from './weave'

export default function CiphertextField({ paused, onAvailabilityChange }: {
  paused: boolean
  onAvailabilityChange: (available: boolean) => void
}) {
  const surface = useRef<HTMLCanvasElement>(null)
  const setPlaying = useRef<((playing: boolean) => void) | null>(null)

  useEffect(() => {
    const canvas = surface.current
    const art = canvas?.parentElement
    const stage = art?.parentElement
    if (!canvas || !art || !stage) return

    // The poster sits underneath both canvases and is never removed, even on context loss.
    const gpu = document.createElement('canvas')
    const gl = gpu.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
    const g = gl && canvas.getContext('2d')
    const atlas = g && makeAtlas()
    const shrink = () => {
      if (atlas) atlas.width = atlas.height = 1
      gpu.width = gpu.height = canvas.width = canvas.height = 1
    }
    let glyphs = gl && atlas ? makeGlyphs(gl, atlas) : null
    if (!gl || !g || !atlas || !glyphs) {
      shrink()
      onAvailabilityChange(false)
      return
    }
    gpu.className = 'sl-ciphertext-field'
    canvas.before(gpu)

    const portrait = window.matchMedia(portraitQuery)
    const pointer = { x: 0, y: 0, active: false }
    const lens: Lens = { x: .59, y: .42, rx: .17, ry: .22, power: .76 }
    let bounds: DOMRect
    let w = 0, h = 0, ratio = 0, raf = 0, elapsed = 0
    let last: number | null = null
    let inView = false, boundsDirty = true
    let compact = false, playing = false, needsFit = true, hasFrame = false
    let drawMarks: ReturnType<typeof makeEngraving> | null = null
    let stopWatching: (() => void) | undefined

    const fit = (renderer: NonNullable<typeof glyphs>) => {
      bounds = art.getBoundingClientRect()
      boundsDirty = false
      const width = Math.round(bounds.width), height = Math.round(bounds.height)
      if (!width || !height) return null
      const dpr = Math.min(window.devicePixelRatio || 1, portrait.matches ? 1.25 : 1.5)
      const small = width < 525 && portrait.matches
      if (drawMarks && width === w && height === h && dpr === ratio && small === compact) return false
      w = width; h = height; ratio = dpr; compact = small
      canvas.width = gpu.width = Math.round(w * ratio)
      canvas.height = gpu.height = Math.round(h * ratio)
      g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
      const { cells, size } = makeWeave(w, h, compact)
      renderer.fit(cells, size, ratio)
      drawMarks = makeEngraving(g, w, h, compact, ratio)
      return true
    }

    const render = (renderer: NonNullable<typeof glyphs>, dt: number) => {
      if (boundsDirty) {
        bounds = art.getBoundingClientRect()
        boundsDirty = false
      }
      const t = elapsed % LOOP
      const head = priceX(t)
      const driftX = head - .065 + .052 * Math.sin(elapsed * .94)
      const driftY = traceY(driftX) + .060 + .065 * Math.sin(elapsed * .81)
      const px = (pointer.x - bounds.left) / w, py = (pointer.y - bounds.top) / h
      const near = pointer.active && px > -.06 && px < 1.06 && py > -.08 && py < 1.08
      const follow = hasFrame ? 1 - Math.exp(-dt * 8.5) : 1
      lens.x = mix(lens.x, near ? px : driftX, follow)
      lens.y = mix(lens.y, near ? py : driftY, follow)
      lens.power = mix(lens.power, near ? .98 : .82, follow)
      const r = Math.min(w * .20, h * .26)
      lens.rx = r / w
      lens.ry = r * 1.04 / h
      const fadeIn = elapsed >= LOOP ? 1 - ease(0, .24, t) : 0
      const beat = { t, flow: elapsed, reset: ease(RESET, LOOP, t) + fadeIn,
        seal: ease(HIT, HIT + .30, t), wake: ease(HUNT, HUNT + .23, t) * (1 - ease(HUNT + .28, HUNT + 1.3, t)) }

      renderer.draw(lens, beat)
      g.clearRect(0, 0, w, h)
      aperture(g, w, h, lens)
      dust(g, atlas, w, h, t - HUNT)
      drawMarks?.(beat, head)
      if (art.dataset.live === undefined) art.dataset.live = ''
      hasFrame = true
    }

    const tick = (now: number) => {
      raf = 0
      if (!glyphs || !inView || document.hidden) return
      let refit = false
      if (needsFit) {
        const result = fit(glyphs)
        if (result === null) {
          // Leave the fit pending; ResizeObserver will wake us once there's room to draw.
          last = null
          return
        }
        refit = result
        needsFit = false
      }
      const dt = playing && last !== null ? Math.min(.1, (now - last) / 1000) : 0
      last = playing ? now : null
      elapsed += dt
      if (playing || (refit && hasFrame)) render(glyphs, dt)
      if (playing) raf = requestAnimationFrame(tick)
    }
    const sync = () => {
      if (!glyphs || !inView || document.hidden || (!playing && !(needsFit && hasFrame))) {
        cancelAnimationFrame(raf)
        raf = 0
        last = null
      } else if (!raf) {
        raf = requestAnimationFrame(tick)
      }
    }
    setPlaying.current = (value) => { playing = value; sync() }

    const point = (x: number, y: number) => {
      pointer.x = x
      pointer.y = y
      pointer.active = true
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') point(event.clientX, event.clientY)
    }
    const touch = (event: TouchEvent) => {
      const finger = event.touches[0]
      if (finger) point(finger.clientX, finger.clientY)
    }
    const leave = () => { pointer.active = false }
    const windowLeave = (event: PointerEvent) => { if (!event.relatedTarget) leave() }
    const resized = () => { needsFit = true; sync() }
    const scrolled = () => { boundsDirty = true }

    const watch = () => {
      bounds = art.getBoundingClientRect()
      inView = bounds.bottom > 0 && bounds.top < window.innerHeight
      const sizes = new ResizeObserver(resized)
      sizes.observe(art)
      const visibility = new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting
        if (!inView) leave()
        sync()
      })
      visibility.observe(art)
      const controller = new AbortController()
      const { signal } = controller
      const passive = { signal, passive: true }
      const watchResolution = () => {
        const resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
        resolution.addEventListener('change', dprChanged, { signal, once: true })
      }
      const dprChanged = () => { watchResolution(); resized() }
      watchResolution()
      portrait.addEventListener('change', resized, { signal })
      stage.addEventListener('pointermove', move, passive)
      stage.addEventListener('pointerleave', leave, { signal })
      stage.addEventListener('touchstart', touch, passive)
      stage.addEventListener('touchmove', touch, passive)
      stage.addEventListener('touchend', leave, { signal })
      stage.addEventListener('touchcancel', leave, { signal })
      window.addEventListener('pointerout', windowLeave, passive)
      window.addEventListener('blur', leave, { signal })
      window.addEventListener('resize', resized, passive)
      window.addEventListener('scroll', scrolled, { ...passive, capture: true })
      document.addEventListener('visibilitychange', sync, { signal })
      stopWatching = () => {
        controller.abort()
        sizes.disconnect()
        visibility.disconnect()
        leave()
        stopWatching = undefined
      }
    }

    const contextEvents = new AbortController()
    const teardown = () => {
      if (contextEvents.signal.aborted) return
      contextEvents.abort()
      stopWatching?.()
      setPlaying.current = null
      delete art.dataset.live
      glyphs?.dispose()
      glyphs = null
      drawMarks = null
      sync()
      gpu.remove()
      shrink()
      onAvailabilityChange(false)
    }
    gpu.addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      // The browser discarded the GL resources. Only wait for context events until it restores.
      glyphs = null
      drawMarks = null
      delete art.dataset.live
      stopWatching?.()
      sync()
      onAvailabilityChange(false)
    }, { signal: contextEvents.signal })
    gpu.addEventListener('webglcontextrestored', () => {
      if (glyphs) return
      glyphs = makeGlyphs(gl, atlas)
      if (!glyphs) {
        teardown()
        return
      }
      needsFit = true
      watch()
      sync()
      onAvailabilityChange(true)
    }, { signal: contextEvents.signal })
    canvas.addEventListener('contextlost', (event) => {
      event.preventDefault()
      teardown()
    }, { signal: contextEvents.signal })

    watch()
    onAvailabilityChange(true)
    return teardown
  }, [onAvailabilityChange])

  useEffect(() => { setPlaying.current?.(!paused) }, [paused])

  return <canvas ref={surface} className="sl-ciphertext-canvas" />
}
