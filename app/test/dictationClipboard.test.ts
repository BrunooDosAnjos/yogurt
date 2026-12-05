import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { createDictationClipboard } from '../src/main/dictation/clipboard'
import type { PasteResult } from '../src/main/dictation/paste'

vi.mock('node:child_process', () => ({ spawn: vi.fn(), execFile: vi.fn() }))
vi.mock('../src/main/calendar', () => ({ helperPath: () => 'fixture-helper' }))
afterEach(() => vi.clearAllMocks())

type Ready = number | 'copy' | undefined
type Status = 'ok' | 'secure' | 'failed'
function fixture(result: PasteResult = 'pasted', owner: Ready = 42) {
  const close = vi.fn(async (_keep?: boolean): Promise<Status> => 'ok')
  const open = vi.fn((_text: string, _mode: 'temporary' | 'copy') => ({ ready: Promise.resolve<Ready>(owner), close }))
  const press = vi.fn(async () => result)
  return { open, close, press, writer: createDictationClipboard(open, press), stop: new AbortController() }
}

it('keeps the staged clipboard in place after a refused paste', async () => {
  const { writer, open, close, press, stop } = fixture('failed')
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('copied')
  expect(open.mock.calls).toEqual([['fixture', 'temporary']])
  expect(press).toHaveBeenCalledWith(process.platform, stop.signal, 42)
  expect(close.mock.calls).toEqual([[true]])
})

it('copies directly when pasting would be impossible', async () => {
  const { writer, close, press, stop } = fixture('failed', 'copy')
  const beforePaste = vi.fn()
  expect(await writer.paste('fixture', stop.signal, beforePaste)).toBe('copied')
  expect(beforePaste).not.toHaveBeenCalled()
  expect(press).not.toHaveBeenCalled()
  expect(close.mock.calls).toEqual([[true]])
})

it('restores on a newly focused password field and never requests a permanent copy', async () => {
  const { writer, close, stop } = fixture('secure')
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('secure')
  expect(close.mock.calls).toEqual([[false]])
})

it.each([42, 'copy'] as const)('suppresses the fallback when focus becomes protected before committing %s', async owner => {
  const { writer, close, stop } = fixture('failed', owner)
  close.mockResolvedValue('secure')
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('secure')
  expect(close).toHaveBeenCalledWith(true)
})

it.each([42, 'copy'] as const)('does not claim a copy when the native write or ownership check fails for %s', async owner => {
  const { writer, close, stop, open } = fixture('failed', owner)
  close.mockResolvedValue('failed')
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('failed')
  expect(open).toHaveBeenCalledOnce()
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
  expect(close.mock.calls).toEqual([[false], []])
})

it('leaves the clipboard alone when cancelled before it opens', async () => {
  const { writer, open, stop } = fixture()
  stop.abort()
  expect(await writer.paste('fixture', stop.signal, vi.fn())).toBe('failed')
  expect(open).not.toHaveBeenCalled()
})

it.each([42, 'copy'] as const)('cancels while awaiting native readiness and ignores the late receipt %s', async owner => {
  const { writer, open, press, close, stop } = fixture()
  let announce!: (owner: Ready) => void
  open.mockReturnValue({ ready: new Promise(resolve => { announce = resolve }), close })
  const work = writer.paste('fixture', stop.signal, vi.fn())
  await setImmediate()
  stop.abort()
  announce(owner)
  expect(await work).toBe('failed')
  expect(close).not.toHaveBeenCalledWith(true)
  expect(press).not.toHaveBeenCalled()
})

it('cancelling a pending paste never converts failure into a permanent copy', async () => {
  const { writer, press, close, stop } = fixture()
  let finish!: (result: PasteResult) => void
  press.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const work = writer.paste('fixture', stop.signal, vi.fn())
  await setImmediate()
  stop.abort()
  finish('failed')
  expect(await work).toBe('failed')
  expect(close).not.toHaveBeenCalledWith(true)
})

it('waits for native confirmation and queues the next transaction', async () => {
  const { writer, open, close, stop } = fixture('failed')
  let confirm!: (ok: Status) => void
  close.mockReturnValueOnce(new Promise(resolve => { confirm = resolve }))
  const first = writer.paste('first', stop.signal, vi.fn())
  const second = writer.copy('next')
  await setImmediate()
  expect(open).toHaveBeenCalledTimes(1)
  confirm('ok')
  expect(await first).toBe('copied')
  expect(await second).toBe(true)
  expect(open).toHaveBeenLastCalledWith('next', 'copy')
})

it.each([
  { line: 'copy\n', code: 0, outcome: 'copied' },
  { line: '', code: 3, outcome: 'secure' },
  { line: '', code: 1, outcome: 'failed' },
])('handles the native clipboard receipt and exit code for $outcome', async ({ line, code, outcome }) => {
  const stdin = new PassThrough(), stdout = new PassThrough()
  const child = Object.assign(new EventEmitter(), { stdin, stdout })
  const input: string[] = []
  stdin.on('data', data => input.push(data.toString()))
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  const press = vi.fn()
  const writer = createDictationClipboard(undefined, press)
  const work = writer.paste('line one\nline two', new AbortController().signal, vi.fn())
  await setImmediate()
  if (line) {
    stdout.write(line)
    await setImmediate()
  }
  stdout.end()
  child.emit('close', code)
  expect(await work).toBe(outcome)
  expect(press).not.toHaveBeenCalled()
  expect(input.join('')).toBe(JSON.stringify('line one\nline two') + '\n' + (line ? 'keep\n' : ''))
})
