import { BrowserWindow, globalShortcut, ipcMain, screen, systemPreferences } from 'electron'
import { join } from 'node:path'
import { DEFAULT_SHORTCUT, dictationAvailable, heldKeys, type DictationSettings, type DictationView } from '../../shared/dictation'
import { floatingType, floatOverFullScreen } from '../float'
import { loadSettings, updateSettings } from '../settings'
import { isFake } from '../paths'
import { createHistory } from './history'
import { untilReleased } from './paste'
import { createDictationClipboard } from './clipboard'
import { fnSystemAction, watchFn, type FnEvent } from './fn'
import { createDictation } from './session'

/** the pill's window: room for two lines of words under the shadow (the pill itself is drawn by CSS, see Dictation.tsx) */
const W = 520, H = 132

/**
 * Dictation (Settings → Dictation, off until turned on): a shortcut in any app starts listening, the pill shows the words
 * as they come, and the shortcut again types them where the person was. Mac and Windows; never Linux.
 */
export function hookDictation(d: { settingsFile: string; profile: string; canPaste(): Promise<boolean>; allowPaste(): Promise<void>; openSettings(): void; read(samples: Float32Array, partial: boolean, signal: AbortSignal, words: string[]): Promise<string>; words(): string[] }) {
  const available = dictationAvailable(process.platform)
  const history = createHistory(join(d.profile, 'dictations.json'))
  let win: BrowserWindow | undefined
  let registered: string | null = null
  let picker: BrowserWindow | undefined
  let stopFn: (() => void) | undefined
  let fnStatus: DictationSettings['fnStatus']
  let fnDown: 'pick' | 'start' | 'stop' | undefined
  let taken = false
  let latest: DictationView | undefined
  let listening = false

  const conf = () => {
    const s = loadSettings(d.settingsFile)
    return { on: available && s.dictation?.on === true, shortcut: s.dictation?.shortcut ?? DEFAULT_SHORTCUT }
  }
  const settings = async (): Promise<DictationSettings> => ({ ...conf(), taken, available, fnStatus,
    canPaste: process.platform !== 'darwin' || await d.canPaste(),
    pasteDeferred: loadSettings(d.settingsFile).dictation?.pasteDeferred === true })
  const setPermission = (patch: { pasteDeferred?: boolean; pasteOfferSeen?: boolean }) => {
    updateSettings(d.settingsFile, { dictation: { ...loadSettings(d.settingsFile).dictation, ...patch } })
    toSettingsWindows('dictation:settings-changed')
  }
  const toSettingsWindows = (channel: string, v?: unknown) => { for (const w of BrowserWindow.getAllWindows()) if (w !== win && !w.isDestroyed()) w.webContents.send(channel, v) }

  const pill = (): BrowserWindow => {
    if (win && !win.isDestroyed()) return win
    win = new BrowserWindow({
      width: W, height: H, show: false, frame: false, transparent: true, roundedCorners: false, hasShadow: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
      // a Mac panel that never takes focus: the app the person is typing in keeps it, so paste lands there
      type: floatingType(process.platform, 'panel', false),
      webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
    })
    floatOverFullScreen(win)
    win.setIgnoreMouseEvents(true)
    const hash = 'dictation'
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
    else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
    return win
  }
  const send = (channel: string, v?: unknown) => { if (win && !win.isDestroyed()) win.webContents.send(channel, v) }

  const transfer = createDictationClipboard()
  const session = createDictation({
    read: (samples, partial, signal) => d.read(samples, partial, signal, d.words()),
    words: d.words,
    level: packet => send('dictation:level', packet),
    type: (text, signal, beforePaste) => isFake() ? Promise.resolve('pasted') : transfer.paste(text, signal, beforePaste),
    show() {
      const w = pill()
      // the screen the person is working on (the mouse is there), a little above the bottom
      const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      w.setBounds({ x: Math.round(workArea.x + (workArea.width - W) / 2), y: Math.round(workArea.y + workArea.height - H - 24), width: W, height: H })
      w.showInactive()
    },
    hide() { latest = undefined; if (win && !win.isDestroyed()) win.hide(); globalShortcut.unregister('Escape') },
    listen(signal) {
      const startMic = (granted: boolean) => {
        if (signal.aborted || !session.active()) return
        if (!granted) { session.fail('microphone-blocked'); return }
        listening = true
        send('dictation:listen')
      }
      if (!globalShortcut.isRegistered('Escape')) globalShortcut.register('Escape', () => session.escape())
      const status = process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'
      if (status === 'not-determined') {
        void systemPreferences.askForMediaAccess('microphone').then(startMic, () => startMic(false))
      } else if (status === 'granted') startMic(true)
      else queueMicrotask(() => startMic(false))
    },
    stopListening() {
      listening = false
      send('dictation:stop-listening'); globalShortcut.unregister('Escape')
    },
    send(view) {
      if (view.state === 'saved' && view.reason === 'no-permission') {
        const prefs = loadSettings(d.settingsFile).dictation
        if (prefs?.pasteDeferred && !prefs.pasteOfferSeen) {
          view = { ...view, offerPaste: true }
          setPermission({ pasteOfferSeen: true })
        }
      }
      latest = view
      if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(view.state !== 'saved' && view.state !== 'copied' && view.state !== 'error')
      send('dictation:view', view)
    },
    save(text, ms) { history.add(text, ms); toSettingsWindows('dictation:history-changed') },
  })

  function cancelFnPress() {
    if (fnDown === 'start' && session.active()) session.cancel()
    fnDown = undefined
  }
  function fnEvent(edge: FnEvent) {
    if (edge === 'ready' || edge === 'permission' || edge === 'unavailable') {
      if (edge !== 'ready') cancelFnPress()
      if (edge !== fnStatus) { fnStatus = edge; toSettingsWindows('dictation:settings-changed') }
    } else if (edge === 'cancel') {
      if (fnDown === 'pick') picker?.webContents.send('dictation:fn-picked', false)
      cancelFnPress()
    } else if (edge === 'down' && !fnDown) {
      if (picker) fnDown = 'pick'
      else if (session.active()) fnDown = 'stop'
      else if (session.press()) fnDown = 'start'
    } else if (edge === 'up') {
      if (fnDown === 'pick' && picker?.isFocused()) picker.webContents.send('dictation:fn-picked', true)
      if (fnDown === 'start') session.release()
      if (fnDown === 'stop' && session.active()) session.press()
      fnDown = undefined
    }
  }

  /** Suspend the current binding while the field learns its replacement. */
  const apply = (retryFn = false) => {
    const c = conf()
    if (registered && (picker || !c.on || registered !== c.shortcut)) { globalShortcut.unregister(registered); registered = null }
    taken = false
    const useFn = process.platform === 'darwin' && (!!picker || (c.on && c.shortcut === 'Fn'))
    if (stopFn && (!useFn || (retryFn && (fnStatus === 'permission' || fnStatus === 'unavailable')))) {
      stopFn(); stopFn = undefined; cancelFnPress()
      if (!useFn) fnStatus = undefined
    }
    if (useFn && !stopFn && !isFake()) stopFn = watchFn(fnEvent)
    if (c.on && c.shortcut && !picker && !registered && c.shortcut !== 'Fn') {
      const keys = heldKeys(c.shortcut, process.platform === 'darwin')
      const pressed = () => {
        const signal = session.press()
        // held, it's push to talk: letting go finishes; a tap leaves it listening for the next press
        if (signal) void untilReleased(keys, signal).then(() => { if (!signal.aborted) session.release() })
      }
      try { taken = !globalShortcut.register(c.shortcut, pressed) } catch { taken = true }
      if (!taken) registered = c.shortcut
      else console.warn('DICTATION shortcut-taken')
    }
    if (c.on && c.shortcut && !picker) pill()
    if ((!c.on || !c.shortcut) && win && !win.isDestroyed()) { session.cancel(); win.destroy(); win = undefined }
  }

  function leavePicker() {
    picker?.removeListener('blur', endPick)
    picker?.removeListener('closed', endPick)
    picker = undefined
    cancelFnPress()
  }
  function endPick() { leavePicker(); apply() }
  ipcMain.on('dictation:pick', (event, start) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || owner === win || (picker && picker !== owner)) return
    if (start === true && owner.isFocused() && !picker) {
      if (session.active()) session.cancel()
      cancelFnPress()
      picker = owner
      owner.once('blur', endPick); owner.once('closed', endPick)
      apply(true)
    } else if (start === false && picker === owner) endPick()
  })
  ipcMain.handle('dictation:fn-system-action', () => {
    if (process.platform !== 'darwin' || isFake()) return null
    apply(true)
    return fnSystemAction()
  })
  ipcMain.handle('dictation:settings', () => settings())
  ipcMain.handle('dictation:set', (_e, patch: unknown) => {
    const p = (patch ?? {}) as { on?: unknown; shortcut?: unknown }
    const now = loadSettings(d.settingsFile).dictation ?? {}
    if (typeof p.shortcut === 'string' && p.shortcut !== conf().shortcut && session.active()) session.cancel()
    updateSettings(d.settingsFile, { dictation: {
      ...now,
      ...(p.on === true && !now.on ? { pasteDeferred: false } : {}),
      ...(typeof p.on === 'boolean' ? { on: p.on } : {}),
      ...(typeof p.shortcut === 'string' && p.shortcut.length < 60 ? { shortcut: p.shortcut } : {}),
    } })
    apply()
    return settings()
  })
  ipcMain.handle('dictation:history', () => history.list())
  ipcMain.handle('dictation:copy', (_e, id: unknown) => {
    const item = history.list().find((d) => d.id === id)
    return item ? transfer.copy(item.text).catch(() => false) : false
  })
  ipcMain.handle('dictation:remove', (_e, id: unknown) => { if (typeof id === 'string') history.remove(id); return history.list() })
  ipcMain.handle('dictation:clear', () => { history.clear(); return history.list() })
  ipcMain.handle('dictation:paste-explanation', (_event, show) => {
    if (typeof show === 'boolean' && conf().on) setPermission({ pasteDeferred: !show })
    return settings()
  })
  ipcMain.handle('dictation:open-paste-settings', (event) => {
    if (event.sender !== win?.webContents || !latest || !('offerPaste' in latest) || !latest.offerPaste) return
    setPermission({ pasteDeferred: false })
    d.openSettings()
  })
  ipcMain.handle('dictation:allow-paste', async (event) => {
    if (process.platform !== 'darwin') return true
    if (event.sender === win?.webContents || !conf().on || loadSettings(d.settingsFile).dictation?.pasteDeferred) return false
    if (await d.canPaste()) return true
    setPermission({ pasteDeferred: true, pasteOfferSeen: true })
    await d.allowPaste()
    return d.canPaste()
  })
  ipcMain.handle('dictation:copy-current', async (event) => {
    const view = latest
    if (event.sender !== win?.webContents || view?.state !== 'saved') return false
    const ok = await transfer.copy(view.text).catch(() => false)
    if (latest === view) {
      latest = ok ? { state: 'copied', text: '', offerPaste: view.offerPaste } : { ...view, copyFailed: true }
      send('dictation:view', latest)
    }
    return ok
  })
  ipcMain.on('dictation:ready', (event) => {
    if (event.sender !== win?.webContents) return
    if (latest) send('dictation:view', latest)
    if (listening) send('dictation:listen')
  })
  // the pill's microphone: 16 kHz mono floats
  ipcMain.on('dictation:audio', (event, samples: unknown) => {
    if (event.sender !== win?.webContents || !(samples instanceof Float32Array)) return
    session.audio(samples)
  })
  ipcMain.on('dictation:mic-error', (event, blocked: unknown) => {
    if (event.sender !== win?.webContents || !session.active()) return
    console.warn('DICTATION microphone-unavailable')
    session.fail(blocked === true ? 'microphone-blocked' : 'microphone-device')
  })

  // end-to-end tests: a dictation of so many seconds, as if spoken, without a microphone
  if (isFake()) Object.assign(((globalThis as Record<string, unknown>).__fake__ ??= {}) as object, {
    dictate: async (seconds: number) => {
      session.press(); session.release()
      session.audio(new Float32Array(16000 * seconds).fill(0.05))
      await new Promise((r) => setTimeout(r, 900))
      session.press()
    },
    dictationWindow: () => !!win && !win.isDestroyed() && win.isVisible(),
  })

  apply()
  return { apply, stop() { leavePicker(); stopFn?.(); session.cancel(); if (registered) globalShortcut.unregister(registered); win?.destroy() } }
}
