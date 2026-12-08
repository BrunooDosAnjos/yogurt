import { useLayoutEffect, useRef, type RefObject } from 'react'
import { motion, useReducedMotion } from './motion'

const parts = (element: Element) => [element, ...element.querySelectorAll('*')]
const inkOf = (element: Element): Keyframe[] => parts(element).map((part, i) => {
  const style = getComputedStyle(part)
  return i ? { color: style.color, borderColor: style.borderColor } : { color: style.color }
})
const clearInk = (ink: Keyframe[]): Keyframe[] => ink.map((_, i) => i ? { color: 'transparent', borderColor: 'transparent' } : { color: 'transparent' })

/** Read before React replaces the control, including a swap still in flight. */
export function recorderSnapshot(slot: HTMLElement) {
  const current = slot.querySelector<HTMLElement>(':scope>:not(.recorder-leaving)')
  if (!current) return
  const picture = slot.querySelector<HTMLElement>(':scope>.recorder-leaving')
  return { picture: current.cloneNode(true) as HTMLElement, width: slot.getBoundingClientRect().width,
    control: Number(getComputedStyle(current).opacity), ink: inkOf(current),
    underneath: picture && slot.dataset.recorderSwap === 'out' ? Number(getComputedStyle(picture).opacity) : 0 }
}

/** The wider ground stays solid; the old glyphs leave before the new ones arrive. */
export function swapRecorder(slot: HTMLElement, before: NonNullable<ReturnType<typeof recorderSnapshot>>) {
  const picture = before.picture
  for (const part of [picture, ...picture.querySelectorAll('[data-testid],[id]')]) {
    part.removeAttribute('data-testid'); part.removeAttribute('id')
  }
  picture.classList.add('recorder-leaving'); picture.inert = true; picture.setAttribute('aria-hidden', 'true')
  const current = slot.firstElementChild as HTMLElement | null, to = slot.getBoundingClientRect().width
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
  if (current) { const own = inkOf(current); ink(current, clearInk(own), own, { duration: motion.base, delay: 60, fill: 'backwards' }) }
  const done = () => {
    clearTimeout(timer)
    animations.forEach(animation => animation.cancel())
    picture.remove(); delete slot.dataset.recorderSwap
    for (const property of ['inline-size', '--recorder-from', '--recorder-reach']) slot.style.removeProperty(property)
  }
  // Keep the inert picture through the existing pointer guard; the visible motion ends at 240 ms.
  const timer = setTimeout(done, 300)
  return done
}

export function useRecorderSwap(slot: RefObject<HTMLDivElement | null>, recording: boolean, route: string) {
  const reduced = useReducedMotion()
  // Start can open its note while the same recorder is still arriving.
  const destination = recording ? undefined : route
  const shown = useRef(recording)
  const before = useRef<ReturnType<typeof recorderSnapshot>>(undefined)
  if (shown.current !== recording && slot.current && !reduced) before.current = recorderSnapshot(slot.current)
  useLayoutEffect(() => {
    if (shown.current === recording) return
    shown.current = recording
    const snapshot = before.current; before.current = undefined
    if (!reduced && slot.current && snapshot) return swapRecorder(slot.current, snapshot)
  }, [slot, recording, destination, reduced])
}
