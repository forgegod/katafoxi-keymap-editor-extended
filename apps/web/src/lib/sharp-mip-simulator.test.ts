import { expect, it } from 'vitest'
import {
  decodeKeebartFramePixels, decodePreviewFramePath, decodeSharpMipFramePixels, getKeebartPresetPreviewFrames,
  getSharpMipDisplayCatalog, getSharpMipPresetPreviewFrames, getSharpMipPreviewFrame
} from '@keymap-editor/keymap-core'
import { initialState } from './keebart-wasm-simulator'
import {
  composeRgbOverlay, nextCustomFrameDelay, renderCustomDisplayFrames,
  type CustomSimulatorConfig, type RgbOverlayState
} from './sharp-mip-simulator'

const base = { centralStyle: 'default', peripheralPreset: 'static_balloon' }
const render = (config: Partial<CustomSimulatorConfig> = {}, state = {}) =>
  renderCustomDisplayFrames({ ...base, ...config }, { ...initialState(), ...state })
const pixels = decodeSharpMipFramePixels
const asset = (id: string) => pixels(getSharpMipPreviewFrame(id)!)

it('matches every bundled SVG ink run including row padding, rotation and palette', () => {
  const frames = getSharpMipDisplayCatalog().presets.flatMap(getSharpMipPresetPreviewFrames)
  expect(new Set(frames.map(f => f.id)).size).toBe(18)
  for (const frame of frames) {
    const { width, height, path } = decodePreviewFramePath(frame, 'portrait')
    const expected = new Uint8Array(width * height)
    for (const [, x, y, length] of path.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
      const start = +x + +y * width
      expected.fill(1, start, start + +length)
    }
    expect(pixels(frame), frame.id).toEqual(expected)
  }
})

it('matches the packed recording decoder in both orientations and polarities', () => {
  const frame = getKeebartPresetPreviewFrames('keebart_horizon')!.left[0]
  const bytes = Uint8Array.from(atob(frame), char => char.charCodeAt(0))
  for (const inverted of [true, false]) {
    for (const rotate180 of [true, false]) {
      const options = { inverted, rotate180 }
      expect(pixels(bytes, options)).toEqual(decodeKeebartFramePixels(frame, options))
    }
  }
  expect(() => pixels(bytes.slice(1))).toThrow(RangeError)
})

it('renders six distinct layouts with independent status and layer controls', () => {
  const images = new Set<string>()
  for (const centralStyle of ['default', 'compact', 'strata', 'wpm_gauge', 'battery_minimal', 'bold_type']) {
    const { left, right } = render({ centralStyle })
    expect(left).toHaveLength(1360)
    expect(right).toHaveLength(1360)
    images.add(left.toString())
    for (const change of [{ centralBattery: 0 }, { centralCharging: true }, { profile: 5 },
      { transport: 'USB' }, { transport: 'Offline' }, { layer: 1, layerName: 'NAV' }]) {
      const next = render({ centralStyle }, change)
      expect(next.left, centralStyle).not.toEqual(left)
      expect(next.right).toEqual(right)
    }
  }
  expect(images.size).toBe(6)
})

it('honors base swapping, base hiding, ordered dither and fixed WPM scale', () => {
  const strata = { centralStyle: 'strata' }
  expect(render({ ...strata, centralOptions: { base_layer_second: true } }).left)
    .toEqual(render(strata, { layer: 1 }).left)
  const minimal = { centralStyle: 'battery_minimal' }
  const hide = { ...minimal, centralOptions: { hide_base_layer: true } }
  expect(render(hide).left).not.toEqual(render(minimal).left)
  expect(render(hide, { layer: 1 }).left).toEqual(render(minimal, { layer: 1 }).left)
  const bold = { centralStyle: 'bold_type' }
  expect(render({ ...bold, centralOptions: { dither_bg: false } }).left[0]).toBe(0)
  expect(render(bold).left[0]).toBe(0x55)
  const bar = (wpm: number) => pixels(render({ centralStyle: 'wpm_gauge' }, { wpm }).left)
    .slice(77 * 68 + 7, 77 * 68 + 61).filter(Boolean).length
  expect([0, 60, 120, 255].map(bar)).toEqual([0, 27, 54, 54])
})

