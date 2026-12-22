import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  validateDisplayCatalog,
  type DeclaredDisplayState,
  type DisplayCatalog,
  type DisplaySlot
} from '@keymap-editor/keymap-core'
import { DISPLAY_REFLASH_NOTICE, type StagedDisplayConfig } from '../../display-combinations'
import KeyboardLayout from '../Keyboard/KeyboardLayout.svelte'
import DisplayCombinationsPanel from './DisplayCombinationsPanel.svelte'

vi.mock('../../context', async importOriginal => {
  const actual = await importOriginal<typeof import('../../context')>()
  return {
    ...actual,
    getSearchContext: () => ({
      current: {
        getSearchTargets: () => [],
        sources: {}
      }
    }),
    getDefinitionsContext: () => ({ current: null })
  }
})

// happy-dom comment nodes are not `instanceof Comment`.
const happyComment = document.createComment('')
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: Object.getPrototypeOf(happyComment).constructor
  })
}

function makeCatalog(overrides: Partial<{ rotation_supported: number[] }> = {}): DisplayCatalog {
  return validateDisplayCatalog({
    schemaVersion: 1,
    capability: {
      driver: 'sharp_mip',
      width_px: 68,
      height_px: 160,
      orientation: 'portrait',
      split: true,
      rotation_supported: overrides.rotation_supported ?? [0, 180],
      zmk_version: 'v0.3',
      lvgl_version: 8
    },
    kconfig: {
      presetPrefix: 'CONFIG_SHARP_MIP_PRESET_',
      invertedSymbol: 'CONFIG_SHARP_MIP_WIDGET_INVERTED',
      durationMsSymbol: 'CONFIG_SHARP_MIP_ART_DURATION_MS',
      rotate180Symbol: 'CONFIG_SHARP_MIP_ROTATE_180'
    },
    presets: [
      {
        id: 'status-static',
        label: 'Status Static',
        role: 'central',
        mode: 'static',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_STATUS_STATIC',
        frameCount: 1,
        estimatedFlashBytes: 4096,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
        sourceFork: 'example/widgets',
        pinnedRef: 'def5678',
        license: { code: 'MIT', artwork: 'CC0-1.0', cleared: true }
      },
      {
        id: 'bongo-cat',
        label: 'Bongo Cat',
        role: 'central',
        mode: 'reactive_wpm',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_BONGO_CAT',
        frameCount: 4,
        defaultDurationMs: 1200,
        estimatedFlashBytes: 18432,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
        license: { code: 'MIT', artwork: 'CC-BY-4.0', cleared: true }
      },
      {
        id: 'boot-random',
        label: 'Random Boot Set',
        role: 'peripheral',
        mode: 'random_boot',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_BOOT_RANDOM',
        frameCount: 3,
        defaultDurationMs: 400,
        estimatedFlashBytes: 32768,
        flashWarning: true,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
        sourceFork: 'example/gallery',
        pinnedRef: '11223344',
        license: { code: 'MIT', artwork: 'CC-BY-4.0', cleared: true }
      },
      {
        id: 'urchin-wave',
        label: 'Urchin Wave',
        role: 'peripheral',
        mode: 'animation',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_URCHIN_WAVE',
        frameCount: 4,
        defaultDurationMs: 300,
        estimatedFlashBytes: 12288,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
        license: { code: 'Apache-2.0', artwork: 'CC0-1.0', cleared: true }
      },
      {
        id: 'gallery-slideshow',
        label: 'Slideshow Loop',
        role: 'peripheral',
        mode: 'slideshow',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_SLIDESHOW',
        frameCount: 4,
        defaultDurationMs: 500,
        estimatedFlashBytes: 24576,
        supportsInvert: false,
        reflashRequired: true,
        requiresLvgl: 8,
        license: { code: 'Apache-2.0', artwork: 'CC0-1.0', cleared: true }
      }
    ]
  })
}

function makeDeclared(overrides: Partial<DeclaredDisplayState> = {}): DeclaredDisplayState {
  return {
    driver: 'sharp_mip',
    width_px: 68,
    height_px: 160,
    orientation: 'portrait',
    split: true,
    rotation_deg: 0,
    zmk_version: 'v0.3',
    lvgl_version: 8,
    source: 'x_displays',
    ...overrides
  }
}

function stubMatchMedia(reducedMotion: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      media: query,
      onchange: null,
      addEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb)
      },
      removeEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb)
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false
    }))
  )
}

function findButton(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    el => (el.getAttribute('aria-label') ?? el.textContent?.trim()) === label
  )
  expect(found, `button "${label}"`).toBeDefined()
  return found!
}

