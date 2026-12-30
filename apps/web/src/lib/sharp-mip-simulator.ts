import {
  decodeSharpMipFramePixels, getSharpMipPreviewFrame, KEEBART_PREVIEW_WIDTH as WIDTH,
  SHARP_MIP_FRAME_BYTES, type CentralOptionValue
} from '@keymap-editor/keymap-core'
import type { SimulatorState } from './keebart-wasm-simulator'

/** Catalog IDs and option values, independent of the picker and its draft. */
export interface CustomSimulatorConfig {
  centralStyle: string
  centralOptions?: Readonly<Record<string, CentralOptionValue>>
  centralAddons?: readonly string[]
  bongoCat?: boolean
  peripheralPreset: string
  durationMs?: number
  bootSeed?: number
  layers?: readonly string[]
}

export interface RgbOverlayState {
  on: boolean
  effect: 0 | 1 | 2 | 3
  hue: number
  saturation: number
  brightness: number
}

export const rgbEffects = ['SOLID', 'BREATHE', 'SPECTRUM', 'SWIRL'] as const

// Five columns per glyph, low bit at the top. One blank column between glyphs.
const font: Record<string, number[]> = {
  ' ': [0,0,0,0,0], '?': [2,1,81,9,6], '-': [8,8,8,8,8], '+': [8,8,62,8,8],
  '/': [64,48,8,6,1], '%': [99,19,8,100,99], '°': [0,2,5,2,0], ':': [0,0,36,0,0],
  '_': [64,64,64,64,64], '.': [0,96,96,0,0],
  0: [62,81,73,69,62], 1: [0,66,127,64,0], 2: [98,81,73,73,70], 3: [34,65,73,73,54],
  4: [24,20,18,127,16], 5: [39,69,69,69,57], 6: [62,73,73,73,50], 7: [1,113,9,5,3],
  8: [54,73,73,73,54], 9: [38,73,73,73,62],
  A: [126,9,9,9,126], B: [127,73,73,73,54], C: [62,65,65,65,34], D: [127,65,65,34,28],
  E: [127,73,73,73,65], F: [127,9,9,9,1], G: [62,65,73,73,58], H: [127,8,8,8,127],
  I: [0,65,127,65,0], J: [32,64,65,63,1], K: [127,8,20,34,65], L: [127,64,64,64,64],
  M: [127,2,12,2,127], N: [127,4,8,16,127], O: [62,65,65,65,62], P: [127,9,9,9,6],
  Q: [62,65,81,33,94], R: [127,9,25,41,70], S: [38,73,73,73,50], T: [1,1,127,1,1],
  U: [63,64,64,64,63], V: [31,32,64,32,31], W: [63,64,56,64,63], X: [99,20,8,20,99],
  Y: [7,8,112,8,7], Z: [97,81,73,69,67]
}

const artwork = new Map<string, Uint8Array>()

class Screen {
  readonly bytes = new Uint8Array(SHARP_MIP_FRAME_BYTES)

  pixel(x: number, y: number, ink = true) {
    const i = y * WIDTH + x
    const bit = 1 << (i & 7)
    if (ink) this.bytes[i >> 3] |= bit
    else this.bytes[i >> 3] &= ~bit
  }

  fill(x: number, y: number, w: number, h: number, ink = true) {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) this.pixel(i, j, ink)
    }
  }

  frame(x: number, y: number, w: number, h: number) {
    this.fill(x, y, w, h)
    this.fill(x + 1, y + 1, w - 2, h - 2, false)
  }

  text(x: number, y: number, text: string, scale = 1, ink = true) {
    for (const char of text.toUpperCase()) {
      if (x + 5 * scale > WIDTH) break
      const glyph = font[char] ?? font['?']
      for (let col = 0; col < 5; col++) {
        for (let row = 0; row < 7; row++) {
          if (glyph[col] & (1 << row)) this.fill(x + col * scale, y + row * scale, scale, scale, ink)
        }
      }
      x += 6 * scale
    }
  }

  center(y: number, text: string, scale = 1, ink = true) {
    const width = (text.length * 6 - 1) * scale
    this.text(Math.max(0, Math.floor((WIDTH - width) / 2)), y, text, scale, ink)
  }

  // Both artwork slots start on even rows, hence on byte boundaries.
  image(y: number, id: string) {
    let packed = artwork.get(id)
    if (!packed) {
      const asset = getSharpMipPreviewFrame(id)
      if (!asset) throw new Error(`Missing Sharp MiP artwork: ${id}`)
      const pixels = decodeSharpMipFramePixels(asset)
      packed = new Uint8Array(pixels.length / 8)
      for (let i = 0; i < pixels.length; i++) packed[i >> 3] |= pixels[i] << (i & 7)
      artwork.set(id, packed)
    }
    this.bytes.set(packed, y * WIDTH / 8)
  }
}

