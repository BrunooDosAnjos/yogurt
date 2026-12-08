import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Settings } from '../src/renderer/src/screens/Settings'
import { SettingsToggle } from '../src/renderer/src/components/SettingsToggle'
import { DictationSettings } from '../src/renderer/src/components/DictationSettings'
import { Jargon } from '../src/renderer/src/components/Jargon'
import { DEFAULT_SHORTCUT, DICTATION_SHORTCUTS, type Dictation } from '../src/shared/dictation'

// Exercise the real component handlers with persistent hook state, without a browser.
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], index: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const cells = hooks.cells, i = hooks.index++
    if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
    return [cells[i], (value: unknown) => { cells[i] = typeof value === 'function' ? value(cells[i]) : value }]
  },
  useRef: (value: unknown) => {
    const i = hooks.index++
    if (!(i in hooks.cells)) hooks.cells[i] = { current: value }
    return hooks.cells[i]
  },
  useCallback: (fn: unknown) => fn,
  useEffect: () => {}, useLayoutEffect: () => {},
}))
vi.mock('../src/renderer/src/useScrollMemory', () => ({ useScrollMemory: () => ({ current: null }), rememberedScroll: () => 0 }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { close: vi.fn() }, retryToast: vi.fn() }))
import { retryToast } from '../src/renderer/src/components/TrashToast'

function host<T>(render: () => T, cells: unknown[] = []) {
  return () => {
    const previous = { ...hooks }
    hooks.cells = cells; hooks.index = 0
    try { return render() } finally { Object.assign(hooks, previous) }
  }
}
function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, any>>(node)) return []
  return [node, ...elements(node.props.children)]
}
const deferred = () => {
  let resolve!: () => void, reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('clicking one setting leaves sibling toggles enabled and preserves their saved state', async () => {
  const saved = deferred(), write = vi.fn(() => saved.promise)
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, settings: { setOpenAtLogin: write } } })
  const settings = host(() => Settings({}), [{}, 'notDetermined', { openAtLogin: false, showInMenuBar: true, recordingIndicator: 'pill' }])
  const find = (id: string) => elements(settings()).find(e => e.props['data-testid'] === id)!
  const login = host(() => SettingsToggle(find('login-toggle').props as any))
  const indicator = () => find('recording-indicator')
  const pending = login().props.onClick()
  expect(login().props['aria-checked']).toBe(true)
  expect(login().props.disabled).toBe(true)
  expect(login().props['aria-busy']).toBe(true)
  expect(indicator().props.disabled).toBe(false)
  expect(indicator().props.value).toBe('pill')
  await login().props.onClick()
  expect(write).toHaveBeenCalledTimes(1)
  saved.reject(new Error('save failed'))
  await pending
  expect(login().props['aria-checked']).toBe(false)
  expect(login().props.disabled).toBe(false)
  expect(indicator().props.value).toBe('pill')
  expect(retryToast).toHaveBeenCalledTimes(1)
})

it.each([false, true])('AI app toggles save independently without overwriting siblings (failure: %s)', async fail => {
  const read = deferred(), changes = deferred()
  const initial = { enabled: true, changes: false, clients: [], command: 'sample-command' }
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, mcp: {
    set: vi.fn(async () => { await read.promise; return { ...initial, enabled: false } }),
    setChanges: vi.fn(async () => { await changes.promise; return { ...initial, changes: true } }),
  } } })
  const settings = host(() => Settings({ focus: 'connections' }), [{}, 'notDetermined', {}])
  const component = elements(settings()).find(e => typeof e.type === 'function' && e.type.name === 'AiApps')!
  const appState = [initial]
  const apps = host(() => (component.type as Function)(component.props), appState)
  const find = (id: string) => elements(apps()).find(e => e.props['data-testid'] === id)!
  const readToggle = host(() => SettingsToggle(find('ai-apps-toggle').props as any))
  const changesToggle = host(() => SettingsToggle(find('ai-apps-changes-toggle').props as any))
  const changing = changesToggle().props.onClick()
  expect(changesToggle().props['aria-checked']).toBe(true)
  expect(readToggle().props.disabled).toBe(false)
  expect(readToggle().props['aria-checked']).toBe(true)
  const reading = readToggle().props.onClick()
  changes.resolve(); await changing
  expect(changesToggle().props['aria-checked']).toBe(true)
  if (fail) read.reject(new Error('save failed')); else read.resolve()
  await reading
  expect(readToggle().props['aria-checked']).toBe(fail)
  expect(appState[0].changes).toBe(true)
  expect(retryToast).toHaveBeenCalledTimes(fail ? 1 : 0)
})