it.each(['default', 'compact'])('renders compatible add-ons and WPM history on %s', centralStyle => {
  const config = { centralStyle, centralAddons: ['modifiers', 'hid_indicators', 'raw_hid_telemetry'] }
  const baseline = render(config).left
  for (const change of [{ mods: 15 }, { locks: 7 }, { wpmHistory: [15, 5, 23] }]) {
    expect(render(config, change).left).not.toEqual(baseline)
  }
  expect(render({ ...config, centralOptions: { time: false } }).left).not.toEqual(baseline)
})

it('uses the four exact Bongo Cat poses with double strikes starting at 60 WPM', () => {
  for (const [wpm, nowMs, name] of [
    [0, 0, 'idle'], [59, 150, 'left'], [59, 300, 'right'],
    [60, 0, 'left'], [60, 150, 'fast'], [60, 300, 'right'], [60, 450, 'fast']
  ] as const) {
    const frame = pixels(render({ bongoCat: true }, { wpm, nowMs }).left)
    expect(frame.slice(18 * 68, 58 * 68)).toEqual(asset('bongo_cat_' + name))
  }
})

it('keeps boot art stable and confines split link, battery and charging to the header', () => {
  const config = { peripheralPreset: 'random_boot_balloon_mountain' }
  for (const [bootSeed, name] of ['balloon', 'mountain'].entries()) {
    const { right } = render({ ...config, bootSeed }, { nowMs: 12000 })
    expect(right).toEqual(render({ peripheralPreset: 'static_' + name }).right)
    expect(pixels(right).slice(68 * 20)).toEqual(asset(name))
    for (const change of [{ peripheralConnected: false }, { peripheralBattery: 4 }, { peripheralCharging: true }]) {
      const next = render({ ...config, bootSeed }, change).right
      expect(next).not.toEqual(right)
      expect(next.slice(170)).toEqual(right.slice(170))
    }
  }
})

it.each([-100, 0, NaN, Infinity])('uses a 9600 ms loop for invalid Urchin duration %s', durationMs => {
  const config = { ...base, peripheralPreset: 'anim_urchin_loop', durationMs }
  expect(nextCustomFrameDelay(config, 0, 799)).toBe(1)
  expect(nextCustomFrameDelay(config, 0, 800)).toBe(800)
  expect(pixels(render(config, { nowMs: 800 }).right).slice(68 * 20)).toEqual(asset('corro02'))
})

it.each([300, 1001, 9600])('paces all twelve Urchin frames over %i ms', durationMs => {
  const config = { ...base, peripheralPreset: 'anim_urchin_loop', durationMs }
  for (let i = 0; i < 12; i++) {
    const start = Math.ceil(i * durationMs / 12)
    const end = Math.ceil((i + 1) * durationMs / 12)
    expect(nextCustomFrameDelay(config, 0, start)).toBe(end - start)
    const artwork = asset('corro' + String(i + 1).padStart(2, '0'))
    for (const nowMs of [start, end - 1, start + durationMs]) {
      expect(pixels(render(config, { nowMs }).right).slice(68 * 20)).toEqual(artwork)
    }
  }
})

it('covers only a copy of the central frame with the RGB badge, effect and firmware bars', () => {
  const { left } = render()
  const rgb: RgbOverlayState = { on: true, effect: 0, hue: 359, saturation: 50, brightness: 0 }
  const overlay = pixels(composeRgbOverlay(left, rgb))
  expect(left).toEqual(render().left)
  const row = (y: number) => overlay.slice(68 * y + 5, 68 * y + 63).filter(Boolean).length
  expect([89, 90, 119, 148].map(row)).toEqual([58, 58, 29, 0])
  expect(pixels(composeRgbOverlay(left, { ...rgb, on: false }))).not.toEqual(overlay)
  const effects = ([0, 1, 2, 3] as const).map(effect =>
    pixels(composeRgbOverlay(left, { ...rgb, effect })).slice(35 * 68, 56 * 68).toString())
  expect(new Set(effects).size).toBe(4)
})
