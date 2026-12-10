import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { AnswerText } from '../src/renderer/src/components/AnswerText'
import type { Popover } from '@base-ui/react/popover'
import { citationRegion, inCitationBridge, useCitationIntent } from '../src/renderer/src/useCitationIntent'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: vi.fn(), useId: vi.fn(), useLayoutEffect: vi.fn(), useMemo: vi.fn(), useRef: vi.fn(), useState: vi.fn() }))
let cleanup: (() => void) | undefined
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals() })

function harness() {
  const states: unknown[] = [], refs: Array<{ current: unknown }> = []
  const effects: Array<() => void> = []
  let stateIndex = 0, refIndex = 0
  const trigger = { id: 'first', getAttribute: () => 'popup', matches: vi.fn(() => false), focus: vi.fn() }
  const popup = { contains: vi.fn(() => false), matches: vi.fn(() => false) }
  const doc = { activeElement: null as unknown, getElementById: (id: string) => id === 'first' ? trigger : id === 'popup' ? popup : null }
  vi.stubGlobal('document', doc)
  vi.mocked(useId).mockReturnValue('answer')
  vi.mocked(useLayoutEffect).mockImplementation(effect => { effects.push(effect) })
  vi.mocked(useMemo).mockImplementation(fn => fn())
  vi.mocked(useRef).mockImplementation(initial => refs[refIndex++] ?? (refs[refIndex - 1] = { current: initial }) as never)
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (next: unknown) => void] => {
    const i = stateIndex++
    if (!(i in states)) states[i] = initial
    return [states[i], next => { states[i] = next }]
  })
  const render = () => {
    stateIndex = 0; refIndex = 0; effects.length = 0
    return AnswerText({ md: 'A decision.', live: false, sources: [], onSource: vi.fn() }) as ReactElement<Popover.Root.Props>
  }
  const change = (next: boolean, reason: Popover.Root.ChangeEventReason, id = 'first') => {
    const cancel = vi.fn()
    render().props.onOpenChange!(next, { reason, trigger: { id }, event: { detail: 1 }, cancel } as unknown as Popover.Root.ChangeEventDetails)
    return { open: render().props.open, triggerId: render().props.triggerId, cancel }
  }
  const close = vi.fn(), unmount = vi.fn()
  const commit = () => {
    const root = render()
    close.mockImplementation(() => root.props.onOpenChange!(false, { reason: 'imperative-action', cancel: vi.fn() } as unknown as Popover.Root.ChangeEventDetails))
    root.props.actionsRef!.current = { close, unmount }
    effects.forEach(effect => effect())
    return render().props
  }
  return { change, commit, close, unmount, doc, popup, trigger }
}

it('pins even a patient click on a hover preview, ignores hover exits, and toggles on the next press', () => {
  const h = harness()
  expect(h.change(true, 'trigger-hover').open).toBe(true)
  const press = h.change(false, 'trigger-press')
  expect(press.cancel).toHaveBeenCalledOnce()
  expect(press.open).toBe(true)
  expect(h.change(false, 'trigger-hover').open).toBe(true)
  expect(h.change(false, 'focus-out').open).toBe(true)
  expect(h.change(false, 'trigger-press').open).toBe(false)
})

it.each(['escape-key', 'outside-press'] as const)('%s dismisses a pinned citation', reason => {
  const h = harness()
  h.change(true, 'trigger-press')
  expect(h.change(false, reason).open).toBe(false)
  expect(h.change(true, 'trigger-hover', 'second').triggerId).toBe('second')
})

it('does not let another hover replace a pinned source, but another press can', () => {
  const h = harness()
  h.change(true, 'trigger-press')
  expect(h.change(true, 'trigger-hover', 'second').triggerId).toBe('first')
  expect(h.change(true, 'trigger-press', 'second').triggerId).toBe('second')
})

it('keeps a hovered preview open while the trigger or popup has focus', () => {
  const h = harness()
  h.change(true, 'trigger-hover')
  h.doc.activeElement = h.trigger
  expect(h.change(false, 'trigger-hover').open).toBe(true)
  h.doc.activeElement = null; h.popup.contains.mockReturnValue(true)
  expect(h.change(false, 'trigger-hover').open).toBe(true)
  h.popup.contains.mockReturnValue(false)
  expect(h.change(false, 'trigger-hover').open).toBe(false)
})

it('focus leaving a hovered popup does not close it until the pointer leaves too', () => {
  const h = harness()
  h.change(true, 'trigger-hover'); h.popup.matches.mockReturnValue(true)
  expect(h.change(false, 'focus-out').open).toBe(true)
  h.popup.matches.mockReturnValue(false)
  expect(h.change(false, 'focus-out').open).toBe(false)
})

