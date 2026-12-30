import { readFileSync } from 'node:fs'
import { flushSync, mount, unmount, type ComponentProps } from 'svelte'
import { fromStore, writable } from 'svelte/store'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { decodeSharpMipFramePixels, getPairedDisplayPresets } from '@keymap-editor/keymap-core'
import * as wasm from '../../keebart-wasm-simulator'
import { composeRgbOverlay, renderCustomDisplayFrames } from '../../sharp-mip-simulator'
import LiveSimulator from './LiveSimulator.svelte'

type Combination = ComponentProps<typeof LiveSimulator>['combination']
const custom = {
  kind: 'custom', centralStyle: 'default', peripheralPreset: 'anim_urchin_loop', durationMs: 1200,
  centralAddons: ['raw_hid_telemetry'], bongoCat: true
} as const
const paired = { kind: 'paired', theme: getPairedDisplayPresets().find(p => p.id === 'keebart_horizon')! } as const
let root: HTMLElement
let instance: ReturnType<typeof mount>
const paints = new Map<string, Uint8Array>()
const left = () => paints.get('left')!
const right = () => paints.get('right')!

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  root = document.createElement('div')
  document.body.appendChild(root)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: ({ data }: ImageData) => {
        const ink = new Uint8Array(68 * 160)
        for (let i = 0; i < ink.length; i++) ink[i] = Number(!data[4 * i])
        paints.set(this.dataset.side!, ink)
      }
    } as unknown as CanvasRenderingContext2D
  })
})

