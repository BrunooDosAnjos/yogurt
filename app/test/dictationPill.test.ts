import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { DictationView } from '../src/shared/dictation'
import { DictationPill } from '../src/renderer/src/windows/Dictation'

const pill = (view: DictationView) => renderToStaticMarkup(createElement(DictationPill, { view }))

it('shows microphone levels only while listening and keeps the final preview during finishing', () => {
  expect(pill({ state: 'listening', text: '' })).toContain('dictation-wave')
  for (const text of ['', 'A sample phrase']) {
    const finishing = pill({ state: 'finishing', text })
    expect(finishing).toContain('Finishing…')
    expect(finishing).not.toContain('dictation-wave')
    if (text) expect(finishing).toContain(text)
  }
  const pasting = pill({ state: 'pasting', text: 'A sample phrase' })
  expect(pasting).toContain('A sample phrase')
  expect(pasting).not.toContain('Finishing…')
  expect(pill({ state: 'error', text: '', problem: 'microphone-blocked' })).not.toContain('dictation-wave')
})

it('shows a clipboard error only when copying actually failed', () => {
  const failed = pill({ state: 'error', text: '', problem: 'clipboard' })
  expect(failed).toContain('Couldn’t copy. Try again.')
  expect(failed).not.toContain('>Copied<')
})