it('the Dictation sound switch uses its visible label and saves only the sound preference', async () => {
  const initial = { on: true, playSounds: true, available: true, shortcut: 'F8', canPaste: true }
  const set = vi.fn(async (patch: { playSounds: boolean }) => ({ ...initial, ...patch }))
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { set } } })
  const settings = host(DictationSettings, [initial, []])
  const find = () => elements(settings()).find(e => e.props['data-testid'] === 'dictation-sounds')!
  const toggle = host(() => SettingsToggle(find().props as any))
  expect(find().type).toBe(SettingsToggle)
  const label = elements(settings()).find(e => e.props.id === toggle().props['aria-labelledby'])
  expect(label?.props.children).toBe('Play sounds')
  expect(toggle().props.role).toBe('switch')
  expect(toggle().props['aria-checked']).toBe(true)
  await toggle().props.onClick()
  expect(set).toHaveBeenCalledExactlyOnceWith({ playSounds: false })
  expect(toggle().props['aria-checked']).toBe(false)
})

it('explains that words stay on the clipboard with either Accessibility choice', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const settings = host(DictationSettings, [{ on: true, available: true, canPaste: false, playSounds: true, shortcut: 'F8' }, []])
  const card = elements(settings()).find(e => e.props.id === 'dictation-permission-why')
  expect(card?.props.children).toContain('Your words stay on the clipboard either way')
  expect(card?.props.children).toContain('Yogurt skips fields that macOS marks as secure.')
})

function dictationHost(platform = 'darwin', shortcut = DEFAULT_SHORTCUT, on = true, history: Dictation[] = []) {
  let saved = { on, shortcut, playSounds: true, available: platform !== 'linux', canPaste: true, taken: false }
  const set = vi.fn(async patch => (saved = { ...saved, ...patch }))
  const clear = vi.fn(async () => []), remove = vi.fn(async () => [])
  vi.stubGlobal('window', { yogurt: { platform, dictation: { set, clear, remove } } })
  const render = host(DictationSettings, [saved, history])
  const nodes = () => elements(render())
  const find = (id: string) => nodes().find(e => e.props['data-testid'] === id)!
  const focus = vi.fn()
  if (platform !== 'linux') find('dictation-shortcut').props.ref.current = { focus }
  const open = () => find('dictation-shortcut').props.onClick({ currentTarget: { focus }, detail: 0 })
  const choices = () => nodes().filter(e => e.props.role === 'menuitemradio')
  return { nodes, find, set, clear, remove, focus, open, choices }
}

it.each([
  ['darwin', ['Fn', 'RightOption', 'RightCommand', DEFAULT_SHORTCUT], ['Fn', 'Right ⌥', 'Right ⌘', '⌘⇧ Space']],
  ['win32', [DEFAULT_SHORTCUT], ['Ctrl+Shift+Space']],
] as const)('offers only the recommended shortcuts for %s, with the current one checked', (platform, values, labels) => {
  expect(DICTATION_SHORTCUTS[platform]).toEqual(values)
  const ui = dictationHost(platform)
  ui.open()
  expect(ui.choices().map(e => e.props.children[0].props.children)).toEqual(labels)
  expect(ui.choices().filter(e => e.props['aria-checked']).map(e => e.key)).toEqual([DEFAULT_SHORTCUT])
  expect(ui.nodes().filter(e => e.props.role?.startsWith('menuitem')).at(-1)?.props.children).toBe('Define your own…')
})

