import { t } from './i18n'
import type { MeetingCard } from './types'

export function meetingStatus(meeting: Pick<MeetingCard, 'state' | 'transcriptionState' | 'noteProgress'>) {
  if (meeting.state === 'recording') return
  if (meeting.noteProgress === 'transcribing' || ['preparing', 'queued', 'transcribing'].includes(meeting.transcriptionState ?? '')) {
    return { label: t('Transcribing…'), spinning: true }
  }
  if (meeting.transcriptionState === 'waiting-model' || meeting.transcriptionState === 'waiting-recording') {
    return { label: t('Waiting'), spinning: false }
  }
  if (meeting.noteProgress === 'summarizing') return { label: t('Summarizing…'), spinning: true }
}
