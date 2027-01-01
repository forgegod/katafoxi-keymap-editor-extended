// Port of studio/render.c at cd98db39164f61fb94646432bb9293331dce58db.
// Copyright (c) 2026 Keebart. MIT, see ../data/keebart-rgb-LICENSE.txt.
import coordinates from '../data/keebart-rgb-coordinates.json' with { type: 'json' }
import { getKeycodeCatalog } from './catalog.js'
import { decodeStudioHid, STUDIO_KEYCODES } from './keycodes.js'
import type { KeyBindingNode, LayoutKey } from './types.js'
import { STOCK_EFFECTS, type UnderglowSettings } from './underglow-config.js'

export type Rgb = readonly [number, number, number]
export interface LightPoint {
  position: number
  x: number
  y: number
  ledIndex: number
  stripLength: number
  usage?: number
}

const TAU = 2 * Math.PI
const DARK: Rgb = [0, 0, 0]
export const LIGHT_LAYER_COUNT = 16
export const LIGHT_HARDWARE_MAX = 30
const clamp = (value: number) => Math.min(1, Math.max(0, value))
export const wave = (phase: number) => (Math.sin(phase * TAU) + 1) / 2
const hueByte = (value: number) => Math.trunc(((value % 256) + 256) % 256)
const mapRgb = (rgb: Rgb, map: (channel: number) => number): Rgb => [map(rgb[0]), map(rgb[1]), map(rgb[2])]

export function hsv(h: number, s: number, v: number): Rgb {
  h = hueByte(h)
  s = Math.trunc(s)
  v = Math.trunc(v)
  if (!s) return [v, v, v]
  const region = Math.trunc(h * 6 / 255)
  const remainder = (h * 2 - region * 85) * 3
  const p = (v * (255 - s)) >> 8
  const q = (v * (255 - ((s * remainder) >> 8))) >> 8
  const t = (v * (255 - ((s * (255 - remainder)) >> 8))) >> 8
  switch (region) {
    case 0:
    case 6: return [v, t, p]
    case 1: return [q, v, p]
    case 2: return [p, v, t]
    case 3: return [p, q, v]
    case 4: return [t, p, v]
    default: return [v, p, q]
  }
}

// Keep fractional PWM through the display transfer function. The byte-oriented
// renderer above remains available for firmware parity.
function previewHsv(h: number, s: number, v: number): Rgb {
  const sector = (((h % 256) + 256) % 256) * 6 / 256
  const region = Math.floor(sector)
  const saturation = s / 255
  const fraction = sector - region
  const p = v * (1 - saturation)
  const q = v * (1 - fraction * saturation)
  const t = v * (1 - (1 - fraction) * saturation)
  switch (region) {
    case 0: return [v, t, p]
    case 1: return [q, v, p]
    case 2: return [p, v, t]
    case 3: return [p, q, v]
    case 4: return [t, p, v]
    default: return [v, p, q]
  }
}

function previewBrightness(level: number, minimum: number, maximum: number): number {
  if (level <= 0) return 0
  // Map the stock percentage to the firmware's PWM interval once. The engine's
  // 0..30 units are a representation of that fraction, not a second limit.
  const pwm = (minimum + (maximum - minimum) * clamp(level / 100)) / 100
  return pwm * LIGHT_HARDWARE_MAX
}

export function lightDisplayRgb(raw: Rgb): Rgb {
  return mapRgb(raw, channel => {
    const linear = clamp(channel / LIGHT_HARDWARE_MAX)
    return Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055))
  })
}

const keyboardUsages = new Map(STUDIO_KEYCODES.flatMap(({ usage, code }) =>
  usage >>> 16 === 7 ? [[code, usage & 0xffff] as const] : []
))

function keyboardUsage(node: KeyBindingNode | undefined): number | undefined {
  if (!node || node.params.length) return undefined
  if (typeof node.value === 'number') {
    const { page, id } = decodeStudioHid(node.value)
    return page === 7 || (page === 0 && id <= 0xff) ? id : undefined
  }
  const code = node.value.toUpperCase()
  const direct = keyboardUsages.get(code)
  if (direct !== undefined) return direct
  for (const alias of getKeycodeCatalog().byCode[code]?.aliases ?? []) {
    const usage = keyboardUsages.get(alias)
    if (usage !== undefined) return usage
  }
  return undefined
}

