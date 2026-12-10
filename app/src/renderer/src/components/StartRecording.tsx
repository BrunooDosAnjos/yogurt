import { openAudioUpload } from './AudioUpload'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Menu } from '@base-ui/react/menu'
import { DirectionProvider } from '@base-ui/react/direction-provider'
import { ChevronDown, Upload, Mic, Loader, X } from './Icons'
import { toasts } from './TrashToast'
import { dirOf, language, t } from '../../../shared/i18n'
import { resumesNote } from '../../../shared/agendaNote'
import type { AgendaEvent } from '../../../shared/types'
import { eventPhase, recordingChoices } from '../agenda'
import { useDay } from '../dates'
import { personName } from './People'
import { MicrophoneSubmenu } from './MicMenu'
import { RecorderContext } from '../recorder'

/** Start or resume from a library destination; main resolves the event's note. */
export function StartRecording({ folderId, onUploaded, onGone, emptyActions, testId = 'start-recording', newNote = false, primary, primaryLabel, primaryBusy = false, onCancelAutomatic }: { folderId?: string; emptyActions?: HTMLElement | null; onUploaded?: (id: string) => void; onGone?: () => void; testId?: string; newNote?: boolean; primary?: ReactNode; primaryLabel?: string; primaryBusy?: boolean; onCancelAutomatic?: () => void }) {
  const [actions, setActions] = useState<HTMLElement | null>(() => document.getElementById('workspace-actions'))
  const recorder = useContext(RecorderContext)
  const recording = recorder?.view === undefined ? undefined : recorder.recording
  const [starting, setStarting] = useState(false)
  const [events, setEvents] = useState<AgendaEvent[]>([])
  const [now, setNow] = useState(Date.now)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const seq = useRef(0)
  const today = useDay()
  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const day = await window.yogurt.calendar.day(Date.now())
      if (mine === seq.current) { setEvents(day.status === 'granted' ? day.events : []); setNow(Date.now()) }
    } catch { if (mine === seq.current) setEvents([]) }
  }, [])
  useEffect(() => {
    if (!window.yogurt.capabilities.calendar) return
    setEvents([])
    void load()
    const refresh = () => { setNow(Date.now()); void load() }
    const timer = setInterval(refresh, 60_000)
    const off = window.yogurt.calendar.onChange(() => { setEvents([]); refresh() })
    const offMeetings = window.yogurt.meetings.onChange(refresh)
    window.addEventListener('focus', refresh)
    return () => { seq.current++; off(); offMeetings(); clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [load, today])
  useEffect(() => {
    // Switch at the live/soon boundaries, even between calendar refreshes.
    const at = Date.now()
    const next = Math.min(at + 60_000, ...events.flatMap(event => [event.start - 15 * 60_000, event.start, event.end]).filter(time => time > at))
    const timer = setTimeout(() => setNow(Date.now()), next - at)
    return () => clearTimeout(timer)
  }, [events, now])
  useLayoutEffect(() => {
    setActions(document.getElementById('workspace-actions'))
  }, [])
  const start = async (eventId: string | null) => {
    if (starting || primaryBusy || recording !== false) return
    setStarting(true); setOpen(false); toasts.close('start-recording-message')
    try {
      const result = await window.yogurt.meetings.start(eventId, folderId)
      if ('error' in result) {
        if (result.error === 'gone') { setEvents([]); void load(); onGone?.() }
        toasts.add({ id: 'start-recording-message', data: { testId: 'start-recording-message' }, title: result.error === 'gone' ? t('That meeting is no longer on your calendar.') : t("Yogurt couldn't start the notes. Try again in a moment.") })
      }
    } catch {
      toasts.add({ id: 'start-recording-message', data: { testId: 'start-recording-message' }, title: t("Yogurt couldn't start the notes. Try again in a moment.") })
    } finally { setStarting(false) }
  }
  const choices = recordingChoices(events, now)
  useEffect(() => { if (recording !== false) setOpen(false) }, [recording])
  if (recording !== false || !actions) return null
  const live = choices.filter(event => eventPhase(event, now) === 'live')
  const event = !newNote && live.length === 1 ? live[0] : undefined
  const title = event?.title || t('Meeting')
  const uploaded = event?.note?.source === 'audio-file'
  const label = primaryLabel ?? (uploaded ? t('Open note')
    : resumesNote(event?.note) ? t('Resume recording')
    : event ? t('Take notes · {title}', { title })
    : t('Record'))
  const busy = starting || primaryBusy
  const content = <>{busy ? <Loader size={14} aria-hidden="true" /> : <Mic className="flex-none" size={14} aria-hidden="true" />}<span className="recording-label">{label}</span></>
  const button = { 'data-testid': testId, disabled: busy, 'aria-busy': busy || undefined, title: uploaded ? t('Open {title}', { title }) : label, className: 'workspace-button primary recording-main no-drag' }
  return createPortal(<DirectionProvider direction={dirOf(language())}><Menu.Root modal={false} open={open} onOpenChange={setOpen}>
    {emptyActions && createPortal(<button type="button" disabled={busy} data-testid="empty-start-recording" className="workspace-button" onClick={() => void start(null)}>
      <Mic className="flex-none" size={14} aria-hidden="true" />{t('Record')}
    </button>, emptyActions)}
    <div ref={root} className="recording-split no-drag" data-split={true}>
      {primary ?? <button {...button} onClick={() => void start(event?.id ?? null)}>{content}</button>}
      <Menu.Trigger data-testid="recording-choices" disabled={busy} className="workspace-button primary recording-chevron no-drag" aria-label={t('More for “{name}”', { name: label })} title={t('More')}><ChevronDown size={13} aria-hidden="true" /></Menu.Trigger>
    </div>
    <Menu.Portal>
      <Menu.Positioner anchor={root} side="bottom" align="end" sideOffset={8} className="ask-menu-positioner">
        <Menu.Popup className="menu-entry workspace-menu recording-menu" aria-label={t('Record')} onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation() }}>
          {choices.map(event => {
            const resume = resumesNote(event.note), title = event.title || t('Meeting')
            const label = event.note?.source === 'audio-file' ? t('Open {title}', { title }) : resume ? t('Resume notes · {title}', { title }) : title
            return <Menu.Item key={event.id} data-testid="recording-meeting" label={title} disabled={busy} onClick={() => void start(event.id)}>
              <Mic className="flex-none" size={14} aria-hidden="true" />
              <span className="recording-meeting-copy"><span title={label}>{label}</span>{event.attendees.length > 0 && <small>{event.attendees.map(person => personName(person.name)).join(', ')}</small>}</span>
              <span className="recording-timing">{eventPhase(event, now) === 'live' ? t('Now') : t('in {count} min', { count: Math.ceil((event.start - now) / 60_000) })}</span>
            </Menu.Item>
          })}
          {choices.length > 0 && <Menu.Separator className="workspace-menu-divider" />}
          <Menu.Item data-testid="recording-unattached" disabled={busy} onClick={() => void start(null)}><Mic className="flex-none" size={14} aria-hidden="true" />{t('New recording')}</Menu.Item>
          <Menu.Item data-testid="recording-upload" disabled={busy} onClick={() => { setOpen(false); void openAudioUpload(onUploaded) }}><Upload size={14} aria-hidden="true" />{t('Upload a file')}</Menu.Item>
          <Menu.Separator className="workspace-menu-divider" />
          <MicrophoneSubmenu />
          {onCancelAutomatic && <><Menu.Separator className="workspace-menu-divider" /><Menu.Item data-testid="auto-cancel" disabled={busy} onClick={() => { setOpen(false); onCancelAutomatic() }}><X size={14} aria-hidden="true" />{t("Don't start automatically")}</Menu.Item></>}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root></DirectionProvider>, actions)
}