function clickTab(label: string) {
  const tab = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    el => el.textContent?.trim() === label
  )
  expect(tab, `tab "${label}"`).toBeDefined()
  tab!.click()
  flushSync()
}

function clickPreset(title: string) {
  const card = [...document.querySelectorAll<HTMLButtonElement>('.display-preset-card')].find(
    el => el.querySelector('.display-preset-title')?.textContent?.trim() === title
  )
  expect(card, `preset "${title}"`).toBeDefined()
  card!.click()
  flushSync()
}

describe('DisplayCombinationsPanel', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    stubMatchMedia(false)
    target = document.createElement('div')
    document.body.appendChild(target)
    modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    target.appendChild(modalRoot)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('uses an outline launcher button and opens the modal dialog', async () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog: makeCatalog(), declared: makeDeclared() }
    })
    flushSync()
    const launcher = findButton('Displays')
    expect(launcher.classList.contains('ui-btn')).toBe(true)
    expect(launcher.getAttribute('data-variant')).toBe('outline')
    launcher.click()
    flushSync()
    await tick()
    const dialog = modalRoot.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(modalRoot.textContent).toContain('Display combinations')
  })

  it('shows unavailable state and disables staging when declared is null or mismatched', async () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog: makeCatalog(), declared: null, open: true }
    })
    flushSync()
    await tick()
    const alert = modalRoot.querySelector('[aria-label="Display presets unavailable"]')
    expect(alert?.textContent).toContain('Missing declared display metadata')
    expect(findButton('Stage display config').disabled).toBe(true)

    unmount(view)
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared({ driver: 'ssd1306' }),
        open: true
      }
    })
    flushSync()
    await tick()
    expect(
      modalRoot.querySelector('[aria-label="Display presets unavailable"]')?.textContent
    ).toContain('Display driver mismatch')
    expect(findButton('Stage display config').disabled).toBe(true)
  })

  it('skips unavailable initial presets and disables their cards for both roles', () => {
    const catalog = makeCatalog()
    catalog.presets[0].implemented = false
    catalog.presets.find(p => p.id === 'boot-random')!.license.cleared = false
    const onStage = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog, declared: makeDeclared(), open: true, onStage,
        initialCentralPresetId: catalog.presets[0].id, initialPeripheralPresetId: 'boot-random'
      }
    })
    flushSync()
    const disabled = modalRoot.querySelectorAll('.display-preset-card:disabled')
    expect(disabled).toHaveLength(2)
    expect(disabled[0].textContent).toContain('Not implemented')
    expect(disabled[1].textContent).toContain('License pending')
    findButton('Stage display config').click()
    expect(onStage.mock.calls[0][0].centralPresetId).toBeNull()
    expect(onStage.mock.calls[0][0].peripheralPresetId).not.toBe('boot-random')
  })

  it('filters presets across all tabs and highlights flash warnings and provenance', async () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog: makeCatalog(), declared: makeDeclared(), open: true }
    })
    flushSync()
    await tick()

    const tabs = [...modalRoot.querySelectorAll('[role="tab"]')].map(el => el.textContent?.trim())
    expect(tabs).toEqual(['All', 'Static', 'Random boot', 'Animated', 'Slideshow'])

    expect(modalRoot.textContent).toContain('High flash')
    expect(modalRoot.textContent).toContain('Ref: def5678')
    expect(modalRoot.textContent).toContain('Source: example/widgets')
    expect(modalRoot.textContent).toContain('Code: MIT')

    const realCards = () => modalRoot.querySelectorAll('.display-preset-card:not([data-role-none])')
    clickTab('Static')
    expect(realCards()).toHaveLength(1)
    expect(modalRoot.textContent).toContain('No peripheral presets match this filter.')

    clickTab('Animated')
    expect(realCards()).toHaveLength(2)
    expect(modalRoot.textContent).toContain('Urchin Wave')
    expect(modalRoot.textContent).toContain('Bongo Cat')

    clickTab('Slideshow')
    expect(realCards()).toHaveLength(1)
    expect(modalRoot.textContent).toContain('Slideshow Loop')
  })

  it('animates urchin wave, slideshow, random boot, and bongo cat previews and supports Play/Pause', async () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        open: true,
        initialCentralPresetId: 'bongo-cat',
        initialPeripheralPresetId: 'urchin-wave'
      }
    })
    flushSync()
    await tick()

    const centralPreview = () => modalRoot.querySelector('.mip-preview[data-role="central"]')!
    const peripheralPreview = () => modalRoot.querySelector('.mip-preview[data-role="peripheral"]')!

    expect(centralPreview().getAttribute('data-preview-kind')).toBe('bongo_cat')
    expect(peripheralPreview().getAttribute('data-preview-kind')).toBe('urchin')
    expect(centralPreview().getAttribute('data-frame')).toBe('0')

    // Change total duration to 1600ms (4 frames -> 400ms/frame on both animated previews).
    const durationInput = modalRoot.querySelector<HTMLInputElement>(
      '[aria-label="Total duration (ms)"]'
    )!
    durationInput.value = '1600'
    durationInput.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    vi.advanceTimersByTime(400)
    flushSync()
    expect(centralPreview().getAttribute('data-frame')).toBe('1')
    expect(centralPreview().getAttribute('aria-label')).toContain('TAP L')
    expect(peripheralPreview().getAttribute('data-frame')).toBe('1')

    // Pause stops playback.
    findButton('Pause preview').click()
    flushSync()
    vi.advanceTimersByTime(2000)
    flushSync()
    expect(centralPreview().getAttribute('data-frame')).toBe('1')
    expect(peripheralPreview().getAttribute('data-frame')).toBe('1')

    // Slideshow (500ms total / 4 frames = 125ms/frame) and random boot (400ms / 3 = 133ms/frame).
    clickPreset('Slideshow Loop')
    expect(peripheralPreview().getAttribute('data-preview-kind')).toBe('slideshow')
    expect(peripheralPreview().textContent).toContain('1/4')
    findButton('Play preview').click()
    flushSync()
    vi.advanceTimersByTime(125)
    flushSync()
    expect(peripheralPreview().textContent).toContain('2/4')

    clickPreset('Random Boot Set')
    expect(peripheralPreview().getAttribute('data-preview-kind')).toBe('random_boot')
    expect(peripheralPreview().textContent).toContain('BOOT')
    vi.advanceTimersByTime(135)
    flushSync()
    expect(peripheralPreview().getAttribute('data-frame')).toBe('1')
  })

  it('respects prefers-reduced-motion: reduce by starting paused', async () => {
    stubMatchMedia(true)
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        open: true,
        initialPeripheralPresetId: 'urchin-wave'
      }
    })
    flushSync()
    await tick()

    expect(modalRoot.textContent).toContain('Reduced motion is active')
    const peripheral = modalRoot.querySelector('.mip-preview[data-role="peripheral"]')!
    expect(peripheral.getAttribute('data-playing')).toBe('false')
    vi.advanceTimersByTime(2000)
    flushSync()
    expect(peripheral.getAttribute('data-frame')).toBe('0')

    // User can still explicitly press Play.
    findButton('Play preview').click()
    flushSync()
    expect(peripheral.getAttribute('data-playing')).toBe('true')
  })

  it('toggles polarity and 180-degree rotation live and stages deterministic Kconfig diff', async () => {
    const onStage = vi.fn<(staged: StagedDisplayConfig) => void>()
    const onClose = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared({ rotation_deg: 180 }),
        currentKconfigLines: ['CONFIG_SHARP_MIP_ROTATE_180=n', 'CONFIG_SHARP_MIP_PRESET_OLD=y'],
        open: true,
        initialCentralPresetId: 'status-static',
        initialPeripheralPresetId: 'urchin-wave',
        onStage,
        onClose
      }
    })
    flushSync()
    await tick()

    const central = modalRoot.querySelector('.mip-preview[data-role="central"]')!
    // Explicit Kconfig =n wins over declared rotation_deg: 180.
    expect(central.getAttribute('data-rotation')).toBe('0')

    // Toggle 180° rotation and dark background (invert) live.
    findButton('Rotate 180°').click()
    flushSync()
    expect(central.getAttribute('data-rotation')).toBe('180')
    expect(central.querySelector('.is-rotated-180')).not.toBeNull()

    findButton('Dark background').click()
    flushSync()
    expect(central.getAttribute('data-inverted')).toBe('true')

    const diffText = modalRoot.querySelector('pre[aria-label="Staged Kconfig diff"]')?.textContent ?? ''
    expect(diffText).toContain('- CONFIG_SHARP_MIP_PRESET_OLD=y')
    expect(diffText).toContain('+ CONFIG_SHARP_MIP_PRESET_STATUS_STATIC=y')
    expect(diffText).toContain('+ CONFIG_SHARP_MIP_PRESET_URCHIN_WAVE=y')
    expect(diffText).toContain('+ CONFIG_SHARP_MIP_WIDGET_INVERTED=y')
    expect(diffText).toContain('+ CONFIG_SHARP_MIP_ROTATE_180=y')
    expect(modalRoot.textContent).toContain(DISPLAY_REFLASH_NOTICE)

    const stageBtn = findButton('Stage display config')
    expect(stageBtn.getAttribute('data-variant')).toBe('accent')
    stageBtn.click()
    flushSync()

    expect(onStage).toHaveBeenCalledTimes(1)
    expect(onStage.mock.calls[0][0].notice).toBe(DISPLAY_REFLASH_NOTICE)
    expect(modalRoot.querySelector('[aria-label="Display config staged"]')).not.toBeNull()

    // Cancel closes modal.
    findButton('Cancel').click()
    flushSync()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(modalRoot.querySelector('[role="dialog"]')).toBeNull()
  })

  it('disables staging when frame duration is invalid', async () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        open: true,
        initialPeripheralPresetId: 'urchin-wave'
      }
    })
    flushSync()
    await tick()

    const durationInput = modalRoot.querySelector<HTMLInputElement>(
      '[aria-label="Total duration (ms)"]'
    )!
    durationInput.value = '0'
    durationInput.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    expect(modalRoot.querySelector('[role="alert"]')?.textContent).toContain('300 and 600000 ms')
    expect(findButton('Stage display config').disabled).toBe(true)
  })

  it('does not flag false unstaged changes when reopening after staging blank default duration', async () => {
    const onStage = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        open: true,
        initialPeripheralPresetId: 'urchin-wave',
        onStage
      }
    })
    flushSync()
    await tick()

    const durationInput = modalRoot.querySelector<HTMLInputElement>(
      '[aria-label="Total duration (ms)"]'
    )!
    durationInput.value = ''
    durationInput.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    findButton('Stage display config').click()
    flushSync()
    expect(onStage).toHaveBeenCalledTimes(1)
    const stagedCfg = onStage.mock.calls[0][0]
    expect(stagedCfg.options.durationMs).toBeUndefined()

    // Simulate closing and reopening with the staged config retained.
    unmount(view)
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        open: true,
        staged: stagedCfg,
        initialPeripheralPresetId: 'urchin-wave',
        onStage
      }
    })
    flushSync()
    await tick()

    expect(modalRoot.textContent).not.toContain('Unstaged changes')
    expect(findButton('Done')).toBeTruthy()
  })
})

