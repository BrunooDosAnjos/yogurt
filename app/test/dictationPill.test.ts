import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { DictationView } from '../src/shared/dictation'
import { DictationPill } from '../src/renderer/src/windows/Dictation'

const pill = (view: DictationView) => renderToStaticMarkup(createElement(DictationPill, { view, bars: [0.5] }))

it('shows microphone levels only while listening and keeps the final preview during finishing', () => {
  expect(pill({ state: 'listening', text: '' })).toContain('dictation-bars')
  for (const text of ['', 'A sample phrase']) {
    const finishing = pill({ state: 'finishing', text })
    expect(finishing).toContain('Finishing…')
    expect(finishing).not.toContain('dictation-bars')
    if (text) expect(finishing).toContain(text)
  }
  for (const view of [
    { state: 'saved', text: 'Sample', reason: 'failed', retained: true },
    { state: 'copied', text: '', offerPaste: true },
    { state: 'error', text: '', problem: 'microphone-blocked' },
  ] as const) expect(pill(view)).not.toContain('dictation-bars')
})
