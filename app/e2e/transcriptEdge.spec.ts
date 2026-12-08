import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

for (const colorScheme of ['light', 'dark'] as const) test(`transcript fades directly below the tabs without moving text (${colorScheme})`, async ({}, testInfo) => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-transcript-edge-')),
  } })
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.getByTestId('home')).toBeVisible()
    const id = await app.evaluate(() => (globalThis as any).__fake__.bigMeeting(100))
    await page.evaluate(id => window.yogurt.nav.go(`/note/${id}`), id)
    await page.getByTestId('note-transcript-toggle').click()
    const list = page.getByTestId('transcript'), scroll = page.getByTestId('note-page-scroll')
    await expect(page.getByTestId('transcript-line')).toHaveCount(100)
    const tabs = (await page.locator('.note-primary-tabs').boundingBox())!
    expect(Math.abs((await list.boundingBox())!.y - tabs.y - tabs.height)).toBeLessThan(2)
    const title = await page.getByTestId('note-title').boundingBox()
    const distance = await scroll.evaluate(el => {
      const header = el.querySelector('.note-header')!.getBoundingClientRect()
      const tabs = el.querySelector('.note-primary-tabs')!.getBoundingClientRect()
      const gap = parseFloat(getComputedStyle(el).getPropertyValue('--note-property-gap'))
      return Math.ceil(tabs.top - header.bottom - gap) + 20
    })
    await scroll.evaluate((el, distance) => { el.scrollTop = distance }, distance)
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(distance)
    expect(await page.getByTestId('note-title').boundingBox()).toEqual(title)
    const pinned = (await page.locator('.note-primary-tabs').boundingBox())!
    expect(pinned.y).toBeLessThan(tabs.y)
    const header = (await page.locator('.note-header').boundingBox())!
    const propertyGap = await scroll.evaluate(el => parseFloat(getComputedStyle(el).getPropertyValue('--note-property-gap')))
    expect(pinned.y).toBeCloseTo(header.y + header.height + propertyGap, 0)
    expect(await page.locator('.note-primary-tabs').evaluate(el => {
      const fade = getComputedStyle(el, '::after')
      return { height: fade.height, ground: fade.backgroundImage, events: fade.pointerEvents }
    })).toEqual({ height: '20px', ground: expect.stringContaining('linear-gradient'), events: 'none' })
    await expect(page.getByTestId('workspace-heading')).toHaveCount(0)
    expect(await page.getByTestId('transcript-turn').first().evaluate(el => ({ scale: getComputedStyle(el).scale, filter: getComputedStyle(el).filter }))).toEqual({ scale: 'none', filter: 'none' })
    await page.screenshot({ path: testInfo.outputPath(`transcript-edge-${colorScheme}.png`) })
    await scroll.evaluate(el => { el.scrollTop = 0 })
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0)
    expect(await page.locator('.note-primary-tabs').boundingBox()).toEqual(tabs)
    await expect(page.getByTestId('note-metadata')).toBeVisible()
    await expect(page.getByTestId('transcript-line').first()).toBeVisible()
  } finally { await app.close() }
})
