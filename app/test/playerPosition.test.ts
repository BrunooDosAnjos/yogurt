import { expect, it } from 'vitest'
import { playerPosition } from '../src/renderer/src/playerPosition'

const pane = { left: 208, right: 1040, bottom: 720 }
const ask = { left: 879, right: 1016, top: 662, bottom: 702 }
const player = { width: 412, height: 42 }

it('centres the player beside Ask, including when the calendar separates them', () => {
  expect(playerPosition(pane, player, ask, false)).toEqual({ start: 210, bottom: 17, drop: 75 })
  expect(playerPosition({ ...pane, right: 770 }, player, ask, false).start).toBe(75)
})

it('moves toward the start just enough to leave 12px beside Ask and mirrors in RTL', () => {
  const narrow = { left: 0, right: 720, bottom: 720 }
  const ltr = playerPosition(narrow, player, { ...ask, left: 559, right: 696 }, false)
  const rtl = playerPosition(narrow, player, { ...ask, left: 24, right: 161 }, true)
  expect(ltr).toEqual({ start: 135, bottom: 17, drop: 75 })
  expect(rtl).toEqual(ltr)
  expect(559 - ltr.start - player.width).toBe(12)
})

it('stacks at the previous height when even the start inset cannot fit both controls', () => {
  const narrow = { left: 0, right: 600, bottom: 720 }
  expect(playerPosition(narrow, player, { ...ask, left: 439, right: 576 }, false))
    .toEqual({ start: 94, bottom: 64, drop: 122 })
  expect(playerPosition(narrow, player, { ...ask, left: 24, right: 161 }, true))
    .toEqual({ start: 94, bottom: 64, drop: 122 })
})

it('takes the entire pill and its shadow below the pane for both rows and taller playback errors', () => {
  for (const width of [600, 720, 1040]) for (const height of [42, 86]) {
    const bounds = { left: 0, right: width, bottom: 720 }
    const position = playerPosition(bounds, { width: 412, height }, { ...ask, left: width - 161, right: width - 24 }, false)
    const hiddenTop = bounds.bottom - position.bottom - height + position.drop
    expect(hiddenTop).toBe(bounds.bottom + 16)
  }
})
