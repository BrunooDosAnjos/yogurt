import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { acceleratorOf, DICTATION_SHORTCUTS, shortcutLabel, soloShortcutFrom, type Dictation, type DictationSettings as Settings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { usePopoverPresence } from '../motion'
import { Check, ChevronDown, Copy, Trash2, X } from './Icons'
import { Jargon } from './Jargon'
import { SettingsToggle } from './SettingsToggle'

const mac = () => window.yogurt.platform === 'darwin'

/** When a dictation was made, short: 2:41 PM today, or the date */
function when(at: number): string {
  const d = new Date(at)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/**
 * A shortcut setting's row: suggested shortcuts in a menu or the keys pressed in the field (Define your own…, or a click when nothing is
 * suggested), Clear, and a note while the shortcut can't be claimed. Dictation's, and Recording & notes' shortcut that starts or stops a recording.
 */
export function useShortcutField(field: {
  id: string; label: string; hint: string
  /** more words Settings' search finds the row by */
  keywords?: string
  /** replaces the hint while the shortcut can't be claimed */
  taken?: string
  shortcut: string; disabled: boolean; presets: readonly string[]
  set(shortcut: string): void
  /** the binding waits while the field learns a new one */
  pick(start: boolean): void
  /** keys the field won't take ("That key can't be used") */
  refuse?(accel: string): boolean
  /** Mac dictation: Fn or a right-side modifier alone is a shortcut too, and needs Accessibility */
  fn?: { status: Settings['fnStatus']; canPaste: boolean; refresh(): void }
}): ReactNode {
  const latest = useRef(field)
  latest.current = field
  const { id, fn } = field
  const [recording, setRecording] = useState(false)
  const [shortcutFocused, setShortcutFocused] = useState(false)
  const picking = useRef(false)
  const shortcutButton = useRef<HTMLButtonElement>(null)
  const [invalid, setInvalid] = useState(false)
  const [fnAction, setFnAction] = useState<boolean | null>()
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false)
  const presence = usePopoverPresence(open, open === 'pointer')
  const shortcutMenu = useRef<HTMLDivElement>(null)

  const cancel = useCallback(() => { picking.current = false; setRecording(false) }, [])
  useEffect(() => { if (field.disabled) { setOpen(false); cancel() } }, [field.disabled, cancel])
  const choose = useCallback((shortcut: string) => {
    latest.current.set(shortcut)
    setInvalid(false)
    cancel()
    setOpen(false)
    shortcutButton.current?.focus()
  }, [cancel])
  const learn = () => { setOpen(false); shortcutButton.current?.focus(); picking.current = true; setInvalid(false); setRecording(true) }
  useEffect(() => {
    if (!open) return
    const root = shortcutMenu.current
    ;(root?.querySelector<HTMLElement>('[aria-checked="true"]') ?? root?.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]'))?.focus()
    const away = (e: MouseEvent) => { if (!root?.contains(e.target as Node)) setOpen(false) }
    const blur = () => setOpen(false)
    document.addEventListener('mousedown', away)
    window.addEventListener('blur', blur)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('blur', blur) }
  }, [open])
  const listensForFn = !!fn
  useEffect(() => {
    if (!recording) return
    const off = listensForFn ? window.yogurt.dictation.onFnPicked(valid => {
      if (!picking.current) return
      if (valid) choose('Fn')
      else setInvalid(true)
    }) : undefined
    latest.current.pick(true)
    window.addEventListener('blur', cancel)
    return () => { latest.current.pick(false); off?.(); window.removeEventListener('blur', cancel) }
  }, [recording, cancel, choose, listensForFn])
  const showFn = mac() && !!fn && (shortcutFocused || recording || field.shortcut === 'Fn')
  useEffect(() => {
    if (!showFn) return
    let current = true
    const check = () => { void window.yogurt.dictation.fnSystemAction().then(value => { if (current) setFnAction(value) }) }
    check()
    window.addEventListener('focus', check)
    return () => { current = false; window.removeEventListener('focus', check) }
  }, [showFn])

  function keyDown(e: React.KeyboardEvent) {
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) choose(''); return }
    if (!picking.current) return
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) { setInvalid(true); cancel(); return }
    e.preventDefault(); e.stopPropagation()
    if (e.key === 'Escape') { setInvalid(false); cancel(); return }
    if (e.repeat) return
    if (e.key !== 'Fn' && e.getModifierState('Fn')) { setInvalid(true); return }
    const accel = acceleratorOf(e, mac())
    if (accel && !field.refuse?.(accel)) choose(accel)
    else if (accel || !['Control', 'Alt', 'Shift', 'Meta'].includes(e.key) && !(mac() && e.key === 'Fn')) setInvalid(true)
  }
  function keyUp(e: React.KeyboardEvent) {
    if (!picking.current) return
    const solo = !invalid && !!fn && soloShortcutFrom(e, mac())
    if (fn && mac() && e.key === 'Fn' && !invalid && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) choose('Fn')
    else if (solo) choose(solo)
    else if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) setInvalid(true)
  }
  function menuKey(e: React.KeyboardEvent) {
    if (e.key === 'Tab') { setOpen(false); shortcutButton.current?.focus(); return }
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault(); e.stopPropagation()
    if (e.key === 'Escape') { setOpen(false); shortcutButton.current?.focus(); return }
    const items = Array.from(shortcutMenu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  const keys = shortcutLabel(field.shortcut, mac())
  const { presets, disabled } = field
  const menu = presets.length > 0
  const shortcuts = field.shortcut && !presets.includes(field.shortcut) ? [...presets, field.shortcut] : presets
  const menuRow = 'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm hover:bg-[var(--line)] focus-visible:bg-[var(--line)] focus-visible:outline-none'
  return <div className="settings-row" onFocus={() => setShortcutFocused(true)}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setShortcutFocused(false) }}>
    <div className="settings-row-copy">
      <p className="settings-label" data-settings-keywords={field.keywords}>{field.label}</p>
      <p className="settings-description" data-testid={`${id}-shortcut-hint`}>
        {field.taken && !recording ? field.taken : field.hint}
      </p>
      <div id={`${id}-key-feedback`} aria-live="polite">
        {invalid && <p className="settings-description">{t('That key can’t be used. Try another shortcut.')}</p>}
        {/* Keep the hint's space on blur so the next control stays under the pointer through mouseup. */}
        {mac() && fn && <div className={showFn ? undefined : 'invisible'} inert={!showFn}>
          {(fn.status === 'permission' || !fn.canPaste) && <button className="text-action" onMouseDown={e => e.preventDefault()} onClick={() => { cancel(); void window.yogurt.permissions.open('accessibility').then(fn.refresh) }}>{t('Allow Accessibility to use Fn.')}</button>}
          {fn.status === 'unavailable' && <p className="settings-description">{t('Fn is unavailable.')}</p>}
          {fnAction !== undefined && fnAction !== false && <p className="settings-description">{fnAction && t('macOS also uses Fn.')} {t('In System Settings → Keyboard, set “Press 🌐 key to” to “Do Nothing”.')}</p>}
        </div>}
      </div>
    </div>
    <div ref={shortcutMenu} className="relative flex-none">
      <div className="dictation-shortcut" data-recording={recording} data-taken={!!field.taken && !recording} data-disabled={disabled}>
        <button ref={shortcutButton} type="button" disabled={disabled} data-testid={`${id}-shortcut`} aria-pressed={recording ? true : undefined} aria-describedby={`${id}-key-feedback`}
          aria-haspopup={recording || !menu ? undefined : 'menu'} aria-expanded={recording || !menu ? undefined : !!open}
          aria-label={recording ? t('Press new shortcut') : keys ? t('Change shortcut {keys}', { keys }) : field.label}
          className="flex items-center gap-2" onKeyUp={keyUp} onKeyDownCapture={e => {
            if (menu && !picking.current && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen('keyboard') }
            keyDown(e)
          }} onBlur={cancel} onClick={e => {
            e.currentTarget.focus(); setInvalid(false)
            if (recording) cancel()
            else if (!menu) learn()
            else setOpen(o => o ? false : e.detail > 0 ? 'pointer' : 'keyboard')
          }}>
          {recording ? t('Press new shortcut') : keys ? <kbd dir="ltr">{keys}</kbd> : t('No shortcut set.')}
          {!recording && menu && <ChevronDown size={13} aria-hidden="true" />}
        </button>
        {(!!keys || recording) && <button type="button" disabled={disabled} className="dictation-shortcut-clear" aria-label={t('Clear shortcut')}
          onMouseDown={e => e.preventDefault()} onClick={() => choose('')}><X size={13} aria-hidden="true" /></button>}
      </div>
      {presence.value && !disabled && menu && <div role="menu" aria-label={t('Shortcut')} data-testid={`${id}-shortcut-menu`} {...presence.props} data-anchor="end" onKeyDown={menuKey}
        className="menu-entry absolute z-30 w-64 rounded-xl border border-line bg-float p-1.5 text-ink shadow-[var(--shadow)] top-full end-0 mt-1">
        {shortcuts.map(shortcut => <button type="button" role="menuitemradio" aria-checked={field.shortcut === shortcut} key={shortcut} className={menuRow} onClick={() => choose(shortcut)}>
          <span dir="ltr">{shortcutLabel(shortcut, mac())}</span>
          <Check size={15} aria-hidden="true" className={`ms-auto shrink-0 ${field.shortcut === shortcut ? '' : 'invisible'}`} />
        </button>)}
        <div aria-hidden="true" className="mx-2 my-1 h-px bg-[var(--line)]" />
        <button type="button" role="menuitem" className={menuRow} onClick={learn}>{t('Define your own…')}</button>
      </div>}
    </div>
  </div>
}

