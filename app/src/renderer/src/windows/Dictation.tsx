import { useEffect, useRef, useState } from 'react'
import type { DictationView } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { Logo } from '../components/Logo'

const RATE = 16000
const BARS = 5

/**
 * The microphone, at 16 kHz mono (Chromium resamples), sent to the main process in small pieces; level() gets how loud
 * each piece was, for the bars. Echo cancellation off: nothing is playing back, and it dulls a voice close to the mic.
 */
async function openMic(signal: AbortSignal, level: (v: number) => void): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
  const stopTracks = () => { for (const track of stream.getTracks()) track.stop() }
  if (signal.aborted) { stopTracks(); return }
  signal.addEventListener('abort', stopTracks, { once: true })
  const ctx = new AudioContext({ sampleRate: RATE })
  signal.addEventListener('abort', () => { void ctx.close() }, { once: true })
  const source = ctx.createMediaStreamSource(stream)
  // 1024 samples: 64 ms a piece, so the words keep up and the bars move smoothly
  const node = ctx.createScriptProcessor(1024, 1, 1)
  node.onaudioprocess = (e) => {
    const samples = new Float32Array(e.inputBuffer.getChannelData(0))
    window.yogurt.dictation.audio(samples)
    let sum = 0
    for (const s of samples) sum += s * s
    level(Math.min(1, Math.sqrt(sum / samples.length) * 9))
  }
  source.connect(node); node.connect(ctx.destination)
  signal.addEventListener('abort', () => { node.disconnect(); source.disconnect() }, { once: true })
}

/** The dictation pill: Yogurt's mark, the voice's level, and the words as they come (main/dictation) */
export function Dictation() {
  const [view, setView] = useState<DictationView>({ state: 'listening', text: '' })
  const [bars, setBars] = useState<number[]>(() => Array(BARS).fill(0))
  const levels = useRef<number[]>(Array(BARS).fill(0))
  useEffect(() => { document.documentElement.classList.add('dictation') }, [])
  useEffect(() => window.yogurt.dictation.onView(setView), [])
  useEffect(() => {
    let mic: AbortController | undefined
    const off = window.yogurt.dictation.onListen((on) => {
      if (!on) { mic?.abort(); mic = undefined; levels.current = Array(BARS).fill(0); setBars(levels.current); return }
      if (mic) return
      const current = mic = new AbortController()
      void openMic(current.signal, (v) => {
        // the newest level enters in the middle and spreads outwards, like a voice
        const l = levels.current
        levels.current = [l[1], l[2] * 0.6 + v * 0.4, v, l[2] * 0.6 + v * 0.4, l[3]].map((x) => x * 0.92)
        levels.current[2] = v
        setBars(levels.current)
      }).catch((error: unknown) => {
        if (current.signal.aborted) return
        current.abort(); mic = undefined
        window.yogurt.dictation.micError(error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name))
      })
    })
    return () => { off(); mic?.abort() }
  }, [])

  return <DictationPill view={view} bars={bars} />
}

export function DictationPill({ view, bars }: { view: DictationView; bars: number[] }) {
  let note: string | undefined
  if (view.state === 'copied') note = t('Copied')
  if (view.state === 'saved') note = view.copyFailed ? t('Couldn’t copy. Try again.') : view.retained
    ? t('Saved to Recent dictations.') : t('Couldn’t paste. Copy your words here.')
  if (view.state === 'error') {
    switch (view.problem) {
      case 'microphone-blocked': note = t('Allow microphone access to dictate.'); break
      case 'microphone-device': note = t('Check your microphone and try again.'); break
      case 'model': note = t('Finish speech model setup in Yogurt.'); break
      case 'history': note = t('Pasted. Couldn’t save to Recent dictations.'); break
      case 'read': note = t("Couldn't hear that. Try again."); break
    }
  }
  const words = view.text || (view.state === 'finishing' ? t('Finishing…') : t('Listening…'))
  return (
    <div className="dictation-stage">
      <div className="dictation-pill" data-testid="dictation-pill" data-state={view.state} aria-live="polite">
        <Logo size={18} className="dictation-mark" />
        {view.state === 'listening' && <div className="dictation-bars" aria-hidden="true">
          {bars.map((b, i) => <span key={i} style={{ transform: `scaleY(${0.18 + b * 0.82})` }} />)}
        </div>}
        {view.state === 'finishing' && view.text && <span className="dictation-note">{t('Finishing…')}</span>}
        {note
          ? <p className="dictation-note" data-testid="dictation-note">{note}</p>
          : <p className="dictation-words" data-testid="dictation-words" data-empty={!view.text}><span>{words}</span></p>}
        {view.state === 'error' && view.problem === 'microphone-blocked' && <button className="dictation-pill-action" onClick={() => { void window.yogurt.permissions.open('mic') }}>{t('Open Settings')}</button>}
        {view.state === 'error' && view.problem === 'model' && <button className="dictation-pill-action" onClick={() => window.yogurt.nav.go('')}>{t('Open Yogurt')}</button>}
        {view.state === 'saved' && <button className="dictation-pill-action" onClick={() => { void window.yogurt.dictation.copyCurrent() }}>{t('Copy')}</button>}
        {(view.state === 'saved' || view.state === 'copied') && view.offerPaste && <button className="dictation-pill-action" onClick={() => { void window.yogurt.dictation.openPasteSettings() }}>{t('Allow pasting')}</button>}
      </div>
    </div>
  )
}