function battery(screen: Screen, x: number, y: number, level: number, charging: boolean) {
  screen.frame(x, y, 29, 12)
  screen.fill(x + 2, y + 2, Math.round(level / 4), 8)
  screen.frame(x + 30, y + 3, 3, 6)
  if (charging) {
    for (let i = 0; i < 12; i++) {
      const start = x + 15 - Math.floor(i / 2) + (i >= 6 ? 3 : 0)
      screen.fill(start - 1, y + i, 5, 1, false)
      screen.fill(start, y + i, 3, 1)
    }
  }
}

function link(screen: Screen, connected: boolean) {
  if (connected) {
    for (let y = 0; y < 14; y++) {
      for (let x = -10; x <= 10; x++) {
        const radius = Math.hypot(x, 13 - y)
        if (Math.abs(x) <= 13 - y && radius % 4 < 2) screen.pixel(56 + x, y + 2)
      }
    }
  } else {
    screen.text(52, 2, 'X', 2)
  }
}

function transport(s: SimulatorState) {
  return s.transport === 'BLE' ? 'BT' + s.profile : s.transport === 'USB' ? 'USB' : 'OFF'
}

function chart(screen: Screen, s: SimulatorState, x: number, bottom: number, step: number, height: number, fixed = false) {
  const values = s.wpmHistory.slice(-10)
  if (!values.length) values.push(s.wpm)
  while (values.length < 10) values.unshift(0)
  const min = fixed ? 0 : Math.min(...values)
  const max = fixed ? 120 : Math.max(min + 1, ...values)
  let previous = bottom
  for (const [i, value] of values.entries()) {
    const y = bottom - Math.round(height * (Math.min(value, max) - min) / (max - min))
    if (i === 0) screen.pixel(x, y)
    for (let j = 1; i && j <= step; j++) {
      const next = Math.round(previous + (y - previous) / (step - j + 1))
      screen.fill(++x, Math.min(previous, next), 1, Math.abs(next - previous) + 1)
      previous = next
    }
    previous = y
  }
}

function profileStrip(screen: Screen, y: number, s: SimulatorState) {
  for (let i = 0; i < 5; i++) {
    const x = 2 + i * 13
    const selected = i + 1 === s.profile && s.transport === 'BLE'
    if (selected) screen.fill(x, y, 12, 12)
    else screen.frame(x, y, 12, 12)
    screen.text(x + 3, y + 2, String(i + 1), 1, !selected)
  }
}

function addonRows(screen: Screen, config: CustomSimulatorConfig, s: SimulatorState, y: number) {
  const { centralAddons: addons = [], centralOptions: options = {} } = config
  function indicators(labels: string[], mask: number) {
    labels.forEach((label, i) => {
      const active = Boolean(mask & (1 << i))
      if (active) screen.fill(1 + i * 17, y, 15, 11)
      screen.text(3 + i * 17, y + 2, label, 1, !active)
    })
    y += 12
  }
  if (addons.includes('modifiers')) indicators(['CT', 'SH', 'AL', 'GU'], s.mods)
  if (addons.includes('hid_indicators')) indicators(['NU', 'CA', 'SC', 'CW'], s.locks)
  if (addons.includes('raw_hid_telemetry')) {
    const layout = String(options.layouts ?? 'DE').split(',')[0].slice(0, 3)
    const fields = [options.time !== false && '12:34', options.volume !== false && '65%',
      options.layout !== false && layout, options.weather && '21°', options.media && 'PLAY'].filter(Boolean)
    screen.center(y + 1, 'SAMPLE')
    screen.center(y + 10, fields.slice(0, 2).join(' '))
    screen.center(y + 19, fields.slice(2).join(' '))
    y += 28
  }
  return y
}

function layerName(s: SimulatorState) {
  return (s.layerName || (s.layer ? 'L' + s.layer : 'Base')).slice(0, 10)
}

function drawDefault(screen: Screen, c: CustomSimulatorConfig, s: SimulatorState) {
  battery(screen, 0, 2, s.centralBattery, s.centralCharging)
  screen.text(46, 5, transport(s))
  if (c.bongoCat) {
    const beat = Math.floor(s.nowMs / 150)
    const pose = !s.wpm ? 'idle' : s.wpm >= 60 && (beat & 1) ? 'fast' : (beat & 2) ? 'right' : 'left'
    screen.image(18, 'bongo_cat_' + pose)
    chart(screen, s, 2, 66, 4, 7)
    screen.text(48, 59, String(s.wpm))
  } else {
    screen.frame(0, 21, 68, 42)
    chart(screen, s, 2, 49, 7, 25)
    screen.center(53, s.wpm + ' WPM')
  }

  const y = addonRows(screen, c, s, 70)
  if (y > 94) {
    profileStrip(screen, y + 2, s)
  } else {
    const radius = y === 70 ? 12 : 9
    const centers = y === 70
      ? [[13, 81], [55, 81], [34, 102], [13, 123], [55, 123]]
      : [[12, y + 10], [34, y + 10], [56, y + 10], [23, y + 30], [45, y + 30]]
    centers.forEach(([x, cy], index) => {
      const active = index + 1 === s.profile && s.transport === 'BLE'
      for (let j = -radius; j <= radius; j++) {
        for (let i = -radius; i <= radius; i++) {
          const r = Math.hypot(i, j)
          if (r <= radius && (active || r >= radius - 1.5)) screen.pixel(x + i, cy + j)
        }
      }
      screen.text(x - 2, cy - 3, String(index + 1), 1, !active)
    })
  }
  screen.center(142, layerName(s), layerName(s).length <= 5 ? 2 : 1)
}