function lightingUsage(binding: KeyBindingNode | undefined): number | undefined {
  if (!binding) return undefined
  switch (binding.value) {
    case '&':
    case '&mt': {
      const hold = keyboardUsage(binding.params[0])
      return hold !== undefined && hold >= 0xe0 && hold <= 0xe7 ? hold : keyboardUsage(binding.params[1])
    }
    case '&lt': return keyboardUsage(binding.params[1])
    case '&kp':
    case '&sk':
    case '': return keyboardUsage(binding.params[0])
    default: return undefined
  }
}

export function lightPoints(
  layout: readonly LayoutKey[], id?: string, bindings?: readonly KeyBindingNode[]
): LightPoint[] {
  const withUsage = (point: LightPoint): LightPoint => {
    const usage = lightingUsage(bindings?.[point.position])
    return usage === undefined ? point : { ...point, usage }
  }
  const preset = coordinates.find(entry => id && entry.ids.includes(id) && entry.xy.length === layout.length)
  if (preset) {
    const order = new Map(preset.ledPositions.map((position, index) => [position, index]))
    return preset.xy.flatMap(([x, y], position) => layout[position].absent ? [] : [withUsage({
      position, x: x / preset.scale, y: y / preset.scale,
      ledIndex: order.get(position)! % preset.stripLength, stripLength: preset.stripLength
    })])
  }

  const keys = layout.flatMap((key, position) => {
    if (key.absent) return []
    const width = key.u ?? key.w ?? 1
    const cx = key.x + width / 2
    const cy = key.y + (key.h ?? 1) / 2
    const rx = key.rx ?? key.x, ry = key.ry ?? key.y
    const angle = (key.r ?? 0) * Math.PI / 180
    return [{
      position, width,
      x: rx + (cx - rx) * Math.cos(angle) - (cy - ry) * Math.sin(angle),
      y: ry + (cx - rx) * Math.sin(angle) + (cy - ry) * Math.cos(angle)
    }]
  })
  if (!keys.length) return []
  const xs = keys.map(key => key.x).sort((a, b) => a - b)
  const ys = keys.map(key => key.y)
  const widths = keys.map(key => key.width).sort((a, b) => a - b)
  const minX = xs[0], minY = Math.min(...ys)
  const width = xs.at(-1)! - minX
  const span = Math.max(width, Math.max(...ys) - minY, 1)
  // Compare central gaps with typical key pitch, independent of total board width.
  // Leave clusters smaller than a quarter of the keys on the same strip.
  const minimumHalf = Math.ceil(keys.length / 4)
  let largestGap = widths[Math.floor(widths.length / 2)] * 1.25
  let split: number | undefined
  for (let i = minimumHalf; i <= xs.length - minimumHalf; i++) {
    const gap = xs[i] - xs[i - 1]
    const center = (xs[i] + xs[i - 1]) / 2
    if (gap > largestGap && Math.abs(center - minX - width / 2) <= width / 4) {
      largestGap = gap
      split = center
    }
  }
  const boundary = split ?? Infinity
  const strips = split === undefined ? [keys] : [keys.filter(key => key.x < boundary), keys.filter(key => key.x >= boundary)]
  return strips.flatMap(strip => strip.map((key, ledIndex) => withUsage({
    position: key.position, x: (key.x - minX) / span, y: (key.y - minY) / span, ledIndex, stripLength: strip.length
  }))).sort((a, b) => a.position - b.position)
}

interface LightHit { point: LightPoint; at: number }
export interface ReactiveLights { hits: LightHit[]; heat: Map<number, number> }

export function createReactiveLights(): ReactiveLights {
  return { hits: [], heat: new Map() }
}

export function pressLight(state: ReactiveLights, point: LightPoint, now: number): void {
  if (state.hits.length === 32) state.hits.shift()
  state.hits.push({ point, at: now })
  state.heat.set(point.position, Math.min(255, (state.heat.get(point.position) ?? 0) + 80))
}

export interface SpatialLightSettings {
  effect: number
  hue: number
  saturation: number
  brightness: number
  speed: number
  /** Keep fractional channels for the browser preview. */
  smooth?: boolean
}

