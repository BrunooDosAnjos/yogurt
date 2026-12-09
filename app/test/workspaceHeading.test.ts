import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Workspace } from '../src/renderer/src/components/Workspace'

afterEach(() => vi.unstubAllGlobals())

const folders = [{ id: 's1', name: 'Acme & co', createdAt: 1, count: 2, icon: 'folder' as const, color: 'default' as const }]
function heading(route: string, meeting?: { id: string; title: string }) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), innerWidth: 1200, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('document', { getElementById: () => null })
  const html = renderToStaticMarkup(createElement(Workspace, { route, meeting, folders, go() {}, search() {}, shortcuts() {}, dismissDialogs() {}, collapsed: false, sidebarMotion: false, toggleSidebar() {}, children: null }))
  return html.match(/<header\b[\s\S]*?<\/header>/)?.[0] ?? ''
}

it('uses plain page titles and always reserves both history controls', () => {
  for (const route of ['', '/meetings']) expect(heading(route)).toContain('>Meetings</span>')
  for (const [route, label] of [
    ['/chat', 'Ask'], ['/folder/s1', 'Acme &amp; co'], ['/folder/gone', 'Folder'],
    ['/trash', 'Trash'], ['/settings', 'Settings'],
  ]) {
    expect(heading(route)).toContain(`>${label}</span>`)
    expect(heading(route)).toContain('data-testid="nav-back"')
    expect(heading(route)).toContain('data-testid="nav-forward"')
    expect((heading(route).match(/<svg/g) ?? []).length).toBe(2)
    expect(heading(route)).not.toContain('data-icon="House"')
  }
})

it('a saved chat is still under Ask', () => {
  expect(heading('/chat/abc-1')).toContain('>Ask</span>')
  expect(heading('/chat/abc-1')).not.toContain('data-icon="AskBubble"')
})

it('keeps the flexible breadcrumb draggable and only its buttons non-draggable', () => {
  for (const route of ['', '/note/a', '/settings']) {
    const html = heading(route)
    expect(html).toContain('class="workspace-breadcrumb drag"')
    const breadcrumb = html.match(/<div class="workspace-breadcrumb[^\"]*">([\s\S]*?)<\/div>/)![1]
    const controls = [...breadcrumb.matchAll(/<button\b[^>]*>/g)]
    expect(controls).toHaveLength(2)
    for (const [button] of controls) expect(button).toMatch(/class="[^"]*\bno-drag\b/)
    expect(breadcrumb.match(/no-drag/g)).toHaveLength(controls.length)
  }
})

it('leaves the meeting title on the page while retaining both history controls', () => {
  for (const route of ['/note/a', '/note/b']) {
    const html = heading(route, { id: 'a', title: 'Launch & review' })
    expect(html).not.toContain('workspace-heading')
    expect(html).not.toContain('Launch')
    expect(html).not.toContain('>Meeting</span>')
    expect(html).toContain('data-testid="nav-back"')
    expect(html).toContain('data-testid="nav-forward"')
  }
})
