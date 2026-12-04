import { afterEach, describe, expect, it, vi } from 'vitest'
import { createParakeetReader, createTranscriber } from '../src/main/asr/transcribe'
import type { Chunk } from '../src/main/asr/chunker'
import type { ParakeetToken } from '../src/main/asr/parakeet'

const handlers = new Map<string, (init: RequestInit) => Promise<Response>>()
afterEach(() => { handlers.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** In-memory speech endpoints keep routing and WAV checks independent of local sockets. */
async function stub(reply: (n: number, fields: Record<string, string>) => unknown) {
  const seen: Array<{ fields: Record<string, string>; samples: number }> = []
  const url = `http://asr.test/${handlers.size}`
  handlers.set(`${url}/inference`, async init => {
    const form = init.body as FormData
    const fields: Record<string, string> = {}
    form.forEach((v, k) => { if (typeof v === 'string') fields[k] = v })
    const wav = Buffer.from(await (form.get('file') as Blob).arrayBuffer())
    seen.push({ fields, samples: wav.readUInt32LE(40) / 2 })
    const body = reply(seen.length - 1, fields) as { __status?: number }
    return Response.json(body, { status: body.__status ?? 200 })
  })
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
    const handler = handlers.get(String(input))
    if (!handler) throw new Error('unexpected speech endpoint')
    return handler(init)
  })
  return { url: async () => url, seen }
}

/** whisper's answer: what it heard, in which language, how sure */
const whisperSays = (text: string, language = 'english', prob = 0.99) => ({ language, detected_language: language, detected_language_probability: prob, segments: text ? [{ start: 0.2, end: 2, text: ` ${text}`, avg_logprob: -0.1, no_speech_prob: 0.01 }] : [] })
/** Parakeet's answer: the words as sure tokens at a talking pace, or as the unsure ones of a language it doesn't know */
const parakeetSays = (text: string, logprob = -0.01) => {
  // pieces of two letters, the first of a word with its space
  const tokens: ParakeetToken[] = text.split(' ').filter(Boolean).flatMap((w) => (w.match(/.{1,2}/gu) ?? []).map((piece, i) => (i ? piece : `▁${piece}`)))
    .map((piece, i) => ({ text: piece, start: i * 0.1, end: i * 0.1 + 0.08, logprob }))
  return { duration: tokens.length * 0.1, text, tokens }
}
/** a chunk with this much clear speech in it */
const chunk = (track: 'me' | 'them', startMs: number, sec = 10, clearMs = sec * 800): Chunk => ({ track, startMs, samples: new Float32Array(16000 * sec), clearMs })

describe('mic speech presence', () => {
  const noSpeech = { tokens: [], no_speech: true }
  const tone = (sec: number) => Float32Array.from({ length: sec * 16000 }, (_, i) => 0.003 * Math.sin(i * Math.PI / 40))

  it('asks for the mic check on both partials and finals, and keeps a quiet short reply', async () => {
    const pk = await stub(() => ({ ...parakeetSays('Yeah.'), no_speech: false }))
    const w = await stub(() => whisperSays('unused'))
    const read = createTranscriber({ url: w.url, language: () => 'en', parakeet: pk })
    const c: Chunk = { track: 'me', startMs: 1000, samples: tone(0.5), clearMs: 0 }
    for (const partial of [true, false]) expect((await read(c, { partial })).map(l => l.text)).toEqual(['Yeah.'])
    await read({ ...c, track: 'them' })
    expect(pk.seen.map(s => s.fields.vad)).toEqual(['true', 'true', 'false'])
    expect(w.seen).toHaveLength(0)
  })

  it('keeps a quiet thank you when the detector heard speech despite the low level', async () => {
    const pk = await stub(() => ({ ...parakeetSays('Thank you.'), no_speech: false }))
    const read = createParakeetReader(pk)
    expect((await read({ track: 'me', startMs: 0, samples: tone(0.5), clearMs: 0 })).lines.map(l => l.text)).toEqual(['Thank you.'])
  })

  it('does not send a loud noise chunk to whisper after the detector found no speech', async () => {
    const pk = await stub(() => noSpeech)
    const w = await stub(() => whisperSays('A made up line.'))
    const read = createTranscriber({ url: w.url, language: () => 'en', parakeet: pk })
    let seed = 1
    const samples = Float32Array.from({ length: 16000 * 6 }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return i % 16000 < 8000 ? ((seed >>> 8) / 8388608 - 1) * 0.1 : 0
    })
    const c: Chunk = { track: 'me', startMs: 0, samples, clearMs: 3000 }
    expect(await read(c, { partial: true })).toEqual([])
    expect(await read(c)).toEqual([])
    expect(w.seen).toHaveLength(0)
  })

  it('discards the language detector reading too when Parakeet finds no speech before a lock', async () => {
    const pk = await stub(() => noSpeech)
    const w = await stub(() => whisperSays('A made up line.'))
    const heard = vi.fn()
    const read = createTranscriber({ url: w.url, parakeet: pk, onLanguage: heard })
    expect(await read(chunk('me', 0))).toEqual([])
    expect(heard).not.toHaveBeenCalled()
  })

  it('a failed speech check falls back to transcription instead of dropping the audio', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pk = await stub(() => ({ __status: 500 }))
    const w = await stub(() => whisperSays('Yeah.'))
    const read = createTranscriber({ url: w.url, language: () => 'en', parakeet: pk })
    expect((await read({ track: 'me', startMs: 0, samples: tone(0.5), clearMs: 0 })).map(l => l.text)).toEqual(['Yeah.'])
    expect(w.seen).toHaveLength(1)
  })

  it('keeps the language lock through silence, without asking whisper to read it again', async () => {
    const pk = await stub(n => n === 1 ? noSpeech : parakeetSays('We can begin the discussion.'))
    const w = await stub(() => whisperSays('We can begin the discussion.'))
    const read = createTranscriber({ url: w.url, parakeet: pk })
    await read(chunk('me', 0, 12))
    expect(await read(chunk('me', 12_000))).toEqual([])
    expect((await read(chunk('me', 24_000))).map(l => l.text)).toEqual(['We can begin the discussion.'])
    expect(w.seen).toHaveLength(1)
  })

  it('a long input keeps the speech pass and its timing when the other pass is silent', async () => {
    const pk = await stub(n => n === 0 ? noSpeech : parakeetSays('Yeah.'))
    const out = await createParakeetReader(pk)({ track: 'me', startMs: 1000, samples: tone(28) })
    expect(out.noSpeech).toBe(false)
    expect(out.lines.map(l => l.text)).toEqual(['Yeah.'])
    expect(out.lines[0].startMs).toBe(1000 + pk.seen[0].samples / 16)
    expect(pk.seen.every(s => s.fields.vad === 'true')).toBe(true)
  })

  it('reports no speech only when every pass says so', async () => {
    const pk = await stub(() => noSpeech)
    const out = await createParakeetReader(pk)(chunk('me', 0, 28))
    expect(out.noSpeech).toBe(true)
    expect(out.lines).toEqual([])
    expect(pk.seen).toHaveLength(2)
  })
})