afterEach(() => {
  if (root.isConnected) unmount(instance)
  root.remove()
  paints.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function open(initial: Combination, enabled = true, rgbOverlayTimeoutMs = 900) {
  const selection = fromStore(writable(initial))
  const playing = fromStore(writable(false))
  const inverted = fromStore(writable(false))
  const reduced = fromStore(writable(false))
  instance = mount(LiveSimulator, {
    target: root,
    props: {
      get combination() { return selection.current },
      get playing() { return playing.current },
      get reducedMotion() { return reduced.current },
      get inverted() { return inverted.current },
      layers: ['Base', 'Nav'], rotate180: false,
      rgbOverlayEnabled: enabled, rgbOverlayTimeoutMs
    }
  })
  flushSync()
  return { selection, playing, inverted, reduced }
}

function click(text: string) {
  Array.from(root.querySelectorAll('button')).find(b => b.textContent?.includes(text))!.click()
  flushSync()
}

function advance(ms: number) {
  vi.advanceTimersByTime(ms)
  flushSync()
}

it('opens Custom without a fetch, wraps full details and keeps secondary inputs collapsed', () => {
  const description = 'A complete description for both displays. '.repeat(5).trim()
  open({ ...custom, name: 'Split', tagline: 'A complete tagline', description }, false)
  expect(fetch).not.toHaveBeenCalled()
  expect(root.querySelector('[aria-label="Live simulator"]')?.getAttribute('aria-expanded')).toBe('true')
  for (const text of ['Split', 'Left · Central / Right · Peripheral', 'A complete tagline', description,
    'Live layout preview', 'Sample host data', 'Live typing', 'Active layer', 'Press Space']) {
    expect(root.textContent).toContain(text)
  }
  expect(root.textContent).not.toContain('Test RGB overlay')
  const more = root.querySelector('details')!
  expect(more.open).toBe(false)
  expect(more.querySelector('summary')?.textContent).toBe('More simulator inputs')
  for (const text of ['Typing speed', 'Held modifiers', 'Locks', 'BLE profile', 'Peripheral connected']) {
    expect(more.textContent).toContain(text)
  }
})

it.each([custom, paired])('restores the latest paused $kind frame after repeated RGB tests', async combination => {
  if (combination.kind === 'paired') {
    const bytes = readFileSync('public/display-previews/wasm/keebart_horizon.wasm')
    vi.mocked(fetch).mockResolvedValue(new Response(bytes))
  }
  open(combination)
  await vi.waitFor(() => expect(root.querySelectorAll('canvas[data-frame="live"]')).toHaveLength(2))
  const baseline = left()
  const peripheral = right()
  click('Test RGB overlay')
  const overlay = composeRgbOverlay(new Uint8Array(1360), {
    on: true, effect: 0, hue: 30, saturation: 100, brightness: 40
  })
  expect(left()).toEqual(decodeSharpMipFramePixels(overlay))
  expect(right()).toEqual(peripheral)
  advance(600)
  click('Test RGB overlay')
  const second = left()
  expect(root.textContent).toContain('BREATHE')
  click('Press Space')
  expect(root.textContent).toContain('Last key SPACE')
  advance(899)
  expect(left()).toEqual(second)
  advance(1)
  expect(left()).not.toEqual(second)
  expect(left()).not.toEqual(baseline)
  expect(root.textContent).not.toContain('BREATHE')
  if (combination.kind === 'custom') {
    const state = { ...wasm.initialState(), layerName: 'Base' }
    wasm.typingMeter()(' ', 0, state)
    expect(left()).toEqual(decodeSharpMipFramePixels(renderCustomDisplayFrames(custom, state).left))
  }
})

it.each([-1, 0, NaN, Infinity])('uses 2000 ms for an invalid RGB timeout of %s', timeout => {
  open(custom, true, timeout)
  const baseline = left()
  click('Test RGB overlay')
  advance(1999)
  expect(root.textContent).toContain('SOLID')
  expect(left()).not.toEqual(baseline)
  advance(1)
  expect(left()).toEqual(baseline)
})

it('preserves the Custom RGB deadline through playback and inversion changes', () => {
  const { playing, inverted } = open(custom)
  const baseline = left()
  click('Test RGB overlay')
  const overlay = left()
  advance(200)
  playing.current = true
  flushSync()
  advance(300)
  expect(left()).toEqual(overlay)
  inverted.current = true
  flushSync()
  advance(399)
  expect(left()).toEqual(overlay.map(bit => bit ^ 1))
  advance(1)
  expect(left()).toEqual(baseline.map(bit => bit ^ 1))
})

it('freezes Urchin for hidden tabs, pause and reduced motion while manual changes still render', () => {
  const { playing, reduced } = open(custom)
  const first = right()
  advance(200)
  expect(right()).toBe(first)
  playing.current = true
  flushSync()
  advance(99)
  expect(right()).toBe(first)
  advance(1)
  const second = right()
  expect(second).not.toEqual(first)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  advance(800)
  expect(right()).toBe(second)
  reduced.current = true
  flushSync()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  advance(800)
  expect(right()).toBe(second)
  const before = left()
  click('Press Space')
  expect(left()).not.toEqual(before)
  const after = left()
  advance(500)
  expect(left()).toBe(after)
})

it('invalidates pending loads and expiry on selection, collapse and unmount', async () => {
  type Renderer = Awaited<ReturnType<typeof wasm.loadPackedSimulator>>
  let resolve!: (render: Renderer) => void
  const load = new Promise<Renderer>(done => { resolve = done })
  const pending = vi.spyOn(wasm, 'loadPackedSimulator').mockReturnValueOnce(load)
  const { selection } = open(paired)
  expect(root.textContent).toContain(paired.theme.description)
  selection.current = custom
  flushSync()
  expect(pending.mock.calls[0][1].aborted).toBe(true)
  const obsolete = vi.fn()
  resolve(obsolete)
  await load
  flushSync()
  expect(obsolete).not.toHaveBeenCalled()
  click('Test RGB overlay')
  advance(600)
  selection.current = { ...custom, centralStyle: 'compact', bongoCat: false }
  flushSync()
  expect(root.textContent).not.toContain('SOLID')
  click('Test RGB overlay')
  advance(300)
  expect(root.textContent).toContain('BREATHE')
  click('Live simulator')
  expect(root.querySelector('canvas')).toBeNull()
  advance(0) // Drain the DOM click task, leaving any pending overlay timeout visible.
  expect(vi.getTimerCount()).toBe(0)
  click('Live simulator')
  click('Test RGB overlay')
  advance(0)
  expect(vi.getTimerCount()).toBe(1)
  await unmount(instance)
  root.remove()
  expect(vi.getTimerCount()).toBe(0)
})
