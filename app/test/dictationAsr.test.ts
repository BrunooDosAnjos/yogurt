import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hookTranscription, readDictation, settleTranscription, stopTranscriptionServer, warmDictation } from '../src/main/asr'
import type { WhisperServer } from '../src/main/asr/server'
import type { Meeting } from '../src/main/store'

const reads = vi.hoisted(() => ({ whisper: vi.fn(), parakeet: vi.fn(), whisperFactory: vi.fn(), parakeetFactory: vi.fn() }))
vi.mock('../src/main/paths', async original => ({ ...await original<object>(), isFake: () => false }))
vi.mock('../src/main/asr/aec3', () => ({ loadAec3: async () => {}, aec3: () => null }))
vi.mock('../src/main/asr/transcribe', async original => ({ ...await original<object>(),
  createTranscriber: (...args: unknown[]) => { reads.whisperFactory(...args); return reads.whisper },
  createParakeetReader: (...args: unknown[]) => { reads.parakeetFactory(...args); return reads.parakeet },
}))
let dispose: () => void
beforeEach(() => {
  vi.clearAllMocks()
  reads.whisper.mockResolvedValue([{ text: 'full or provisional words' }])
  reads.parakeet.mockResolvedValue({ text: 'words', said: 'Words.', flagged: false })
})
afterEach(async () => { dispose?.(); await settleTranscription(); stopTranscriptionServer() })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const samples = new Float32Array(16000)
function fixture(parakeet = false) {
  let start!: (m: Meeting) => void
  const server = { ready: false, url: vi.fn(async () => { server.ready = true; return 'http://127.0.0.1:1' }),
    stop: vi.fn(async () => {}), kill: vi.fn(), wedged: vi.fn() }
  const make = vi.fn(() => server as unknown as WhisperServer)
  const store = { addSegments: vi.fn(), updateMeeting: vi.fn() }
  dispose = hookTranscription({ store, modelPath: () => '/fixture/model',
    parakeet: parakeet ? () => ({ model: '/fixture/parakeet', lid: '/fixture/lid' }) : undefined,
    server: make, send: vi.fn(), warn: vi.fn(), transcriber: async () => [],
    onStart: fn => { start = fn; return () => {} }, onStop: () => () => {},
  })
  return { server, make, store, start: () => start({ id: 'fictional', startedAt: 1 } as Meeting) }
}

it.each([false, true])('uses existing partial mode with parakeet=%s, without loading or saving', async parakeet => {
  const f = fixture(parakeet)
  expect(await readDictation(samples, { words: [], partial: true })).toBe('')
  expect(f.make).not.toHaveBeenCalled()
  await warmDictation()
  const result = await readDictation(samples, { words: [], partial: true })
  expect(result).toBe(parakeet ? 'Words.' : 'full or provisional words')
  expect(parakeet ? reads.parakeet : reads.whisper).toHaveBeenCalledWith(expect.objectContaining({ samples }), { partial: true })
  const factory = parakeet ? reads.parakeetFactory : reads.whisperFactory
  expect(await factory.mock.calls[0][0].recover('timeout')).toBe(false)
  expect(f.server.wedged).not.toHaveBeenCalled()
  expect(f.make).toHaveBeenCalledOnce()
  expect(f.store.addSegments).not.toHaveBeenCalled()
  expect(f.store.updateMeeting).not.toHaveBeenCalled()
})

it('aborts an in-flight preview for a final read and rejects further previews until it finishes', async () => {
  fixture(); await warmDictation()
  const provisional = deferred<Array<{ text: string }>>()
  const final = deferred<Array<{ text: string }>>()
  reads.whisper.mockReturnValueOnce(provisional.promise).mockReturnValueOnce(final.promise)
  const preview = readDictation(samples, { words: [], partial: true })
  const signal = reads.whisperFactory.mock.calls[0][0].signal as AbortSignal
  const delivered = readDictation(samples, { words: [] })
  expect(signal.aborted).toBe(true)
  expect(await readDictation(samples, { words: [], partial: true })).toBe('')
  expect(reads.whisper).toHaveBeenCalledTimes(2)
  provisional.resolve([{ text: 'stale provisional words' }])
  expect(await preview).toBe('')
  final.resolve([{ text: 'Final words.' }])
  expect(await delivered).toBe('Final words.')
})

it('aborts for a starting meeting and skips previews for the entire meeting session', async () => {
  const f = fixture(); await warmDictation()
  const pending = deferred<Array<{ text: string }>>()
  reads.whisper.mockReturnValueOnce(pending.promise)
  const preview = readDictation(samples, { words: [], partial: true })
  const signal = reads.whisperFactory.mock.calls[0][0].signal as AbortSignal
  f.start()
  expect(signal.aborted).toBe(true)
  pending.resolve([{ text: 'stale' }]); expect(await preview).toBe('')
  expect(await readDictation(samples, { words: [], partial: true })).toBe('')
  expect(reads.whisper).toHaveBeenCalledOnce()
})
