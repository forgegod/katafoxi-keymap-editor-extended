import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import {
  decodeKeebartFramePixels, getKeebartPresetPreviewFrames, getPairedDisplayPresets, listKeebartPreviewPresetIds
} from '@keymap-editor/keymap-core'
import {
  initialState, instantiatePackedPreset, instantiatePreset, loadSimulator, renderSimulatorFrame, startSimulatorClock, typingMeter
} from './keebart-wasm-simulator'

const here = dirname(fileURLToPath(import.meta.url))
const assets = resolve(here, '../../public/display-previews/wasm')

function bytes(id: string) {
  return Uint8Array.from(readFileSync(resolve(assets, `${id}.wasm`))).buffer
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('records the checked-in bytes, pinned source and artwork credits for all ten modules', () => {
  const manifest = JSON.parse(readFileSync(resolve(assets, 'manifest.json'), 'utf8'))
  const pins = readFileSync(resolve(here, '../../../../scripts/render-keebart-previews.mjs'), 'utf8')
  expect(manifest.modules).toHaveLength(10)
  // Release builds pin the Docker image. Local --native builds record clang --version.
  expect(manifest.toolchain).toMatch(/@sha256:[a-f0-9]{64}$|\bclang version \d+\./)
  expect(manifest.sdk.repository).toBe('Keebart/zmk-config')
  expect(pins).toContain(`pinnedRef: '${manifest.sdk.pinnedRef}'`)
  for (const header of ['mip_preset.h', 'mip_canvas.h']) {
    expect(pins).toContain(`'${header}': '${manifest.sdk.headers[header]}'`)
  }
  for (const theme of getPairedDisplayPresets()) {
    const { id, license } = theme
    const binary = bytes(id)
    const source = getKeebartPresetPreviewFrames(id)!
    const entry = manifest.modules.find((item: { id: string }) => item.id === id)
    expect(entry).toMatchObject({
      id, bytes: binary.byteLength, sha256: createHash('sha256').update(new Uint8Array(binary)).digest('hex'),
      repository: source.repository, pinnedRef: source.pinnedRef, path: source.path,
      license: 'MIT', artwork: license.artwork, attributions: license.attributions
    })
    expect(pins).toContain(`${id}: '${entry.inputSha256}'`)
  }
})

it.each(listKeebartPreviewPresetIds())('renders live defaults and edge states for %s without traps', async id => {
  const render = await instantiatePreset(bytes(id))
  const edge = {
    ...initialState(), layer: 255, mods: 15, locks: 15, profile: 5, peripheralConnected: false,
    centralBattery: 0, centralCharging: true, peripheralBattery: 100, peripheralCharging: true,
    wpm: 255, wpmHistory: Array(12).fill(255), nowMs: 0xffffffff, keyPressCount: 0xffffffff
  }
  const states = [initialState(), edge]
  for (const transport of ['USB', 'BLE', 'Offline'] as const) {
    for (const text of ['A'.repeat(256), '語🌐'.repeat(40)]) {
      states.push({ ...edge, transport, layerName: text, lastKey: text })
    }
  }
  for (const state of states) {
    const pair = render(state)
    expect(atob(pair.left)).toHaveLength(1360)
    expect(atob(pair.right)).toHaveLength(1360)
  }
})

it('discards the live pair when rendering traps', () => {
  const trap = () => { throw new WebAssembly.RuntimeError('unreachable') }
  expect(renderSimulatorFrame(trap, initialState())).toBeUndefined()
})

// Replay the native capture sequence across a single instance, including
// renderer-local state. Compare every bit on both screens at each step.
it.each(listKeebartPreviewPresetIds())('matches the native frames for %s within the sandbox budget', async id => {
  const binary = bytes(id)
  expect(binary.byteLength).toBeLessThanOrEqual(65536)
  const module = new WebAssembly.Module(binary)
  expect(WebAssembly.Module.imports(module)).toEqual([])
  const { memory, state: address, fb_left, fb_right } = new WebAssembly.Instance(module).exports
  for (const pointer of [address, fb_left, fb_right]) {
    expect((pointer as WebAssembly.Global).value).toBeGreaterThanOrEqual(65536)
  }
  expect(() => (memory as WebAssembly.Memory).grow(1)).toThrow()
  const render = await instantiatePreset(binary)
  const frames = getKeebartPresetPreviewFrames(id)!
  const state = initialState()
  state.wpmHistory = [0, 4, 8, 14, 22, 30, 29, 33, 36, 37]
  for (let i = 0; i < frames.left.length; i++) {
    const step = frames.left.length === 2 ? i * 4 : i
    const layer = [0, 0, 0, 1, 2, 0][step]
    const profile = step >= 4 ? 2 : 1
    const wpm = [38, 50, 68, 74, 60, 46][step]
    state.wpmHistory.push(wpm)
    const pair = render({
      ...state, nowMs: 1000 + i * frames.frameDurationMs, keyPressCount: 100 + i,
      column: [6, 8, 5, 7, 2, 1][step], row: [2, 1, 4, 2, 0, 2][step],
      lastKey: ['H', 'I', 'SPACE', 'LEFT', '2', 'A'][step],
      layer, layerName: ['BASE', 'NAV', 'NUM'][layer], mods: [0, 2, 0, 1, 4, 0][step],
      profile, computer: profile, computerCount: 2, wpm,
      peripheralConnected: frames.left.length !== 2 || i === 0
    })
    expect(pair).toEqual({ left: frames.left[i], right: frames.right[i] })
  }
})

it('changes actual pixels for each control independently, clearing stale strings and frames', async () => {
  const render = await instantiatePreset(bytes('keebart_horizon'))
  const state = { ...initialState(), layerName: 'BASE' }
  const baseline = render(state)
  for (const change of [
    { layerName: 'NAV' }, { layer: 1 }, { mods: 1 }, { locks: 8 }, { transport: 'USB' },
    { transport: 'Offline' }, { profile: 5 }, { lastKey: 'K' }, { centralBattery: 10 }
  ] as const) {
    const { left } = render({ ...state, ...change })
    expect(decodeKeebartFramePixels(left)).not.toEqual(decodeKeebartFramePixels(baseline.left))
  }
  expect(render({ ...state, peripheralConnected: false }).right).not.toBe(baseline.right)
  render({ ...state, lastKey: 'A'.repeat(100), layerName: '🌐'.repeat(40) })
  expect(render(state)).toEqual(baseline)
})

it('updates the last key and bounded speed history without retaining text', () => {
  const press = typingMeter()
  const state = initialState()
  for (let i = 0; i < 12; i++) press('a', i * 100, state)
  expect(state).toMatchObject({ lastKey: 'A', keyPressCount: 12, wpm: 29 })
  expect(state.wpmHistory).toHaveLength(10)
  press(' ', 7000, state)
  expect(state).toMatchObject({ lastKey: 'SPACE', keyPressCount: 13, wpm: 2 })
  expect(state.wpmHistory.at(-1)).toBe(2)
})

it('rejects unknown ids before fetch and falls back on network, HTTP or WASM failure', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response('invalid'))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  expect(await loadSimulator('../unknown', signal)).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  for (let i = 0; i < 3; i++) expect(await loadSimulator('vim', signal)).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(3)
})