function spatialEffect(point: LightPoint, settings: SpatialLightSettings, now: number, state: ReactiveLights): Rgb {
  const { effect: id, speed } = settings
  const { x, y, position, usage } = point
  let { hue: h, saturation: s, brightness: v } = settings
  const t = now * .001 * (.18 + speed / 180)
  const angle = Math.atan2(y - .14, x - .5) / TAU
  const radius = Math.hypot(x - .5, y - .14)
  if (id < 2) return DARK
  if (id === 29 || (id >= 31 && id <= 42)) {
    let strength = 0, chosenDy = 0, chosenAge = 0, chosenDistance = 0
    const multi = [29, 34, 36, 38, 40, 42].includes(id)
    const first = multi ? 0 : Math.max(0, state.hits.length - 1)
    for (let n = state.hits.length - 1; n >= first; n--) {
      const hit = state.hits[n]
      const age = (now - hit.at) * .001 * (.65 + speed / 200)
      if (age < 0 || age > 4) continue
      const dx = x - hit.point.x, dy = y - hit.point.y
      const distance = Math.hypot(dx, dy), fade = clamp(1 - age / 1.8)
      const cross = clamp(1 - Math.min(Math.abs(dx), Math.abs(dy)) / .035)
      const ring = Math.abs(distance - age * .45)
      let value: number
      switch (id) {
        case 29: value = Math.exp(-age / 1.2) * Math.exp(-(distance ** 2) / .006); break
        case 31:
        case 32: value = position === hit.point.position ? fade : 0; break
        case 33:
        case 34: value = clamp(1 - distance / .32) * fade; break
        case 35:
        case 36: value = cross * clamp(1 - distance / .65) * fade; break
        case 37:
        case 38: value = cross * clamp(1 - ring / .12) * fade; break
        default: value = clamp(1 - ring / .07) * fade
      }
      if (id === 29) strength += value
      else if (value > strength) {
        strength = value
        chosenDy = dy
        chosenAge = age
        chosenDistance = distance
      }
    }
    if (id === 29) {
      h = Math.max(0, 85 - clamp(strength) * 85)
      s = 255
    }
    if (id === 32) h += chosenAge * 25
    if (id === 37 || id === 38) h += chosenDy * 200
    if (id === 39 || id === 40) {
      h = chosenDistance * 510 - chosenAge * 90
      s = 255
    }
    v *= clamp(strength)
  } else {
    switch (id) {
      case 2: break
      case 3:
        if (position >= 40 || (usage !== undefined && usage >= 0xe0 && usage <= 0xe7)) h += speed
        break
      case 4: h += y * speed * 3.5; break
      case 5: h += x * speed; break
      case 6: v *= wave(t); break
      case 7: s = 255 * wave(x - t); break
      case 8: v *= wave(x - t); break
      case 9: s = 255 * wave(angle - t); break
      case 10: v *= wave(angle - t); break
      case 11: s = 255 * wave(angle + radius * 3 - t); break
      case 12: v *= wave(angle + radius * 3 - t); break
      case 13: h = t * 80; break
      case 14: h = (x - t) * 255; break
      case 15: h = (y * 3.5 - t) * 255; break
      case 16: h = (Math.abs(x - .5) + y - t) * 255; break
      case 17: h = (radius - t) * 255; break
      case 18: h = (Math.min(Math.hypot(x - .25, y - .14), Math.hypot(x - .75, y - .14)) - t) * 255; break
      case 19: h = (angle - t) * 255; break
      case 20: h = (angle + radius * 3 - t) * 255; break
      case 21: v *= wave(angle * 2 - t) ** 4; break
      case 22:
        h += (angle - t) * 255
        v *= wave(angle * 2 - t) ** 4
        break
      case 23: h = (Math.atan2(y - .14, x - (x < .5 ? .25 : .75)) / TAU - t) * 255; break
      case 24:
      case 25:
      case 43:
      case 44: {
        const cell = Math.floor(x * 13) + 17 * Math.floor(y * 14)
        const phase = Math.floor(t * 2 + cell * .618)
        v *= wave(cell * .381 + phase * .173) ** 8
        if (id === 25 || id === 43) h = phase * 73 + cell * 29
        if (id === 43) s = 127 + Math.trunc(Math.abs(phase * 37 + cell * 11)) % 128
        if (id === 44) v *= wave(x * 8 + y * 12 - t)
        break
      }
      case 26: h += wave(t) * 80; break
      case 27: h += wave(t + x) * 100; break
      case 28: h += (x - t) * 100; break
      case 30:
        h = 85
        s = 255
        v *= wave(y * 3.5 - t + x * 3) ** 8
        break
      default: return DARK
    }
  }
  const brightness = Math.min(LIGHT_HARDWARE_MAX, Math.max(0, v))
  return settings.smooth ? previewHsv(h, s, brightness) : hsv(h, s, brightness)
}