it('closes through the popover API when a streamed citation removes its pinned trigger', () => {
  const h = harness()
  h.change(true, 'trigger-press')
  h.doc.getElementById = () => null
  expect(h.commit().open).toBe(false)
  expect(h.close).toHaveBeenCalledOnce()
  expect(h.commit().triggerId).toBe(null)
  expect(h.unmount).toHaveBeenCalledOnce()
  expect(h.change(true, 'trigger-hover', 'second').open).toBe(true)
})

// Supply geometry and hit targets; the real hook and hover timers handle every path.
function pointerHarness() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const listeners = new Map<string, (event: any) => void>()
  const elements = new Map<string, Target>()
  let pointer: Target | null = null, selected = false
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top })
  class Target {
    dataset: Record<string, string> = { intentOwner: 'answer' }
    isConnected = true
    ownerDocument = doc
    children: Target[] = []
    box = rect(0, 0, 0, 0)
    classList = { contains: (name: string) => this.classes.includes(name) }
    constructor(public id: string, public classes: string[] = [], public parent: Target | null = null) { elements.set(id, this); parent?.children.push(this) }
    contains(target: Target | null): boolean { return !!target && (target === this || this.children.some(child => child.contains(target))) }
    closest(selector: string): Target | null { return this.classes.includes(selector.slice(1)) ? this : this.parent?.closest(selector) ?? null }
    matches(selector: string) { return selector === ':hover' ? this.contains(pointer) : doc.activeElement === this }
    getAttribute() { return state.triggerId === this.id ? 'card' : null }
    getBoundingClientRect() { return this.box }
    querySelectorAll(selector: string): Target[] { return this === card ? [visible] : this.children.filter(child => child.classes.includes(selector.slice(1))) }
  }
  const doc = {
    activeElement: null as Target | null,
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelectorAll: () => [...elements.values()].filter(e => e.classes.includes('citation-passage')),
    getSelection: () => ({ isCollapsed: !selected, rangeCount: 1, getRangeAt: () => ({ intersectsNode: () => selected }) }),
    addEventListener: (name: string, handler: (event: any) => void) => listeners.set(name, handler),
    removeEventListener: (name: string) => listeners.delete(name),
  }
  vi.stubGlobal('document', doc); vi.stubGlobal('Element', Target); vi.stubGlobal('Node', Target)
  const claim = new Target('claim', ['citation-passage', 'citation-claim'])
  const text = new Target('text', [], claim)
  const chips = [1, 2].map(n => { const chip = new Target(`chip-${n}`, ['citation-passage', 'citation-chip'], claim); chip.dataset.sourceNumber = String(n); return chip })
  const face = new Target('face', [], chips[1])
  const card = new Target('card'), visible = new Target('visible'), outside = new Target('outside')
  visible.dataset.citationNumber = '1'
  claim.box = rect(683, 386, 1127, 425)
  chips[0].box = rect(727, 403, 751, 427); chips[1].box = rect(751, 403, 775, 427)
  card.box = rect(705, 433, 1105, 610)
  const close = vi.fn(() => { state.open = false })
  const show = vi.fn((id: string, pin: boolean) => { state.open = true; state.triggerId = id; state.pinned = pin ? id : null; visible.dataset.citationNumber = elements.get(id)?.dataset.sourceNumber ?? '1' })
  const state = { owner: 'answer', enabled: true, open: false, pinned: null as string | null, triggerId: null as string | null, show, close }
  vi.mocked(useRef).mockImplementation(initial => ({ current: initial }) as never)
  vi.mocked(useEffect).mockImplementation(effect => { cleanup = effect() || undefined })
  const intent = useCitationIntent(state)
  const event = (type: string, target: Target, extra = {}) => listeners.get(type)?.({ target, buttons: 0, clientX: 741, clientY: 398, ...extra })
  const move = (target: Target, x = 741, y = 398) => { pointer = target; event('pointermove', target, { clientX: x, clientY: y }) }
  return { claim, text, chips, face, card, outside, move, event, state, show, close, intent, doc, select: () => { selected = true; event('selectionchange', text) } }
}

it.each(['text', 'chip'])('keeps the initial %s dwell deadline despite small pointer movements', from => {
  const h = pointerHarness(), target = from === 'text' ? h.text : h.chips[0]
  h.move(target)
  for (let i = 0; i < 5; i++) { vi.advanceTimersByTime(100); h.move(target, 742 + i, 398) }
  vi.advanceTimersByTime(99); expect(h.state.open).toBe(false)
  vi.advanceTimersByTime(1); expect(h.state.open).toBe(true)
})

