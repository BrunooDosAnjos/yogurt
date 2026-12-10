import { useLayoutEffect, type RefObject } from 'react'
import { motion, useReducedMotion } from './motion'

const parts = (element: Element) => [element, ...element.querySelectorAll('*')]
const inkOf = (element: Element): Keyframe[] => parts(element).map((part, i) => {
  const style = getComputedStyle(part)
  return i ? { color: style.color, borderColor: style.borderColor } : { color: style.color }
})
const clearInk = (ink: Keyframe[]): Keyframe[] => ink.map((_, i) => i ? { color: 'transparent', borderColor: 'transparent' } : { color: 'transparent' })

/** Read before React replaces the control, including a swap still in flight. */
export function recorderSnapshot(slot: HTMLElement) {
  const current = slot.querySelector<HTMLElement>(':scope>:is(.recording-split,.workspace-recorder):not(.recorder-leaving)')
  if (!current) return
  const picture = slot.querySelector<HTMLElement>(':scope>.recorder-leaving')
  return { picture: current.cloneNode(true) as HTMLElement, width: slot.getBoundingClientRect().width,
    control: Number(getComputedStyle(current).opacity), ink: inkOf(current),
    underneath: picture && slot.dataset.recorderSwap === 'out' ? Number(getComputedStyle(picture).opacity) : 0 }
}

/** The wider ground stays solid; the old glyphs leave before the new ones arrive. */
export function swapRecorder(slot: HTMLElement, before: NonNullable<ReturnType<typeof recorderSnapshot>>, neighbors = false) {
  const picture = before.picture
  for (const part of [picture, ...picture.querySelectorAll('[data-testid],[id]')]) {
    part.removeAttribute('data-testid'); part.removeAttribute('id')
  }
  picture.classList.add('recorder-leaving'); picture.inert = true; picture.setAttribute('aria-hidden', 'true')
  const current = slot.querySelector<HTMLElement>(':scope>:is(.recording-split,.workspace-recorder):not(.recorder-leaving)'), to = slot.getBoundingClientRect().width
  slot.append(picture)
  const wide = current?.getBoundingClientRect().width ?? 0, was = picture.getBoundingClientRect().width
  const out = !current || wide > was
  slot.dataset.recorderSwap = out ? 'out' : 'in'
  slot.style.setProperty('--recorder-reach', `${current ? Math.abs(wide - was) : 0}px`)
  if (out) { picture.style.transition = 'none'; picture.style.opacity = String(before.control) }
  else slot.style.setProperty('--recorder-from', String(before.underneath))
  slot.style.transition = 'none'; slot.style.inlineSize = `${before.width}px`
  slot.getBoundingClientRect()
  slot.style.removeProperty('transition'); slot.style.inlineSize = `${to}px`
  picture.style.removeProperty('transition'); picture.style.opacity = '0'
  const animations: Animation[] = []
  const ink = (element: Element, from: Keyframe[], to: Keyframe[], timing: KeyframeAnimationOptions) => {
    parts(element).forEach((part, i) => animations.push(part.animate([from[i], to[i]], { easing: motion.ease, ...timing })))
  }
  ink(picture, before.ink, clearInk(before.ink), { duration: 90, fill: 'forwards' })
  if (current) {
    const own = inkOf(current), delay = neighbors ? 90 : 60
    ink(current, clearInk(own), own, { duration: motion.base - delay, delay, fill: 'backwards' })
  }
  const done = () => {
    clearTimeout(timer)
    animations.forEach(animation => animation.cancel())
    picture.remove(); delete slot.dataset.recorderSwap
    for (const property of ['inline-size', '--recorder-from', '--recorder-reach']) slot.style.removeProperty(property)
  }
  const timer = setTimeout(done, motion.base)
  return done
}

