import { spawn } from 'node:child_process'
import { helperPath } from '../calendar'

/** The native helper exits when playback ends. On cancellation, wait for it to actually close before opening the mic. */
export function playDictationSound(cue: 'start' | 'done', signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const child = spawn(helperPath(), ['dictation-sound', cue], { stdio: 'ignore', windowsHide: true, signal, timeout: 5000 })
    child.on('error', () => { /* A missing or cancelled helper also emits close. */ })
    child.once('close', () => resolve())
  })
}
