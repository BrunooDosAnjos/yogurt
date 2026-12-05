import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { helperPath } from '../calendar'
import { pressPaste, type PasteResult } from './paste'

/** The helper snapshots every native format before writing. Closing stdin restores its snapshot if it still owns the clipboard. */
function openClipboard(text: string, mode: 'temporary' | 'copy') {
  const proc = spawn(helperPath(), ['dictation-clipboard', mode], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const lines = createInterface({ input: proc.stdout })
  let announce!: (owner?: number) => void
  const ready = new Promise<number | undefined>(resolve => { announce = resolve })
  lines.once('line', (line) => announce(/^\d+$/.test(line) ? Number(line) : undefined))
  const done = new Promise<boolean>((resolve) => {
    proc.once('error', () => { announce(); resolve(false) })
    proc.once('close', (code) => { lines.close(); announce(); resolve(code === 0) })
  })
  proc.stdin.on('error', () => announce())
  proc.stdin.write(JSON.stringify(text) + '\n')
  return { ready, close() { if (!proc.stdin.writableEnded) proc.stdin.end(); return done } }
}

export function createDictationClipboard(open = openClipboard, paste = pressPaste) {
  // A subsequent dictation must snapshot the original clipboard, never the preceding dictation.
  let idle: Promise<unknown> = Promise.resolve()
  function queue<T>(work: () => Promise<T>) {
    const result = idle.then(work)
    idle = result.catch(() => {})
    return result
  }
  return {
    paste(text: string, signal: AbortSignal, beforePaste: () => void): Promise<PasteResult> {
      // The caller can close on delivery while the queue still owns the snapshot.
      let delivered!: (result: PasteResult) => void
      const completion = new Promise<PasteResult>(resolve => { delivered = resolve })
      void queue(async (): Promise<PasteResult> => {
        if (signal.aborted) return 'failed'
        const lease = open(text, 'temporary')
        const cancel = () => { void lease.close() }
        signal.addEventListener('abort', cancel, { once: true })
        let result: PasteResult = 'failed'
        try {
          const owner = await lease.ready
          if (owner !== undefined && !signal.aborted) {
            beforePaste()
            result = await paste(process.platform, signal, owner)
            if (result === 'pasted') {
              signal.removeEventListener('abort', cancel)
              delivered(result)
              // Some apps read asynchronously. Finishing the dictation must not shorten this lease.
              await delay(800)
            }
          }
        } finally {
          signal.removeEventListener('abort', cancel)
          if (!await lease.close()) {
            if (result === 'pasted') console.warn('DICTATION clipboard-restore-failed')
            else result = 'failed'
          }
        }
        return result
      }).then(delivered, () => delivered('failed'))
      return completion
    },
    copy(text: string) {
      return queue(async () => {
        const lease = open(text, 'copy')
        const owner = await lease.ready
        const closed = await lease.close()
        return owner !== undefined && closed
      })
    },
  }
}
