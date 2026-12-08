import { expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MeetingCard } from '../src/shared/types'
import { PastCard } from '../src/renderer/src/screens/Home'

vi.mock('../src/renderer/src/components/FolderPicker', () => ({
  FolderPicker: () => null,
  FolderChip: ({ rowFolders, children }: { rowFolders: MeetingCard['folders']; children: ReactNode }) => rowFolders?.length ? children : createElement('button', { 'data-testid': 'row-suggestion' }, 'Suggested folder'),
}))
const meeting: MeetingCard = { id: 'meeting', title: 'Planning', state: 'done', startedAt: 1, endedAt: 60001, attendees: [], folders: [], preview: '', eventId: null, app: null, language: null, titleSource: 'user' }
const render = (props: Partial<Parameters<typeof PastCard>[0]> = {}) => renderToStaticMarkup(createElement(PastCard, { c: meeting, me: '', onOpen() {}, ...props }))

it('places the suggestion beside the meeting button without nesting interactive controls', () => {
  const html = render()
  expect(html).toContain('data-testid="row-suggestion"')
  expect(html.indexOf('</button>')).toBeLessThan(html.indexOf('data-testid="row-suggestion"'))
  let depth = 0
  for (const [tag] of html.matchAll(/<\/?button\b[^>]*>/g)) {
    depth += tag.startsWith('</') ? -1 : 1
    expect(depth).toBeLessThanOrEqual(1)
  }
  expect(depth).toBe(0)
})

it('does not offer suggestions for filed meetings, trash, loading rows or lists without folder pills', () => {
  const folder = { id: 'folder', name: 'Planning', icon: 'folder' as const, color: 'violet' as const, count: 1 }
  for (const props of [{ c: { ...meeting, folders: [folder] } }, { fixed: true }, { loading: true }, { showFolders: false }]) {
    expect(render(props)).not.toContain('data-testid="row-suggestion"')
  }
  expect(render({ c: { ...meeting, folders: [folder] } })).toContain('data-testid="past-note-folder"')
})

it.each([
  [{ transcriptionState: 'transcribing' as const }, 'Transcribing…'],
  [{ transcriptionState: 'done' as const, noteProgress: 'transcribing' as const }, 'Transcribing…'],
  [{ transcriptionState: 'done' as const, noteProgress: 'summarizing' as const }, 'Summarizing…'],
  [{ transcriptionState: 'waiting-model' as const }, 'Waiting'],
])('keeps people and time while showing inline work: %j', (work, label) => {
  const html = render({ c: { ...meeting, attendees: [{ name: 'Mina Park', email: null }, { name: 'Alex River', email: null }], ...work } })
  expect(html).toContain('Mina, Alex')
  expect(html).toContain(label)
  expect(html.indexOf('Mina, Alex')).toBeLessThan(html.indexOf(label))
  expect(html.indexOf(label)).toBeLessThan(html.indexOf('<time>'))
  expect(html).toContain('data-testid="past-note-duration">1 min')
})

it.each(['manual', 'stopped', 'error', 'done'] as const)('keeps only people for transcription outcome %s', transcriptionState => {
  const html = render({ c: { ...meeting, transcriptionState } })
  expect(html).toContain('Personal notes')
  expect(html).not.toContain('meeting-progress')
  expect(html).toContain('<time>')
  expect(html).toContain('data-testid="past-note-duration">1 min')
})

it('clears finished work and preserves the time and duration through all phases', () => {
  for (const noteProgress of ['transcribing', 'summarizing', undefined] as const) {
    const html = render({ c: { ...meeting, transcriptionState: 'done', noteProgress } })
    expect(html).toContain('Personal notes')
    expect(html).toContain('<time>')
    expect(html).toContain('data-testid="past-note-duration">1 min')
    expect(html.includes('meeting-progress')).toBe(!!noteProgress)
  }
})

it('keeps main recording, paused, trash-date and loading metadata', () => {
  for (const paused of [undefined, true] as const) {
    const html = render({ c: { ...meeting, state: 'recording', paused, noteProgress: 'transcribing' } })
    expect(html).toContain('meeting-live-label')
    expect(html).not.toContain('meeting-progress')
    expect(html).not.toContain('<time>')
  }
  expect(render({ when: 'Yesterday' })).toContain('<time>Yesterday</time>')
  expect(render({ loading: true, c: { ...meeting, noteProgress: 'summarizing' } })).not.toContain('Summarizing…')
})