it.each(['text', 'chip'])('protects %s travel through the bridge, into the card, and back', from => {
  const h = pointerHarness(), target = from === 'text' ? h.text : h.chips[0]
  h.move(target); vi.advanceTimersByTime(600)
  h.move(h.outside, 760, 430); vi.advanceTimersByTime(700)
  expect(h.state.open).toBe(true)
  h.move(h.card, 900, 500); vi.advanceTimersByTime(1500)
  h.move(h.outside, 760, 430); vi.advanceTimersByTime(500)
  h.move(target); vi.advanceTimersByTime(500)
  expect(h.close).not.toHaveBeenCalled()
  h.move(h.outside, 40, 1080); vi.advanceTimersByTime(299)
  expect(h.state.open).toBe(true)
  h.move(h.card); vi.advanceTimersByTime(500)
  expect(h.state.open).toBe(true)
  h.move(h.outside, 40, 1080); vi.advanceTimersByTime(150)
  h.move(h.outside, 41, 1080); vi.advanceTimersByTime(150)
  expect(h.state.open).toBe(false)
})

it.each([300, 1200])('keeps the same card through a %i ms text path across both chips', duration => {
  const h = pointerHarness()
  h.move(h.text); vi.advanceTimersByTime(600)
  for (let step = 1; step <= 24; step++) {
    const x = 741 + (905 - 741) * step / 24, y = 398 + (521.5 - 398) * step / 24
    h.move(step === 1 ? h.text : step === 2 ? h.chips[0] : step === 3 ? h.face : y < 433 ? h.outside : h.card, x, y)
    vi.advanceTimersByTime(duration / 24)
    expect(h.state.open, `step ${step}`).toBe(true)
    expect(h.state.triggerId).toBe('claim')
  }
  vi.advanceTimersByTime(1000)
  expect(h.show).toHaveBeenCalledTimes(1)
  expect(h.close).not.toHaveBeenCalled()
})

it('keeps the visible source a no-op and switches only after a stationary warm dwell', () => {
  const h = pointerHarness()
  h.move(h.text); vi.advanceTimersByTime(600)
  h.move(h.chips[0]); vi.advanceTimersByTime(1200)
  expect(h.show).toHaveBeenCalledTimes(1)
  h.move(h.chips[1]); vi.advanceTimersByTime(179)
  expect(h.state.triggerId).toBe('claim'); expect(h.close).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1); expect(h.state.triggerId).toBe('chip-2')
  h.move(h.chips[0]); vi.advanceTimersByTime(100); h.move(h.text); vi.advanceTimersByTime(500)
  expect(h.state.triggerId).toBe('chip-2')
  h.move(h.chips[0], 730, 415)
  for (let x = 735; x <= 750; x += 5) { vi.advanceTimersByTime(100); h.move(h.chips[0], x, 415) }
  vi.advanceTimersByTime(179); expect(h.state.triggerId).toBe('chip-2')
  vi.advanceTimersByTime(1); expect(h.state.triggerId).toBe('chip-1')
  expect(h.close).not.toHaveBeenCalled()
})

it('ignores pass-through, restarts canceled intent, and still yields to selection, scrolling and pins', () => {
  const h = pointerHarness()
  h.move(h.text); vi.advanceTimersByTime(300); h.move(h.outside, 40, 1080); vi.advanceTimersByTime(1000)
  expect(h.state.open).toBe(false)
  h.move(h.text); vi.advanceTimersByTime(200)
  h.event('pointerdown', h.text, { buttons: 1 }); h.event('pointerup', h.text)
  h.move(h.text); vi.advanceTimersByTime(600); expect(h.state.open).toBe(true)
  h.event('wheel', h.outside); expect(h.state.open).toBe(false)
  vi.advanceTimersByTime(300); h.move(h.text); vi.advanceTimersByTime(600)
  h.select(); expect(h.state.open).toBe(false)
  h.state.open = true; h.state.pinned = 'claim'
  h.move(h.chips[1]); vi.advanceTimersByTime(1000); h.move(h.outside, 40, 1080); vi.advanceTimersByTime(1000)
  expect(h.state.triggerId).toBe('claim'); expect(h.state.open).toBe(true)
})

it('protects the whole claim and chip targets with a bridge on all four sides', () => {
  const h = pointerHarness()
  const region = citationRegion(h.chips[1] as unknown as HTMLElement)
  expect(region).toEqual({ left: 683, right: 1127, top: 386, bottom: 427 })
  expect(region).toEqual(citationRegion(h.claim as unknown as HTMLElement))
  expect(inCitationBridge(760, 430, region, h.card.box)).toBe(true)
  const a = { left: 100, right: 180, top: 100, bottom: 120 }
  for (const [b, point] of [
    [{ left: 80, right: 320, top: 140, bottom: 260 }, [120, 130]],
    [{ left: 80, right: 320, top: 0, bottom: 80 }, [120, 90]],
    [{ left: 200, right: 320, top: 80, bottom: 260 }, [190, 120]],
    [{ left: 0, right: 80, top: 80, bottom: 260 }, [90, 120]],
  ] as const) {
    expect(inCitationBridge(point[0], point[1], a, b)).toBe(true)
    expect(inCitationBridge(500, 500, a, b)).toBe(false)
  }
  expect(inCitationBridge(0, 0, a, a)).toBe(false)
})