describe('KeyboardLayout optional displaySlots', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
  })

  it('hides replaced positions and renders compact SharpMipPreview overlays in key units', () => {
    const slots: DisplaySlot[] = [
      {
        role: 'central',
        driver: 'sharp_mip',
        width_px: 68,
        height_px: 160,
        orientation: 'portrait',
        rotation_deg: 180,
        x: 2,
        y: 0,
        w: 1,
        h: 2,
        replaces_positions: [1]
      }
    ]
    view = mount(KeyboardLayout, {
      target,
      props: {
        layout: [
          { x: 0, y: 0, row: 0, col: 0 },
          { x: 1, y: 0, row: 0, col: 1 },
          { x: 2, y: 0, row: 0, col: 2 }
        ],
        bindings: [
          { value: '&kp', params: [{ value: 'A', params: [] }] },
          { value: '&kp', params: [{ value: 'B', params: [] }] },
          { value: '&kp', params: [{ value: 'C', params: [] }] }
        ],
        onUpdate: () => {},
        displaySlots: slots
      }
    })
    flushSync()

    // Key index 1 is hidden because replaces_positions includes 1.
    expect(target.querySelectorAll('.key')).toHaveLength(2)
    const overlay = target.querySelector<HTMLElement>('.display-slot-overlay')
    expect(overlay).not.toBeNull()
    expect(overlay?.getAttribute('data-display-slot-role')).toBe('central')
    // x = 2 * (65 + 5) = 140px, y = 0px, w = 65px, h = 2 * 65 + 5 = 135px
    expect(overlay?.style.left).toBe('140px')
    expect(overlay?.style.top).toBe('0px')
    expect(overlay?.style.width).toBe('65px')
    expect(overlay?.style.height).toBe('135px')

    const preview = overlay?.querySelector('.mip-preview')
    expect(preview?.getAttribute('data-compact')).toBe('true')
    expect(preview?.getAttribute('data-rotation')).toBe('180')
  })

  it('keeps existing behavior unchanged when displaySlots is omitted', () => {
    view = mount(KeyboardLayout, {
      target,
      props: {
        layout: [
          { x: 0, y: 0, row: 0, col: 0 },
          { x: 1, y: 0, row: 0, col: 1 }
        ],
        bindings: [
          { value: '&kp', params: [{ value: 'A', params: [] }] },
          { value: '&kp', params: [{ value: 'B', params: [] }] }
        ],
        onUpdate: () => {}
      }
    })
    flushSync()
    expect(target.querySelectorAll('.key')).toHaveLength(2)
    expect(target.querySelector('.display-slot-overlay')).toBeNull()
  })
})
