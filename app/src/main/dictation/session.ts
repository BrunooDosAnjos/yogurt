import { MissingDictationModel, type DictationProblem, type DictationView } from '../../shared/dictation'
import { pcmLevel, micFloor, silentSpeech, speechSample, type MeterPacket, type SpeechAnchor } from '../../shared/speechWave'
import { spellWords } from './words'

export type { DictationView }

/** how often the pill's words are read again while the person talks */
export const PARTIAL_EVERY_MS = 700
/** the live reading covers the last 15 s (Parakeet's longest pass): a long dictation stays quick to preview */
const PARTIAL_TAIL = 16000 * 15
/** two escapes this close throw a dictation away (one alone is just a key for the app underneath) */
const ESCAPE_TWICE_MS = 800
/** under this, the shortcut was pressed twice by mistake: nothing to read */
const TOO_SHORT = 16000 * 0.3
/** held at least this long, the shortcut is push to talk: letting go types it. Shorter is a tap: press again to finish */
export const HOLD_MS = 400
/** how long a note (copied, couldn't read) stays up */
const NOTE_MS = 2500

/**
 * One dictation at a time: the shortcut starts listening, the words so far show in the pill, the shortcut again reads
 * the whole of it, spells the person's own words as they typed them and types it into the app they're in.
 */
export function createDictation(d: {
  /** reads 16 kHz mono audio (partial: a quick look while the person is still talking) */
  read(samples: Float32Array, partial: boolean, signal: AbortSignal): Promise<string>
  /** the person's own words, spelled as typed (Settings → Language) */
  words(): string[]
  /** puts the text into the app in front */
  type(text: string, signal: AbortSignal, beforePaste: () => void): Promise<'pasted' | 'no-permission' | 'failed'>
  show(): void; hide(): void
  /** the pill's microphone */
  listen(signal: AbortSignal): void; stopListening(): void
  level(packet: MeterPacket): void
  send(view: DictationView): void
  save(text: string, ms: number): void
}) {
  type Run = { chunks: Float32Array[]; length: number; read: number; voiced: number; floor: number[]; speech: SpeechAnchor; text: string; abort: AbortController; timer?: ReturnType<typeof setInterval>; finishingTimer?: ReturnType<typeof setTimeout>; escapeAt: number; finishing: boolean }
  let run: Run | undefined
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  let holding = false, pressedAt = 0

  const join = (r: Run, from = 0, to = r.length): Float32Array => {
    const all = new Float32Array(to - from)
    let start = 0
    for (const chunk of r.chunks) {
      const end = start + chunk.length
      if (end > from) all.set(chunk.subarray(Math.max(0, from - start), Math.min(chunk.length, to - start)), Math.max(0, start - from))
      if (end >= to) break
      start = end
    }
    return all
  }
  const end = (r: Run) => {
    clearInterval(r.timer)
    clearTimeout(r.finishingTimer)
    r.abort.abort()
    // a finishing one stopped the microphone already
    if (!r.finishing) d.stopListening()
    if (run === r) run = undefined
  }
  const note = (view: DictationView) => {
    d.send(view)
    clearTimeout(noteTimer)
    noteTimer = setTimeout(() => { if (!run) d.hide() }, view.state === 'saved' || view.state === 'error' ? 8500 : NOTE_MS)
  }

  const preview = async (r: Run) => {
    if (r.finishing || r.voiced === r.read || r.length < TOO_SHORT) return
    const voiced = r.voiced
    // A quiet tail can finish the last word, but silence must not slide the preview past it.
    const upTo = Math.min(r.length, voiced + TOO_SHORT)
    try {
      const text = spellWords(await d.read(join(r, Math.max(0, upTo - PARTIAL_TAIL), upTo), true, r.abort.signal), d.words())
      if (run !== r || r.finishing) return
      r.read = voiced
      if (!text.trim()) return
      r.text = upTo > PARTIAL_TAIL ? `… ${text}` : text
      d.send({ state: 'listening', text: r.text })
    } catch { /* the final reading tells */ }
  }

  const finish = async (r: Run) => {
    d.stopListening()
    r.finishing = true
    clearInterval(r.timer)
    const ms = Math.round(r.length / 16)
    if (r.length < TOO_SHORT) { end(r); d.hide(); return }
    r.finishingTimer = setTimeout(() => d.send({ state: 'finishing', text: r.text }), 150)
    let text: string
    try { text = spellWords((await d.read(join(r), false, r.abort.signal)).trim(), d.words()) } catch (error) {
      if (run !== r) return
      const problem = error instanceof MissingDictationModel ? 'model' : 'read'
      console.warn(problem === 'model' ? 'DICTATION model-missing' : 'DICTATION read-failed')
      end(r); note({ state: 'error', text: '', problem }); return
    }
    if (run !== r) return
    if (!text) { end(r); d.hide(); return }
    let retained = true
    try { d.save(text, ms) } catch { retained = false; console.warn('DICTATION history-write-failed') }
    const typed = await d.type(text, r.abort.signal, () => {
      if (run !== r) return
      clearTimeout(r.finishingTimer)
      // The target can paint the words before the native paste helper returns.
      d.send({ state: 'pasting', text: r.text || text })
    }).catch(() => 'failed' as const)
    if (run !== r) return
    end(r)
    if (typed !== 'pasted') note({ state: 'saved', text, reason: typed, retained })
    else if (!retained) note({ state: 'error', text: '', problem: 'history' })
    else d.hide()
  }

  const cancel = () => {
    if (run) end(run)
    holding = false
    clearTimeout(noteTimer)
    d.hide()
  }
  return {
    cancel,
    /** the shortcut went down: start, or finish the one going (the keys repeat while held: those presses don't count) */
    press() {
      if (holding) return
      if (run) { if (!run.finishing) void finish(run); return }
      holding = true
      pressedAt = Date.now()
      clearTimeout(noteTimer)
      const r: Run = { chunks: [], length: 0, read: 0, voiced: 0, floor: [], speech: silentSpeech, text: '', abort: new AbortController(), escapeAt: 0, finishing: false }
      run = r
      d.send({ state: 'listening', text: '' })
      d.show()
      d.listen(r.abort.signal)
      let busy = false
      r.timer = setInterval(() => { if (busy) return; busy = true; void preview(r).finally(() => { busy = false }) }, PARTIAL_EVERY_MS)
      return r.abort.signal
    },
    /** the shortcut's keys came up: after a hold, that's the end of the dictation */
    release() {
      holding = false
      if (run && !run.finishing && Date.now() - pressedAt >= HOLD_MS) void finish(run)
    },
    /** audio from the pill's microphone, 16 kHz mono */
    audio(samples: Float32Array) {
      if (!run || run.finishing) return
      run.chunks.push(samples)
      run.length += samples.length
      const levels = { me: pcmLevel(samples), them: 0 }
      run.speech = speechSample(run.speech, levels, performance.timeOrigin + performance.now(), micFloor(run.floor, levels))
      if (run.speech.speaking) run.voiced = run.length
      d.level({ ...levels, speech: run.speech })
    },
    escape() {
      const r = run
      if (!r || r.finishing) return
      const now = Date.now()
      if (now - r.escapeAt < ESCAPE_TWICE_MS) { cancel(); return }
      r.escapeAt = now
    },
    /** the microphone couldn't be opened: this dictation ends and the pill says so */
    fail(problem: DictationProblem) { if (!run || run.finishing) return; end(run); note({ state: 'error', text: '', problem }) },
    active: () => !!run,
  }
}