it('leaves Linux unavailable without a shortcut menu', () => {
  const ui = dictationHost('linux')
  expect(DICTATION_SHORTCUTS.linux).toBeUndefined()
  expect(ui.find('dictation-unavailable')).toBeDefined()
  expect(ui.find('dictation-shortcut')).toBeUndefined()
})

it.each(DICTATION_SHORTCUTS.darwin)('saves the %s preset through the existing settings API and returns focus', async shortcut => {
  const ui = dictationHost()
  ui.open()
  ui.choices().find(e => e.key === shortcut)!.props.onClick()
  await Promise.resolve()
  expect(ui.set).toHaveBeenCalledExactlyOnceWith({ shortcut })
  expect(ui.focus).toHaveBeenCalled()
  expect(ui.find('dictation-shortcut').props['aria-expanded']).toBe(false)
  ui.open()
  expect(ui.choices().find(e => e.key === shortcut)?.props['aria-checked']).toBe(true)
})

it('opens the existing recorder and shows its custom shortcut once, checked above Define your own', async () => {
  const ui = dictationHost()
  ui.open()
  ui.nodes().find(e => e.props.role === 'menuitem')!.props.onClick()
  expect(ui.find('dictation-shortcut').props['aria-pressed']).toBe(true)
  ui.find('dictation-shortcut').props.onKeyDownCapture({
    key: 'k', code: 'KeyK', metaKey: true, altKey: true, ctrlKey: false, shiftKey: false,
    getModifierState: () => false, preventDefault: vi.fn(), stopPropagation: vi.fn(),
  })
  await Promise.resolve()
  expect(ui.set).toHaveBeenCalledExactlyOnceWith({ shortcut: 'CommandOrControl+Alt+K' })
  ui.open()
  expect(ui.choices()).toHaveLength(5)
  expect(ui.choices().at(-1)?.props['aria-checked']).toBe(true)
  expect(ui.choices().at(-1)?.props.children[0].props.children).toBe('⌘⌥K')
})

it('closes the menu on Escape without saving and returns focus to the shortcut', () => {
  const ui = dictationHost()
  ui.open()
  const stopPropagation = vi.fn()
  ui.find('dictation-shortcut-menu').props.onKeyDown({ key: 'Escape', preventDefault: vi.fn(), stopPropagation })
  expect(ui.find('dictation-shortcut').props['aria-expanded']).toBe(false)
  expect(ui.focus).toHaveBeenCalled()
  expect(stopPropagation).toHaveBeenCalled()
  expect(ui.set).not.toHaveBeenCalled()
})

it('moves through every menu choice with arrows, Home and End', () => {
  const ui = dictationHost()
  ui.open()
  const rows: { focus(): void }[] = []
  const doc = { activeElement: undefined as unknown }
  for (let i = 0; i < 5; i++) rows.push({ focus: () => { doc.activeElement = rows[i] } })
  vi.stubGlobal('document', doc)
  ui.nodes().find(e => e.props.className === 'relative flex-none')!.props.ref.current = { querySelectorAll: () => rows }
  doc.activeElement = rows[3]
  for (const [key, expected] of [['ArrowDown', 4], ['ArrowDown', 0], ['ArrowUp', 4], ['Home', 0], ['End', 4]] as const) {
    ui.find('dictation-shortcut-menu').props.onKeyDown({ key, preventDefault: vi.fn(), stopPropagation: vi.fn() })
    expect(doc.activeElement).toBe(rows[expected])
  }
})

it('shows a saved shortcut conflict returned by the existing settings API', async () => {
  const ui = dictationHost()
  ui.set.mockResolvedValueOnce({ on: true, shortcut: DEFAULT_SHORTCUT, taken: true, playSounds: true, available: true, canPaste: true })
  ui.open()
  ui.choices().find(e => e.key === DEFAULT_SHORTCUT)!.props.onClick()
  await Promise.resolve()
  expect(ui.find('dictation-shortcut-hint').props.children).toBe('Another app uses this shortcut. Pick a different one.')
})

