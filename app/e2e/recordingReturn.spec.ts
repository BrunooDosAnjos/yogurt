import { meterHeights } from './meterGeometry'
import { _electron as electron, expect, test, type Locator } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// More replaces the status on hover; reveal it before the click's hit-target check.
async function openRowMenu(row: Locator) {
  await row.hover()
  const more = row.getByTestId('past-note-more')
  await expect(more).toHaveCSS('opacity', '1')
  await expect(more).toHaveCSS('pointer-events', 'auto')
  await more.click()
}

test('one recorder stays anchored to its page through navigation, pause, rename and finish', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_BACKGROUND: '1', YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-recording-return-')),
  } })
  try {
    const page = await app.firstWindow()
    const link = page.getByTestId('recording-return'), recorder = page.getByTestId('rec-bar')
    await expect(page.getByTestId('home')).toBeVisible()
    await expect(link).toHaveCount(0)
    await app.evaluate(() => (globalThis as unknown as { __fake__: { manyMeetings(o: { n: number; clean: boolean }): void } }).__fake__.manyMeetings({ n: 1, clean: true }))
    await page.reload()
    const other = (await page.evaluate(() => window.yogurt.meetings.cards({ limit: 10 })))[0].id
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await page.getByTestId('note-title').getByRole('button').click()
    await page.getByTestId('note-title-input').fill('Launch planning and customer feedback')
    await page.getByTestId('note-title-input').press('Enter')
    await expect(page.getByTestId('note-title')).toHaveText('Launch planning and customer feedback')
    await expect(link).toHaveAttribute('aria-current', 'page')
    const fixed = (await recorder.boundingBox())!

    const go = async (route: string) => {
      await page.evaluate((route) => window.yogurt.nav.go(route), route)
      await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toBe(route)
    }
    for (const route of ['/chat', '/trash', '/settings', '', `/note/${other}`]) {
      await go(route)
      await expect(link).toBeVisible()
      await expect(link.locator('time')).toHaveText(/\d+:\d{2}/)
      await expect(link).toHaveAccessibleName(/^Recording, \d+:\d{2}$/)
      await expect(link).toHaveAttribute('title', 'Open Launch planning and customer feedback')
      expect(await recorder.boundingBox()).toMatchObject({ y: fixed.y, width: fixed.width, height: fixed.height })
      await expect.poll(() => recorder.evaluate(el => {
        const toolbar = el.closest('.workspace-toolbar')!, box = toolbar.getBoundingClientRect()
        return Math.abs(box.right - parseFloat(getComputedStyle(toolbar).paddingRight) - el.getBoundingClientRect().right)
      })).toBeLessThan(1)
      await expect(page.locator('.workspace-toolbar').getByTestId('recording-return')).toBeVisible()
      expect((await link.boundingBox())!.height).toBeLessThanOrEqual(32)
      expect((await link.boundingBox())!.y).toBeLessThan(40)
      await expect(link.getByTestId('note-wave')).toBeVisible()
      if (route === '/chat') await expect.poll(async () => Number(await link.getByTestId('note-wave').getAttribute('data-level'))).toBeGreaterThan(0.05)
      expect(await recorder.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'))).toBe('no-drag')
      if (route === '') await expect(page.getByTestId('new-note')).toHaveCount(0)
      if (route.startsWith('/note/')) {
        await page.getByTestId('chat-open').click()
        const chat = (await page.getByTestId('chat-panel').boundingBox())!, button = (await link.boundingBox())!
        expect(button.y + button.height).toBeLessThan(chat.y)
        const menu = (await page.getByTestId('note-topbar').boundingBox())!
        expect(menu.x + menu.width).toBeLessThanOrEqual((await recorder.boundingBox())!.x)
        await page.getByTestId('chat-close').click()
      }
      await link.click()
      await expect(page.getByTestId('note-title')).toHaveText('Launch planning and customer feedback')
      await expect(link).toHaveAttribute('aria-current', 'page')
      expect(await recorder.boundingBox()).toEqual(fixed)
      await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toBe(`/note/${id}`)
    }

    await go('/chat')
    const pillStyle = () => recorder.evaluate(el => {
      const css = getComputedStyle(el), rect = el.getBoundingClientRect()
      return { fill: css.backgroundColor, ink: css.color, radius: css.borderRadius, font: css.font, width: rect.width, height: rect.height }
    })
    const styles = new Map<string, Awaited<ReturnType<typeof pillStyle>>>()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      styles.set(colorScheme, await pillStyle())
    }
    await link.click()
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-pause')).toHaveAccessibleName('Resume recording')
    await go('/chat')
    await expect(recorder).toHaveAttribute('data-paused', 'true')
    await expect(link).toHaveAccessibleName(/^Paused, \d+:\d{2}$/)
    const bars = link.locator('.recording-return-icon')
    await expect(bars).toHaveCSS('opacity', '0')
    await expect(bars).toHaveCSS('inline-size', '0px')
    await expect(link.getByTestId('note-wave')).toHaveAttribute('data-live', '0')
    const frozen = await link.locator('time').textContent()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      const recording = styles.get(colorScheme)!
      await expect.poll(pillStyle).toEqual({ ...recording, width: recording.width - 24 })
    }
    await page.waitForTimeout(1100)
    await expect(link.locator('time')).toHaveText(frozen!)
    await page.reload()
    await expect(recorder).toHaveAttribute('data-paused', 'true')
    await expect(bars).toHaveCSS('opacity', '0')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#'))!.setSize(720, 600))
    await expect(page.getByTestId('workspace')).toHaveClass(/sidebar-collapsed/)
    for (const direction of ['ltr', 'rtl']) {
      await page.evaluate((direction) => { document.documentElement.dir = direction }, direction)
      const bounds = (await link.boundingBox())!, composer = (await page.locator('.ask-composer').boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(720)
      expect(bounds.y).toBeLessThan(40)
      expect(bounds.x >= composer.x + composer.width || bounds.x + bounds.width <= composer.x || bounds.y + bounds.height <= composer.y).toBe(true)
    }
    await page.evaluate(() => { document.documentElement.dir = 'ltr' })
    await link.click()
    await expect(page.getByTestId('note-pause')).toBeVisible()
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-pause')).toHaveAccessibleName('Pause recording')
    await go('/settings')
    await expect(recorder).toHaveAttribute('data-paused', 'false')
    await expect(bars).toHaveCSS('opacity', '1')
    await expect(bars).toHaveCSS('inline-size', '15px')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const still = await meterHeights(link.getByTestId('note-wave'))
    await page.waitForTimeout(200)
    expect(await meterHeights(link.getByTestId('note-wave'))).toEqual(still)
    expect(await link.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
    await page.evaluate((id) => window.yogurt.meetings.stop(id), id)
    await expect(link).toHaveCount(0)
    await expect(page.getByTestId('assistant-open')).toHaveCount(0)
  } finally { await app.close() }
})


