import { chunker, PARTIAL_GAP_MS, SLOW_PARTIAL_MS, type Chunk } from '../asr/chunker'

/** Best-effort words for the pill only. Nothing is queued, delivered or saved. */
export function createDictationPreview(d: {
  ready(): boolean
  read(samples: Float32Array, signal: AbortSignal): Promise<string>
  send(text: string): void
}) {
  let stopped = false, reading: AbortController | undefined
  let lastEnd = -Infinity, lastStarted = -Infinity, slow = false
  const words = new Map<number, string>()
  const partial = (c: Chunk) => {
    if (stopped || reading || !d.ready()) return
    if (slow) { slow = false; return }
    const end = c.startMs + c.samples.length / 16
    if (end - lastEnd < PARTIAL_GAP_MS || Date.now() - lastStarted < PARTIAL_GAP_MS) return
    lastEnd = end
    lastStarted = Date.now()
    const controller = reading = new AbortController()
    void d.read(c.samples, controller.signal).then(text => {
      if (stopped || controller.signal.aborted || !d.ready() || !text.trim()) return
      words.set(c.startMs, text.trim())
      // Only the two most recent phrases need to travel to the small pill.
      while (words.size > 2) words.delete(words.keys().next().value!)
      d.send([...words.values()].join(' '))
    }).catch(() => { /* A preview may fail silently; the final read still runs. */ }).finally(() => {
      slow = Date.now() - lastStarted > SLOW_PARTIAL_MS
      reading = undefined
    })
  }
  const cut = chunker(partial, partial)
  return {
    push(ms: number, samples: Float32Array) { if (!stopped) cut.push('me', ms, samples) },
    stop() { stopped = true; reading?.abort(); words.clear() },
  }
}