it.each([{ history: [] }, { history: [{ id: 'example', text: 'A fictional dictation.', at: 1, ms: 1000 }] }])('keeps the page and history when turned off, disabling only dependent controls ($history)', async ({ history }) => {
  const ui = dictationHost('darwin', DEFAULT_SHORTCUT, true, history)
  await ui.find('dictation-toggle').props.onClick()
  expect(ui.find('dictation-shortcut').props.disabled).toBe(true)
  expect(ui.find('dictation-sounds').props.disabled).toBe(true)
  expect(ui.nodes().find(e => e.props['aria-label'] === 'Clear shortcut')?.props.disabled).toBe(true)
  expect(ui.find('dictation-history')).toBeDefined()
  expect(ui.nodes().find(e => e.type === Jargon)).toBeDefined()
  ui.open()
  expect(ui.find('dictation-shortcut-menu')).toBeUndefined()
  if (history.length) {
    ui.find('dictation-clear').props.onClick()
    await Promise.resolve()
    expect(ui.clear).toHaveBeenCalledOnce()
    expect(ui.find('dictation-history')).toBeDefined()
    expect(ui.find('dictation-item')).toBeUndefined()
  }
  expect(ui.nodes().some(e => e.props.children === 'What you dictate shows up here, so you can copy it again.')).toBe(true)
})

it('keeps the Fn permission hint in the layout when focus moves to another setting', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const settings = host(DictationSettings, [{ on: true, available: true, canPaste: false, shortcut: 'F8' }, []])
  const row = elements(settings()).find(e => e.props.className === 'settings-row' && e.props.onFocus)!
  const hint = () => elements(settings()).find(e => e.props.inert !== undefined &&
    elements(e.props.children).some(child => child.props.children === 'Allow Accessibility to use Fn.'))

  row.props.onFocus()
  expect(hint()?.props.inert).toBe(false)
  row.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null })
  expect(hint()?.props).toMatchObject({ className: 'invisible', inert: true })
})

it('uses the approved dictation label and keeps the missing-shortcut suffix until a shortcut is set', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  for (const shortcut of ['', 'F8']) {
    const settings = host(DictationSettings, [{ on: true, available: true, canPaste: true, shortcut }, []])
    const nodes = elements(settings())
    const toggle = nodes.find(e => e.props['data-testid'] === 'dictation-toggle')!
    expect(toggle.props['aria-label']).toBe('Type with your voice')
    expect(nodes.some(e => e.props.children === toggle.props['aria-label'])).toBe(true)
    const description = nodes.find(e => Array.isArray(e.props.children) && e.props.children.includes(
      'Works wherever you can type, with the shortcut below. Speech is processed on this computer.'))!
    expect(description.props.children.includes('No shortcut set.')).toBe(!shortcut)
  }
})

it('the Recent Copy button requests the complete saved dictation by ID even with capture off', async () => {
  const item = { id: 'long-fixture', text: 'A fictional paragraph.\n'.repeat(260), ms: 120000, at: 1 }
  const copy = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { copy } } })
  const settings = host(DictationSettings, [{ on: false, available: true, canPaste: false, shortcut: '' }, [item]])
  expect(item.text.length).toBeGreaterThan(5_000)
  const button = () => elements(settings()).find(e => e.props['aria-label'] === 'Copy')!
  const originalIcon = button().props.children.type
  vi.useFakeTimers()
  try {
    button().props.onClick()
    await Promise.resolve()
    expect(copy).toHaveBeenCalledExactlyOnceWith(item.id)
    expect(button().props.children.type).not.toBe(originalIcon)
    await vi.runAllTimersAsync()
    expect(button().props.children.type).toBe(originalIcon)
  } finally { vi.useRealTimers() }
})