test('recording rows keep keyboard controls and microphone choices; note controls stay in the toolbar', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_BACKGROUND: '1', YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-recording-menus-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    const confirmed = async (paused: boolean) => expect.poll(() => page.evaluate(async id => !!(await window.yogurt.meetings.get(id))?.paused, id)).toBe(paused)
    await page.evaluate(() => window.yogurt.nav.go(''))
    const row = page.locator(`[data-row-id="${id}"]`)
    const menu = page.getByTestId('meeting-row-menu')
    await row.getByTestId('past-note-more').focus()
    await page.keyboard.press('Enter')
    await expect(menu.getByRole('menuitem').nth(0)).toHaveText('Pause')
    await expect(menu.getByRole('menuitem').nth(1)).toHaveText('Stop')
    await expect(menu.getByRole('menuitem', { name: 'Pause', exact: true })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: 'Stop', exact: true })).toBeFocused()
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter')
    await confirmed(true)
    await openRowMenu(row)
    await expect(menu.getByRole('menuitem').nth(0)).toHaveText('Resume')
    const microphone = menu.getByTestId('recording-mic-choice')
    await expect(menu.getByRole('menuitem').last()).toHaveAccessibleName('Microphone')
    await page.keyboard.press('End')
    await expect(microphone).toBeFocused()
    await page.keyboard.press('ArrowRight')
    const micMenu = page.getByTestId('recording-mic-menu')
    const yeti = micMenu.getByRole('menuitemradio', { name: 'Yeti Stereo Microphone', exact: true })
    await yeti.press('Enter')
    await expect(yeti).toHaveAttribute('aria-checked', 'true')
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.audio.mics())).choice).toBe('fake-yeti')
    await confirmed(true)
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(micMenu).toHaveCount(0)
    await expect(microphone).toBeFocused()
    await menu.getByRole('menuitem', { name: 'Resume', exact: true }).click()
    await confirmed(false)
    await page.getByTestId('recording-return').click()
    const noteMenu = page.getByTestId('note-menu')
    for (const paused of [false, true]) {
      await expect(page.getByTestId('rec-bar')).toBeVisible()
      await expect(page.getByTestId('note-pause')).toHaveAccessibleName(paused ? 'Resume recording' : 'Pause recording')
      await expect(page.getByTestId('note-stop')).toBeVisible()
      await page.getByTestId('note-menu-button').focus(); await page.keyboard.press('Enter')
      await expect(noteMenu.getByTestId('note-rename')).toBeFocused()
      await expect(noteMenu.getByTestId('meeting-recording-pause')).toHaveCount(0)
      await expect(noteMenu.getByTestId('meeting-recording-stop')).toHaveCount(0)
      await expect(noteMenu.getByTestId('recording-mic-choice')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(noteMenu).toHaveCount(0)
      await expect(page.getByTestId('note-menu-button')).toBeFocused()
      if (!paused) { await page.getByTestId('note-pause').press('Enter'); await confirmed(true) }
    }
    await page.getByTestId('note-stop').click()
    await expect.poll(() => page.evaluate(async id => (await window.yogurt.meetings.get(id))?.state, id)).toMatch(/^(stopped|done)$/)
    await expect(page.getByTestId('note-resume')).toBeEnabled()
    await page.getByTestId('recording-choices').press('ArrowDown')
    await page.getByTestId('recording-mic-choice').click()
    await expect(micMenu.getByRole('menuitemradio', { name: 'Yeti Stereo Microphone', exact: true })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(micMenu).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByTestId('note-menu-button').click()
    await expect(noteMenu.getByTestId('meeting-recording-pause')).toHaveCount(0)
    await expect(noteMenu.getByTestId('meeting-recording-stop')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.yogurt.nav.go(''))
    await openRowMenu(row)
    await expect(menu.getByRole('menuitem').nth(0)).toHaveText('Select')
    await expect(menu.getByTestId('meeting-recording-pause')).toHaveCount(0)
    await expect(menu.getByTestId('meeting-recording-stop')).toHaveCount(0)
    await expect(menu.getByTestId('recording-mic-choice')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const nextId = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await page.evaluate(() => window.yogurt.nav.go(''))
    await openRowMenu(page.locator(`[data-row-id="${nextId}"]`))
    await menu.getByRole('menuitem', { name: 'Stop', exact: true }).click()
    await expect(page.getByTestId('recording-return')).toHaveCount(0)
    await expect.poll(() => page.evaluate(async id => (await window.yogurt.meetings.get(id))?.state, nextId)).toMatch(/^(stopped|done)$/)
  } finally { await app.close() }
})


