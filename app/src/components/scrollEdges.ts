/**
 * Ref callback for a scroll area: sets data-more-above / data-more-below while content is scrolled out of view at that
 * edge, so CSS can shade the pinned heading and footer as a "more here" cue. Module-level, so React attaches it once
 * per element; the returned cleanup detaches it.
 */
export function scrollEdges(el: HTMLElement | null) {
  if (!el) return
  const update = () => {
    el.toggleAttribute('data-more-above', el.scrollTop > 1)
    el.toggleAttribute('data-more-below', el.scrollTop + el.clientHeight < el.scrollHeight - 1)
  }
  update()
  el.addEventListener('scroll', update, { passive: true })
  // The area resizes with the window; its content grows and shrinks as sections open and close.
  const resize = new ResizeObserver(update)
  const watch = () => { resize.disconnect(); resize.observe(el); for (const child of el.children) resize.observe(child) }
  watch()
  const mutations = new MutationObserver(() => { watch(); update() })
  mutations.observe(el, { childList: true })
  return () => {
    el.removeEventListener('scroll', update)
    resize.disconnect()
    mutations.disconnect()
  }
}
