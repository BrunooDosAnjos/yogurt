import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')

it('reserves the search button height in the Meetings header when the sidebar is pinned', () => {
  expect(css).toMatch(/\.native-home \.library-page-heading \{[^}]*height:var\(--button-height\);/)
  expect(css).toContain('.workspace:not(.sidebar-collapsed) .home-search { display:none; }')
})

it('keeps Agenda at the right in narrow windows and gives its track back when hidden', () => {
  expect(css).toContain('grid-template-columns:minmax(0,1fr) var(--agenda-track)')
  expect(css).toMatch(/\.workspace-content:has\(>\.native-home\) \{[^}]*--agenda-track:0px/)
  expect(css).toContain('.workspace-content:has(>.native-home[data-agenda-open=true]) { --agenda-track:var(--agenda-size); }')
  const narrow = css.slice(css.indexOf('@container agenda-workspace (width < 830px)'), css.indexOf('.workspace-toolbar-actions {'))
  expect(narrow).toMatch(/\.home-agenda-panel \{[^}]*position:absolute;[^}]*inset-inline-end:0;[^}]*width:var\(--agenda-size\)/)
  expect(css).toContain('.native-home>.native-library,.home-note { grid-area:2 / 1;min-height:0;min-width:0; }')
  expect(narrow).not.toMatch(/(?:\.native-library|\.home-note)[^{]*\{[^}]*grid-column:1 \/ -1/)
  expect(narrow).not.toContain('width:calc(100% - var(--agenda-size))')
  expect(css).toMatch(/\.agenda-scroll \{[^}]*overflow-y:auto/)
})

it('leaves room for AI status and meeting actions beside the recorder without covering them with Agenda', () => {
  const narrow = css.slice(css.indexOf('@container agenda-workspace (width < 830px)'), css.indexOf('/* At high zoom,'))
  expect(narrow).toMatch(/\.workspace-toolbar:has\(\.notes-download-status,\.note-header-actions\) \{ grid-column:1 \/ -1;padding-inline-end:56px; \}/)
  expect(narrow).toMatch(/\.workspace-toolbar:has\(\.notes-download-status,\.note-header-actions\)~\.native-home>\.home-agenda-panel \{ inset-block-start:52px; \}/)
  expect(css).not.toMatch(/#workspace-note-actions \{[^}]*display:none/)
})

it('reserves native window controls inside the grid toolbar instead of shifting its recorder out of the window', () => {
  const toolbar = css.match(/^\.workspace-toolbar \{([^}]+)\}/m)![1]
  expect(toolbar).toContain('position:absolute')
  expect(toolbar).toContain('inset-inline:0')
  const gridToolbar = css.match(/\.workspace-content:has\(>\.native-home\)>\.workspace-toolbar \{([^}]+)\}/)![1]
  expect(gridToolbar).toContain('grid-area:1 / 1 / 2 / 2')
  expect(gridToolbar).not.toMatch(/position:(?:relative|static)/)
  expect(css).toContain(':root[data-chrome=overlay] .workspace-toolbar { right:var(--controls-end); }')
  expect(css).toContain(':root[data-chrome=overlay] .workspace:dir(rtl) .workspace-toolbar { right:max(0px,calc(var(--controls-end) - (100vw - 100cqw))); }')
})

it('keeps the Agenda toggle out of the native left controls in RTL and removes its empty hit area on other pages', () => {
  const toggle = css.match(/#workspace-agenda-actions \{([^}]+)\}/)![1]
  expect(toggle).toContain('right:17px')
  expect(toggle).not.toContain('inset-inline-end')
  expect(css).toContain('#workspace-agenda-actions:empty { display:none; }')
  expect(css).toContain('.workspace:dir(rtl).sidebar-collapsed .workspace-toolbar:has(+ #workspace-agenda-actions:not(:empty)) { padding-right:56px; }')
  expect(css).toContain(':root[data-chrome=overlay] #workspace-agenda-actions { right:calc(17px + var(--controls-end)); }')
  expect(css).toContain(':root[data-chrome=overlay] .workspace:dir(rtl) #workspace-agenda-actions { right:calc(17px + max(0px,calc(var(--controls-end) - (100vw - 100cqw)))); }')
})

it('keeps the event list scrolling at the native minimum height and scrolls the whole Agenda at high zoom', () => {
  const rule = css.match(/@media \(max-height:(\d+)px\) \{\s*\.home-agenda-panel>\.native-agenda \{ overflow-y:auto; \}/)!
  const maxHeight = Number(rule[1])
  expect(520).toBeGreaterThan(maxHeight)
  expect(760 / 2).toBeLessThanOrEqual(maxHeight)
  const short = css.slice(rule.index)
  expect(short).toContain('.home-agenda-panel>.native-agenda { overflow-y:auto; }')
  expect(short).toContain('.home-agenda-panel .agenda-scroll { flex:none;min-height:0;overflow:visible; }')
})
it('keeps Agenda below the full recorder row when zoom makes the viewport narrower than the window minimum', () => {
  const zoom = css.slice(css.indexOf('/* At high zoom,'), css.indexOf('.workspace-toolbar-actions {'))
  expect(zoom).toContain('@media (max-width:600px)')
  expect(zoom).toContain('.workspace-content:has(>.native-home[data-agenda-open=true])>.workspace-toolbar { grid-column:1 / -1;padding-inline-end:56px; }')
  expect(zoom).toContain('.home-agenda-panel { inset-block-start:52px; }')
})

it('fills a normal pane with both sidebars open and caps the rows when the pane grows', () => {
  const maxWidth = Number(css.match(/--meeting-list-max-width:(\d+)px/)?.[1])
  // the width it starts at, before anyone drags its edge
  const sidebar = Number(css.match(/\.workspace-sidebar,\.workspace-sidebar-gap \{ width:var\(--sidebar-width,(\d+)px\)/)?.[1])
  const collapsed = Number(css.match(/\.sidebar-collapsed \.workspace-sidebar-gap \{ width:(\d+)px/)?.[1])
  const agenda = Number(css.match(/--agenda-size:(\d+)px/)?.[1])
  expect([sidebar, collapsed, agenda, maxWidth]).toEqual([208, 0, 270, 1080])
  expect(1440 - sidebar - agenda).toBeLessThan(maxWidth)
  expect(1440 - collapsed).toBeGreaterThan(maxWidth)
  // The row's hover background extends 8px past the heading at each edge.
  expect(css).toMatch(/\.native-meeting-row \{[^}]*margin-inline:-8px/)
  expect(css).toMatch(/:is\(\.native-home,\.native-folder\)>\.native-library>\* \{[^}]*inline-size:min\(100%,calc\(var\(--meeting-list-max-width\) - 16px\)\);margin-inline:auto;/)
})
