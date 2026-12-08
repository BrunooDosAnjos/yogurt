import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StartRecording } from '../src/renderer/src/components/StartRecording'
import type { WidgetView } from '../src/shared/types'

vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useContext: () => session, useLayoutEffect: vi.fn(), useState: (initial: unknown) => react.useState(initial === null ? { nodeType: 1 } : initial) }
})
vi.mock('react-dom', () => ({ createPortal: (children: unknown) => children }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
afterEach(() => vi.unstubAllGlobals())

const session = { view: undefined as WidgetView | null | undefined, recording: false }

it('uses the Workspace recording snapshot on every mount, including immediately after Stop', () => {
  const render = () => renderToStaticMarkup(createElement(StartRecording))
  session.view = undefined
  expect(render()).toBe('')
  session.view = { kind: 'recording' } as WidgetView; session.recording = true
  expect(render()).toBe('')
  session.recording = false // Stop releases the slot before the next process snapshot.
  expect(render()).toContain('<span class="recording-label">Record</span>')
  expect(render()).not.toContain('disabled')
  session.view = null
  expect(render()).toContain('<span class="recording-label">Record</span>')
})
