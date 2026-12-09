import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { PreCallState } from '../../../shared/preCall'
import { Loader, Mic, X } from './Icons'
import { StartRecording } from './StartRecording'

export function usePreCall(meetingId: string) {
  const [state, setState] = useState<PreCallState | null>(null)
  useEffect(() => {
    let alive = true, received = false
    const off = window.yogurt.preCall.onChange(value => { received = true; setState(value) })
    void window.yogurt.preCall.state().then(value => { if (alive && !received) setState(value) }).catch(() => {})
    return () => { alive = false; off() }
  }, [])
  return state?.meetingId === meetingId ? state : null
}

export function PreCallStatus({ state }: { state: PreCallState }) {
  const status = state.phase === 'failed' ? t('Recording could not start automatically.')
    : state.phase === 'changed' ? t('The calendar event changed, so recording is waiting.')
    : state.phase === 'cancelled' ? t('Recording won’t start automatically.') : null
  return status && <p className="pre-call-copy" data-testid="pre-call-status" role="status" aria-live="polite">{status}</p>
}

export function PreparedRecording({ state, starting, onStart, onCancel }: {
  state: PreCallState | null; starting: boolean; onStart(): void; onCancel(): void
}) {
  const pending = state?.phase === 'countdown' || state?.phase === 'waiting'
  const label = starting ? t('Starting…') : state ? t('Start now') : t('Start recording')
  return <>
    <StartRecording primaryBusy={starting} primaryLabel={label} primary={
      <button data-testid="note-start" type="button" disabled={starting} aria-busy={starting || undefined} onClick={onStart} className="workspace-button primary recording-main no-drag">
        {starting ? <Loader size={14} aria-hidden="true" /> : <Mic className="flex-none" size={14} aria-hidden="true" />}<span className="recording-label">{label}</span>
      </button>
    } />
    {pending && <button className="ghost-btn workspace-icon" aria-label={t('Cancel automatic recording')} title={t('Cancel automatic recording')} onClick={onCancel}><X size={14} aria-hidden="true" /></button>}
  </>
}
