import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MeetingReminderSetting } from '../src/renderer/src/components/MeetingReminderSetting'
import { PreCallStatus, PreparedRecording } from '../src/renderer/src/components/PreparedRecording'
import { LOCALES, setLanguage } from '../src/shared/i18n'
import { preCallCopy, type PreCallState } from '../src/shared/preCall'

const state: PreCallState = { meetingId: 'note', start: 180_000, phase: 'countdown', earlyStart: true }
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useContext: () => ({ view: null, recording: false }), useLayoutEffect: vi.fn() }))
vi.mock('react-dom', () => ({ createPortal: (children: unknown) => children }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
beforeEach(() => vi.stubGlobal('document', { getElementById: () => ({ nodeType: 1 }) }))
afterEach(() => { setLanguage('en'); vi.useRealTimers(); vi.unstubAllGlobals() })
const render = (state: PreCallState | null, starting = false) => renderToStaticMarkup(createElement(PreparedRecording, { state, starting, onStart() {}, onCancel() {} }))
  + (state ? renderToStaticMarkup(createElement(PreCallStatus, { state })) : '')

it.each(['countdown', 'waiting'] as const)('keeps start and cancel without routine %s status or an empty copy block', phase => {
  const html = render({ ...state, phase })
  expect(html).not.toMatch(/pre-call-status|pre-call-copy|role="timer"|Meeting starts in|Waiting for your call|Recording can start early|Recording waits for/)
  expect(html).toContain('Cancel automatic recording')
  expect(html).toContain('Start now')
  expect(html).toContain('recording-split')
  expect(html).toContain('More for “Start now”')
})

it('keeps the normal prepared note action without the duplicate microphone picker or early-start guidance', () => {
  expect(render(null)).toContain('Start recording')
  expect(render(null)).not.toContain('pre-call-status')
  expect(render({ ...state, earlyStart: false })).not.toContain('Recording waits for a detected call.')
  expect(render({ ...state, earlyStart: false })).not.toContain('Recording can start early')
  expect(render(state)).not.toContain('rec-mic-chip')
  expect(render({ ...state, phase: 'cancelled' })).not.toContain('Cancel automatic recording')
})

it.each([
  ['failed', 'Recording could not start automatically.'],
  ['changed', 'The calendar event changed, so recording is waiting.'],
  ['cancelled', 'Recording won’t start automatically.'],
] as const)('keeps the useful %s feedback', (phase, copy) => {
  const html = render({ ...state, phase })
  expect(html).toContain(copy)
  expect(html).toContain('role="status" aria-live="polite"')
  expect(html).not.toContain('Cancel automatic recording')
})

it('disables both parts of the split button while Starting', () => {
  const html = render(state, true)
  expect(html).toMatch(/data-testid="note-start"[^>]*disabled=""[^>]*aria-busy="true"/)
  expect(html).toMatch(/<button(?=[^>]*data-testid="recording-choices")(?=[^>]*disabled="")[^>]*>/)
  expect(html).toContain('Starting…')
})

it.each(['notDetermined', 'denied', 'error'] as const)('keeps the calendar connection path available for %s', calendar => {
  const html = renderToStaticMarkup(createElement(MeetingReminderSetting, { value: 'before-calendar', calendar, onChange() {}, onConnect() {} }))
  expect(html).toContain('Connect calendar')
  expect(html).toContain('<label for=')
  expect(html).toContain('aria-describedby=')
  expect(html.match(/<option /g)).toHaveLength(3)
  expect(html).not.toContain('disabled')
})

it('renders localized settings and prepared actions with intact accessible controls in every locale', () => {
  vi.useFakeTimers(); vi.setSystemTime(0)
  for (const locale of LOCALES) {
    setLanguage(locale.id)
    const controls = render(state)
    const setting = renderToStaticMarkup(createElement(MeetingReminderSetting, { value: 'before-calendar', calendar: 'notDetermined', onChange() {}, onConnect() {} }))
    const notification = preCallCopy('Project planning')
    expect(notification.body).toContain('Project planning')
    expect(notification.body).not.toContain('{meeting}')
    expect(controls).not.toContain('{time}')
    expect(controls).toContain('aria-label=')
    if (locale.id !== 'en') {
      expect(controls).not.toContain('Meeting starts in')
      expect(setting).not.toContain('Remind, join and record')
      expect(notification.title).not.toBe('Join your meeting and record')
      expect(notification.body).not.toContain('recording will start automatically')
      expect(notification.button).not.toBe('Join and record')
    }
  }
})
