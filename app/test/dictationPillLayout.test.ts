import { useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DictationPill } from '../src/renderer/src/windows/Dictation'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: vi.fn(), useLayoutEffect: vi.fn() }))
beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

function fixture(direction = 'ltr', screen = 500) {
  let measured = 129, painted = 207, width = '', resized!: ResizeObserverCallback
  const writes = vi.fn((value: string) => { width = value })
  const words = { getBoundingClientRect: () => ({ width: measured }) }
  const viewport = { scrollLeft: 0, dataset: {} as Record<string, string>,
    get clientWidth() { return Math.max(0, painted - 78) },
    get scrollWidth() { return Math.max(measured, this.clientWidth) },
  }
  const pill = { style: { get width() { return width }, set width(value: string) { writes(value) }, removeProperty: vi.fn() },
    getBoundingClientRect: () => ({ width: painted }),
  }
  vi.stubGlobal('window', { innerWidth: screen })
  vi.stubGlobal('getComputedStyle', () => ({ direction }))
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resized = callback }
    observe() {} disconnect() {}
  })
  let cleanup: (() => void) | void
  const update = (text: string, textWidth: number) => {
    cleanup?.(); measured = textWidth
    vi.mocked(useRef).mockReset().mockReturnValueOnce({ current: null }).mockReturnValueOnce({ current: pill })
      .mockReturnValueOnce({ current: viewport }).mockReturnValueOnce({ current: words })
    vi.mocked(useLayoutEffect).mockClear()
    DictationPill({ view: { state: 'listening', text } })
    expect(vi.mocked(useLayoutEffect).mock.calls[0][1]).toEqual([text])
    cleanup = vi.mocked(useLayoutEffect).mock.calls[0][0]() as (() => void) | undefined
  }
  const resize = (target: object) => resized([{ target } as ResizeObserverEntry], {} as ResizeObserver)
  return { update, writes, pill, viewport,
    paint: (value: number) => { painted = value; resize(viewport) },
    font: (value: number) => { measured = value; resize(words) },
  }
}

it('grows on every phrase update and retains the beginning until the capsule reaches its cap', () => {
  const f = fixture()
  f.update('Let’s meet at the park', 129)
  expect(f.pill.style.width).toBe('207px')
  f.update('Let’s meet at the park around ten.', 196)
  expect(f.pill.style.width).toBe('274px')
  // The preceding phrase was 207 px; the new phrase is still growing into its space.
  expect(f.viewport.scrollLeft).toBe(0)
  expect(f.viewport.dataset.overflow).toBe('false')
  f.paint(274)
  f.update('Let’s meet at the park around ten. I’ll bring', 260)
  expect(f.pill.style.width).toBe('338px')
  f.paint(338)
  f.update('Let’s meet at the park around ten. I’ll bring coffee and the notes.', 420)
  expect(f.pill.style.width).toBe('360px')
  expect(f.viewport.scrollLeft).toBe(0)
  f.paint(360)
  expect(f.viewport.scrollLeft).toBe(420)
  expect(f.viewport.dataset.overflow).toBe('true')
})

it('does not retarget width during its own resize animation, but remeasures font changes', () => {
  const f = fixture()
  f.update('A longer phrase', 196)
  f.writes.mockClear()
  for (const width of [210, 230, 250, 274]) f.paint(width)
  expect(f.writes).not.toHaveBeenCalled()
  f.font(214)
  expect(f.writes).toHaveBeenCalledExactlyOnceWith('292px')
  f.font(214)
  expect(f.writes).toHaveBeenCalledOnce()
})

it.each(['ltr', 'rtl'])('follows the newest words at a narrow display cap in %s', direction => {
  const f = fixture(direction, 240)
  f.update(direction === 'rtl' ? 'בואו ניפגש בפארק בעשר' : 'Let’s meet at the park at ten', 400)
  f.paint(232)
  expect(f.viewport.scrollLeft).toBe(direction === 'rtl' ? -400 : 400)
  expect(f.viewport.dataset.overflow).toBe('true')
  f.update(direction === 'rtl' ? 'שלום' : 'Hello', 35)
  f.paint(113)
  expect(f.viewport.scrollLeft).toBe(0)
  expect(f.viewport.dataset.overflow).toBe('false')
})
