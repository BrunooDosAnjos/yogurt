import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { hookDictation } from '../src/main/dictation'
import { DEFAULT_SHORTCUT } from '../src/shared/dictation'

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(), keys: new Map<string, () => void>(),
  send: vi.fn(), paste: vi.fn(), copy: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (k: string, f: () => void) => ipc.handlers.set(k, f), on: (k: string, f: () => void) => ipc.handlers.set(k, f) },
  globalShortcut: { register: (k: string, f: () => void) => !!ipc.keys.set(k, f), unregister: (k: string) => ipc.keys.delete(k), isRegistered: (k: string) => ipc.keys.has(k) },
  BrowserWindow: class {
    static getAllWindows() { return [] }
    webContents = contents
    setIgnoreMouseEvents() {} loadFile() {} setBounds() {} showInactive() {} hide() {} destroy() {} isDestroyed() { return false }
  },
  systemPreferences: { getMediaAccessStatus: () => 'granted' },
  screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 700 } }) },
}))
vi.mock('../src/main/float', () => ({ floatingType: vi.fn(), floatOverFullScreen: vi.fn() }))
vi.mock('../src/main/dictation/clipboard', () => ({ createDictationClipboard: () => ({ paste: ipc.paste, copy: ipc.copy }) }))
vi.mock('../src/main/dictation/paste', () => ({ untilReleased: async () => {} }))
vi.mock('../src/main/paths', async (original) => ({ ...await original<object>(), isFake: () => false }))
const contents = { send: ipc.send }
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); ipc.keys.clear(); ipc.handlers.clear(); vi.clearAllMocks() })

it('explains on enable, defers once, and requests Accessibility only on an explicit Allow', async () => {
  vi.useFakeTimers()
  const actual = process
  vi.stubGlobal('process', new Proxy(actual, { get: (obj, key) => key === 'platform' ? 'darwin' : Reflect.get(obj, key) }))
  const dir = mkdtempSync(join(tmpdir(), 'dictation-permission-'))
  const request = vi.fn(async () => {}), open = vi.fn()
  ipc.paste.mockResolvedValue('no-permission'); ipc.copy.mockResolvedValue(true)
  const service = hookDictation({ profile: dir, settingsFile: join(dir, 'settings.json'), words: () => [],
    read: async () => 'fixture', canPaste: async () => false, allowPaste: request, openSettings: open })
  const call = (key: string, sender: object, ...values: unknown[]) => ipc.handlers.get('dictation:' + key)!({ sender }, ...values)
  const main = {}, peek = () => ipc.send.mock.calls.filter(([k]) => k === 'dictation:view').at(-1)?.[1]
  const dictate = async () => {
    ipc.keys.get(DEFAULT_SHORTCUT)!(); await Promise.resolve()
    call('audio', contents, new Float32Array(16000))
    ipc.keys.get(DEFAULT_SHORTCUT)!(); await vi.advanceTimersByTimeAsync(10)
  }
  expect((await call('settings', main)).on).toBe(false)
  expect(await call('set', main, { on: true })).toMatchObject({ on: true, canPaste: false, pasteDeferred: false })
  await call('paste-explanation', main, false)
  await dictate()
  expect(peek()).toMatchObject({ state: 'saved', offerPaste: true })
  await call('copy-current', contents)
  expect(peek()).toMatchObject({ state: 'copied', offerPaste: true })
  await call('open-paste-settings', contents)
  expect(open).toHaveBeenCalledOnce()
  await call('paste-explanation', main, false)
  await dictate()
  expect(peek().offerPaste).toBeUndefined()
  await call('allow-paste', main)
  expect(request).not.toHaveBeenCalled()
  await call('paste-explanation', main, true)
  await call('allow-paste', main)
  expect(request).toHaveBeenCalledOnce()
  service.stop()
})
