import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import {
  decodeKeebartFramePixels, getKeebartPresetPreviewFrames, listKeebartPreviewPresetIds
} from '@keymap-editor/keymap-core'
import {
  initialState, instantiatePreset, loadSimulator, startSimulatorClock, typingMeter
} from './keebart-wasm-simulator'

function bytes(id: string) {
  return Uint8Array.from(readFileSync(`public/display-previews/wasm/${id}.wasm`)).buffer
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// Replay the native capture sequence across a single instance, including
// renderer-local state. Compare every bit on both screens at each step.
it.each(listKeebartPreviewPresetIds())('matches the native frames for %s within the sandbox budget', async id => {
  const binary = bytes(id)
  expect(binary.byteLength).toBeLessThanOrEqual(65536)
  const module = new WebAssembly.Module(binary)
  expect(WebAssembly.Module.imports(module)).toEqual([])
  const { memory } = new WebAssembly.Instance(module).exports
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
