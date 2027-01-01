import { describe, expect, it } from 'vitest'
import {
  createReactiveLights, hsv, lightDisplayRgb, lightPoints, pressLight, renderSpatialLight, renderStockLight, spatialLightSettings, wave
} from './color-animation.js'
import { spatialRgbCatalog, STOCK_UNDERGLOW } from './underglow-config.js'

const points = lightPoints([{ x: 0, y: 0 }, { x: 1, y: .5 }, { x: 5, y: 0 }, { x: 6, y: .5 }])
const settings = { effect: 2, hue: 0, saturation: 255, brightness: 30, speed: 128 }
const layer = { layer: 0 }

describe('color animation renderer', () => {
  it('uses the MIT integer HSV sectors and a separate display transfer function', () => {
    expect(hsv(0, 0, 30)).toEqual([30, 30, 30])
    expect(hsv(0, 255, 30)).toEqual([30, 0, 0])
    expect(hsv(85, 255, 30)).toEqual([0, 30, 0])
    expect(hsv(170, 255, 30)).toEqual([0, 0, 30])
    expect(hsv(255, 255, 30)).toEqual([30, 0, 0])
    expect(wave(.25)).toBe(1)
    expect(lightDisplayRgb([0, 15, 30])).toEqual([0, 188, 255])
  })

  it('renders every shipped ID with bounded hardware channels and an absolute blackout', () => {
    const state = createReactiveLights()
    pressLight(state, points[0], 10)
    expect(spatialRgbCatalog.effects.map(({ id }) => id)).toEqual(Array.from({ length: 45 }, (_, i) => i))
    for (const { id } of spatialRgbCatalog.effects) {
      for (const point of points) {
        const input = { ...settings, effect: id }
        const output = renderSpatialLight(point, input, 125, state, layer)
        expect(output).toHaveLength(3)
        expect(output.every(value => Number.isInteger(value) && value >= 0 && value <= 30)).toBe(true)
        expect(renderSpatialLight(point, { ...input, brightness: 0 }, 125, state, layer)).toEqual([0, 0, 0])
      }
    }
  })

  it('matches per-effect weighted pixel sums from the pinned MIT C renderer', () => {
    const board = lightPoints(Array.from({ length: 46 }, (_, x) => ({ x, y: 0 })), 'corne_choc_pro')
    const state = createReactiveLights()
    pressLight(state, board[12], 777)
    pressLight(state, board[27], 1288)
    const actual = spatialRgbCatalog.effects.map(({ id }) => board.reduce((sum, point) => {
      const [r, g, b] = renderSpatialLight(point,
        { effect: id, hue: 137, saturation: 222, brightness: 29, speed: 137 }, 1459, state, layer)
      return sum + (point.position + 1) * (r * 1024 + g * 32 + b)
    }, 0))
    expect(actual).toEqual([
      0, 0, 4147797, 11014707, 23745891, 22405828, 4004024, 15628981, 2033443,
      18969621, 1527108, 15426805, 2109811, 4343458, 16913083, 19474999, 28877242, 28669381,
      21688804, 17426389, 16744617, 280750, 867171, 18492729, 789400, 3933830, 26701781,
      18505845, 21115768, 1850016, 228352, 104636, 101948, 551641, 555493, 360308,
      431883, 206536, 206545, 2694336, 2720023, 301744, 401480, 4551913, 165478,
    ])
  })

  it('keeps bounded key hits and decays a reactive effect until the key is dark', () => {
    const state = createReactiveLights()
    const sample = (ms: number) => renderSpatialLight(points[0], { ...settings, effect: 31 }, ms, state, layer)
    expect(sample(0)).toEqual([0, 0, 0])
    for (let i = 0; i < 40; i++) pressLight(state, points[0], i)
    expect(state.hits).toHaveLength(32)
    expect(state.heat.get(0)).toBe(255)
    expect(sample(39)).toEqual([30, 0, 0])
    expect(sample(500)[0]).toBeGreaterThan(0)
    expect(sample(500)[0]).toBeLessThan(30)
    expect(sample(5000)).toEqual([0, 0, 0])
  })

  it('applies palettes on layer 15, honors the mask, and prioritizes leader indicators', () => {
    const state = createReactiveLights()
    const palette = Array.from({ length: 16 }, () => new Map<number, readonly [number, number, number]>())
    palette[15].set(0, [0, 0, 255])
    const indicators = Array.from({ length: 16 }, () => new Map<number, { rule: number; color: readonly [number, number, number] }>())
    indicators[15].set(0, { rule: 134, color: [50, 0, 100] })
    const config = { layer: 15, palette, indicators }
    const sample = (options: import('./color-animation.js').SpatialLightFrame = config, effect = settings) => renderSpatialLight(points[0], effect, 0, state, options)
    expect(sample()).toEqual([0, 0, 30])
    expect(sample({ ...config, animationLayers: 1 << 15 })).toEqual([30, 0, 0])
    expect(sample({ ...config, locks: 0xe000 })).toEqual([0, 12, 0])
    expect(sample({ ...config, locks: 0x8000 })).toEqual([12, 0, 0])
    expect(sample({ ...config, locks: 0x2000 })).toEqual([6, 0, 12])
    expect(sample({ ...config, locks: 0x8000 }, { ...settings, brightness: 0 })).toEqual([0, 0, 0])
    expect(sample({ ...config, layer: 16 })).toEqual([0, 0, 0])
  })

  it('uses reference LED order and preserves arbitrary physical key indexes', () => {
    const layout = Array.from({ length: 46 }, (_, index) => ({ x: index, y: 0 }))
    const preset = lightPoints(layout, 'corne_choc_pro')
    expect(preset[42]).toMatchObject({ x: 95 / 224, y: 63 / 224, ledIndex: 0, stripLength: 23 })
    expect(preset[43].ledIndex).toBe(0)
    expect(lightPoints([{ x: -1, y: 4, absent: true }, { x: 3, y: 8 }])).toEqual([
      { position: 1, x: 0, y: 0, ledIndex: 0, stripLength: 1 }
    ])
  })

  it('uses a modest center gap for independent fallback strips on a wide layout', () => {
    const wide = Array.from({ length: 12 }, (_, x) => ({ x: x < 6 ? x : x + .65, y: 0 }))
    const halves = lightPoints(wide)
    expect(halves.map(point => point.ledIndex)).toEqual([0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5])
    expect(halves.every(point => point.stripLength === 6)).toBe(true)
    const single = lightPoints(wide.map((key, x) => ({ ...key, x })))
    expect(single.map(point => point.ledIndex)).toEqual(Array.from({ length: 12 }, (_, i) => i))
  })

  it('resolves modifier usages from standalone keys and hold-tap bindings', () => {
    const board = lightPoints([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], undefined, [
      { value: '&kp', params: [{ value: 'A', params: [] }] },
      { value: '&kp', params: [{ value: 'LEFT_SHIFT', params: [] }] },
      { value: '&mt', params: [{ value: 'LEFT_CONTROL', params: [] }, { value: 'B', params: [] }] }
    ])
    expect(board.map(point => point.usage)).toEqual([4, 0xe1, 0xe0])
    const state = createReactiveLights()
    const colors = board.map(point => renderSpatialLight(point, { ...settings, effect: 3 }, 0, state, layer))
    expect(colors[1]).toEqual(colors[2])
    expect(colors[1]).not.toEqual(colors[0])
  })

  it('shares smooth solid colors across the hue range with a 30% firmware maximum', () => {
    const state = createReactiveLights()
    const displayed = new Set<string>()
    for (let hue = 0; hue < 360; hue++) {
      const input = { ...STOCK_UNDERGLOW, brightness: 20, hue }
      const stock = renderStockLight(0, points[0], input, 0, 0, 30)
      const spatial = renderSpatialLight(points[0], spatialLightSettings(2, input, 0, 30), 0, state, layer)
      expect(stock).toEqual(spatial)
      expect(Math.max(...stock)).toBeCloseTo(1.8)
      displayed.add(lightDisplayRgb(stock).join(','))
    }
    expect(displayed.size).toBeGreaterThan(180)
    const dark = { ...STOCK_UNDERGLOW, brightness: 0 }
    expect(lightDisplayRgb(renderStockLight(0, points[0], dark, 0, 10, 30))).toEqual([0, 0, 0])
    expect(renderSpatialLight(points[0], spatialLightSettings(2, dark, 10, 30), 0, state, layer)).toEqual([0, 0, 0])
    const dim = { ...dark, brightness: 1 }
    expect(lightDisplayRgb(renderStockLight(0, points[0], dim, 0, 0, 30))[0]).toBeGreaterThan(0)
    const raisedMinimum = { ...dark, brightness: 20 }
    expect(renderStockLight(0, points[0], raisedMinimum, 0, 10, 30)[0]).toBeCloseTo(4.2)
    expect(spatialLightSettings(2, raisedMinimum, 10, 30).brightness).toBeCloseTo(4.2)
  })

  it('advances stock effects on the firmware cadence and restarts Swirl per strip', () => {
    const stock = (id: number, position: number, time: number) => renderStockLight(id, points[position], STOCK_UNDERGLOW, time)
    expect(stock(0, 0, 0)).toEqual(stock(0, 3, 500))
    expect(stock(1, 0, 2000)).toEqual([0, 0, 0])
    expect(renderStockLight(1, points[0], { ...STOCK_UNDERGLOW, brightness: 20 }, 0, 0, 30)).toEqual([9, 0, 0])
    expect(renderStockLight(1, points[0], { ...STOCK_UNDERGLOW, brightness: 0 }, 0, 0, 30)).toEqual([0, 0, 0])
    expect(stock(2, 0, 49)).toEqual(stock(2, 0, 0))
    expect(stock(2, 0, 1000)).not.toEqual(stock(2, 0, 0))
    expect(stock(3, 0, 0)).toEqual(stock(3, 2, 0))
    expect(stock(3, 1, 0)).toEqual(stock(3, 3, 0))
    expect(stock(3, 1, 0)).not.toEqual(stock(3, 0, 0))
  })
})
