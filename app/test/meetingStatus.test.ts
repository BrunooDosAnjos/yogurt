import { describe, expect, it } from 'vitest'
import { meetingStatus } from '../src/shared/meetingStatus'
import { noteProgress } from '../src/shared/noteProgress'
import type { NoteStatus } from '../src/shared/types'

describe('meeting list work in progress', () => {
  it.each(['preparing', 'queued', 'transcribing'] as const)('shows active transcription: %s', transcriptionState => {
    expect(meetingStatus({ state: 'done', transcriptionState })).toEqual({ label: 'Transcribing…', spinning: true })
  })
  it.each(['waiting-model', 'waiting-recording'] as const)('keeps waiting a word without a spinner: %s', transcriptionState => {
    expect(meetingStatus({ state: 'done', transcriptionState })).toEqual({ label: 'Waiting', spinning: false })
  })
  it('uses the meeting page phase through transcript, speakers and summary, then clears it', () => {
    for (const [notes, label] of [
      [{ status: 'waiting', step: 'transcribing' }, 'Transcribing…'],
      [{ status: 'waiting' }, 'Summarizing…'],
      [{ status: 'waiting', step: 'loading' }, 'Summarizing…'],
      [{ status: 'writing' }, 'Summarizing…'],
      [{ status: 'done' }, undefined],
    ] as const) {
      expect(meetingStatus({ state: 'done', transcriptionState: 'done', noteProgress: noteProgress(notes) })?.label).toBe(label)
    }
  })
  it('keeps live rows separate, even with a stale notes phase', () => {
    expect(meetingStatus({ state: 'recording', transcriptionState: 'transcribing', noteProgress: 'summarizing' })).toBeUndefined()
  })
  it('gives finishing the transcript priority until the speakers are ready', () => {
    expect(meetingStatus({ state: 'done', transcriptionState: 'done', noteProgress: 'transcribing' })?.label).toBe('Transcribing…')
    expect(meetingStatus({ state: 'done', transcriptionState: 'transcribing', noteProgress: 'summarizing' })?.label).toBe('Transcribing…')
  })
  it.each(['idle', 'done', 'failed', 'empty', 'stopped'] satisfies NoteStatus[])('never presents a notes outcome: %s', status => {
    expect(noteProgress({ status })).toBeUndefined()
    for (const transcriptionState of [undefined, 'manual', 'stopped', 'error', 'done'] as const) {
      expect(meetingStatus({ state: 'done', transcriptionState, noteProgress: noteProgress({ status }) })).toBeUndefined()
    }
  })
})
