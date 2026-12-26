import { describe, expect, it } from 'vitest'
import themeCss from '../app.css?raw'
import { layerToneStyle } from './layer-tone'

describe('layerToneStyle', () => {
  it('maps layer index onto the four tone tokens', () => {
    expect(layerToneStyle(0)).toBe('--layer-tone: var(--layer-tone-0)')
    expect(layerToneStyle(1)).toBe('--layer-tone: var(--layer-tone-1)')
    expect(layerToneStyle(2)).toBe('--layer-tone: var(--layer-tone-2)')
    expect(layerToneStyle(3)).toBe('--layer-tone: var(--layer-tone-3)')
    expect(layerToneStyle(4)).toBe('--layer-tone: var(--layer-tone-0)')
    expect(layerToneStyle(7)).toBe('--layer-tone: var(--layer-tone-3)')
  })
})

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(value => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: number[], b: number[]) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

describe.each(['light', 'dark'])('%s keycap contrast', theme => {
  const selector = theme === 'light' ? ':root {' : ':root[data-color-scheme="dark"] {'
  const block = themeCss.split(selector)[1].split('}')[0]
  const tokens = new Map(Array.from(block.matchAll(/--([\w-]+):\s*([^;]+);/g), m => [m[1], m[2]]))
  function rgb(name: string) {
    const value = tokens.get(name)
    if (!value || !/^#[\da-f]{6}$/i.test(value)) throw new Error('Expected hex color for --' + name)
    return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16))
  }

  it('keeps highlighted legend text legible', () => {
    expect(contrast(rgb('key-ink'), rgb('highlight'))).toBeGreaterThanOrEqual(4.5)
  })

  it.each([0, 1, 2, 3])('keeps L%i text and its accent bar legible over the sRGB fill', layer => {
    const face = rgb('key-face')
    const tone = rgb('layer-tone-' + layer)
    const weight = parseFloat(tokens.get(layer % 2 ? 'layer-fill-odd' : 'layer-fill-even')!) / 100
    const fill = face.map((base, i) => Math.round(base + (tone[i] - base) * weight))
    expect(contrast(rgb('key-ink'), fill)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(tone, fill)).toBeGreaterThanOrEqual(3)
  })
})
