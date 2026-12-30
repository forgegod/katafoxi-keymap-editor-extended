import { flushSync, mount, tick, unmount } from 'svelte'
import { fromStore, writable } from 'svelte/store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decodePreviewFramePath,
  getSharpMipDisplayCatalog,
  getSharpMipPreviewFrame,
  validateDisplayCatalog,
  type CentralAddonCompanionApp,
  type DeclaredDisplayState,
  type DisplayCatalog,
  type DisplaySlot
} from '@keymap-editor/keymap-core'
import {
  DISPLAY_REFLASH_NOTICE,
  displayConfigFromInfo,
  stageDisplayCombination,
  type StagedDisplayConfig
} from '../../display-combinations'
import { downloadText } from '../../download'
import { editor } from '../../editor.svelte.js'
import * as simulator from '../../keebart-wasm-simulator'
import KeyboardLayout from '../Keyboard/KeyboardLayout.svelte'
import SharpMipPreview from './SharpMipPreview.svelte'
import panelCss from './DisplayCombinationsPanel.css?raw'
import DisplayCombinationsPanel from './DisplayCombinationsPanel.svelte'

vi.mock('../../download', async importOriginal => ({
  ...await importOriginal<typeof import('../../download')>(),
  downloadText: vi.fn()
}))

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
  return (matches: boolean) => {
    for (const listener of listeners) listener({ matches } as MediaQueryListEvent)
  }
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
    vi.mocked(downloadText).mockClear()
    stubMatchMedia(false)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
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

  function openCentralPicker(catalog = getSharpMipDisplayCatalog(), overrides: Partial<DeclaredDisplayState> = {}) {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({
          width_px: catalog.capability.width_px,
          height_px: catalog.capability.height_px,
          ...overrides
        }),
        open: true
      }
    })
    flushSync()
  }

  function centralStyleButton(label: string) {
    return [...modalRoot.querySelectorAll<HTMLButtonElement>('.display-central-style')]
      .find(button => button.querySelector('.display-preset-title')?.textContent === label)!
  }

  function centralInput(label: string) {
    return [...modalRoot.querySelectorAll<HTMLLabelElement>('.display-central-picker label')]
      .find(element => element.textContent?.trim().startsWith(label))!.querySelector('input')!
  }

  function centralDiff() {
    return modalRoot.querySelector('.display-diff-pre')!.textContent ?? ''
  }

  function selectStyle(label: string) {
    centralStyleButton(label).click()
    flushSync()
  }

  function availableCentralCatalog() {
    const catalog = getSharpMipDisplayCatalog()
    function available<T extends { implemented: boolean; license: { cleared: boolean } }>(entry: T): T {
      return { ...entry, implemented: true, license: { ...entry.license, cleared: true } }
    }
    return validateDisplayCatalog({
      ...catalog,
      centralStyles: catalog.centralStyles!.map(available),
      centralAddons: catalog.centralAddons!.map(available)
    })
  }

  it('lists the audited statuses and keeps untouched Default out of the peripheral diff', () => {
    openCentralPicker()
    expect(centralStyleButton('Default').getAttribute('aria-pressed')).toBe('true')
    expect(centralStyleButton('Default').disabled).toBe(false)
    for (const [label, status] of [
      ['Strata', 'Available'],
      ['Gem', 'License pending'],
      ['Battery', 'License pending'],
      ['Elemental', 'License pending'],
      ['Compact', 'Available']
    ]) {
      expect(centralStyleButton(label).disabled).toBe(status !== 'Available')
      expect(centralStyleButton(label).textContent).toContain(status)
      if (status !== 'Available') selectStyle(label)
    }
    for (const [label, status] of [
      ['Modifiers', 'Available'],
      ['HID locks', 'Available'],
      ['Raw HID host telemetry', 'Available'],
      ['RGB Control Overlay', 'Available']
    ]) {
      const input = centralInput(label)
      expect(input.disabled).toBe(status !== 'Available')
      expect(input.checked).toBe(false)
      expect(input.closest('label')?.textContent).toContain(status)
    }
    expect(modalRoot.textContent).toContain('docs/qmk-hid-host.md')
    expect(modalRoot.textContent).toContain('WPM tracking uses extra RAM')
    expect(centralDiff()).not.toContain('CONFIG_SHARP_MIP_CENTRAL_')
    selectStyle('Default')
    expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y')
    expect(centralDiff()).toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_')
  })

  it('links each add-on checkbox to its description and any notices below the label', () => {
    const catalog = getSharpMipDisplayCatalog()
    openCentralPicker(catalog)
    const fieldset = modalRoot.querySelector('.display-central-addons')!
    const checkboxes = fieldset.querySelectorAll<HTMLInputElement>('.display-central-addon input[type="checkbox"]')
    const addons = catalog.centralAddons!
    expect(checkboxes).toHaveLength(addons.length)
    for (const [index, addon] of addons.entries()) {
      const input = checkboxes[index]!
      const label = input.closest('label')!
      const ids = input.getAttribute('aria-describedby')!.split(/\s+/)
      expect(ids[0]).toBe(`display-addon-desc-${addon.id}`)
      expect(ids).toHaveLength(addon.companionApp || addon.id === 'rgb_control_overlay' ? 2 : 1)
      expect(new Set(ids).size).toBe(ids.length)
      const paragraphs = [...fieldset.querySelectorAll('p.display-preset-meta')]
      let previous: Element = label
      for (const id of ids) {
        const matches = paragraphs.filter(paragraph => paragraph.id === id)
        expect(matches).toHaveLength(1)
        const paragraph = matches[0]!
        expect(paragraph.closest('label')).toBeNull()
        expect(previous.nextElementSibling).toBe(paragraph)
        previous = paragraph
      }
      expect(addon.description).toBeTruthy()
      expect(label.nextElementSibling?.textContent).toBe(addon.description)
      expect(paragraphs.filter(paragraph => paragraph.textContent === addon.description)).toHaveLength(1)
      expect(fieldset.textContent).not.toContain(addon.notes)
      if (addon.companionApp) {
        expect(previous.textContent).toContain(addon.companionApp.name)
        expect(previous.textContent).toContain(addon.companionApp.docsPath)
      }
    }
    expect(modalRoot.textContent).toContain('Compact reuses Modifiers and HID locks in its reserved slot.')
  })

  it('keeps the HID and USB telemetry note directly under the Add-ons legend', () => {
    openCentralPicker()
    const legend = modalRoot.querySelector('.display-central-addons > legend')!
    const note = legend.nextElementSibling!
    expect(legend.textContent).toBe('Add-ons')
    expect(note.matches('p')).toBe(true)
    expect(note.textContent?.trim()).toBe(
      'Modifiers, HID locks, and RGB Control Overlay work over standard USB/BLE HID — no PC software required. Only Raw HID host telemetry requires a USB connection and desktop companion app (BLE does not carry telemetry).'
    )
    expect(note.closest('[hidden], [aria-hidden="true"]')).toBeNull()
    selectStyle('Compact')
    expect(legend.nextElementSibling).toBe(note)
    expect(note.closest('[hidden], [aria-hidden="true"]')).toBeNull()
  })

  describe('companion links', () => {
    afterEach(() => {
      editor.source = null
      editor.githubMeta = null
    })

    function catalogWithCompanionApp(overrides: Partial<CentralAddonCompanionApp>) {
      const catalog = getSharpMipDisplayCatalog()
      return {
        ...catalog,
        centralAddons: catalog.centralAddons!.map(addon => addon.companionApp
          ? { ...addon, companionApp: { ...addon.companionApp, ...overrides } }
          : addon)
      }
    }

    function companionNotice() {
      const ids = centralInput('Raw HID host telemetry').getAttribute('aria-describedby')!.split(/\s+/)
      expect(ids).toEqual(['display-addon-desc-raw_hid_telemetry', 'display-addon-companion-raw_hid_telemetry'])
      return document.getElementById(ids[1]!)!
    }

    function expectExternalLink(link: HTMLAnchorElement | null, label: string, href: string) {
      expect(link?.textContent).toBe(label)
      expect(link?.getAttribute('href')).toBe(href)
      expect(link?.getAttribute('target')).toBe('_blank')
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
    }

    it('links the companion app and leaves the docs as plain code without an active GitHub selection', () => {
      openCentralPicker()
      const notice = companionNotice()
      expectExternalLink(notice.querySelector('a'), 'qmk-hid-host', 'https://github.com/forgegod/zzeneg-qmk-hid-host')
      expect(notice.querySelector('code')?.textContent).toBe('docs/qmk-hid-host.md')
      expect(notice.querySelector('code')?.closest('a')).toBeNull()
    })

    it.each(['javascript:alert(1)', 'https://github.com/owner/repo', 'owner/repo/extra', 'owner/..'])(
      'renders the companion name as plain text with sourceFork %s', sourceFork => {
        openCentralPicker(catalogWithCompanionApp({ sourceFork }))
        const notice = companionNotice()
        expect(notice.textContent).toContain('Host telemetry requires qmk-hid-host.')
        expect(notice.querySelector('a')).toBeNull()
      }
    )

    it('links the docs to the active GitHub branch and responds to source and branch changes', () => {
      editor.source = 'github'
      editor.githubMeta = { repository: 'firmware-owner/board.config', branch: 'main' }
      openCentralPicker()
      const notice = companionNotice()
      const docsLink = () => notice.querySelector('code')!.closest('a')
      expectExternalLink(docsLink(), 'docs/qmk-hid-host.md',
        'https://github.com/firmware-owner/board.config/blob/main/docs/qmk-hid-host.md')

      editor.githubMeta.branch = 'release/display'
      flushSync()
      expectExternalLink(docsLink(), 'docs/qmk-hid-host.md',
        'https://github.com/firmware-owner/board.config/blob/release/display/docs/qmk-hid-host.md')

      editor.source = 'demo'
      flushSync()
      expect(docsLink()).toBeNull()
    })

    it.each([
      ['fix-#12', '/blob/fix-%2312/docs/qmk-hid-host.md'],
      ['dependabot/npm_and_yarn/@types/node-22', '/blob/dependabot/npm_and_yarn/%40types/node-22/docs/qmk-hid-host.md']
    ])('encodes the docs link for GitHub branch %s', (branch, docsUrlPath) => {
      editor.source = 'github'
      editor.githubMeta = { repository: 'firmware-owner/board.config', branch }
      openCentralPicker()
      const docsLink = companionNotice().querySelector('code')!.closest('a')
      expectExternalLink(docsLink, 'docs/qmk-hid-host.md', `https://github.com/firmware-owner/board.config${docsUrlPath}`)
    })

    it.each([
      ['owner/repo?tab=readme', 'main'],
      ['../repo', 'main'],
      ['owner/repo', ''],
      ['owner/repo', '../main'],
      ['owner/repo', 'main?x'],
      ['owner/repo', 'main@{1}']
    ])('leaves the docs unlinked with invalid GitHub repository %s or branch %s', (repository, branch) => {
      editor.source = 'github'
      editor.githubMeta = { repository, branch }
      openCentralPicker()
      const code = companionNotice().querySelector('code')!
      expect(code.textContent).toBe('docs/qmk-hid-host.md')
      expect(code.closest('a')).toBeNull()
    })

    it.each(['../qmk-hid-host.md', '/docs/qmk-hid-host.md', 'https://example.com/guide', 'docs/%2e%2e/guide'])(
      'leaves unsafe docs path %s unlinked', docsPath => {
        editor.source = 'github'
        editor.githubMeta = { repository: 'owner/repo', branch: 'main' }
        openCentralPicker(catalogWithCompanionApp({ docsPath }))
        const code = companionNotice().querySelector('code')!
        expect(code.textContent).toBe(docsPath)
        expect(code.closest('a')).toBeNull()
      }
    )
  })

  it('only links available descriptions or notices when catalog descriptions are missing', () => {
    const catalog = getSharpMipDisplayCatalog()
    openCentralPicker({
      ...catalog,
      centralAddons: catalog.centralAddons!.map(addon => ({ ...addon, description: undefined }))
    })
    expect(centralInput('Modifiers').hasAttribute('aria-describedby')).toBe(false)
    expect(centralInput('HID locks').hasAttribute('aria-describedby')).toBe(false)
    for (const [label, notice] of [
      ['Raw HID host telemetry', 'Host telemetry requires qmk-hid-host.'],
      ['RGB Control Overlay', 'CONFIG_ZMK_RGB_UNDERGLOW']
    ]) {
      const id = centralInput(label).getAttribute('aria-describedby')!
      expect(document.getElementById(id)?.textContent).toContain(notice)
    }
    expect(modalRoot.querySelector('[id^="display-addon-desc-"]')).toBeNull()
  })

  it('describes the RGB control overlay and previews the timeout only when enabled', () => {
    openCentralPicker()
    selectStyle('Strata')
    const overlay = centralInput('RGB Control Overlay')
    const [, noteId] = overlay.getAttribute('aria-describedby')!.split(/\s+/)
    const note = document.getElementById(noteId!)!
    for (const text of [
      'CONFIG_ZMK_RGB_UNDERGLOW', '&rgb_ug', 'effect-cycle (EFF/EFR)',
      'hue, saturation, or brightness step', '(HUI/HUD/SAI/SAD/BRI/BRD) bindings',
      'RGB_TOG', 'RGB_ON', 'RGB_OFF', 'RGB_SPI', 'RGB_SPD', 'RGB_COLOR_HSB',
      'auto-off', 'combos', 'hold-taps', 'macros', 'ZMK Studio', 'configured timeout'
    ]) expect(note.textContent).toContain(text)

    const timeoutInput = () => modalRoot.querySelector('.display-central-addons input[type="number"]')
    const symbol = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY'
    expect(timeoutInput()).toBeNull()
    expect(centralDiff()).not.toContain(symbol)
    overlay.click()
    flushSync()
    const timeout = centralInput('Overlay timeout (ms)')
    expect(timeout).toBe(timeoutInput())
    expect(timeout.value).toBe('2000')
    expect(timeout.min).toBe('500')
    expect(timeout.max).toBe('10000')
    expect(centralDiff()).toContain(`+ ${symbol}=y`)
    expect(centralDiff()).toContain(`+ ${symbol}_TIMEOUT_MS=2000`)

    timeout.value = '10000'
    timeout.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(centralDiff()).toContain(`+ ${symbol}_TIMEOUT_MS=10000`)
    overlay.click()
    flushSync()
    expect(timeoutInput()).toBeNull()
    expect(centralDiff()).not.toContain(symbol)
  })

  it('keeps the Custom RGB overlay active when preview controls change', () => {
    openCentralPicker()
    centralInput('RGB Control Overlay').click()
    flushSync()
    findButton('Test RGB overlay').click()
    flushSync()
    const simulator = modalRoot.querySelector('.simulation')!
    expect(simulator.textContent).toContain('RGB ON · SOLID')
    for (const control of ['Pause preview', 'Dark background', 'Rotate 180°']) {
      vi.advanceTimersByTime(500)
      const button = findButton(control)
      expect(button.disabled).toBe(false)
      button.click()
      flushSync()
      expect(simulator.textContent, control).toContain('RGB ON · SOLID')
    }
    vi.advanceTimersByTime(500)
    flushSync()
    expect(simulator.textContent).not.toContain('RGB ON · SOLID')
  })

  it('applies the existing mounting baseline and widget polarity to the central SVG', () => {
    openCentralPicker(getSharpMipDisplayCatalog(), { rotation_deg: 180 })
    const screen = modalRoot.querySelector('.display-central-screen')!
    expect(screen.closest('.mip-screen.display-central-surface')).not.toBeNull()
    expect(screen.getAttribute('viewBox')).toBe('0 0 68 160')
    expect(screen.querySelector('image')?.getAttribute('href')).toBe('/display-previews/central-default.svg')
    expect(screen.querySelector('g')?.getAttribute('transform')).toBe('rotate(0 34 80)')
    expect(screen.classList.contains('is-light')).toBe(true)
    findButton('Rotate 180°').click()
    findButton('Dark background').click()
    flushSync()
    expect(screen.querySelector('g')?.getAttribute('transform')).toBe('rotate(180 34 80)')
    expect(screen.classList.contains('is-light')).toBe(false)
    expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_ROTATE_180=n')
    expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_WIDGET_INVERTED=y')
    expect(centralDiff()).not.toContain('CONFIG_SHARP_MIP_CENTRAL_')
  })

  it('shows manual polarity instructions when only the central style supports inversion', () => {
    const catalog = getSharpMipDisplayCatalog()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: catalog.capability.width_px, height_px: catalog.capability.height_px }),
        source: 'github',
        open: true
      }
    })
    flushSync()
    const notice = 'Apply central screen polarity changes directly in the firmware .conf file using'
    expect(modalRoot.textContent).not.toContain(notice)

    modalRoot.querySelector<HTMLButtonElement>('[data-role-none="peripheral"]')!.click()
    flushSync()
    const polarity = findButton('Dark background')
    expect(polarity.disabled).toBe(false)
    polarity.click()
    findButton('Rotate 180°').click()
    flushSync()

    expect(polarity.getAttribute('aria-pressed')).toBe('true')
    expect(findButton('Stage display config').disabled).toBe(true)
    expect(modalRoot.querySelector('.display-diff-header h3')?.textContent).toBe('Kconfig preview')
    expect(modalRoot.textContent).toContain(`${notice} CONFIG_SHARP_MIP_WIDGET_INVERTED=y.`)
  })

  it('emits compatible add-ons and active options from a synthetic available catalog', () => {
    const catalog = availableCentralCatalog()
    // The core emitter resolves add-on definitions from its bundled catalog singleton.
    const bundled = getSharpMipDisplayCatalog()
    const originalAddons = bundled.centralAddons
    bundled.centralAddons = catalog.centralAddons
    try {
      openCentralPicker(catalog)
      selectStyle('Compact')
      expect(modalRoot.textContent).toContain('Compact reuses Modifiers and HID locks in its reserved slot.')
      for (const label of ['Modifiers', 'HID locks', 'Raw HID host telemetry']) centralInput(label).click()
      flushSync()
      centralInput('Show host time').click()
      const layouts = centralInput('Host input layout names')
      layouts.value = 'US,UK'
      layouts.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
      for (const line of [
        'STYLE_COMPACT=y',
        'MODIFIERS=y',
        'HID_INDICATORS=y',
        'RAW_HID=y',
        'RAW_HID_TIME=n',
        'RAW_HID_VOLUME=y',
        'RAW_HID_LAYOUT=y',
        'RAW_HID_LAYOUTS="US,UK"'
      ]) expect(centralDiff()).toContain(`+ CONFIG_SHARP_MIP_CENTRAL_${line}`)
      findButton('Export .conf').click()
      expect(downloadText).toHaveBeenCalledWith(
        expect.stringContaining('CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="US,UK"\n'),
        'sharp_mip.display.conf'
      )

      selectStyle('Strata')
      expect(centralInput('Modifiers').disabled).toBe(true)
      expect(centralInput('Modifiers').closest('label')?.textContent).toContain('Incompatible with Strata')
      expect(centralInput('Raw HID host telemetry').checked).toBe(false)
      const baseLayerSecond = centralInput('Base layer second from bottom')
      expect(baseLayerSecond.checked).toBe(false)
      expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND=n')
      baseLayerSecond.click()
      flushSync()
      expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y')
      expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND=y')
      expect(centralDiff()).not.toMatch(/STYLE_COMPACT|MODIFIERS|RAW_HID/)

      selectStyle('Gem')
      const max = centralInput('Fixed WPM maximum')
      expect(max.min).toBe('10')
      expect(max.max).toBe('300')
      max.value = '301'
      max.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
      expect(modalRoot.querySelector('[role="alert"]')?.textContent).toContain('wpm_fixed_range_max')
      expect(centralDiff()).not.toContain('STYLE_GEM')
      expect(modalRoot.textContent).not.toContain('Export .conf')
      expect(modalRoot.textContent).not.toContain('Copy .conf')
      max.value = '300'
      max.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
      expect(centralDiff()).toContain('+ CONFIG_SHARP_MIP_GEM_WPM_FIXED_RANGE_MAX=300')
      expect(centralDiff()).not.toContain('BASE_LAYER_SECOND')
    } finally {
      bundled.centralAddons = originalAddons
    }
  })

  it('stages central style and Raw HID host telemetry directly on GitHub and seeds existing add-ons on reopen', () => {
    const catalog = getSharpMipDisplayCatalog()
    const onStage = vi.fn<(staged: StagedDisplayConfig) => void>()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: catalog.capability.width_px, height_px: catalog.capability.height_px }),
        source: 'github',
        open: true,
        onStage
      }
    })
    flushSync()

    modalRoot.querySelector<HTMLButtonElement>('[data-role-none="peripheral"]')!.click()
    flushSync()
    expect(findButton('Stage display config').disabled).toBe(true)

    centralInput('Raw HID host telemetry').click()
    flushSync()
    const layouts = centralInput('Host input layout names')
    layouts.value = 'EN,DE'
    layouts.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    expect(modalRoot.querySelector('.display-diff-header h3')?.textContent).toBe('Staged Kconfig diff')
    expect(modalRoot.textContent).not.toContain('Apply central style and add-on changes directly in the firmware .conf file.')
    expect(findButton('Stage display config').disabled).toBe(false)
    findButton('Stage display config').click()
    flushSync()

    expect(onStage).toHaveBeenCalledTimes(1)
    const staged = onStage.mock.calls[0][0]
    expect(staged.centralPresetId).toBeNull()
    expect(staged.peripheralPresetId).toBeNull()
    expect(staged.centralStyle).toEqual({
      styleId: 'default',
      addonIds: ['raw_hid_telemetry'],
      addonOptions: { layouts: 'EN,DE' }
    })
    expect(modalRoot.textContent).toContain('Display config staged')

    centralInput('Modifiers').click()
    flushSync()
    expect(modalRoot.textContent).toContain('Unstaged changes. Stage again to update the display config.')

    unmount(view)
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: catalog.capability.width_px, height_px: catalog.capability.height_px }),
        source: 'github',
        currentKconfigLines: [
          'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN,DE"'
        ],
        open: true,
        onStage
      }
    })
    flushSync()
    expect(centralInput('Raw HID host telemetry').checked).toBe(true)
    expect(centralInput('Host input layout names').value).toBe('EN,DE')
  })

  it('keeps central styles preview-only when previewOnly is true', () => {
    const catalog = getSharpMipDisplayCatalog()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: catalog.capability.width_px, height_px: catalog.capability.height_px }),
        source: 'github',
        previewOnly: true,
        open: true
      }
    })
    flushSync()
    centralInput('Raw HID host telemetry').click()
    flushSync()
    expect(findButton('Stage display config').disabled).toBe(true)
    expect(modalRoot.querySelector('.display-diff-header h3')?.textContent).toBe('Kconfig preview')
    expect(modalRoot.textContent).toContain('Apply central style and add-on changes directly in the firmware .conf file.')
    expect(modalRoot.querySelector('a[href$="/fork"]')).toBeNull()
  })

  it('starts animated central SVGs paused with reduced motion and permits explicit playback', () => {
    stubMatchMedia(true)
    openCentralPicker(availableCentralCatalog())
    selectStyle('Elemental')
    const object = modalRoot.querySelector<HTMLObjectElement>('.display-central-screen object')!
    expect(object.getAttribute('data')).toBe('/display-previews/central-elemental.svg')
    const documentElement = { localName: 'svg', pauseAnimations: vi.fn(), unpauseAnimations: vi.fn() }
    Object.defineProperty(object, 'contentDocument', { value: { documentElement } })
    object.dispatchEvent(new Event('load'))
    flushSync()
    expect(documentElement.pauseAnimations).toHaveBeenCalled()
    expect(documentElement.unpauseAnimations).not.toHaveBeenCalled()
    findButton('Play preview').click()
    flushSync()
    expect(documentElement.unpauseAnimations).toHaveBeenCalledTimes(1)
    documentElement.pauseAnimations.mockClear()
    findButton('Pause preview').click()
    flushSync()
    expect(documentElement.pauseAnimations).toHaveBeenCalledTimes(1)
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

  it('opens the Start sandbox in the dialog and keeps preview actions separate from staging', () => {
    const onStage = vi.fn()
    const onCancel = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog: getSharpMipDisplayCatalog(), declared: null, source: 'demo', onStage, onCancel }
    })
    flushSync()
    expect(modalRoot.textContent).not.toContain('preview sandbox')
    findButton('Displays').click()
    flushSync()
    expect(modalRoot.textContent).toContain('This preview sandbox shows displays only in the dialog')
    expect(modalRoot.querySelector('a[href$="/fork"]')).toBeNull()
    expect(modalRoot.querySelectorAll('.display-stage-pair .mip-preview')).toHaveLength(2)
    expect(findButton('Stage display config').disabled).toBe(true)
    findButton('Export .conf').click()
    findButton('Cancel').click()
    expect(downloadText).toHaveBeenCalledOnce()
    expect(onStage).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it.each(['github', 'clipboard', 'filesystem'] as const)('keeps undeclared %s layouts unavailable', source => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog: getSharpMipDisplayCatalog(), declared: null, source, open: true }
    })
    flushSync()
    expect(modalRoot.querySelector('[aria-label="Display presets unavailable"]')).not.toBeNull()
    expect(modalRoot.textContent).not.toMatch(/preview sandbox|Export \.conf|Copy \.conf/)
    expect(findButton('Stage display config').disabled).toBe(true)
  })

  it('uses the real declaration when Start has display metadata', () => {
    const catalog = getSharpMipDisplayCatalog()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: 160, height_px: 68, roles: ['peripheral'] }),
        source: 'demo',
        previewOnly: true,
        open: true
      }
    })
    flushSync()
    expect(modalRoot.textContent).not.toContain('preview sandbox')
    expect(modalRoot.querySelector('.display-central-picker')).toBeNull()
    const fork = modalRoot.querySelector('.display-gallery a[href$="/fork"]')
    expect(fork?.textContent?.trim()).toBe('Fork zmkee/keebart-zmk-config ↗')
    expect(fork?.getAttribute('href')).toBe('https://github.com/zmkee/keebart-zmk-config/fork')
    expect(fork?.getAttribute('target')).toBe('_blank')
    expect(fork?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(fork?.parentElement?.textContent).toMatch(/GitHub Actions.*ZMKee GitHub App/)
    expect(modalRoot.querySelector('.display-footer a[href$="/fork"]')).toBeNull()
    expect(findButton('Export .conf').disabled).toBe(false)
  })

  it.each([true, false])('downloads and copies the same snippet with previewOnly=%s', async previewOnly => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const onStage = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        source: previewOnly ? 'clipboard' : 'github',
        exportName: '  Layout:/Test?  ',
        open: true,
        previewOnly,
        onStage
      }
    })
    flushSync()

    findButton('Export .conf').click()
    const snippet = vi.mocked(downloadText).mock.calls[0][0]
    expect(snippet).toContain('CONFIG_SHARP_MIP_PRESET_BOOT_RANDOM=y\n')
    expect(vi.mocked(downloadText).mock.calls).toEqual([[snippet, 'Layout_Test.display.conf']])
    findButton('Copy .conf').click()
    await vi.waitFor(() => {
      expect(modalRoot.querySelector('[role="status"]')?.textContent).toBe('Copied .conf snippet.')
    })
    expect(writeText.mock.calls).toEqual([[snippet]])
    expect(onStage).not.toHaveBeenCalled()
    expect(findButton('Stage display config').disabled).toBe(previewOnly)

    writeText.mockRejectedValueOnce(new Error('Clipboard permission denied'))
    findButton('Copy .conf').click()
    await vi.waitFor(() => {
      expect(modalRoot.querySelector('[role="alert"]')?.textContent).toBe(
        'Could not copy the .conf snippet. Use Export .conf to download it.'
      )
    })
    expect(modalRoot.textContent).not.toContain('Copied .conf snippet.')
  })

  it('offers only wired previews and never stages or exports their selections', () => {
    const slots = ['central', 'peripheral'].map((role, i) => ({
      role, driver: 'oled_64x128', width_px: 128, height_px: 64, orientation: 'portrait',
      rotation_deg: 0, x: i * 2, y: 1, w: 1, h: 2
    }))
    const previous = editor.displayConfig
    editor.displayConfig = displayConfigFromInfo({
      layouts: { default: { layout: [{ x: 0, y: 0 }] } }, x_displays: { default: slots }
    })
    const onStage = vi.fn()
    try {
      view = mount(DisplayCombinationsPanel, {
        target,
        props: { catalog: getSharpMipDisplayCatalog(), source: 'demo', declared: null, previewOnly: true, open: true, onStage }
      })
      flushSync()
      expect(modalRoot.textContent).toContain('OLED 64×128 · Wired preview')
      expect(modalRoot.querySelector('a[href$="/fork"]')).toBeNull()
      expect(modalRoot.textContent).toContain('QMK')
      expect(modalRoot.textContent).not.toContain('Live simulator')
      expect(modalRoot.querySelectorAll('.paired-theme')).toHaveLength(5)
      expect(modalRoot.querySelectorAll('canvas[width="64"][height="128"]')).toHaveLength(10)
      clickPreset('Famyliar')
      expect(modalRoot.querySelector('[aria-pressed=true]')?.textContent).toContain('Famyliar')
      expect(modalRoot.textContent).not.toMatch(/CONFIG_SHARP_MIP|Future wired|Mix & Match/)
      for (const label of ['Export .conf', 'Copy .conf', 'Stage display config']) {
        const button = findButton(label)
        expect(button.disabled).toBe(true)
        button.click()
      }
      expect(downloadText).not.toHaveBeenCalled()
      expect(onStage).not.toHaveBeenCalled()
    } finally {
      editor.displayConfig = previous
    }
  })

  it('loads only the active live pair, cancels stale loads and leaves the grid and diff intact', async () => {
    const fetch = vi.fn().mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetch)
    const catalog = getSharpMipDisplayCatalog()
    const [first, second] = catalog.pairedPresets!
    openCentralPicker(catalog)
    findButton('Paired Community Themes').click()
    flushSync()
    const toggle = findButton('Live simulator')
    expect(fetch).toHaveBeenCalledOnce()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(fetch.mock.calls[0][0]).toBe(`/display-previews/wasm/${first.id}.wasm`)
    clickPreset(second.name)
    const diff = centralDiff()
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(fetch.mock.calls[1][0]).toBe(`/display-previews/wasm/${second.id}.wasm`)
    await vi.waitFor(() => expect(modalRoot.textContent).toContain('Showing recorded frames'))
    expect(modalRoot.querySelectorAll('.simulator-preview canvas')).toHaveLength(2)
    expect(modalRoot.querySelectorAll('.paired-theme canvas')).toHaveLength(20)
    toggle.click()
    flushSync()
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true)
    expect(modalRoot.querySelector('.simulator-preview')).toBeNull()
    expect(centralDiff()).toBe(diff)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('clamps a shrinking layer list and resumes both recordings after a live render trap', async () => {
    const previous = editor.draftKeymap
    const frame = new Uint8Array(1360)
    const render = vi.fn((state: simulator.SimulatorState) => {
      if (state.lastKey === 'ENTER') throw new WebAssembly.RuntimeError('unreachable')
      return { left: frame, right: frame }
    })
    const load = vi.spyOn(simulator, 'loadPackedSimulator').mockResolvedValue(render)
    try {
      editor.draftKeymap = { layers: [[], []], layer_names: ['Alpha', 'Travel'] }
      openCentralPicker()
      findButton('Paired Community Themes').click()
      flushSync()
      const status = modalRoot.querySelector('.simulation [role=status]')!
      await vi.waitFor(() => expect(modalRoot.querySelectorAll('canvas[data-frame=live]')).toHaveLength(2))
      const select = modalRoot.querySelector<HTMLSelectElement>('.simulation select')!
      select.selectedIndex = 1
      // happy-dom 15 lacks the option :checked selector used by bind:value.
      const query = select.querySelector.bind(select)
      const checked = vi.spyOn(select, 'querySelector').mockImplementation(selector =>
        selector === ':checked' ? select.selectedOptions[0] : query(selector))
      select.dispatchEvent(new Event('change', { bubbles: true }))
      checked.mockRestore()
      flushSync()
      expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ layer: 1, layerName: 'Travel' }))
      editor.draftKeymap = { layers: [] }
      flushSync()
      expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ layer: 0, layerName: 'Base' }))
      expect(select.selectedIndex).toBe(0)
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      modalRoot.querySelector('.simulation input[type=text]')!.dispatchEvent(enter)
      flushSync()
      expect(enter.defaultPrevented).toBe(true)
      expect(status.isConnected).toBe(true)
      expect(status.textContent).toContain('Showing recorded frames')
      expect(modalRoot.querySelectorAll('.simulation canvas[data-frame="0"]')).toHaveLength(2)
      expect(load).toHaveBeenCalledOnce()
    } finally {
      load.mockRestore()
      editor.draftKeymap = previous
    }
  })

  it('falls back from a retired staged pair and renders invalid profile URLs as plain author names', () => {
    const catalog = structuredClone(getSharpMipDisplayCatalog())
    const themes = catalog.pairedPresets!
    const invalid = ['invalid', 'http://github.com/user', 'https://github.com.example/user', 'https://github.com/']
    invalid.forEach((url, i) => { themes[i].author.github = url })
    const staged = stageDisplayCombination(catalog, { peripheralPresetId: 'anim_urchin_loop' })
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog, declared: makeDeclared({ width_px: 160, height_px: 68 }), open: true,
        staged: { ...staged, pairedPresetId: 'retired', peripheralPresetId: null, lines: [] }
      }
    })
    flushSync()
    findButton('Paired Community Themes').click()
    flushSync()
    const cards = modalRoot.querySelectorAll('.paired-theme')
    expect(cards[0].querySelector('button')?.getAttribute('aria-pressed')).toBe('true')
    invalid.forEach((_, i) => {
      expect(cards[i].querySelector('a')).toBeNull()
      expect(cards[i].textContent).toContain(themes[i].author.name)
    })
  })

  it('keeps unavailable pairs preview-only without exposing the independent diff', () => {
    const catalog = structuredClone(getSharpMipDisplayCatalog())
    const [pending, uncleared] = catalog.pairedPresets!
    pending.implemented = false
    uncleared.license.cleared = false
    openCentralPicker(catalog)
    findButton('Paired Community Themes').click()
    flushSync()
    for (const [theme, reason] of [[pending, 'Firmware support'], [uncleared, 'License clearance']] as const) {
      clickPreset(theme.name)
      expect(modalRoot.textContent).toContain(reason + ' is pending')
      expect(modalRoot.querySelector('.display-diff-pre')).toBeNull()
      expect(modalRoot.textContent).not.toMatch(/Copy \.conf|Export \.conf/)
      expect(findButton('Stage display config').disabled).toBe(true)
    }
  })

  it('ignores a late copy result even after switching away and back to the same theme', async () => {
    const catalog = structuredClone(getSharpMipDisplayCatalog())
    const [first, second] = catalog.pairedPresets!
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const writeText = vi.fn(() => pending)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    openCentralPicker(catalog)
    findButton('Paired Community Themes').click()
    flushSync()
    findButton('Copy .conf').click()
    expect(writeText).toHaveBeenCalledOnce()
    clickPreset(second.name)
    clickPreset(first.name)
    finish()
    await pending
    await tick()
    expect(modalRoot.textContent).not.toContain('Copied .conf snippet.')
  })

  it('exports the configured central style and its enabled add-ons as preview context', () => {
    const catalog = getSharpMipDisplayCatalog()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: 160, height_px: 68 }),
        currentKconfigLines: [
          'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
          'CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y # enabled',
          'CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND=y'
        ],
        open: true
      }
    })
    flushSync()
    expect(centralDiff()).toContain('  CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y')
    modalRoot.querySelector<HTMLButtonElement>('[data-role-none="peripheral"]')!.click()
    flushSync()
    findButton('Dark background').click()
    findButton('Rotate 180°').click()
    flushSync()
    findButton('Export .conf').click()
    const snippet = vi.mocked(downloadText).mock.calls[0][0]
    expect(snippet).toContain('# Central: Compact\n')
    expect(snippet).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y\n')
    expect(snippet).toContain('CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y\n')
    expect(snippet).toContain('CONFIG_SHARP_MIP_WIDGET_INVERTED=y\n')
    expect(snippet).toContain('CONFIG_SHARP_MIP_ROTATE_180=y\n')
    expect(snippet).not.toMatch(/# enabled|STRATA_BASE_LAYER|DISPLAY_PRESET/)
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

  function openBundledPreview(initialPeripheralPresetId: string) {
    const catalog = getSharpMipDisplayCatalog()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog,
        declared: makeDeclared({ width_px: 160, height_px: 68 }),
        open: true,
        initialPeripheralPresetId
      }
    })
    flushSync()
    return modalRoot.querySelector<HTMLElement>('.mip-preview[data-role="peripheral"]')!
  }

  function advance(ms: number) {
    vi.advanceTimersByTime(ms)
    flushSync()
  }

  function expectFrame(preview: HTMLElement, id: string, count: number) {
    expect(preview.dataset.previewSource).toBe('extracted')
    expect(preview.dataset.frameCount).toBe(String(count))
    const path = preview.querySelector('path')!
    expect(path.getAttribute('data-frame-asset')).toBe(id)
    expect(path.getAttribute('shape-rendering')).toBe('crispEdges')
    expect(path.parentElement?.getAttribute('transform')).toBe('translate(0, 20)')
    expect(path.getAttribute('d')).toBe(decodePreviewFramePath(getSharpMipPreviewFrame(id)!, 'portrait').path)
  }

  it('cycles boot art, switches to static pixels and applies polarity and rotation', () => {
    const preview = openBundledPreview('random_boot_balloon_mountain')
    const central = modalRoot.querySelector('.mip-preview[data-role="central"]')!
    expect(central.querySelector('image')?.getAttribute('href')).toBe('/display-previews/central-default.svg')
    expectFrame(preview, 'balloon', 2)
    advance(600)
    expectFrame(preview, 'mountain', 2)
    advance(600)
    expectFrame(preview, 'balloon', 2)

    clickPreset('Mountain (Static)')
    expectFrame(preview, 'mountain', 1)
    findButton('Dark background').click()
    flushSync()
    expect(preview.dataset.inverted).toBe('true')
    toggleRotation()
    expect(preview.dataset.rotation).toBe('180')
    expect(preview.querySelector('.is-rotated-180 path[data-frame-asset="mountain"]')).not.toBeNull()
    clickPreset('Balloon (Static)')
    advance(1200)
    expectFrame(preview, 'balloon', 1)
    expect(preview.dataset.playing).toBe('false')
  })

  it('plays all twelve Corro frames at 800 ms each, pauses and resumes', () => {
    const preview = openBundledPreview('anim_urchin_loop')
    expectFrame(preview, 'corro01', 12)
    advance(799)
    expectFrame(preview, 'corro01', 12)
    advance(1)
    expectFrame(preview, 'corro02', 12)

    findButton('Pause preview').click()
    flushSync()
    advance(1600)
    expectFrame(preview, 'corro02', 12)
    findButton('Play preview').click()
    flushSync()
    for (let i = 3; i <= 12; i++) {
      advance(800)
      expectFrame(preview, `corro${String(i).padStart(2, '0')}`, 12)
    }
    advance(800)
    expectFrame(preview, 'corro01', 12)
    const duration = modalRoot.querySelector<HTMLInputElement>('[aria-label="Total duration (ms)"]')!
    duration.value = '1200'
    duration.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    advance(100)
    expectFrame(preview, 'corro02', 12)
  })

  it('starts paused for reduced motion and permits explicit playback', () => {
    stubMatchMedia(true)
    const preview = openBundledPreview('anim_urchin_loop')
    expect(modalRoot.textContent).toContain('Reduced motion is active')
    expect(preview.dataset.playing).toBe('false')
    advance(2000)
    expectFrame(preview, 'corro01', 12)
    findButton('Play preview').click()
    flushSync()
    expect(preview.dataset.playing).toBe('true')
    advance(800)
    expectFrame(preview, 'corro02', 12)
  })

  it('selects and stages Bongo Cat, renders each central pose and honors reduced motion', () => {
    const changeMotion = stubMatchMedia(true)
    const onStage = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: getSharpMipDisplayCatalog(),
        declared: makeDeclared({ width_px: 160, height_px: 68 }),
        source: 'github', open: true, onStage
      }
    })
    flushSync()
    clickPreset('Bongo Cat (WPM Reactive)')
    const hammerbeam = [...modalRoot.querySelectorAll<HTMLButtonElement>('.display-preset-card')]
      .find(card => card.querySelector('.display-preset-title')?.textContent === 'Hammerbeam Slideshow (30 images)')
    expect(hammerbeam?.disabled).toBe(true)

    const preview = modalRoot.querySelector<HTMLElement>('.mip-preview[data-role="central"]')!
    const bitmap = preview.querySelector('[data-frame-asset]')!
    expect(preview.dataset.previewSource).toBe('extracted')
    expect(preview.dataset.frameCount).toBe('4')
    expect(preview.dataset.playing).toBe('false')
    expect(bitmap.parentElement?.getAttribute('transform')).toBe('translate(0, 18)')
    expect(preview.querySelectorAll('[data-bt-profile]')).toHaveLength(5)
    expect(preview.querySelector('a')?.getAttribute('href')).toBe('/licenses/sharp-mip-artwork-LICENSE.txt')

    const ariaLabel = preview.getAttribute('aria-label')
    expect(ariaLabel).not.toContain('frame 1 of 4')

    function expectPose(id: string, wpm: number) {
      expect(bitmap.getAttribute('data-frame-asset')).toBe(id)
      expect(bitmap.getAttribute('d')).toBe(decodePreviewFramePath(getSharpMipPreviewFrame(id)!, 'portrait').path)
      expect(preview.querySelector('[data-wpm-readout]')?.textContent?.trim()).toBe(String(wpm))
      expect(preview.getAttribute('aria-label')).toBe(ariaLabel)
    }

    advance(1500)
    expectPose('bongo_cat_idle', 0)
    findButton('Play preview').click()
    flushSync()
    for (const [id, wpm] of [
      ['bongo_cat_left', 30], ['bongo_cat_right', 40], ['bongo_cat_fast', 60]
    ] as const) {
      advance(150)
      expectPose(id, wpm)
    }
    findButton('Pause preview').click()
    flushSync()
    advance(1500)
    expectPose('bongo_cat_fast', 0)
    changeMotion(false)
    flushSync()
    changeMotion(true)
    flushSync()
    expectPose('bongo_cat_idle', 0)
    expect(preview.dataset.playing).toBe('false')

    findButton('Stage display config').click()
    expect(onStage).toHaveBeenCalledWith(expect.objectContaining({
      centralPresetId: 'central_bongo_cat',
      lines: expect.arrayContaining(['CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y'])
    }))
  })

  it('keeps the compact Bongo Cat idle even when playback is enabled', () => {
    const preset = getSharpMipDisplayCatalog().presets.find(entry => entry.id === 'central_bongo_cat')!
    view = mount(SharpMipPreview, { target, props: { role: 'central', preset, compact: true, playing: true } })
    flushSync()
    const preview = target.querySelector<HTMLElement>('.mip-preview')!
    const bitmap = preview.querySelector('[data-frame-asset]')!
    expect(preview.dataset.playing).toBe('false')
    expect(bitmap.getAttribute('data-frame-asset')).toBe('bongo_cat_idle')
    advance(1500)
    expect(bitmap.getAttribute('data-frame-asset')).toBe('bongo_cat_idle')
  })

  it('blocks Bongo Cat selection and staging under Strata until runtime switching is enabled', () => {
    const conf = writable<string[]>([])
    const confLines = fromStore(conf)
    const onStage = vi.fn()
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: getSharpMipDisplayCatalog(),
        declared: makeDeclared({ width_px: 160, height_px: 68 }),
        get currentKconfigLines() { return confLines.current },
        source: 'github', open: true, onStage
      }
    })
    flushSync()
    clickPreset('Bongo Cat (WPM Reactive)')
    const stage = findButton('Stage display config')
    expect(stage.disabled).toBe(false)

    conf.set(['CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y'])
    flushSync()
    const card = [...modalRoot.querySelectorAll<HTMLButtonElement>('.display-preset-card')]
      .find(button => button.querySelector('.display-preset-title')?.textContent === 'Bongo Cat (WPM Reactive)')!
    expect(card.disabled).toBe(true)
    const note = document.getElementById(card.getAttribute('aria-describedby')!)
    expect(note?.textContent).toContain(
      'Strata is active. Bongo Cat requires the Default central style or CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y.'
    )
    expect(stage.disabled).toBe(true)
    stage.click()
    expect(onStage).not.toHaveBeenCalled()

    conf.update(lines => [...lines, 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y'])
    flushSync()
    expect(card.disabled).toBe(false)
    expect(stage.disabled).toBe(false)
    stage.click()
    expect(onStage).toHaveBeenCalledWith(expect.objectContaining({ centralPresetId: 'central_bongo_cat' }))
  })

  it.each(['slideshow_hammerbeam', 'urchin-wave'])(
    'shows a static notice for %s without starting playback', id => {
      const catalog = id === 'urchin-wave' ? makeCatalog() : getSharpMipDisplayCatalog()
      const preset = catalog.presets.find(entry => entry.id === id)!
      const notice = id === 'urchin-wave'
        ? 'Preview unavailable'
        : 'Preview unavailable — artwork clearance pending'
      // The panel disables blocked cards. Exercise the renderer directly.
      view = mount(SharpMipPreview, { target, props: { role: preset.role, preset, playing: true } })
      flushSync()
      const preview = target.querySelector<HTMLElement>('.mip-preview')!
      expect(preview.dataset.previewSource).toBe('unavailable')
      expect(preview.dataset.frameCount).toBe('1')
      expect(preview.dataset.playing).toBe('false')
      expect(preview.getAttribute('aria-label')).toContain(notice)
      expect(preview.querySelector('.mip-caption-notice')?.textContent).toBe(notice)
      expect(preview.querySelector('svg')?.textContent).toMatch(/Preview\s*unavailable/)
      expect(preview.querySelector('svg')?.textContent).not.toMatch(/#1|RND|WPM|SLIDE/)
      expect(preview.querySelector('path, circle, polygon, rect')).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('does not imply pending clearance for an unimplemented cleared preset', () => {
    const preset = { ...getSharpMipDisplayCatalog().presets[0], implemented: false }
    view = mount(SharpMipPreview, { target, props: { role: preset.role, preset } })
    flushSync()
    expect(target.querySelector('.mip-caption-notice')?.textContent).toBe('Preview unavailable')
    expect(target.querySelector('.mip-caption a')).toBeNull()
  })

  it('keeps the landscape bitmap at the native origin', () => {
    const preset = getSharpMipDisplayCatalog().presets.find(entry => entry.id === 'static_balloon')!
    view = mount(SharpMipPreview, {
      target, props: { role: 'peripheral', preset, orientation: 'landscape' }
    })
    flushSync()
    expect(target.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 160 68')
    expect(target.querySelector('g')?.getAttribute('transform')).toBe('translate(0, 0)')
    expect(target.querySelector('path')?.getAttribute('d'))
      .toBe(decodePreviewFramePath(getSharpMipPreviewFrame('balloon')!, 'landscape').path)
  })

  function expectRotation(firmware: 0 | 180, visual: 0 | 180, badge: number = firmware) {
    expect(findButton('Rotate 180°').getAttribute('aria-pressed')).toBe(String(firmware === 180))
    expect(modalRoot.querySelector('.display-header .display-chip:last-child')?.textContent)
      .toBe(`${badge}°`)
    const captions = {
      0: { 0: '0°', 180: '0° fw · Flipped' },
      180: { 0: '180° fw · Upright', 180: '180° · Flipped' }
    }
    const quarterTurn = badge === 90 || badge === 270
    const rotationLabel = quarterTurn
      ? `${firmware} deg firmware rotation`
      : `${firmware} deg firmware rotation, preview ${visual === 180 ? 'flipped' : 'upright'}`
    const previews = modalRoot.querySelectorAll('.mip-preview')
    expect(previews).toHaveLength(2)
    for (const preview of previews) {
      expect(preview.getAttribute('data-rotation')).toBe(String(visual))
      expect(preview.getAttribute('data-firmware-rotation')).toBe(String(firmware))
      expect(preview.querySelector('.mip-screen-inner')?.classList.contains('is-rotated-180'))
        .toBe(visual === 180)
      expect(preview.querySelector('.mip-caption-meta')?.textContent?.trim())
        .toBe(quarterTurn ? `${firmware}° fw` : captions[firmware][visual])
      expect(preview.getAttribute('aria-label')).toContain(`, ${rotationLabel}`)
      if (quarterTurn) expect(preview.getAttribute('aria-label')).not.toContain(', preview ')
    }
  }

  function rotationDiff() {
    return [...modalRoot.querySelectorAll('.display-diff-line')]
      .map(line => line.textContent)
      .filter(line => line?.includes('CONFIG_SHARP_MIP_ROTATE_180'))
  }

  function toggleRotation() {
    findButton('Rotate 180°').click()
    flushSync()
  }

  it.each([180, 0] as const)('only stages an override while rotation differs from %i°', degrees => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(), declared: makeDeclared({ rotation_deg: degrees }), open: true,
        currentKconfigLines: ['CONFIG_SHARP_MIP_RUNTIME_ART_SWITCH=y']
      }
    })
    flushSync()
    expectRotation(degrees, 0)
    expect(rotationDiff()).toEqual([])

    toggleRotation()
    expectRotation(degrees === 180 ? 0 : 180, 180)
    expect(rotationDiff()).toEqual([degrees === 180
      ? '+ CONFIG_SHARP_MIP_ROTATE_180=n'
      : '+ CONFIG_SHARP_MIP_ROTATE_180=y'])

    toggleRotation()
    expect(rotationDiff()).toEqual([])
    expectRotation(degrees, 0)
  })

  it.each([90, 270])('keeps the declared %i° badge for an eligible display', degrees => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog({ rotation_supported: [0, 90, 180, 270] }),
        declared: makeDeclared({ rotation_deg: degrees }), open: true
      }
    })
    flushSync()
    expectRotation(0, 0, degrees)
    toggleRotation()
    expectRotation(180, 0, degrees)
  })

  it('restores staged rotation on the same mount without a declared rotation', () => {
    const staged = fromStore(writable<StagedDisplayConfig | null>(null))
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(), declared: makeDeclared({ rotation_deg: undefined }),
        get staged() { return staged.current },
        onStage: config => { staged.current = config }
      }
    })
    flushSync()
    findButton('Displays').click()
    flushSync()
    expectRotation(0, 0)
    toggleRotation()
    findButton('Stage display config').click()
    flushSync()
    expectRotation(180, 180)
    toggleRotation()
    expectRotation(0, 0)
    expect(modalRoot.textContent).toContain('Unstaged changes')

    findButton('Cancel').click()
    flushSync()
    expect(modalRoot.querySelector('[role="dialog"]')).toBeNull()
    findButton('Displays · Staged').click()
    flushSync()
    expectRotation(180, 180)
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
    expect(findButton('Done')).toBeTruthy()
    toggleRotation()
    expect(modalRoot.textContent).toContain('Unstaged changes')
  })

  it('reopens with staged No change despite an active central preset in the base .conf', () => {
    const catalog = makeCatalog()
    const currentKconfigLines = ['CONFIG_SHARP_MIP_PRESET_STATUS_STATIC=y']
    const staged = stageDisplayCombination(catalog, {
      centralPresetId: null, peripheralPresetId: 'urchin-wave', previousLines: currentKconfigLines
    })
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog, declared: makeDeclared(), open: true, currentKconfigLines, staged }
    })
    flushSync()
    expect(modalRoot.querySelector('[data-role-none="central"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
  })

  it('uses explicit base settings omitted from a partial stage without reporting edits', () => {
    const catalog = makeCatalog()
    // An animation without a preset duration leaves the existing .conf duration alone.
    delete catalog.presets.find(p => p.id === 'urchin-wave')!.defaultDurationMs
    const currentKconfigLines = [
      'CONFIG_SHARP_MIP_ROTATE_180=n',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=900',
      'CONFIG_SHARP_MIP_PRESET_BOOT_RANDOM=y'
    ]
    const staged = stageDisplayCombination(catalog, {
      peripheralPresetId: 'urchin-wave', previousLines: currentKconfigLines
    })
    expect(staged.lines).toEqual(['CONFIG_SHARP_MIP_PRESET_URCHIN_WAVE=y'])
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog, declared: makeDeclared({ rotation_deg: 180 }), open: true,
        currentKconfigLines, staged
      }
    })
    flushSync()
    expectRotation(0, 180)
    expect(rotationDiff()).toEqual(['  CONFIG_SHARP_MIP_ROTATE_180=n'])
    expect(findButton('Dark background').getAttribute('aria-pressed')).toBe('true')
    expect(modalRoot.querySelector<HTMLInputElement>('.display-duration-field input')?.value).toBe('900')
    expect(modalRoot.querySelector('.mip-preview[data-role="peripheral"]')?.getAttribute('data-preview-kind'))
      .toBe('urchin')
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
    expect(findButton('Done')).toBeTruthy()

    toggleRotation()
    expectRotation(180, 0)
    expect(rotationDiff()).toEqual(['- CONFIG_SHARP_MIP_ROTATE_180=n', '+ CONFIG_SHARP_MIP_ROTATE_180=y'])
    expect(modalRoot.textContent).toContain('Unstaged changes')
    toggleRotation()
    expectRotation(0, 180)
    expect(rotationDiff()).toEqual(['  CONFIG_SHARP_MIP_ROTATE_180=n'])
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
  })

  it.each([
    { base: undefined, override: false, expected: 180 },
    { base: undefined, override: true, expected: 0 },
    { base: 'CONFIG_SHARP_MIP_ROTATE_180=n', override: true, expected: 180 }
  ] as const)('reopens a staged rotation of $expected° with base $base', ({ base, override, expected }) => {
    const onStage = vi.fn<(staged: StagedDisplayConfig) => void>()
    const props = {
      catalog: makeCatalog(), declared: makeDeclared({ rotation_deg: 180 }), open: true,
      currentKconfigLines: base ? [base] : [], onStage
    }
    view = mount(DisplayCombinationsPanel, { target, props })
    flushSync()
    if (override) toggleRotation()
    findButton('Stage display config').click()
    flushSync()
    const staged = onStage.mock.calls[0][0]
    expect(staged.options.rotate180).toBe(override ? expected === 180 : undefined)
    if (!override) expect(staged.lines.join('\n')).not.toContain('CONFIG_SHARP_MIP_ROTATE_180')

    unmount(view)
    view = mount(DisplayCombinationsPanel, { target, props: { ...props, staged } })
    flushSync()
    expectRotation(expected, expected === 180 ? 0 : 180)
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
    expect(findButton('Done')).toBeTruthy()
    toggleRotation()
    expect(modalRoot.textContent).toContain('Unstaged changes')
    toggleRotation()
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
  })

  it('treats a Kconfig unset comment as off and shows the emitted assignment in the diff', () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(), declared: makeDeclared({ rotation_deg: 180 }), open: true,
        currentKconfigLines: ['# CONFIG_SHARP_MIP_ROTATE_180 is not set']
      }
    })
    flushSync()
    expectRotation(0, 180)
    expect(rotationDiff()).toEqual(['+ CONFIG_SHARP_MIP_ROTATE_180=n'])
    toggleRotation()
    expectRotation(180, 0)
    expect(rotationDiff()).toEqual(['+ CONFIG_SHARP_MIP_ROTATE_180=y'])
  })

  it('disables rotation and ignores an explicit y when the catalog only supports 0°', () => {
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog({ rotation_supported: [0] }), declared: makeDeclared(), open: true,
        currentKconfigLines: ['CONFIG_SHARP_MIP_ROTATE_180=y']
      }
    })
    flushSync()
    expect(findButton('Rotate 180°').disabled).toBe(true)
    expectRotation(0, 0)
    expect(rotationDiff()).toEqual([])
  })

  it('highlights pressed preview controls, including on hover', () => {
    const selector = ".display-controls .ui-btn[aria-pressed='true']:not(:disabled)"
    const css = panelCss.replace(/\s+/g, ' ')
    const rule = css.split(selector + ' {')[1]?.split('}')[0] ?? ''
    expect(rule).toContain('border-color: var(--accent)')
    expect(rule).toContain('background: color-mix')
    expect(css).toContain(selector + ':hover')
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
    expectRotation(0, 180)
    expect(rotationDiff()).toEqual(['  CONFIG_SHARP_MIP_ROTATE_180=n'])

    // Toggle 180° rotation and dark background (invert) live.
    toggleRotation()
    expectRotation(180, 0)
    expect(rotationDiff()).toEqual(['- CONFIG_SHARP_MIP_ROTATE_180=n', '+ CONFIG_SHARP_MIP_ROTATE_180=y'])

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
    expect(modalRoot.textContent).not.toMatch(/Export \.conf|Copy \.conf/)
  })

  it('distinguishes a cleared duration from an explicit 1200 ms when no default exists', () => {
    const catalog = makeCatalog()
    delete catalog.presets.find(p => p.id === 'urchin-wave')!.defaultDurationMs
    const staged = stageDisplayCombination(catalog, { peripheralPresetId: 'urchin-wave' })
    view = mount(DisplayCombinationsPanel, {
      target,
      props: { catalog, declared: makeDeclared(), open: true, staged }
    })
    flushSync()
    const input = modalRoot.querySelector<HTMLInputElement>('[aria-label="Total duration (ms)"]')!
    expect(input.value).toBe('')
    expect(modalRoot.textContent).not.toContain('Unstaged changes')
    input.value = '1200'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    findButton('Stage display config').click()
    flushSync()
    expect(findButton('Done')).toBeTruthy()
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(modalRoot.textContent).toContain('Unstaged changes')
  })

  it('does not flag false unstaged changes when reopening after staging blank default duration', async () => {
    const onStage = vi.fn()
    const currentKconfigLines = ['CONFIG_SHARP_MIP_ART_DURATION_MS=900']
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        currentKconfigLines,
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
    expect(stagedCfg.lines).toContain('CONFIG_SHARP_MIP_ART_DURATION_MS=300')

    // Simulate closing and reopening with the staged config retained.
    unmount(view)
    view = mount(DisplayCombinationsPanel, {
      target,
      props: {
        catalog: makeCatalog(),
        declared: makeDeclared(),
        open: true,
        staged: stagedCfg,
        currentKconfigLines,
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
    vi.useRealTimers()
    vi.unstubAllGlobals()
    if (view) unmount(view)
    view = undefined
    target.remove()
  })

  it('handles wired replacements locally only for demo slots outside Scheme', () => {
    const layout = [0, 1, 2].map(x => ({ row: 0, col: x, x, y: 0 }))
    const slots = ['central', 'peripheral'].map((role, i) => ({
      role, driver: 'oled_64x128', width_px: 128, height_px: 64, orientation: 'portrait',
      rotation_deg: 0, x: i * 2, y: 0, w: 1, h: 2, replaces_positions: [i * 2]
    }))
    const { source, schemeMode, displayConfig } = editor
    try {
      editor.displayConfig = displayConfigFromInfo({
        layouts: { default: { layout } }, x_displays: { default: slots }
      })
      editor.source = 'github'
      editor.schemeMode = false
      const props = {
        layout, bindings: layout.map(() => ({ value: '&none', params: [] })), onUpdate: vi.fn(),
        hideReplaced: false
      }
      view = mount(KeyboardLayout, { target, props })
      function check(keys: number, screens: number) {
        flushSync()
        expect(target.querySelectorAll('.key')).toHaveLength(keys)
        expect(target.querySelectorAll('.display-slot-overlay')).toHaveLength(screens)
      }
      check(3, 0)
      // The parent only pre-hides firmware slots, so local OLED replacements still apply.
      editor.source = 'demo'
      check(1, 2)
      editor.schemeMode = true
      check(3, 0)
      editor.schemeMode = false

      // An explicit slot list overrides the demo and leaves hiding to the caller.
      unmount(view)
      view = mount(KeyboardLayout, { target, props: { ...props, displaySlots: [{
        ...slots[0], role: 'central', driver: 'sharp_mip', orientation: 'portrait', width_px: 160, height_px: 68
      }] } })
      check(3, 1)
      expect(target.querySelector('[data-display-driver="sharp_mip"]')).not.toBeNull()
    } finally {
      Object.assign(editor, { source, schemeMode, displayConfig })
    }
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
    expect(preview?.getAttribute('data-rotation')).toBe('0')
    expect(preview?.getAttribute('aria-label')).toContain(', 0 deg rotation')
    expect(preview?.querySelector('.is-rotated-180')).toBeNull()
    expect(overlay?.getAttribute('data-declared-rotation')).toBe('180')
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

  it('animates the compact peripheral display preview on the main board', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    const catalog = getSharpMipDisplayCatalog()
    const urchin = catalog.presets.find(entry => entry.id === 'anim_urchin_loop')!
    const slots: DisplaySlot[] = [
      {
        role: 'central',
        driver: 'sharp_mip',
        width_px: 68,
        height_px: 160,
        orientation: 'portrait',
        rotation_deg: 0,
        x: 1,
        y: 0,
        w: 1,
        h: 2
      },
      {
        role: 'peripheral',
        driver: 'sharp_mip',
        width_px: 68,
        height_px: 160,
        orientation: 'portrait',
        rotation_deg: 0,
        x: 3,
        y: 0,
        w: 1,
        h: 2
      }
    ]
    view = mount(KeyboardLayout, {
      target,
      props: {
        layout: [{ x: 0, y: 0, row: 0, col: 0 }],
        bindings: [{ value: '&kp', params: [{ value: 'A', params: [] }] }],
        onUpdate: () => {},
        displaySlots: slots,
        displayPreviews: {
          centralPreset: null,
          peripheralPreset: urchin,
          durationMs: 1200
        }
      }
    })
    flushSync()

    const central = target.querySelector<HTMLElement>('.display-slot-overlay[data-display-slot-role="central"] .mip-preview')!
    const peripheral = target.querySelector<HTMLElement>('.display-slot-overlay[data-display-slot-role="peripheral"] .mip-preview')!
    expect(central.dataset.previewSource).toBe('idle')
    expect(central.querySelector('[data-central-status="sharp_mip"]')).not.toBeNull()
    expect(central.querySelector('[data-wpm-curve="true"]')).not.toBeNull()
    expect(central.querySelectorAll('[data-bt-profile]')).toHaveLength(5)
    expect(central.querySelector('[data-bt-profile="1"]')?.getAttribute('data-selected')).toBe('true')
    expect(central.querySelector('[data-bt-profile="2"]')?.getAttribute('data-selected')).toBe('false')
    expect(central.querySelector('[data-layer-label="true"]')?.textContent?.trim()).toBe('default')
    expect(peripheral.dataset.previewSource).toBe('extracted')
    expect(peripheral.dataset.playing).toBe('true')
    expect(peripheral.querySelector('path')?.getAttribute('data-frame-asset')).toBe('corro01')

    vi.advanceTimersByTime(100)
    flushSync()
    expect(peripheral.querySelector('path')?.getAttribute('data-frame-asset')).toBe('corro02')
  })

  it('pauses the compact peripheral animation when prefers-reduced-motion is active', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    const catalog = getSharpMipDisplayCatalog()
    const urchin = catalog.presets.find(entry => entry.id === 'anim_urchin_loop')!
    const slots: DisplaySlot[] = [
      {
        role: 'peripheral',
        driver: 'sharp_mip',
        width_px: 68,
        height_px: 160,
        orientation: 'portrait',
        rotation_deg: 0,
        x: 2,
        y: 0,
        w: 1,
        h: 2
      }
    ]
    view = mount(KeyboardLayout, {
      target,
      props: {
        layout: [{ x: 0, y: 0, row: 0, col: 0 }],
        bindings: [{ value: '&kp', params: [{ value: 'A', params: [] }] }],
        onUpdate: () => {},
        displaySlots: slots,
        displayPreviews: {
          centralPreset: null,
          peripheralPreset: urchin,
          durationMs: 1200
        }
      }
    })
    flushSync()

    const peripheral = target.querySelector<HTMLElement>('.display-slot-overlay[data-display-slot-role="peripheral"] .mip-preview')!
    expect(peripheral.dataset.playing).toBe('false')
    expect(peripheral.querySelector('path')?.getAttribute('data-frame-asset')).toBe('corro01')

    vi.advanceTimersByTime(1200)
    flushSync()
    expect(peripheral.querySelector('path')?.getAttribute('data-frame-asset')).toBe('corro01')
  })
})