/** Settings → Dictation: the switch, the shortcut, Mac's permission to paste, and the dictations so far */
export function DictationSettings() {
  const [s, setS] = useState<Settings>()
  const [items, setItems] = useState<Dictation[]>([])
  const [copyError, setCopyError] = useState<string>()
  const [copied, setCopied] = useState<string>()
  const refresh = useCallback(() => { void window.yogurt.dictation.history().then(setItems) }, [])
  useEffect(() => {
    void window.yogurt.dictation.settings().then(setS)
    refresh()
    // Accessibility is switched on in System Settings: the row updates when the person comes back
    const back = () => { void window.yogurt.dictation.settings().then(setS) }
    window.addEventListener('focus', back)
    const off = window.yogurt.dictation.onHistory(refresh)
    const offSettings = window.yogurt.dictation.onSettings(back)
    return () => { window.removeEventListener('focus', back); off(); offSettings() }
  }, [refresh])
  const shortcutRow = useShortcutField({ id: 'dictation', label: t('Shortcut'), hint: t('Hold to talk, or tap to start and stop.'),
    taken: s?.taken ? t('Another app uses this shortcut. Pick a different one.') : undefined,
    shortcut: s?.shortcut ?? '', disabled: !s?.on, presets: DICTATION_SHORTCUTS[window.yogurt.platform] ?? [],
    set: shortcut => { void window.yogurt.dictation.set({ shortcut }).then(setS) },
    pick: start => window.yogurt.dictation.pick(start),
    fn: s && { status: s.fnStatus, canPaste: s.canPaste, refresh: () => { void window.yogurt.dictation.settings().then(setS) } } })

  if (!s) return null
  if (!s.available) return <div className="settings-group"><div className="settings-row"><p className="settings-description" data-testid="dictation-unavailable">{t('Dictation is not available on Linux.')}</p></div></div>

  const copy = (d: Dictation) => { void window.yogurt.dictation.copy(d.id).then((ok) => { setCopyError(ok ? undefined : d.id); if (!ok) return; setCopied(d.id); setTimeout(() => setCopied((c) => (c === d.id ? undefined : c)), 1500) }) }
  return <>
    <div className="settings-group" data-testid="dictation-settings">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Type with your voice')}</p>
          <p className="settings-description">{t('Works wherever you can type, with the shortcut below. Speech is processed on this computer.')} {!s.shortcut && t('No shortcut set.')}</p>
        </div>
        <SettingsToggle data-testid="dictation-toggle" role="switch" aria-checked={s.on} aria-label={t('Type with your voice')} className="settings-toggle"
          onClick={() => window.yogurt.dictation.set({ on: !s.on }).then(setS)}>
          <span className="settings-toggle-knob" />
        </SettingsToggle>
      </div>
      {shortcutRow}
      <div className="settings-row">
        <div className="settings-row-copy"><p className="settings-label" id="dictation-sounds-label">{t('Play sounds')}</p></div>
        <SettingsToggle data-testid="dictation-sounds" disabled={!s.on} role="switch" aria-checked={s.playSounds} aria-labelledby="dictation-sounds-label" className="settings-toggle"
          onClick={() => window.yogurt.dictation.set({ playSounds: !s.playSounds }).then(setS)}>
          <span className="settings-toggle-knob" />
        </SettingsToggle>
      </div>
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label" id="dictation-paste-label">{t('Paste automatically')}</p>
          <p className="settings-description" id="dictation-paste-description">{mac() && !s.canPaste
            ? t('Allow Accessibility to paste into other apps.') : t("Put your words in the field you're typing in.")}</p>
          {mac() && !s.canPaste && <button className="text-action" disabled={!s.on} data-testid="dictation-allow-paste" onClick={() =>
            window.yogurt.dictation.pasteExplanation(true).then(() => window.yogurt.dictation.allowPaste())
              .then(() => window.yogurt.dictation.settings()).then(setS)
          }>{t('Allow pasting')}</button>}
        </div>
        <SettingsToggle data-testid="dictation-auto-paste" disabled={!s.on} role="switch" aria-checked={s.pasteAutomatically}
          aria-labelledby="dictation-paste-label" aria-describedby="dictation-paste-description" className="settings-toggle"
          onClick={() => window.yogurt.dictation.set({ pasteAutomatically: !s.pasteAutomatically }).then(setS)}>
          <span className="settings-toggle-knob" />
        </SettingsToggle>
      </div>
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label" id="dictation-restore-label">{t('Restore clipboard')}</p>
          <p className="settings-description" id="dictation-restore-description">{t('After pasting, put back what was on the clipboard.')}</p>
        </div>
        <SettingsToggle data-testid="dictation-restore-clipboard" disabled={!s.on || !s.pasteAutomatically || !s.canPaste} role="switch" aria-checked={s.restoreClipboard}
          aria-labelledby="dictation-restore-label" aria-describedby="dictation-restore-description" className="settings-toggle"
          onClick={() => window.yogurt.dictation.set({ restoreClipboard: !s.restoreClipboard }).then(setS)}>
          <span className="settings-toggle-knob" />
        </SettingsToggle>
      </div>
      <Jargon icon={false} description={t('The same list is used for meeting transcripts.')} />
    </div>

    <div className="dictation-history-head">
      <h2 id="dictation-history-heading" className="settings-section-heading">{t('Recent dictations')}</h2>
      {items.length > 0 && <button className="ghost-btn dictation-clear" data-testid="dictation-clear" onClick={() => { void window.yogurt.dictation.clear().then(setItems) }}>{t('Clear all')}</button>}
    </div>
    <ul className="settings-group dictation-history" aria-labelledby="dictation-history-heading" data-testid="dictation-history">
      {items.length === 0
        ? <li className="settings-row"><p className="settings-description">{t('What you dictate shows up here, so you can copy it again.')}</p></li>
        : items.map((d) => <li className="settings-row settings-row-inline" key={d.id} data-testid="dictation-item">
          <div className="settings-row-copy">
            <p className="dictation-text">{d.text}</p>
            {copyError === d.id && <p role="alert" className="settings-description">{t('Couldn’t copy. Try again.')}</p>}
          </div>
          <div className="dictation-actions">
            <time className="dictation-time" dateTime={new Date(d.at).toISOString()}>{when(d.at)}</time>
            <button className="ghost-btn" aria-label={t('Copy')} title={t('Copy')} onClick={() => copy(d)}>{copied === d.id ? <Check size={14} /> : <Copy size={14} />}</button>
            <button className="ghost-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => { void window.yogurt.dictation.remove(d.id).then(setItems) }}><Trash2 size={14} /></button>
          </div>
        </li>)}
    </ul>
  </>
}
