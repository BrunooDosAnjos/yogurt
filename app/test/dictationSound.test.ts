import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { playDictationSound } from '../src/main/dictation/sound'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('../src/main/calendar', () => ({ helperPath: () => 'fixture-helper' }))

it.each(['start', 'done'] as const)('waits for the %s helper to close even when cancellation has already been reported', async cue => {
  const child = new EventEmitter(), controller = new AbortController()
  vi.mocked(spawn).mockReturnValueOnce(child as ReturnType<typeof spawn>)
  let quiet = false
  const playback = playDictationSound(cue, controller.signal).then(() => { quiet = true })
  expect(spawn).toHaveBeenLastCalledWith('fixture-helper', ['dictation-sound', cue],
    expect.objectContaining({ signal: controller.signal, stdio: 'ignore', windowsHide: true }))
  controller.abort()
  child.emit('error', new Error('aborted'))
  child.emit('exit', null, 'SIGTERM')
  await Promise.resolve()
  expect(quiet).toBe(false)
  child.emit('close', null, 'SIGTERM')
  await playback
  expect(quiet).toBe(true)
})

it('skips a cancelled sound that was still queued', async () => {
  vi.mocked(spawn).mockClear()
  await playDictationSound('start', AbortSignal.abort())
  expect(spawn).not.toHaveBeenCalled()
})
