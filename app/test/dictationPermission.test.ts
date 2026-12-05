import { EventEmitter } from 'node:events'
import type { FnEvent } from '../src/main/dictation/fn'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { hookDictation } from '../src/main/dictation'
import { DEFAULT_SHORTCUT } from '../src/shared/dictation'

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(), keys: new Map<string, () => void>(),
  send: vi.fn(), paste: vi.fn(), copy: vi.fn(), watchFn: vi.fn<(event: (edge: FnEvent) => void) => () => void>(),
  owner: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (k: string, f: () => void) => ipc.handlers.set(k, f), on: (k: string, f: () => void) => ipc.handlers.set(k, f) },
  globalShortcut: { register: (k: string, f: () => void) => !!ipc.keys.set(k, f), unregister: (k: string) => ipc.keys.delete(k), isRegistered: (k: string) => ipc.keys.has(k) },
  BrowserWindow: class {
    static getAllWindows() { return [] }
    static fromWebContents(sender: object) { return ipc.owner(sender) }
    webContents = contents
    setIgnoreMouseEvents() {} loadFile() {} setBounds() {} showInactive() {} hide() {} destroy() {} isDestroyed() { return false }
  },
  systemPreferences: { getMediaAccessStatus: () => 'granted' },
  screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 700 } }) },
}))
vi.mock('../src/main/dictation/fn', () => ({ watchFn: ipc.watchFn, fnSystemAction: async () => true }))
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

it('learns one physical Fn tap, toggles on two taps, supports holds, and persists an empty binding', async () => {
  vi.useFakeTimers()
  const actual = process
  vi.stubGlobal('process', new Proxy(actual, { get: (obj, key) => key === 'platform' ? 'darwin' : Reflect.get(obj, key) }))
  const dir = mkdtempSync(join(tmpdir(), 'dictation-fn-'))
  const d = { profile: dir, settingsFile: join(dir, 'settings.json'), words: () => [], read: async () => 'fixture',
    canPaste: async () => true, allowPaste: async () => {}, openSettings: () => {} }
  const owner = Object.assign(new EventEmitter(), { webContents: { send: vi.fn() }, isFocused: () => true })
  ipc.owner.mockReturnValue(owner)
  const stopWatch = vi.fn()
  ipc.watchFn.mockReturnValue(stopWatch)
  ipc.paste.mockResolvedValue('pasted')
  const service = hookDictation(d)
  const call = (k: string, ...args: unknown[]) => ipc.handlers.get('dictation:' + k)!({ sender: owner.webContents }, ...args)
  await call('set', { on: true })
  call('pick', true)
  expect(ipc.keys.has(DEFAULT_SHORTCUT)).toBe(false)
  const fn = ipc.watchFn.mock.calls[0][0]
  fn('ready'); fn('down'); fn('up')
  expect(owner.webContents.send).toHaveBeenCalledWith('dictation:fn-picked', true)
  expect(ipc.send).not.toHaveBeenCalledWith('dictation:listen', undefined)
  await call('set', { shortcut: 'Fn' }); call('pick', false)
  const speak = () => ipc.handlers.get('dictation:audio')!({ sender: contents }, new Float32Array(16000).fill(.05))
  fn('up'); fn('down'); fn('up'); speak()
  fn('down'); fn('cancel') // A chord must not stop the running tap dictation.
  expect(ipc.paste).not.toHaveBeenCalled()
  fn('down'); fn('up'); await vi.advanceTimersByTimeAsync(1)
  expect(ipc.paste).toHaveBeenCalledTimes(1)
  fn('down'); speak(); await vi.advanceTimersByTimeAsync(450); fn('up')
  await vi.advanceTimersByTimeAsync(1)
  expect(ipc.paste).toHaveBeenCalledTimes(2)
  fn('down'); fn('cancel'); fn('up')
  expect(ipc.paste).toHaveBeenCalledTimes(2)
  call('pick', true); owner.emit('blur')
  expect(owner.listenerCount('closed')).toBe(0)
  expect((await call('set', { shortcut: '' })).shortcut).toBe('')
  expect(stopWatch).toHaveBeenCalledOnce()
  expect(ipc.keys.size).toBe(0)
  service.stop()
  const reopened = hookDictation(d)
  expect(await call('settings')).toMatchObject({ on: true, shortcut: '' })
  expect(ipc.watchFn).toHaveBeenCalledOnce()
  expect(ipc.keys.size).toBe(0)
  reopened.stop()
})
