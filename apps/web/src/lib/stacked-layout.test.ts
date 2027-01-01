import { describe, expect, it } from 'vitest'
import { absentLayoutIndexes, parseDisplaySlotsFromInfoJson, pickInfoLayout } from '@keymap-editor/keymap-core'
import { DEMO_CATALOG, loadDemo } from './demo/catalog'
import { getKeyBoundingBox } from './key-units'
import { stackedKeyHeight, stackLayout } from './stacked-layout'

describe('narrow keyboard layout', () => {
  it('keeps staggered matrix rows together and the entire left hand above the right', () => {
    const layout = [
      { x: 0, y: 1, row: 0 }, { x: 1, y: 0, row: 0 }, { x: 7, y: 1, row: 0 },
      { x: 1, y: 2, row: 1 }, { x: 6, y: 2, row: 1 }, { x: 7, y: 2, row: 1 }
    ]
    const { keys } = stackLayout(layout, null, new Set(), 396, 130)
    expect(keys[0].y).toBe(keys[1].y)
    expect(keys[0].h).toBe(2)
    expect(keys[3].y).toBeGreaterThan(keys[0].y)
    expect(keys[3].y).toBeLessThan(keys[2].y)
    expect(keys[4].y).toBe(keys[5].y)
  })

  it('reserves space for wrapped firmware rows and every language with L0 alone', () => {
    expect(stackedKeyHeight(0, 0)).toEqual(stackedKeyHeight(1, 0))
    expect(stackedKeyHeight(3, 0)).toBeGreaterThanOrEqual(3 * 28 + 2)
    expect(stackedKeyHeight(1, 5)).toBeGreaterThanOrEqual(5 * 16 + 6)
  })

  it.each(DEMO_CATALOG)('fits $name without moving firmware positions', async ({ id }) => {
    const { layout, info } = await loadDemo(id)
    const displays = info ? parseDisplaySlotsFromInfoJson(info, pickInfoLayout(info).layoutName) : null
    const hidden = new Set([...absentLayoutIndexes(layout), ...(displays?.flatMap(s => s.replaces_positions ?? []) ?? [])])
    const original = structuredClone({ layout, displays })
    for (const width of [304, 396, 684]) {
      const height = stackedKeyHeight(3, 0)
      const { keys, displays: screens } = stackLayout(layout, displays, hidden, width, height)
      expect(keys.map(key => key.label)).toEqual(layout.map(key => key.label))
      expect(screens?.length).toEqual(displays?.length)
      const boxes = [...keys.filter((_, i) => !hidden.has(i)), ...(screens ?? [])].map(key =>
        getKeyBoundingBox(key, { u: key.w!, h: key.h! }))
      expect(Math.min(...boxes.map(box => box.min.x))).toBeCloseTo(0)
      expect(Math.max(...boxes.map(box => box.max.x))).toBeCloseTo(width)
      for (const [i, box] of boxes.entries()) {
        expect(box.max.y - box.min.y).toBeGreaterThanOrEqual(height - 0.01)
        expect(box.max.x - box.min.x).toBeGreaterThanOrEqual(24)
        expect(boxes.slice(i + 1).some(other =>
          box.min.x < other.max.x && box.max.x > other.min.x &&
          box.min.y < other.max.y && box.max.y > other.min.y)).toBe(false)
      }
    }
    expect({ layout, displays }).toEqual(original)
  })
})
