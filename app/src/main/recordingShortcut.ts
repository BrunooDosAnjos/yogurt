import { BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { dictationAvailable, soloKeyOf, systemShortcut, type RecordingShortcutSettings } from '../shared/dictation'
import { loadSettings, updateSettings } from './settings'

/**
 * Settings → Recording & notes: a shortcut that starts a recording from any app, the way an AI app's start_recording does, and stops the one
 * going (paused too). Off until the person sets one. Registered like dictation's (dictation/index.ts), and where dictation is: Mac and
 * Windows, never Linux.
 */
export function hookRecordingShortcut(d: { settingsFile: string; recording(): { id: string } | null; start(): unknown; stop(id: string): void
  /** dictation's shortcut while it is on, and whether its field is learning a new one: this one waits then */
  dictation(): { shortcut?: string; learning: boolean } }) {
  const available = dictationAvailable(process.platform)
  let registered: string | null = null
  let taken: RecordingShortcutSettings['taken'] = false
  let picker: BrowserWindow | undefined
  let last = -Infinity
  const shortcut = () => (available && loadSettings(d.settingsFile).recordingShortcut) || ''
  const settings = (): RecordingShortcutSettings => ({ available, shortcut: shortcut(), taken })

  const pressed = () => {
    // ponytail: a held key repeats on Windows; one toggle a second keeps a repeat from stopping what it just started
    const now = Date.now()
    if (now - last < 1000) return
    last = now
    const m = d.recording()
    if (m) d.stop(m.id)
    else void d.start()
  }
  /** dictation keeps its shortcut: this one lets go of the same keys first, and waits while either field learns new ones */
  const apply = () => {
    const dictation = d.dictation()
    const want = picker || dictation.learning ? '' : shortcut()
    const clash = !!want && want === dictation.shortcut
    if (registered && (registered !== want || clash)) { globalShortcut.unregister(registered); registered = null }
    taken = clash ? 'dictation' : false
    if (want && !clash && !registered) {
      try { if (globalShortcut.register(want, pressed)) registered = want; else taken = 'other-app' } catch { taken = 'other-app' }
      if (taken) console.warn('RECORDING shortcut-taken')
    }
  }

  function endPick() {
    picker?.removeListener('blur', endPick)
    picker?.removeListener('closed', endPick)
    picker = undefined
    apply()
  }
  ipcMain.on('recording-shortcut:pick', (event, start) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || (picker && picker !== owner)) return
    if (start === true && owner.isFocused() && !picker) {
      picker = owner
      owner.once('blur', endPick); owner.once('closed', endPick)
      apply()
    } else if (start === false && picker === owner) endPick()
  })
  ipcMain.handle('recording-shortcut:settings', () => settings())
  ipcMain.handle('recording-shortcut:set', (_e, value: unknown) => {
    if (available && typeof value === 'string' && value.length < 60 && (!value || !soloKeyOf(value) && !systemShortcut(value, process.platform === 'darwin'))) {
      updateSettings(d.settingsFile, { recordingShortcut: value || undefined })
      apply()
    }
    return settings()
  })

  apply()
  return { apply, stop() { if (registered) globalShortcut.unregister(registered); registered = null } }
}
