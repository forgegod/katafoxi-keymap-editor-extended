import { getKeebartPresetPreviewFrames, SHARP_MIP_FRAME_BYTES, type KeebartPresetPreviewFrames } from '@keymap-editor/keymap-core'

export const modifiers = { Ctrl: 1, Shift: 2, Alt: 4, GUI: 8 }
export const locks = { Caps: 2, Num: 1, Scroll: 4, 'Caps Word': 8 }
export const transports = { USB: 0, BLE: 1, Offline: 2 }

export interface SimulatorState {
  centralBattery: number
  centralCharging: boolean
  peripheralBattery: number
  peripheralCharging: boolean
  peripheralConnected: boolean
  transport: keyof typeof transports
  profile: number
  layer: number
  layerName: string
  mods: number
  locks: number
  lastKey: string
  keyPressCount: number
  wpm: number
  wpmHistory: number[]
  nowMs: number
  column?: number
  row?: number
  computer?: number
  computerCount?: number
}

export function initialState(): SimulatorState {
  return {
    centralBattery: 82, centralCharging: false, peripheralBattery: 71,
    peripheralCharging: false, peripheralConnected: true, transport: 'BLE', profile: 1,
    layer: 0, layerName: '', mods: 0, locks: 0, lastKey: '', keyPressCount: 0,
    wpm: 0, wpmHistory: [], nowMs: 0
  }
}

// Estimate a five-second typing rate (five characters per word). Keep only
// timestamps and the latest label, never a transcript or a sequence of keys.
export function typingMeter() {
  let presses: number[] = []
  return (key: string, time: number, state: SimulatorState) => {
    presses = presses.filter(t => time - t < 5000)
    presses.push(time)
    state.lastKey = key === ' ' ? 'SPACE' : key.toUpperCase()
    state.keyPressCount++
    state.wpm = Math.min(255, Math.round(presses.length * 12 / 5))
    state.wpmHistory = [...state.wpmHistory.slice(-9), state.wpm]
  }
}

const encoder = new TextEncoder()

// wasm32 ksm_state_t, checked by static assertions in build-keebart-wasm.mjs.
// Clear padding and string tails on every render. encodeInto stops before
// splitting a UTF-8 character and leaves the reserved NUL byte intact.
function writeState(bytes: Uint8Array, s: SimulatorState) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const slot = s.profile - 1
  const bit = 1 << slot
  bytes.fill(0)
  bytes.set([
    s.centralBattery, +s.centralCharging, s.peripheralBattery, +s.peripheralCharging,
    +s.peripheralConnected, transports[s.transport], slot, 0b111 | bit,
    s.transport === 'BLE' ? bit : 0, s.layer, s.mods, s.locks, s.wpm
  ])
  const samples = s.wpmHistory.slice(-10)
  bytes.set(samples, 23 - samples.length)
  view.setUint32(24, s.nowMs, true)
  encoder.encodeInto(s.layerName, bytes.subarray(28, 60))
  encoder.encodeInto(s.lastKey, bytes.subarray(61, 84))
  bytes[85] = s.computer ?? 0
  bytes[86] = s.computerCount ?? 0
  view.setUint32(120, s.keyPressCount, true)
  bytes[124] = s.column ?? 255
  bytes[125] = s.row ?? 255
}

type Render = (frame: number, state: number) => void
interface PresetExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  state: WebAssembly.Global
  fb_left: WebAssembly.Global
  fb_right: WebAssembly.Global
  ksm_preset_render_left: Render
  ksm_preset_render_right: Render
}

export async function instantiatePackedPreset(bytes: ArrayBuffer, signal?: AbortSignal) {
  if (bytes.byteLength > 64 * 1024) throw new RangeError('Oversized display preset')
  const module = await WebAssembly.compile(bytes)
  // Compilation is asynchronous. Never instantiate an obsolete selection.
  signal?.throwIfAborted()
  const instance = new WebAssembly.Instance(module, {})
  const wasm = instance.exports as PresetExports
  const buffer = wasm.memory.buffer
  const state = new Uint8Array(buffer, wasm.state.value, 128)
  const left = new Uint8Array(buffer, wasm.fb_left.value, SHARP_MIP_FRAME_BYTES)
  const right = new Uint8Array(buffer, wasm.fb_right.value, SHARP_MIP_FRAME_BYTES)

  // Snapshot both outputs before the next render reuses the WASM memory.
  function draw(frame: Uint8Array, render: Render) {
    frame.fill(0)
    render(frame.byteOffset, state.byteOffset)
    return frame.slice()
  }

  return (input: SimulatorState) => {
    writeState(state, input)
    return {
      left: draw(left, wasm.ksm_preset_render_left),
      right: draw(right, wasm.ksm_preset_render_right)
    }
  }
}

type PackedRenderer = Awaited<ReturnType<typeof instantiatePackedPreset>>

function asBase64(render: PackedRenderer) {
  return (input: SimulatorState) => {
    const { left, right } = render(input)
    return { left: btoa(String.fromCharCode(...left)), right: btoa(String.fromCharCode(...right)) }
  }
}

export async function instantiatePreset(bytes: ArrayBuffer) {
  return asBase64(await instantiatePackedPreset(bytes))
}

// A trap can occur after many successful frames, including between halves.
// Discard the whole pair so PairedScreen can resume its synchronized recording.
export function renderSimulatorFrame<T>(
  render: (input: SimulatorState) => T,
  input: SimulatorState
) {
  try {
    return render(input)
  } catch {
    return undefined
  }
}

// The production Worker in apps/cloudflare forwards the API's CSP, including
// script-src 'self' 'wasm-unsafe-eval'. A stricter policy without WASM
// compilation permission rejects instantiate and falls back to recorded frames.
export async function loadPackedSimulator(id: string, signal: AbortSignal) {
  if (!getKeebartPresetPreviewFrames(id)) return null
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}display-previews/wasm/${id}.wasm`, { signal, redirect: 'error' })
    if (!response.ok) return null
    const bytes = await response.arrayBuffer()
    return signal.aborted ? null : await instantiatePackedPreset(bytes, signal)
  } catch {
    // Includes disabled WebAssembly, offline/cache misses and invalid assets.
    return null
  }
}

export async function loadSimulator(id: string, signal: AbortSignal) {
  const render = await loadPackedSimulator(id, signal)
  return render ? asBase64(render) : null
}

export function startSimulatorClock(
  mode: KeebartPresetPreviewFrames['animationMode'],
  reducedMotion: boolean,
  advance: (deltaMs: number) => void,
  nextDelay?: () => number
) {
  if (mode === 'events' || reducedMotion) return
  const period = mode === 'balanced' ? 200 : 50
  let timer: ReturnType<typeof setTimeout>
  function schedule() {
    const delay = nextDelay ? nextDelay() : period
    if (!Number.isFinite(delay) || delay <= 0) return
    const start = performance.now()
    timer = setTimeout(() => {
      advance(Math.max(delay, Math.round(performance.now() - start)))
      schedule()
    }, delay)
  }
  function sync() {
    clearTimeout(timer)
    if (!document.hidden) schedule()
  }
  sync()
  document.addEventListener('visibilitychange', sync)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', sync)
  }
}
