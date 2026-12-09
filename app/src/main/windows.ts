import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'

let hidden = false

/**
 * Every Yogurt window is made here (a unit test fails on `new BrowserWindow` anywhere else), so Settings' "Hide Yogurt when sharing your
 * screen" covers each one, windows added later included.
 */
export function newWindow(options: BrowserWindowConstructorOptions): BrowserWindow {
  const w = new BrowserWindow(options)
  if (hidden) w.setContentProtection(true)
  return w
}

/**
 * Screen sharing, screenshots and screen recordings leave Yogurt's windows out (Mac and Windows; Linux has no way to). Open windows
 * follow at once. A Mac's native menus and dialogs, and system notifications, still show.
 */
export function hideWhenSharing(on: boolean): void {
  hidden = on && process.platform !== 'linux'
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.setContentProtection(hidden)
}

export const hiddenWhenSharing = (): boolean => hidden
