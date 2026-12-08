import type { NoteProgress, NoteView } from './types'

/** The notes service owns when the final transcript and speaker pass are ready. */
export function noteProgress(notes?: Pick<NoteView, 'status' | 'step'>): NoteProgress | undefined {
  if (notes?.status === 'waiting') return notes.step === 'transcribing' ? 'transcribing' : 'summarizing'
  if (notes?.status === 'writing') return 'summarizing'
}