export interface LightIndicator { rule: number; color: Rgb }
export interface SpatialLightFrame {
  layer: number
  palette?: readonly ReadonlyMap<number, Rgb>[]
  indicators?: readonly ReadonlyMap<number, LightIndicator>[]
  animationLayers?: number
  locks?: number
  awake?: boolean
  factor?: number
}

function indicatorColor(indicator: LightIndicator, locks: number): Rgb | undefined {
  const { rule, color } = indicator
  if (rule === 134) {
    const peak = Math.max(...color) || 255
    if (locks & 0x4000) return [0, peak, 0]
    if (locks & 0x8000) return [peak, 0, 0]
    return locks & 0x2000 ? color : undefined
  }
  const bit = rule <= 128 ? ((rule & (rule - 1)) === 0 ? rule : 0)
    : rule <= 133 ? 1 << (rule - 121)
    : rule <= 140 ? 1 << (rule - 122) : 0
  return locks & bit ? color : undefined
}

function scalePalette(rgb: Rgb, brightness: number, factor: number, smooth?: boolean): Rgb {
  if (smooth) return mapRgb(rgb, channel => channel * brightness * factor / 65025)
  const result = mapRgb(rgb, channel => Math.trunc((channel * brightness * factor + 32512) / 65025))
  const peak = Math.max(...rgb)
  return peak && result.every(channel => !channel) ? mapRgb(rgb, channel => Number(channel === peak)) : result
}

export function renderSpatialLight(
  point: LightPoint, settings: SpatialLightSettings, now: number, state: ReactiveLights, frame: SpatialLightFrame
): Rgb {
  const { layer, palette, indicators, animationLayers = 0, locks = 0, awake = true, factor = 255 } = frame
  const peak = Math.min(LIGHT_HARDWARE_MAX, settings.brightness)
  const brightness = settings.smooth ? peak : Math.trunc(peak)
  if (!awake || !factor || brightness <= 0 || layer < 0 || layer >= LIGHT_LAYER_COUNT) return DARK
  const indicator = indicators?.[layer]?.get(point.position)
  const statusColor = indicator && indicatorColor(indicator, locks)
  if (statusColor) return scalePalette(statusColor, brightness, factor, settings.smooth)
  if (palette && !(animationLayers & (1 << layer))) {
    return scalePalette(palette[layer]?.get(point.position) ?? DARK, brightness, factor, settings.smooth)
  }
  const color = spatialEffect(point, settings, now, state)
  if (factor === 255) return color
  return settings.smooth
    ? mapRgb(color, channel => channel * factor / 255)
    : mapRgb(color, channel => Math.trunc((channel * factor + 127) / 255))
}

export function spatialLightSettings(
  effect: number, settings: UnderglowSettings, brightnessMin = 0, brightnessMax = 100
): SpatialLightSettings {
  return {
    effect,
    speed: Math.round((settings.speed - 1) * 255 / 4),
    hue: settings.hue * 256 / 360,
    saturation: settings.saturation * 255 / 100,
    brightness: previewBrightness(settings.brightness, brightnessMin, brightnessMax),
    smooth: true
  }
}

// Stock ZMK advances its effect step every 50 ms independently on each strip.
export function renderStockLight(
  effect: number,
  point: LightPoint,
  settings: UnderglowSettings,
  now: number,
  brightnessMin = 0,
  brightnessMax = 100
): Rgb {
  if (!settings.brightness || !STOCK_EFFECTS[effect]) return DARK
  const step = Math.floor(Math.max(0, now) / 50) * settings.speed
  let hue = settings.hue
  let value = previewBrightness(settings.brightness, brightnessMin, brightnessMax)
  switch (effect) {
    case 1: {
      const period = Math.floor(240 / settings.speed) + 1
      const phase = (Math.floor(step / settings.speed) % period) * settings.speed * 10
      // Breathe sweeps the configured maximum independently of the startup level.
      value = previewBrightness(100, 0, brightnessMax) * Math.abs(phase - 1200) / 1200
      break
    }
    case 2: hue = step % 360; break
    case 3: hue = (Math.floor(360 / point.stripLength) * point.ledIndex + step * 2) % 360; break
  }
  return previewHsv(hue * 256 / 360, settings.saturation * 255 / 100, value)
}
