import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDictationPreview } from '../src/main/dictation/preview'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
function fixture(read = vi.fn(async (_samples: Float32Array, _signal: AbortSignal) => 'first words')) {
  let ms = 0, ready = true
  const send = vi.fn()
  const preview = createDictationPreview({ read, send, ready: () => ready })
  const feed = async (duration: number, level = .1) => {
    for (let n = 0; n < duration; n += 100) {
      await vi.advanceTimersByTimeAsync(100)
      preview.push(ms, new Float32Array(1600).fill(level)); ms += 100
    }
  }
  return { preview, read, send, feed, ready: (value: boolean) => { ready = value } }
}

it('waits for speech and readiness, and reads no more often than the meeting gap', async () => {
  const f = fixture()
  await f.feed(2000, 0)
  expect(f.read).not.toHaveBeenCalled()
  f.ready(false); await f.feed(800)
  expect(f.read).not.toHaveBeenCalled()
  f.ready(true); await f.feed(800)
  expect(f.read).toHaveBeenCalledOnce()
  await f.feed(800)
  expect(f.read).toHaveBeenCalledOnce()
  await f.feed(800)
  expect(f.read).toHaveBeenCalledTimes(2)
})

it('skips while busy and skips the next opportunity after a slow read, without a queue', async () => {
  const pending = deferred<string>()
  const f = fixture(vi.fn(() => pending.promise))
  await f.feed(800)
  await f.feed(900)
  expect(f.read).toHaveBeenCalledOnce()
  pending.resolve('first words'); await vi.advanceTimersByTimeAsync(0)
  expect(f.read).toHaveBeenCalledOnce()
  await f.feed(700)
  expect(f.read).toHaveBeenCalledOnce()
  await f.feed(800)
  expect(f.read).toHaveBeenCalledTimes(2)
})

it('replaces a provisional phrase, retains its predecessor, and bounds each read to fifteen seconds', async () => {
  const f = fixture()
  f.read.mockResolvedValueOnce('Let us').mockResolvedValueOnce("Let's meet")
  await f.feed(2500)
  expect(f.send).toHaveBeenLastCalledWith("Let's meet")
  await f.feed(1500, 0)
  f.read.mockResolvedValue('Tomorrow at ten.')
  await f.feed(800)
  await vi.advanceTimersByTimeAsync(0)
  expect(f.send).toHaveBeenLastCalledWith("Let's meet Tomorrow at ten.")
  await f.feed(40_000)
  expect(f.read.mock.calls.every(([audio]) => audio.length <= 15 * 16000)).toBe(true)
})

it('silently drops failures and aborted or no-longer-ready results', async () => {
  const pending = deferred<string>()
  const f = fixture(vi.fn(() => pending.promise))
  await f.feed(800)
  f.preview.stop()
  expect(f.read.mock.calls[0][1].aborted).toBe(true)
  pending.resolve('private provisional words'); await vi.advanceTimersByTimeAsync(0)
  await f.feed(3000)
  expect(f.send).not.toHaveBeenCalled()
  expect(f.read).toHaveBeenCalledOnce()
  const failed = fixture(vi.fn(async () => { throw new Error('private failure') }))
  await failed.feed(1000)
  expect(failed.send).not.toHaveBeenCalled()
  const unavailable = deferred<string>()
  const g = fixture(vi.fn(() => unavailable.promise))
  await g.feed(800); g.ready(false)
  unavailable.resolve('stale'); await vi.advanceTimersByTimeAsync(0)
  expect(g.send).not.toHaveBeenCalled()
})
