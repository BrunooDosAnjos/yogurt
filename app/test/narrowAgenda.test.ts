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
  expect(narrow).toContain('.native-home>.native-library,.home-note { grid-column:1 / -1; }')
  expect(css).toMatch(/\.agenda-scroll \{[^}]*overflow-y:auto/)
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