for (const reducedMotion of ['no-preference', 'reduce'] as const) test(`meeting status responds immediately without moving its dot; symmetric fades (${reducedMotion})`, async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_BACKGROUND: '1', YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-status-feedback-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(() => (globalThis as unknown as { __fake__: { manyMeetings(o: { n: number; clean: boolean }): void } }).__fake__.manyMeetings({ n: 1, clean: true }))
    await page.reload(); await page.emulateMedia({ reducedMotion })
    const other = (await page.evaluate(() => window.yogurt.meetings.cards({ limit: 10 })))[0].id
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await page.evaluate(() => window.yogurt.nav.go(''))
    const row = page.locator(`[data-row-id="${id}"]`), otherTime = page.locator(`[data-row-id="${other}"] time`)
    const label = row.locator('.meeting-live-label>[aria-hidden=false]')
    await expect(label).toHaveText('Recording')
    const dot = await row.locator('.meeting-live>svg').boundingBox(), time = await otherTime.boundingBox()
    for (const paused of [true, false]) {
      await openRowMenu(row)
      // Record every rendered frame after the action, including the debounced card refresh.
      await page.evaluate(id => {
        const samples: string[] = []
        ;(window as unknown as { statusFrames: string[] }).statusFrames = samples
        document.addEventListener('click', () => {
          const end = performance.now() + 800
          const sample = () => {
            const text = document.querySelector(`[data-row-id="${id}"] .meeting-live-label>[aria-hidden=false]`)?.textContent
            if (text) samples.push(text)
            if (performance.now() < end) requestAnimationFrame(sample)
          }
          requestAnimationFrame(sample)
        }, { capture: true, once: true })
      }, id)
      await page.getByTestId('meeting-row-menu').getByRole('menuitem', { name: paused ? 'Pause' : 'Resume', exact: true }).click()
      await expect(label).toHaveText(paused ? 'Paused' : 'Recording')
      await page.waitForTimeout(850)
      const frames = await page.evaluate(() => (window as unknown as { statusFrames: string[] }).statusFrames)
      expect(frames.length).toBeGreaterThan(0)
      expect(new Set(frames)).toEqual(new Set([paused ? 'Paused' : 'Recording']))
      expect(await row.locator('.meeting-live>svg').boundingBox()).toEqual(dot)
      expect(await otherTime.boundingBox()).toEqual(time)
    }
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
    for (const hovered of [false, true, false]) {
      if (hovered) await row.hover()
      else await page.mouse.move(0, 0)
      const transitions = await row.evaluate(el => [...el.querySelectorAll('.row-swap-meta,.row-swap-actions')].map(node => {
        const css = getComputedStyle(node)
        return { property: css.transitionProperty, duration: css.transitionDuration, delay: css.transitionDelay, transform: css.transform }
      }))
      expect(transitions).toHaveLength(2)
      for (const transition of transitions) expect(transition).toEqual({ property: 'opacity', duration: '0.12s', delay: '0s', transform: 'none' })
      await expect(row.locator('.row-swap-meta')).toHaveCSS('opacity', hovered ? '0' : '1')
      await expect(row.locator('.row-swap-actions')).toHaveCSS('opacity', hovered ? '1' : '0')
    }
  } finally { await app.close() }
})
