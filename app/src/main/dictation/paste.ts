import { execFile } from 'node:child_process'
import { helperPath } from '../calendar'
import { isFake } from '../paths'

export type PasteResult = 'pasted' | 'no-permission' | 'failed'

/**
 * Presses paste (⌘V on a Mac, Ctrl+V on Windows) in whatever app is in front, through yogurt-mac / yogurt-system paste.
 * The text is already on the clipboard. Exit 2 is the Mac helper saying Accessibility is off, so nothing was pressed.
 * Linux has no way in yet, so it is failed without running anything.
 */
export function pressPaste(platform: string = process.platform): Promise<PasteResult> {
  if (isFake()) return Promise.resolve('pasted')
  if (platform !== 'darwin' && platform !== 'win32') return Promise.resolve('failed')
  return new Promise((resolve) => {
    execFile(helperPath(), ['paste'], { timeout: 2000, windowsHide: true }, (err) => {
      if (!err) return resolve('pasted')
      resolve((err as { code?: unknown }).code === 2 ? 'no-permission' : 'failed')
    })
  })
}
