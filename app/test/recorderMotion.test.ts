import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { recorderSnapshot, swapRecorder, useRecorderSwap } from '../src/renderer/src/useRecorderSwap'
import { motion } from '../src/renderer/src/motion'

const hooks = vi.hoisted(() => ({ refs: [] as { current: any }[], index: 0, reduced: false, effect: () => undefined as void | (() => void) }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (current: unknown) => hooks.refs[hooks.index++] ?? (hooks.refs[hooks.index - 1] = { current }),
  useLayoutEffect: (effect: typeof hooks.effect) => { hooks.effect = effect },
}))
vi.mock('../src/renderer/src/motion', async original => ({ ...await original<typeof import('../src/renderer/src/motion')>(), useReducedMotion: () => hooks.reduced }))

function part(width: number, children: any[] = []): any {
  return { computed: { color: 'rgb(255, 255, 255)', borderColor: 'rgba(255, 255, 255, 0.15)', opacity: '1' },
    style: { setProperty: vi.fn(), removeProperty: vi.fn(), inlineSize: '', opacity: '', transition: '' },
    classList: { add: vi.fn() }, dataset: {}, inert: false,
    getBoundingClientRect: () => ({ width }), querySelectorAll: () => children,
    removeAttribute: vi.fn(), setAttribute: vi.fn(), remove: vi.fn(),
    animate: vi.fn(() => ({ cancel: vi.fn() })),
  }
}
function setup(from = 198, to = 145) {
  const oldGlyph = part(0), glyph = part(0), copyGlyph = part(0)
  const old = part(from, [oldGlyph]), current = part(to, [glyph]), picture = part(from, [copyGlyph])
  old.cloneNode = vi.fn(() => picture)
  const slot = part(from)
  slot.querySelector = (selector: string) => selector.includes(':not') ? old : null
  const snapshot = recorderSnapshot(slot)!
  slot.getBoundingClientRect = () => ({ width: to }); slot.firstElementChild = current; slot.append = vi.fn()
  return { slot, snapshot, old, current, picture, glyph, copyGlyph }
}
beforeEach(() => {
  vi.useFakeTimers(); hooks.refs = []; hooks.index = 0; hooks.reduced = false
  vi.stubGlobal('getComputedStyle', (element: any) => element.computed)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('hands over glyphs at 90 and 60+180 ms, retaining one inert, unnamed picture only during the swap', () => {
  const { slot, snapshot, current, picture, glyph, copyGlyph } = setup()
  const cleanup = swapRecorder(slot, snapshot)
  expect(slot.dataset.recorderSwap).toBe('in')
  expect(slot.style.inlineSize).toBe('145px')
  expect(slot.style.setProperty).toHaveBeenCalledWith('--recorder-reach', '53px')
  expect(picture.inert).toBe(true)
  expect(picture.setAttribute).toHaveBeenCalledWith('aria-hidden', 'true')
  for (const element of [picture, copyGlyph]) for (const attribute of ['id', 'data-testid']) expect(element.removeAttribute).toHaveBeenCalledWith(attribute)
  expect(picture.animate).toHaveBeenCalledWith([{ color: 'rgb(255, 255, 255)' }, { color: 'transparent' }], { duration: 90, easing: motion.ease, fill: 'forwards' })
  expect(copyGlyph.animate.mock.calls[0][0][1]).toEqual({ color: 'transparent', borderColor: 'transparent' })
  expect(current.animate).toHaveBeenCalledWith([{ color: 'transparent' }, { color: 'rgb(255, 255, 255)' }], { delay: 60, duration: 180, easing: motion.ease, fill: 'backwards' })
  vi.advanceTimersByTime(299); expect(picture.remove).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1); expect(picture.remove).toHaveBeenCalledOnce()
  expect(slot.dataset.recorderSwap).toBeUndefined()
  for (const element of [picture, copyGlyph, current, glyph]) expect(element.animate.mock.results[0].value.cancel).toHaveBeenCalledOnce()
  expect(slot.style.removeProperty).toHaveBeenCalledWith('inline-size')
  cleanup()
})

it('a reversal takes the drawn width, opacity and partial glyphs instead of flashing them at full strength', () => {
  const { slot, old, current, picture } = setup(145, 198)
  const fading = part(198); fading.computed.opacity = '0.38'
  slot.dataset.recorderSwap = 'out'
  slot.getBoundingClientRect = () => ({ width: 171 })
  slot.querySelector = (selector: string) => selector.includes(':not') ? old : fading
  old.computed = { ...old.computed, color: 'rgba(255, 255, 255, 0.16)', opacity: '0.62' }
  const snapshot = recorderSnapshot(slot)!
  expect(snapshot).toMatchObject({ width: 171, control: .62, underneath: .38 })
  slot.getBoundingClientRect = current.getBoundingClientRect
  const cleanup = swapRecorder(slot, snapshot)
  expect(slot.dataset.recorderSwap).toBe('out')
  expect(picture.animate.mock.calls[0][0][0]).toEqual({ color: 'rgba(255, 255, 255, 0.16)' })
  cleanup()
  expect(picture.remove).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(300)
  expect(picture.remove).toHaveBeenCalledOnce()
})

it('reduced motion swaps instantly, and loading or navigation alone never creates a picture', () => {
  const { slot, old } = setup()
  const render = (recording: boolean, route = '/note/a') => { hooks.index = 0; useRecorderSwap({ current: slot }, recording, route); return hooks.effect() }
  render(true); render(true, '/chat')
  expect(old.cloneNode).toHaveBeenCalledOnce() // setup's snapshot only
  hooks.reduced = true
  render(false)
  expect(old.cloneNode).toHaveBeenCalledOnce()
  expect(slot.append).not.toHaveBeenCalled()
})

it.each([false, true])('follows the recorder width through Pause, Resume, Stop and Resume recording (reduced=%s)', reduced => {
  const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
  const rule = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)].find(([, head]) => head.trim().endsWith(selector))?.[2] ?? ''
  const px = (body: string, name: string, fallback = 0) => Number(body.match(new RegExp(`(?:^|;)\\s*${name}:(-?[\\d.]+)(?:px)?(?:;|$)`))?.[1] ?? fallback)
  const icon = rule('.recording-return-icon'), pausedIcon = rule('.workspace-recorder[data-paused=true] .recording-return-icon')
  const pausedMargin = px(rule('.workspace-recorder[data-paused=true]'), 'margin-inline-start')
  const pausedWidth = 198 - px(icon, 'inline-size') + px(pausedIcon, 'inline-size', px(icon, 'inline-size')) + px(pausedIcon, 'margin-inline-start')
  const widths: number[] = [], controls: number[] = []
  const slot = part(198)
  let current = part(198), width = 198
  current.cloneNode = () => part(width)
  slot.querySelector = (selector: string) => selector.includes(':not') ? current : null
  slot.getBoundingClientRect = () => ({ width }); slot.append = vi.fn()
  hooks.reduced = reduced
  for (const state of ['record', 'pause', 'resume', 'pause', 'stop', 'resume recording']) {
    hooks.index = 0
    useRecorderSwap({ current: slot }, state !== 'stop', '/note/sample')
    const control = state === 'stop' ? 173.40625 : state === 'pause' ? pausedWidth : 198
    width = control + (state === 'pause' ? pausedMargin : 0)
    current = part(control); current.cloneNode = () => part(control); slot.firstElementChild = current
    const cleanup = hooks.effect()
    expect(width).toBe(control) // No reserved blank space outside the recorder.
    widths.push(width); controls.push(control)
    if (state === 'stop' || state === 'resume recording') {
      if (reduced) expect(slot.dataset.recorderSwap).toBeUndefined()
      else expect(slot.style.inlineSize).toBe(`${control}px`)
    }
    vi.advanceTimersByTime(300); cleanup?.()
  }
  expect(widths).toEqual([198, 174, 198, 174, 173.40625, 198])
  expect(controls).toEqual(widths)
  expect(slot.append).toHaveBeenCalledTimes(reduced ? 0 : 2)
  expect(css).toContain('transition:inline-size var(--dur-surface) var(--ease-out)')
  expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\s*\{\s*\.workspace-recorder,\.recording-return-icon,\.workspace-recorder \.swap>\* \{ transition:none; \}/)
})
