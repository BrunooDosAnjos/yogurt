import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { helperPath } from '../calendar'
import { pressPaste, type PasteResult } from './paste'

type Ready = number | 'copy' | undefined
type CloseResult = 'ok' | 'secure' | 'failed'
export type DictationDelivery = 'pasted' | 'copied' | 'secure' | 'failed'

/** A number identifies a staged paste. "copy" asks permission to replace the clipboard permanently. EOF restores. */
function openClipboard(text: string, mode: 'temporary' | 'copy') {
  const proc = spawn(helperPath(), ['dictation-clipboard', mode], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const lines = createInterface({ input: proc.stdout })
  let announce!: (owner?: Ready) => void
  const ready = new Promise<Ready>(resolve => { announce = resolve })
  lines.once('line', line => {
    if (line === 'copy') announce('copy')
    else announce(/^\d+$/.test(line) ? Number(line) : undefined)
  })
  const done = new Promise<CloseResult>((resolve) => {
    proc.once('error', () => { announce(); resolve('failed') })
    proc.once('close', code => {
      lines.close()
      announce()
      if (code === 3) resolve('secure')
      else resolve(code === 0 ? 'ok' : 'failed')
    })
  })
  proc.stdin.on('error', () => announce())
  proc.stdin.write(JSON.stringify(text) + '\n')
  return {
    ready,
    close(keep = false) {
      if (!proc.stdin.writableEnded) proc.stdin.end(keep ? 'keep\n' : undefined)
      return done
    },
  }
}

export function createDictationClipboard(open = openClipboard, paste = pressPaste) {
  // A subsequent dictation must wait until the previous clipboard is restored or committed.
  let idle: Promise<unknown> = Promise.resolve()
  function queue<T>(work: () => Promise<T>) {
    const result = idle.then(work)
    idle = result.catch(() => {})
    return result
  }
  return {
    paste(text: string, signal: AbortSignal, beforePaste: () => void): Promise<DictationDelivery> {
      // The caller can close on delivery while the queue still owns the snapshot.
      let delivered!: (result: DictationDelivery) => void
      const completion = new Promise<DictationDelivery>(resolve => { delivered = resolve })
      void queue(async (): Promise<DictationDelivery> => {
        if (signal.aborted) return 'failed'
        const lease = open(text, 'temporary')
        const cancel = () => { void lease.close() }
        signal.addEventListener('abort', cancel, { once: true })
        let result: PasteResult = 'failed'
        let keep = false
        let closed: CloseResult
        try {
          const owner = await lease.ready
          if (!signal.aborted && owner === 'copy') keep = true
          if (!signal.aborted && typeof owner === 'number') {
            beforePaste()
            result = await paste(process.platform, signal, owner).catch(() => 'failed' as const)
            if (result === 'pasted') {
              signal.removeEventListener('abort', cancel)
              delivered(result)
              // Some apps read asynchronously. Finishing the dictation must not shorten this lease.
              await delay(800)
            } else keep = result === 'failed'
          }
        } finally {
          signal.removeEventListener('abort', cancel)
          closed = await lease.close(keep && !signal.aborted)
        }
        if (result === 'pasted') {
          if (closed !== 'ok') console.warn('DICTATION clipboard-restore-failed')
          return result
        }
        if (closed === 'secure' || result === 'secure') return 'secure'
        return keep && !signal.aborted && closed === 'ok' ? 'copied' : 'failed'
      }).then(delivered, () => delivered('failed'))
      return completion
    },
    copy(text: string) {
      return queue(async () => {
        const lease = open(text, 'copy')
        const owner = await lease.ready
        const closed = await lease.close()
        return typeof owner === 'number' && closed === 'ok'
      })
    },
  }
}