it.each([-1, 0, NaN, Infinity])('does not schedule an invalid clock delay of %s', delay => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const stop = startSimulatorClock('always', false, vi.fn(), () => delay)
  try {
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    stop?.()
  }
})

it('ticks only animated modes, freezes hidden time and stops on cleanup or reduced motion', () => {
  vi.useFakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const tick = vi.fn()
  startSimulatorClock('events', false, tick)
  startSimulatorClock('always', true, tick)
  vi.advanceTimersByTime(1000)
  expect(tick).not.toHaveBeenCalled()
  const close = startSimulatorClock('balanced', false, tick)
  vi.advanceTimersByTime(200)
  expect(tick.mock.calls).toEqual([[200]])
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(1000)
  expect(tick).toHaveBeenCalledTimes(1)
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(200)
  expect(tick).toHaveBeenCalledTimes(2)
  close?.()
  const stop = startSimulatorClock('always', false, tick)
  vi.advanceTimersByTime(200)
  stop?.()
  vi.advanceTimersByTime(1000)
  expect(tick).toHaveBeenCalledTimes(6)
})

it('keeps packed snapshots independent of later WASM renders without encoding them', async () => {
  const binary = bytes('keebart_horizon')
  const baseline = (await instantiatePreset(binary))(initialState())
  const render = await instantiatePackedPreset(binary)
  const encode = vi.spyOn(globalThis, 'btoa')
  const snapshot = render(initialState())
  render({ ...initialState(), centralBattery: 0, peripheralConnected: false })
  expect(encode).not.toHaveBeenCalled()
  for (const side of ['left', 'right'] as const) {
    expect(snapshot[side]).toEqual(Uint8Array.from(atob(baseline[side]), c => c.charCodeAt(0)))
  }
})
