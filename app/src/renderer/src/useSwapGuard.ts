import { useRef, type KeyboardEvent, type MouseEvent } from 'react'

/** A new action under the pointer must not take the second click intended for the old one. */
export function useSwapGuard(value: unknown, active = true) {
  const last = useRef({ value, until: 0 })
  if (last.current.value !== value) last.current = { value, until: performance.now() + 300 }
  return {
    onClickCapture: (event: MouseEvent) => {
      if (active && performance.now() < last.current.until) { event.preventDefault(); event.stopPropagation() }
    },
    onKeyDownCapture: (event: KeyboardEvent) => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
    },
  }
}