/** Portals arrive after their page: watch the actual controls, not just the route or recording boolean. */
export function observeToolbar(slot: HTMLElement) {
  const header = slot.parentElement!, notes = header.querySelector<HTMLElement>('#workspace-note-actions')!
  let key: string | undefined, before: ReturnType<typeof recorderSnapshot>, frame = 0
  let stopRecorder: (() => void) | undefined, stopNotes: (() => void) | undefined
  let noteCopy: HTMLElement | undefined, noteWidth = 0, noteShown = false
  let noteOpacity = '1', noteTransform = 'none'
  let movingNotes: Animation | undefined
  const noteControl = () => notes.querySelector<HTMLElement>(':scope>.note-header-actions:not(.toolbar-leaving)')
  const remember = () => {
    // The transient disabled Start/Resume color must not become the morph's background.
    if (!slot.querySelector('[aria-busy=true]')) before = recorderSnapshot(slot) ?? before
    const group = noteControl()
    if (group) {
      noteCopy = group.cloneNode(true) as HTMLElement; noteWidth = group.getBoundingClientRect().width
      const style = getComputedStyle(group); noteOpacity = style.opacity; noteTransform = style.transform
    }
  }
  const sample = () => {
    remember()
    frame = slot.dataset.recorderSwap || movingNotes ? requestAnimationFrame(sample) : 0
  }
  const update = () => {
    const current = slot.querySelector<HTMLElement>(':scope>:is(.recording-split,.workspace-recorder):not(.recorder-leaving)')
    const next = current?.matches('.workspace-recorder') ? 'live' : current?.querySelector('.recording-label')?.textContent
    const group = noteControl(), shown = !!group
    // The first populated toolbar is its resting state, including an asynchronously loaded note.
    if (key === undefined) {
      if (next == null || header.dataset.note === 'true' && !shown) return
      key = next; noteShown = shown; remember(); return
    }
    if (next === key && shown === noteShown) { remember(); return }
    // Wait for the next portal before choosing its target width.
    if (next == null) return
    const changingNotes = shown !== noteShown
    if (slot.dataset.recorderSwap && before) before.width = slot.getBoundingClientRect().width
    if (changingNotes) {
      const leaving = notes.querySelector<HTMLElement>('.toolbar-leaving')
      const drawn = leaving ?? (noteShown ? group : null)
      const opacity = drawn ? getComputedStyle(drawn).opacity : noteShown ? noteOpacity : '0'
      const transform = drawn ? getComputedStyle(drawn).transform : noteShown ? noteTransform : 'none'
      const gap = getComputedStyle(header).columnGap
      const fromWidth = notes.dataset.toolbarSwap ? notes.getBoundingClientRect().width : noteShown ? noteWidth : 0
      const fromMargin = notes.dataset.toolbarSwap ? getComputedStyle(notes).marginInlineStart : noteShown ? '0px' : `-${gap}`
      stopNotes?.()
      const element = group ?? noteCopy
      if (element) {
        const side = getComputedStyle(header).direction === 'rtl' ? -1 : 1
        const away = `translateX(${side * 8}px)`
        const width = group?.getBoundingClientRect().width ?? noteWidth
        if (!group) {
          for (const part of [element, ...element.querySelectorAll('[id],[data-testid]')]) { part.removeAttribute('id'); part.removeAttribute('data-testid') }
          element.inert = true; element.setAttribute('aria-hidden', 'true'); element.classList.add('toolbar-leaving')
          notes.append(element)
        }
        // Both slots share one width transition, so intervening controls take a single path.
        element.style.inlineSize = `${width}px`
        notes.dataset.toolbarSwap = 'true'
        notes.style.transition = 'none'; notes.style.inlineSize = `${fromWidth}px`; notes.style.marginInlineStart = fromMargin
        notes.getBoundingClientRect()
        notes.style.removeProperty('transition'); notes.style.inlineSize = `${shown ? width : 0}px`; notes.style.marginInlineStart = shown ? '0px' : `-${gap}`
        const animation = element.animate([
          { opacity, transform: leaving || noteShown ? transform : away },
          { opacity: shown ? 1 : 0, transform: shown ? 'none' : away },
        ], { duration: 90, delay: shown ? 90 : 0, easing: motion.ease, fill: 'both' })
        movingNotes = animation
        const done = () => {
          clearTimeout(timer); animation.cancel()
          if (!group) element.remove()
          element.style.removeProperty('inline-size'); delete notes.dataset.toolbarSwap
          notes.style.removeProperty('inline-size'); notes.style.removeProperty('margin-inline-start')
          movingNotes = undefined
        }
        const timer = setTimeout(done, motion.base)
        stopNotes = done
      }
    }
    if (next !== key && before) {
      stopRecorder?.()
      stopRecorder = swapRecorder(slot, before, !!notes.dataset.toolbarSwap)
    }
    key = next; noteShown = shown
    cancelAnimationFrame(frame); sample()
  }
  const observer = new MutationObserver(update)
  observer.observe(header, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-note', 'data-paused'] })
  const resize = new ResizeObserver(remember)
  resize.observe(slot)
  update()
  return () => { observer.disconnect(); resize.disconnect(); cancelAnimationFrame(frame); stopRecorder?.(); stopNotes?.() }
}

export function useRecorderSwap(slot: RefObject<HTMLDivElement | null>) {
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    if (slot.current && !reduced) return observeToolbar(slot.current)
  }, [slot, reduced])
}
