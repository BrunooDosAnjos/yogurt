import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DICTATION_WORDS_WIDTH, type DictationView } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { LoaderCircle } from '../components/Icons'
import { LevelBars } from '../components/LevelBars'

const RATE = 16000

/**
 * Send microphone audio to main in small 16 kHz mono chunks from the start of capture, including speech over the start cue.
 */
async function openMic(signal: AbortSignal): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
  const stopTracks = () => { for (const track of stream.getTracks()) track.stop() }
  if (signal.aborted) { stopTracks(); return }
  signal.addEventListener('abort', stopTracks, { once: true })
  const ctx = new AudioContext({ sampleRate: RATE })
  signal.addEventListener('abort', () => { void ctx.close() }, { once: true })
  const source = ctx.createMediaStreamSource(stream)
  // 1024 samples: 64 ms a piece, for a responsive level meter
  const node = ctx.createScriptProcessor(1024, 1, 1)
  node.onaudioprocess = (e) => {
    const samples = new Float32Array(e.inputBuffer.getChannelData(0))
    window.yogurt.dictation.audio(samples, performance.timeOrigin + performance.now() - samples.length * 1000 / RATE)
  }
  source.connect(node); node.connect(ctx.destination)
  signal.addEventListener('abort', () => { node.disconnect(); source.disconnect() }, { once: true })
}

/** The dictation pill: the recording meter and microphone for the current dictation */
export function Dictation() {
  const [view, setView] = useState<DictationView>({ state: 'hidden' })
  useEffect(() => window.yogurt.dictation.onView(setView), [])
  useEffect(() => {
    let mic: AbortController | undefined
    const off = window.yogurt.dictation.onListen((on) => {
      if (!on) { mic?.abort(); mic = undefined; return }
      if (mic) return
      const current = mic = new AbortController()
      void openMic(current.signal).catch((error: unknown) => {
        if (current.signal.aborted) return
        current.abort(); mic = undefined
        window.yogurt.dictation.micError(error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name))
      })
    })
    return () => { off(); mic?.abort() }
  }, [])

  return <DictationPill view={view} />
}

export function DictationPill({ view }: { view: DictationView }) {
  const stage = useRef<HTMLDivElement>(null)
  const capsule = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLSpanElement>(null), track = useRef<HTMLSpanElement>(null)
  const text = view.state === 'listening' ? view.text?.trim() : undefined
  useLayoutEffect(() => {
    const pill = capsule.current, viewport = line.current, words = track.current
    if (!pill) return
    if (!text || !viewport || !words) { pill.style.removeProperty('width'); return }
    const follow = () => {
      // Keep the phrase's beginning while growing; scroll only once the capsule reaches its available cap.
      const atCap = pill.getBoundingClientRect().width >= Math.min(DICTATION_WORDS_WIDTH, window.innerWidth - 8) - 1
      const overflow = atCap && viewport.scrollWidth > viewport.clientWidth
      viewport.scrollLeft = !overflow ? 0 : getComputedStyle(viewport).direction === 'rtl' ? -viewport.scrollWidth : viewport.scrollWidth
      viewport.dataset.overflow = String(overflow)
    }
    const fit = () => {
      // Meter, padding, gap and dots take 78 px; only the words grow the capsule.
      const width = `${Math.min(DICTATION_WORDS_WIDTH, 78 + words.getBoundingClientRect().width)}px`
      if (pill.style.width !== width) pill.style.width = width
      follow()
    }
    fit()
    const observer = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target === words)) fit()
      else follow()
    })
    observer.observe(words); observer.observe(viewport)
    return () => observer.disconnect()
  }, [text])
  useLayoutEffect(() => {
    if (view.state !== 'error' || !stage.current) return
    const el = stage.current
    const observer = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect()
      window.yogurt.dictation.size(view.problem, width, height)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [view])
  if (view.state === 'hidden') return null
  const note = view.state === 'error' ? {
    'microphone-blocked': t('Allow microphone access to dictate.'),
    'microphone-device': t('Check your microphone and try again.'),
    model: t('Finish speech model setup in Yogurt.'),
    clipboard: t('Couldn’t copy. Try again.'),
    read: t("Couldn't hear that. Try again."),
  }[view.problem] : undefined
  return <div className="dictation-stage" ref={stage} style={view.state === 'error' ? { maxWidth: view.maxWidth } : undefined}>
    <div ref={capsule} className="widget-pill dictation-capsule" data-testid="dictation-pill" data-state={view.state} data-words={text ? true : undefined} dir={text ? 'auto' : undefined} role="status"
      aria-label={note ? undefined : view.state === 'loading' ? t('Loading…') : view.state === 'listening' ? t('Listening…') : t('Finishing…')}>
      {note
        ? <p className="dictation-note" data-testid="dictation-note">{note}</p>
        : <span className="dictation-meter" aria-hidden="true">
            {/* the speech model is still loading: a spinner, not bars that look like it isn't hearing */}
            {view.state !== 'loading' && <LevelBars testId="dictation-wave" source="dictation" height={16} />}
            {view.state !== 'listening' && <LoaderCircle size={14} data-testid={view.state === 'loading' ? 'dictation-loading' : undefined} className="animate-spin motion-reduce:animate-none" />}
          </span>}
      {text && <span className="dictation-live" aria-hidden="true">
        <span ref={line} className="dictation-line"><span ref={track} className="dictation-words" data-testid="dictation-words">{text}</span></span>
        <span className="live-dots"><i /><i /><i /></span>
      </span>}
      {view.state === 'error' && view.problem === 'microphone-blocked' && <button className="dictation-pill-action" onClick={() => { void window.yogurt.permissions.open('mic') }}>{t('Open Settings')}</button>}
      {view.state === 'error' && view.problem === 'model' && <button className="dictation-pill-action" onClick={() => window.yogurt.nav.go('')}>{t('Open Yogurt')}</button>}
    </div>
  </div>
}
