import { afterEach, expect, it, vi } from 'vitest'
import { setImmediate } from 'node:timers/promises'
import { createDictationClipboard } from '../src/main/dictation/clipboard'
import type { PasteResult } from '../src/main/dictation/paste'
vi.mock('../src/main/calendar', () => ({ helperPath: () => 'unused' }))
afterEach(() => vi.restoreAllMocks())

function fixture(result: PasteResult = 'pasted') {
  const close = vi.fn(async () => true)
  const open = vi.fn((_text: string, _mode: 'temporary' | 'copy') => ({ ready: Promise.resolve<number | undefined>(42), close }))
  const press = vi.fn(async () => result)
  return { open, close, press, writer: createDictationClipboard(open, press), stop: new AbortController() }
}

it.each(['failed', 'no-permission'] as const)('closes the native snapshot on %s', async result => {
  const { writer, open, close, press, stop } = fixture(result)
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe(result)
  expect(open).toHaveBeenCalledWith('fixture', 'temporary')
  expect(press).toHaveBeenCalledWith(process.platform, stop.signal, 42)
  expect(close).toHaveBeenCalled()
})
it('confirms delivery before the restore delay and keeps the next write queued', async () => {
  const { writer, open, close, stop, press } = fixture()
  const beforePaste = vi.fn()
  expect(await writer.paste('first', stop.signal, beforePaste)).toBe('pasted')
  expect(beforePaste).toHaveBeenCalledBefore(press)
  stop.abort()
  expect(close).not.toHaveBeenCalled()
  const next = writer.copy('second')
  await setImmediate()
  expect(open).toHaveBeenCalledTimes(1)
  expect(await next).toBe(true)
  expect(close).toHaveBeenCalledTimes(2)
})

it('leaves the clipboard alone when cancelled before it opens', async () => {
  const { writer, open, stop } = fixture()
  stop.abort(); expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('failed')
  expect(open).not.toHaveBeenCalled()
})
it('cancels while the snapshot is opening and never sends a paste', async () => {
  const { writer, open, press, close, stop } = fixture()
  let announce!: (owner: number) => void
  const ready = new Promise<number>(resolve => { announce = resolve })
  open.mockReturnValue({ ready, close })
  const work = writer.paste('fixture', stop.signal, vi.fn())
  await setImmediate(); stop.abort(); announce(42); await work
  expect(close).toHaveBeenCalled(); expect(press).not.toHaveBeenCalled()
})
it('never sends paste if a full snapshot was unavailable', async () => {
  const { writer, open, press, close, stop } = fixture()
  open.mockReturnValue({ ready: Promise.resolve(undefined), close })
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('failed')
  expect(press).not.toHaveBeenCalled()
})
it('queues a new copy until restoration of the prior operation finishes', async () => {
  const { writer, open, close, stop } = fixture('failed')
  let restore!: (ok: boolean) => void
  close.mockReturnValueOnce(new Promise<boolean>(resolve => { restore = resolve }))
  const first = writer.paste('first', stop.signal, vi.fn()), second = writer.copy('next')
  await setImmediate()
  expect(open).toHaveBeenCalledTimes(1)
  restore(true); await first; expect(await second).toBe(true)
  expect(open).toHaveBeenLastCalledWith('next', 'copy')
})