function drawCompact(screen: Screen, c: CustomSimulatorConfig, s: SimulatorState) {
  battery(screen, 0, 2, s.centralBattery, s.centralCharging)
  screen.text(46, 5, transport(s))
  profileStrip(screen, 21, s)
  const y = addonRows(screen, c, s, 38)
  screen.center(y + 1, s.wpm + ' WPM')
  chart(screen, s, 2, y + 24, 7, 13)
  const rows = Math.floor((160 - y - 30) / 12)
  const start = Math.max(0, s.layer - rows + 1)
  for (let i = 0; i < rows && i + start < (c.layers?.length || Math.max(4, s.layer + 1)); i++) {
    const layer = start + i
    const active = layer === s.layer
    const top = y + 30 + i * 12
    if (active) screen.fill(0, top, 68, 11)
    const name = active ? layerName(s) : c.layers?.[layer] ?? 'L' + layer
    screen.text(2, top + 2, layer + ' ' + name.slice(0, 8), 1, !active)
  }
}

function drawStrata(screen: Screen, c: CustomSimulatorConfig, s: SimulatorState) {
  screen.text(2, 3, transport(s), 2)
  link(screen, s.transport !== 'Offline')
  profileStrip(screen, 23, s)
  const count = Math.max(s.layer + 1, c.layers?.length || 5)
  const active = c.centralOptions?.base_layer_second && count >= 2 && s.layer < 2 ? 1 - s.layer : s.layer
  const step = Math.min(12, Math.floor(75 / Math.max(1, count - 1)))
  const bottom = 39 + Math.floor((75 + (count - 1) * step) / 2)
  // Paint back to front so each diamond masks the preceding tile.
  for (let i = 0; i < count; i++) {
    for (let row = 0; row < 34; row++) {
      const half = 2 * Math.min(row + 1, 34 - row)
      const y = bottom - i * step + row
      const top = i === count - 1
      screen.fill(34 - half, y, 2 * half, 1, i === active || !top || row % 2 === 0)
      if (i !== active && !top) screen.fill(38 - half, y, 2 * half - 8, 1, false)
    }
  }
  battery(screen, 18, 148, s.centralBattery, s.centralCharging)
}

function drawGauge(screen: Screen, s: SimulatorState) {
  screen.text(5, 5, s.centralBattery + '%')
  screen.text(43, 5, transport(s))
  battery(screen, 4, 18, s.centralBattery, s.centralCharging)
  linkStatus(screen, s, 50, 20)
  screen.fill(4, 36, 60, 1)
  screen.center(39, String(s.wpm), 3)
  screen.center(62, 'WPM')
  screen.frame(5, 75, 58, 5)
  screen.fill(7, 77, Math.round(54 * Math.min(s.wpm, 120) / 120), 1)
  chart(screen, s, 7, 99, 6, 18, true)
  screen.fill(5, 102, 58, 1)
  screen.center(112, 'LAYER')
  screen.frame(1, 127, 66, 31)
  screen.center(135, layerName(s), layerName(s).length <= 5 ? 2 : 1)
}

function linkStatus(screen: Screen, s: SimulatorState, x: number, y: number) {
  if (s.transport === 'Offline') screen.frame(x, y, 7, 7)
  else screen.fill(x, y, 7, 7)
}

function drawMinimal(screen: Screen, c: CustomSimulatorConfig, s: SimulatorState) {
  screen.text(10, 7, transport(s), 2)
  linkStatus(screen, s, 51, 11)
  screen.frame(6, 32, 53, 24)
  screen.fill(60, 39, 3, 10)
  screen.fill(9, 35, Math.round(s.centralBattery * 47 / 100), 18)
  screen.center(60, s.centralBattery + '%', s.centralBattery === 100 ? 2 : 3)
  if (s.centralCharging) screen.center(84, '+ CHG')
  if (s.layer || !c.centralOptions?.hide_base_layer) {
    screen.fill(11, 106, 46, 1)
    screen.center(123, layerName(s), layerName(s).length <= 5 ? 2 : 1)
  }
}

