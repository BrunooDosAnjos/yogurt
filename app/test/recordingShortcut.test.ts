import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hookRecordingShortcut } from '../src/main/recordingShortcut'
import { loadSettings } from '../src/main/settings'
import { systemShortcut } from '../src/shared/dictation'

// Mocks only: a real global shortcut is never registered here
const ipc = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), keys: new Map<string, () => void>(), taken: new Set<string>(), owner: vi.fn() }))
vi.mock('electron', () => ({
  ipcMain: { handle: (k: string, f: () => void) => ipc.handlers.set(k, f), on: (k: string, f: () => void) => ipc.handlers.set(k, f) },
  globalShortcut: {
    register: (k: string, f: () => void) => !ipc.taken.has(k) && !ipc.keys.has(k) && !!ipc.keys.set(k, f),
    unregister: (k: string) => ipc.keys.delete(k),
  },
  BrowserWindow: { fromWebContents: (sender: object) => ipc.owner(sender) },
}))
let platform = 'darwin'
beforeEach(() => {
  vi.useFakeTimers()
  const actual = process
  vi.stubGlobal('process', new Proxy(actual, { get: (obj, key) => key === 'platform' ? platform : Reflect.get(obj, key) }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); ipc.keys.clear(); ipc.handlers.clear(); ipc.taken.clear(); platform = 'darwin' })

function fixture(dictation: { shortcut?: string; learning: boolean } = { learning: false }) {
  const dir = mkdtempSync(join(tmpdir(), 'recording-shortcut-'))
  let recording: { id: string } | null = null
  const d = { settingsFile: join(dir, 'settings.json'), dictation: () => dictation, recording: () => recording,
    start: vi.fn(async () => { recording = { id: 'm1' } }), stop: vi.fn(() => { recording = null }) }
  const service = hookRecordingShortcut(d)
  const call = (k: string, ...args: unknown[]) => ipc.handlers.get('recording-shortcut:' + k)!({ sender: {} }, ...args)
  return { d, service, call, dictation, saved: () => loadSettings(d.settingsFile) }
}

it('is off by default: no shortcut saved and nothing registered', async () => {
  const { call } = fixture()
  expect(await call('settings')).toEqual({ available: true, shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
})

it('starts a recording when idle and stops it while recording or paused, one toggle a second', async () => {
  const { d, call, service, saved } = fixture()
  expect(await call('set', 'CommandOrControl+Shift+R')).toEqual({ available: true, shortcut: 'CommandOrControl+Shift+R', taken: false })
  expect(saved().recordingShortcut).toBe('CommandOrControl+Shift+R')
  const press = () => ipc.keys.get('CommandOrControl+Shift+R')!()
  press()
  expect(d.start).toHaveBeenCalledOnce()
  // a held key repeats on Windows: the repeat does not stop the recording it just started
  press()
  expect(d.stop).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  press()
  expect(d.stop).toHaveBeenCalledExactlyOnceWith('m1')
  vi.advanceTimersByTime(1000)
  press()
  expect(d.start).toHaveBeenCalledTimes(2)
  // Clear: unregistered and nothing saved
  expect(await call('set', '')).toMatchObject({ shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('recordingShortcut')
  await call('set', 'F9')
  service.stop()
  expect(ipc.keys.size).toBe(0)
})

it('says taken when dictation or another app holds the shortcut, and gives way to dictation', async () => {
  const dictation = { shortcut: 'CommandOrControl+Shift+Space', learning: false }
  const { call, service } = fixture(dictation)
  expect(await call('set', 'CommandOrControl+Shift+Space')).toMatchObject({ taken: 'dictation' })
  expect(ipc.keys.size).toBe(0)
  ipc.taken.add('CommandOrControl+Alt+R')
  expect(await call('set', 'CommandOrControl+Alt+R')).toMatchObject({ taken: 'other-app' })
  expect(await call('set', 'CommandOrControl+Shift+R')).toMatchObject({ taken: false })
  expect([...ipc.keys.keys()]).toEqual(['CommandOrControl+Shift+R'])
  // dictation takes the same keys later: the recording shortcut lets go before dictation claims them
  dictation.shortcut = 'CommandOrControl+Shift+R'
  service.apply()
  expect(ipc.keys.size).toBe(0)
  expect(await call('settings')).toMatchObject({ taken: 'dictation' })
  // while dictation's field learns a new shortcut, this one waits too, so pressing it there records nothing
  dictation.shortcut = 'F8'; dictation.learning = true
  service.apply()
  expect(ipc.keys.size).toBe(0)
  dictation.learning = false
  service.apply()
  expect([...ipc.keys.keys()]).toEqual(['CommandOrControl+Shift+R'])
})

it('waits while its own field learns a new shortcut, until the field is done or loses focus', async () => {
  const { call } = fixture()
  await call('set', 'CommandOrControl+Shift+R')
  const owner = Object.assign(new EventEmitter(), { isFocused: () => true })
  ipc.owner.mockReturnValue(owner)
  call('pick', true)
  expect(ipc.keys.size).toBe(0)
  call('pick', false)
  expect(ipc.keys.size).toBe(1)
  call('pick', true)
  owner.emit('blur')
  expect(ipc.keys.size).toBe(1)
  expect(owner.listenerCount('closed')).toBe(0)
})

it('refuses shortcuts the system or every app uses, Escape, and keys that are not accelerators', async () => {
  const { call, saved } = fixture()
  for (const shortcut of ['Escape', 'Shift+Escape', 'CommandOrControl+C', 'Alt+E', 'Shift+A', 'Control+Space', 'CommandOrControl+Shift+3', 'Fn', 'RightOption', 'x'.repeat(80), 42]) {
    expect(await call('set', shortcut)).toMatchObject({ shortcut: '' })
  }
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('recordingShortcut')
})

it('marks system and typing shortcuts on Mac and Windows', () => {
  for (const ok of ['CommandOrControl+Shift+R', 'CommandOrControl+Control+R', 'Control+Alt+R', 'F9', 'Shift+F9']) expect(systemShortcut(ok, true)).toBe(false)
  // one modifier: every app's own (⌘C), a typed character (⌥E, ⇧A), the input switch (⌃Space); ⌥⇧ types characters too
  for (const no of ['CommandOrControl+C', 'Alt+E', 'Shift+A', 'Control+Space', 'Alt+Shift+K', 'CommandOrControl+Shift+4', 'CommandOrControl+Control+Q', 'Escape']) expect(systemShortcut(no, true)).toBe(true)
  for (const ok of ['CommandOrControl+Shift+R', 'CommandOrControl+Alt+Shift+R', 'F9']) expect(systemShortcut(ok, false)).toBe(false)
  // Ctrl+Alt is AltGr on many keyboards (it types @ or €); the Windows key's combinations and Alt+F4 are Windows' own
  for (const no of ['CommandOrControl+Alt+Q', 'Super+Shift+S', 'Alt+F4', 'Alt+Tab', 'CommandOrControl+V']) expect(systemShortcut(no, false)).toBe(true)
})

it('is not offered on Linux, like dictation', async () => {
  platform = 'linux'
  const { call } = fixture()
  expect(await call('set', 'CommandOrControl+Shift+R')).toEqual({ available: false, shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
})
