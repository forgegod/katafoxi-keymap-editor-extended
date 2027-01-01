import type { DisplaySlot, LayoutKey } from '@keymap-editor/keymap-core'
import { getComputedParams } from './key-units'
import { schemeKeyCenters, type SchemePoint } from './matrix-scheme'

const unit = getComputedParams({ x: 1, y: 1 }, { u: 1, h: 1 })
const gap = unit.x - unit.u
const minPitch = 42 // Space for the legend, side padding and inter-key gap.

export function stackedKeyHeight(layerCount: number, languageCount: number) {
  // Allow two lines of firmware text per target, or a line per language
  // plus the difference markers inside the single L0 target.
  return Math.max(unit.h, 32 * Math.max(1, layerCount) + 3, 18 * languageCount + 12)
}

function handRows(points: SchemePoint[], useRows: boolean) {
  points.sort(useRows ? (a, b) => a.row - b.row : (a, b) => a.y - b.y)
  const rows: SchemePoint[][] = []
  for (const point of points) {
    const row = rows.at(-1)
    const first = row?.[0]
    // Imports with no row metadata (or a constant row) may still be staggered.
    if (!first || (useRows ? point.row !== first.row : point.y - first.y > unit.y * 0.6)) {
      rows.push([point])
    } else {
      row.push(point)
    }
  }
  return rows.map(row => row.sort((a, b) => a.x - b.x))
}

/** Project only visible cells. Keep indices and the physical layout for editing. */
export function stackLayout(
  layout: LayoutKey[], displays: DisplaySlot[] | null, hidden: ReadonlySet<number>,
  width: number, keyHeight: number
) {
  const keys = layout.slice()
  const screens = displays?.slice() ?? null
  const centers = schemeKeyCenters(layout)
  const points = centers.filter(point => !hidden.has(point.index))
  const useRows = layout.every(key => key.row != null) && new Set(centers.map(p => p.row)).size > 1
  for (const point of schemeKeyCenters(displays ?? [])) {
    const replaced = displays?.[point.index].replaces_positions?.[0]
    const anchor = replaced == null
      ? centers.slice().sort((a, b) => Math.abs(a.y - point.y) - Math.abs(b.y - point.y))[0]
      : centers[replaced]
    points.push({ ...point, index: layout.length + point.index, row: anchor?.row ?? 0 })
  }
  if (!points.length) return { keys, displays: screens }

  // Split once on the physical center, even for asymmetric rows and thumbs.
  const xs = points.map(p => p.x)
  const middle = (Math.min(...xs) + Math.max(...xs)) / 2
  const hands = [points.filter(p => p.x < middle), points.filter(p => p.x >= middle)]
  const capacity = Math.max(1, Math.floor(width / minPitch))
  const bands = hands.filter(hand => hand.length).map(hand =>
    handRows(hand, useRows).flatMap(row => {
      const perLine = Math.ceil(row.length / Math.ceil(row.length / capacity))
      const lines = []
      for (let i = 0; i < row.length; i += perLine) lines.push(row.slice(i, i + perLine))
      return lines
    }))
  const columns = Math.max(...bands.flat().map(row => row.length))
  const pitch = (width + gap) / columns
  const h = keyHeight / unit.h
  let y = 0
  for (const band of bands) {
    for (const row of band) {
      for (const [column, { index }] of row.entries()) {
        const x = (column + (columns - row.length) / 2) * pitch / unit.x
        const cell = { x, y, w: pitch / unit.x, h }
        if (index < keys.length) {
          keys[index] = { ...layout[index], ...cell, u: cell.w, r: 0 }
        } else if (screens) {
          const slot = index - keys.length
          screens[slot] = { ...screens[slot], ...cell }
        }
      }
      y += h
    }
    y += 12 / unit.y
  }
  return { keys, displays: screens }
}