function drawBold(screen: Screen, c: CustomSimulatorConfig, s: SimulatorState) {
  if (c.centralOptions?.dither_bg !== false) {
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (bayer[4 * (y % 4) + x % 4] < (y < 16 ? 6 : 3)) screen.pixel(x, y)
      }
    }
  }
  screen.fill(2, 9, 64, 52)
  screen.center(14, 'LAYER', 1, false)
  screen.center(32, layerName(s), layerName(s).length <= 5 ? 2 : 1, false)
  screen.frame(3, 69, 62, 42)
  screen.center(74, s.centralBattery + '%', 2)
  battery(screen, 18, 93, s.centralBattery, s.centralCharging)
  screen.frame(3, 116, 62, 35)
  screen.text(10, 126, transport(s), 2)
  linkStatus(screen, s, 51, 130)
}

function urchinDuration({ durationMs }: CustomSimulatorConfig) {
  return durationMs && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 9600
}

function peripheralArt(c: CustomSimulatorConfig, nowMs: number) {
  switch (c.peripheralPreset) {
    case 'static_balloon': return 'balloon'
    case 'static_mountain': return 'mountain'
    case 'random_boot_balloon_mountain': return (c.bootSeed ?? 0) & 1 ? 'mountain' : 'balloon'
    case 'anim_urchin_loop': {
      const duration = urchinDuration(c)
      const index = Math.floor((nowMs % duration) * 12 / duration)
      return 'corro' + String(index + 1).padStart(2, '0')
    }
    default: throw new Error(`Unsupported peripheral preset: ${c.peripheralPreset}`)
  }
}

const styles = new Map<string, (screen: Screen, config: CustomSimulatorConfig, state: SimulatorState) => void>([
  ['default', drawDefault],
  ['compact', drawCompact],
  ['strata', drawStrata],
  ['wpm_gauge', (screen, _, state) => drawGauge(screen, state)],
  ['battery_minimal', drawMinimal],
  ['bold_type', drawBold]
])

export function hasCustomSimulatorStyle(id: string) {
  return styles.has(id)
}

/** nowMs is elapsed playback time. Manual input remains independent of the clock. */
export function renderCustomDisplayFrames(config: CustomSimulatorConfig, state: SimulatorState) {
  const left = new Screen()
  const right = new Screen()
  const draw = styles.get(config.centralStyle)
  if (!draw) throw new Error(`Unsupported central style: ${config.centralStyle}`)
  draw(left, config, state)
  battery(right, 0, 2, state.peripheralBattery, state.peripheralCharging)
  link(right, state.peripheralConnected)
  right.image(20, peripheralArt(config, state.nowMs))
  return { left: left.bytes, right: right.bytes }
}

// rgb_control_overlay.c covers the entire central image. Keep the original
// snapshot untouched so expiry can reveal the latest state without a redraw.
export function composeRgbOverlay(leftFb: Uint8Array, rgbState: RgbOverlayState): Uint8Array {
  if (leftFb.length !== SHARP_MIP_FRAME_BYTES) throw new RangeError('Invalid central framebuffer')
  const screen = new Screen()
  screen.text(2, 6, 'RGB', 2)
  screen.fill(39, 6, 25, 16)
  screen.text(rgbState.on ? 46 : 43, 10, rgbState.on ? 'ON' : 'OFF', 1, false)
  screen.fill(4, 27, 60, 1)
  screen.center(35, rgbEffects[rgbState.effect])
  screen.center(48, (rgbState.effect + 1) + '/4')
  screen.fill(4, 61, 60, 1)

  function bar(y: number, label: string, value: number, max: number, unit: string) {
    const n = Math.min(max, Math.max(0, Math.round(value)))
    const text = n + unit
    screen.text(4, y, label, 2)
    screen.text(66 - text.length * 12, y, text, 2)
    screen.frame(4, y + 19, 60, 5)
    screen.fill(5, y + 20, Math.floor(58 * n / max), 3)
  }
  bar(70, 'H', rgbState.hue, 359, '°')
  bar(99, 'S', rgbState.saturation, 100, '%')
  bar(128, 'B', rgbState.brightness, 100, '%')
  return screen.bytes
}

/** Wake only on visible pose or artwork boundaries, including 25 ms frames at 300 ms/loop. */
export function nextCustomFrameDelay(c: CustomSimulatorConfig, posePeriod: number, nowMs: number) {
  const pose = posePeriod ? posePeriod - nowMs % posePeriod : Infinity
  if (c.peripheralPreset !== 'anim_urchin_loop') return pose
  const duration = urchinDuration(c)
  const elapsed = nowMs % duration
  const next = Math.floor(elapsed * 12 / duration) + 1
  return Math.min(pose, Math.ceil(next * duration / 12) - elapsed)
}
