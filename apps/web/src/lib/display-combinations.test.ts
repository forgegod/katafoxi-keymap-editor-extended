import { describe, expect, it } from 'vitest'
import { getSharpMipDisplayCatalog, validateDisplayCatalog } from '@keymap-editor/keymap-core'
import {
  buildDisplayConfExport,
  buildDisplayKconfigDiffLines,
  centralAddonAvailability,
  centralStyleAvailability,
  centralStylePreview,
  classifyDisplayPreview,
  deriveDeclaredDisplayStateFromSlots,
  deriveDisplayStateFromReport,
  displayConfigFromInfo,
  DEFAULT_CENTRAL_STYLE_SELECTION,
  DISPLAY_FILTER_TABS,
  DISPLAY_REFLASH_NOTICE,
  displayModeLabel,
  filterDisplayPresets,
  formatFlashBytes,
  pairPresetsByRole,
  presetSupportsDuration,
  previewCentralStyleConfig,
  readDisplayKconfigState,
  resolveActiveDisplayPreviews,
  resolveDisplayDialogDeclaration,
  resolveDisplayMatch,
  seedCentralStyleSelection,
  selectCentralStyle,
  setCentralOption,
  stageDisplayCombination,
  stagedDisplayPatch,
  toggleCentralAddon,
  type DeclaredDisplayState,
  type DisplayCatalog,
  type DisplaySlot
} from './display-combinations'

it('serializes the cleared Bongo Cat variant when the staged cycle excludes Keebart Mod', () => {
  const catalog = getSharpMipDisplayCatalog()
  const staged = stageDisplayCombination(catalog, {
    centralStyle: selectCentralStyle(catalog, DEFAULT_CENTRAL_STYLE_SELECTION, 'compact'),
    centralPresetId: 'central_bongo_cat',
    centralRuntimeSwitch: true,
    centralRuntimeCycleIds: ['compact', 'strata']
  })
  expect(staged.centralPresetId).toBeNull()
  expect(stagedDisplayPatch('config/device.conf', staged)).toEqual({
    confPath: 'config/device.conf', bongoCat: false, centralStyleId: 'compact',
    centralRuntimeSwitch: true, centralRuntimeCycleIds: ['compact', 'strata']
  })
})

describe('central status settings', () => {
  const initial = DEFAULT_CENTRAL_STYLE_SELECTION

  it.each([
    { styleId: 'default', addonIds: [], runtime: false },
    { styleId: 'default', addonIds: ['modifiers'], runtime: false },
    { styleId: 'compact', addonIds: [], runtime: true }
  ])('preserves Bongo Cat when editing $styleId with add-ons $addonIds and runtime switching $runtime',
    ({ styleId, addonIds, runtime }) => {
      const catalog = getSharpMipDisplayCatalog()
      const previousLines = ['CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y']
      if (runtime) previousLines.push('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y # enabled')
      const style = { ...initial, styleId, explicit: true, addonIds }
      const preview = previewCentralStyleConfig(catalog, style, previousLines)!
      const staged = stageDisplayCombination(catalog, { centralStyle: style, previousLines })
      expect(preview.diffLines).toEqual(staged.diffLines)
      expect(staged.options.bongoCat).toBeUndefined()
      expect(staged.diffLines.some(line => line.text.includes('BONGO_CAT'))).toBe(false)
      expect(resolveActiveDisplayPreviews(catalog, previousLines, staged).centralPreset?.id).toBe('central_bongo_cat')
    })

  it('distinguishes an explicit central preset clear from an omitted preset', () => {
    const catalog = getSharpMipDisplayCatalog()
    const previousLines = ['CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y']
    const staged = stageDisplayCombination(catalog, { centralPresetId: null, previousLines })
    expect(staged.options.bongoCat).toBe(false)
    expect(staged.lines).toEqual(['CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=n'])
  })

  it('stages inversion and rotation alongside a standalone Bongo Cat clear', () => {
    const options = { bongoCat: false, inverted: true, rotate180: true }
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), options)
    expect(staged.options).toEqual(options)
    expect(staged.lines).toEqual([
      'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=n',
      'CONFIG_SHARP_MIP_ROTATE_180=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y'
    ])
  })

  it('seeds an active central style from the .conf as an implicit selection', () => {
    const catalog = getSharpMipDisplayCatalog()
    const readSelection = (lines: string[]) =>
      seedCentralStyleSelection(catalog, readDisplayKconfigState(catalog, lines).active)

    expect(readSelection(['CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y'])).toEqual({
      ...initial, styleId: 'strata', explicit: false
    })
    expect(readSelection(['CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=n'])).toEqual(initial)
    expect(readSelection(['CONFIG_SHARP_MIP_CENTRAL_STYLE_GEM=y'])).toEqual(initial)
    expect(readSelection([])).toEqual(initial)
  })

  it('gates styles and add-ons and emits Default only after an explicit selection', () => {
    const catalog = getSharpMipDisplayCatalog()
    const styles = catalog.centralStyles!
    const defaultStyle = styles.find(style => style.id === 'default')!
    expect(previewCentralStyleConfig(catalog, initial)).toBeNull()
    for (const style of styles) {
      const available = ['default', 'strata', 'compact', 'wpm_gauge', 'battery_minimal', 'bold_type'].includes(style.id)
      expect(centralStyleAvailability(style)).toBe(available ? 'Available' : 'License pending')
      const selection = selectCentralStyle(catalog, initial, style.id)
      if (available) {
        expect(selection).toEqual({ ...initial, styleId: style.id, explicit: true })
      } else {
        expect(selection).toBe(initial)
      }
    }
    for (const addon of catalog.centralAddons!) {
      expect(centralAddonAvailability(defaultStyle, addon)).toBe('Available')
      const selection = toggleCentralAddon(catalog, initial, addon.id)
      expect(selection).toEqual({ ...initial, addonIds: [addon.id], explicit: true })
    }
    expect(previewCentralStyleConfig(catalog, selectCentralStyle(catalog, initial, 'default'))?.lines)
      .toEqual(['CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y'])
    expect(() => previewCentralStyleConfig(catalog, { ...initial, explicit: true, styleId: 'gem' }))
      .toThrow('The selected central style is unavailable.')
  })

  it('emits selected style options and rejects integers outside catalog bounds', () => {
    const bundled = getSharpMipDisplayCatalog()
    const catalog = validateDisplayCatalog({
      ...bundled,
      centralStyles: bundled.centralStyles!.map(style =>
        style.id === 'gem' ? { ...style, implemented: true, license: { ...style.license, cleared: true } } : style
      )
    })
    const strata = catalog.centralStyles!.find(style => style.id === 'strata')!
    const gem = catalog.centralStyles!.find(style => style.id === 'gem')!
    const strataSelection = selectCentralStyle(catalog, initial, strata.id)
    const previous = ['CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y', 'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y']
    expect(previewCentralStyleConfig(catalog, strataSelection, previous)?.diffLines).toEqual([
      { kind: 'remove', text: 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y' },
      { kind: 'add', text: 'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y' },
      { kind: 'add', text: 'CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND=n' }
    ])
    const gemSelection = selectCentralStyle(catalog, strataSelection, gem.id)
    const maxWpm = gem.options.find(option => option.id === 'wpm_fixed_range_max')!
    for (const value of [10, 300]) {
      expect(previewCentralStyleConfig(catalog, setCentralOption(gemSelection, maxWpm, value))?.lines)
        .toEqual([
          'CONFIG_SHARP_MIP_CENTRAL_STYLE_GEM=y',
          'CONFIG_SHARP_MIP_GEM_WPM_FIXED_RANGE=y',
          `CONFIG_SHARP_MIP_GEM_WPM_FIXED_RANGE_MAX=${value}`
        ])
    }
    for (const value of [9, 301, 10.5, NaN]) {
      expect(() => previewCentralStyleConfig(catalog, setCentralOption(gemSelection, maxWpm, value)))
        .toThrow('Invalid value for central style option "wpm_fixed_range_max".')
    }
  })

  it('resolves a bundled portrait asset and a deterministic SVG transform', () => {
    const style = getSharpMipDisplayCatalog().centralStyles!.find(entry => entry.id === 'default')!
    expect(centralStylePreview(style, 0, false)).toEqual({
      url: '/display-previews/central-default.svg',
      transform: 'rotate(0 34 80)',
      inverted: false
    })
    expect(centralStylePreview(style, 180, true)).toEqual({
      url: '/display-previews/central-default.svg',
      transform: 'rotate(180 34 80)',
      inverted: true
    })
  })

  it('keeps the RGB control overlay across compatible styles and removes both settings when disabled', () => {
    const catalog = getSharpMipDisplayCatalog()
    const overlay = catalog.centralAddons!.find(addon => addon.id === 'rgb_control_overlay')!
    const timeout = overlay.subOptions[0]!
    const enabled = toggleCentralAddon(catalog, initial, overlay.id)
    const overlayLine = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY=y'
    const timeoutSymbol = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS'

    for (const style of catalog.centralStyles!) {
      if (['gem', 'battery', 'elemental'].includes(style.id)) {
        expect(centralAddonAvailability(style, overlay)).toBe(`Incompatible with ${style.label}`)
        continue
      }
      expect(centralAddonAvailability(style, overlay)).toBe('Available')
      const selected = selectCentralStyle(catalog, enabled, style.id)
      expect(previewCentralStyleConfig(catalog, selected)?.lines)
        .toEqual(expect.arrayContaining([overlayLine, `${timeoutSymbol}=2000`]))
    }

    for (const value of [500, 10000]) {
      const configured = setCentralOption(enabled, timeout, value)
      expect(previewCentralStyleConfig(catalog, configured)?.lines).toContain(`${timeoutSymbol}=${value}`)
    }
    for (const value of [499, 10001]) {
      const configured = setCentralOption(enabled, timeout, value)
      expect(() => previewCentralStyleConfig(catalog, configured))
        .toThrow('Invalid value for central add-on option "timeout_ms".')
    }

    const currentLines = previewCentralStyleConfig(catalog, enabled)!.lines
    const disabled = toggleCentralAddon(catalog, enabled, overlay.id)
    expect(previewCentralStyleConfig(catalog, disabled, currentLines)).toMatchObject({
      lines: ['CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY=n', 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y'],
      diffLines: expect.arrayContaining([
        { kind: 'remove', text: overlayLine },
        { kind: 'remove', text: `${timeoutSymbol}=2000` }
      ])
    })
  })
})

function makeCatalog(): DisplayCatalog {
  return validateDisplayCatalog({
    schemaVersion: 1,
    capability: {
      driver: 'sharp_mip',
      width_px: 68,
      height_px: 160,
      orientation: 'portrait',
      split: true,
      rotation_supported: [0, 180],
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
        sourceFork: 'example/display-widgets',
        pinnedRef: 'abc1234',
        license: { code: 'MIT', artwork: 'CC0-1.0', cleared: true }
      },
      {
        id: 'bongo-wpm',
        label: 'Bongo Cat WPM',
        role: 'central',
        mode: 'reactive_wpm',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_BONGO_WPM',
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
        label: 'Random Boot Gallery',
        role: 'peripheral',
        mode: 'random_boot',
        kconfigSymbol: 'CONFIG_SHARP_MIP_PRESET_BOOT_RANDOM',
        frameCount: 6,
        estimatedFlashBytes: 32768,
        flashWarning: true,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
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
        defaultDurationMs: 5000,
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

describe('display-combinations web helpers', () => {
  it('uses the virtual declaration only for Start without declared hardware', () => {
    const catalog = getSharpMipDisplayCatalog()
    const virtual = resolveDisplayDialogDeclaration('demo', null)
    expect(virtual).toEqual({
      sandbox: true,
      declared: {
        source: 'explicit_metadata',
        driver: 'sharp_mip',
        width_px: 160,
        height_px: 68,
        orientation: 'portrait',
        split: true,
        rotation_deg: 0,
        roles: ['central', 'peripheral'],
        zmk_version: 'v0.3',
        lvgl_version: 8
      }
    })
    expect(resolveDisplayMatch(catalog, virtual.declared).eligible).toBe(true)
    const real = makeDeclared()
    expect(resolveDisplayDialogDeclaration('demo', real)).toEqual({ sandbox: false, declared: real })
    for (const source of ['github', 'clipboard', 'filesystem', 'local', 'usb', null] as const) {
      const state = resolveDisplayDialogDeclaration(source, null)
      expect(state).toEqual({ sandbox: false, declared: null })
      expect(resolveDisplayMatch(catalog, state.declared).eligible).toBe(false)
    }
  })

  it('exports the active assignments from the paired preview diff with labels and a reflash note', () => {
    const catalog = getSharpMipDisplayCatalog()
    const previousLines = [
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=n',
      'CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y',
      'CONFIG_OTHER_SETTING=y'
    ]
    const peripheral = stageDisplayCombination(catalog, {
      peripheralPresetId: 'anim_urchin_loop',
      inverted: true,
      rotate180: true,
      durationMs: 4800,
      previousLines
    })
    const style = selectCentralStyle(catalog, DEFAULT_CENTRAL_STYLE_SELECTION, 'compact')
    const withAddon = toggleCentralAddon(catalog, style, 'modifiers')
    const central = previewCentralStyleConfig(catalog, withAddon, previousLines)!

    expect(buildDisplayConfExport([...peripheral.diffLines, ...central.diffLines], {
      peripheral: 'Urchin Loop (12 frames)',
      central: 'Compact'
    })).toBe([
      '# Sharp MiP display settings',
      '# Peripheral: Urchin Loop (12 frames)',
      '# Central: Compact',
      '# Rebuild and reflash firmware to apply.',
      '',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=4800',
      'CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y',
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=n',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_URCHIN_LOOP=y',
      'CONFIG_SHARP_MIP_ROTATE_180=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      ''
    ].join('\n'))
    expect(buildDisplayConfExport([{ kind: 'remove', text: previousLines[0] }], {}))
      .toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=n')
  })

  it('uses the declared driver without guessing coordinates and rejects untrusted slots', () => {
    const catalog = makeCatalog()
    const report = { supported: true, driver: 'sharp_mip', confLines: ['CONFIG_SHARP_MIP_ROTATE_180=y'] }
    expect(deriveDisplayStateFromReport(report, catalog)).toMatchObject({
      declared: { driver: 'sharp_mip', source: 'explicit_metadata' }, slots: null, currentKconfigLines: report.confLines
    })
    for (const invalid of [{ supported: false }, { driver: 'other' }, { slots: [{ x: 10 }] }]) {
      expect(deriveDisplayStateFromReport({ ...report, ...invalid }, catalog).declared).toBeNull()
    }
  })

  it('rejects GitHub OLED even when the report claims support and supplies Sharp MiP configuration', () => {
    const slots = ['central', 'peripheral'].map((role, i) => ({
      driver: 'oled_64x128', width_px: 128, height_px: 64, orientation: 'portrait',
      role, rotation_deg: 0, x: i * 2, y: 1, w: 1, h: 2
    }))
    const info = { layouts: { default: { layout: [{ x: 0, y: 0 }] } }, x_displays: { default: slots } }
    const local = displayConfigFromInfo(info)
    expect(local).toMatchObject({ supported: false, preview: { slots, previewOnly: true, exportable: false } })
    const github = {
      supported: true, driver: 'oled_64x128', slots, confPath: 'config/board.conf',
      confLines: ['CONFIG_SHARP_MIP_ROTATE_180=y']
    }
    for (const report of [local, github]) {
      expect(deriveDisplayStateFromReport(report, getSharpMipDisplayCatalog())).toMatchObject({
        declared: null, slots: null, currentKconfigLines: [], unavailableReason: 'Unsupported display driver "oled_64x128".'
      })
    }
  })

  it('takes explicit non-GitHub positions only from the loaded layout', () => {
    const slot = {
      driver: 'sharp_mip', width_px: 68, height_px: 160, orientation: 'portrait',
      role: 'peripheral', rotation_deg: 0, x: 3, y: 1, w: 1, h: 2
    }
    const info = { layouts: { default: { layout: [{ x: 0, y: 0 }] } }, x_displays: { other: [slot] } }
    expect(displayConfigFromInfo(info)).toBeNull()
    const report = displayConfigFromInfo({ ...info, x_displays: { default: [slot] } })
    expect(deriveDisplayStateFromReport(report, makeCatalog())).toMatchObject({
      declared: { source: 'x_displays', roles: ['peripheral'] }, slots: [slot]
    })
  })

  it('keeps split display overlays with independent supported rotations', () => {
    const slot = {
      driver: 'sharp_mip', width_px: 68, height_px: 160, orientation: 'portrait',
      role: 'central', rotation_deg: 0, x: 0, y: 1, w: 1, h: 2
    }
    const slots = [slot, { ...slot, role: 'peripheral', x: 5, rotation_deg: 180 }]
    const report = { supported: true, driver: slot.driver, slots }
    const result = deriveDisplayStateFromReport(report, makeCatalog())
    expect(result.slots).toEqual(slots)
    expect(result.declared?.roles).toEqual(['central', 'peripheral'])
    slots[1].rotation_deg = 90
    expect(deriveDisplayStateFromReport(report, makeCatalog()).declared).toBeNull()
  })

  it('refuses unimplemented and uncleared presets independently', () => {
    const catalog = makeCatalog()
    catalog.presets[0].implemented = false
    catalog.presets[2].license.cleared = false
    expect(() => stageDisplayCombination(catalog, { centralPresetId: 'status-static' })).toThrow(/unavailable/)
    expect(() => stageDisplayCombination(catalog, { peripheralPresetId: 'boot-random' })).toThrow(/unavailable/)
  })

  it('exposes the five approved filter tabs in order', () => {
    expect(DISPLAY_FILTER_TABS.map(tab => tab.label)).toEqual([
      'All',
      'Static',
      'Random boot',
      'Animated',
      'Slideshow'
    ])
  })

  it('filters presets by mode tab and pairs reactive_wpm with Animated', () => {
    const { presets } = makeCatalog()
    expect(filterDisplayPresets(presets, 'all')).toHaveLength(5)
    expect(filterDisplayPresets(presets, 'static').map(p => p.id)).toEqual(['status-static'])
    expect(filterDisplayPresets(presets, 'random_boot').map(p => p.id)).toEqual(['boot-random'])
    expect(filterDisplayPresets(presets, 'animation').map(p => p.id)).toEqual([
      'bongo-wpm',
      'urchin-wave'
    ])
    expect(filterDisplayPresets(presets, 'slideshow').map(p => p.id)).toEqual([
      'gallery-slideshow'
    ])
  })

  it('pairs presets by role and classifies preview kinds', () => {
    const { presets } = makeCatalog()
    const paired = pairPresetsByRole(presets)
    expect(paired.central.map(p => p.id)).toEqual(['status-static', 'bongo-wpm'])
    expect(paired.peripheral.map(p => p.id)).toEqual([
      'boot-random',
      'urchin-wave',
      'gallery-slideshow'
    ])
    expect(classifyDisplayPreview(presets[0])).toBe('static')
    expect(classifyDisplayPreview(presets[1])).toBe('bongo_cat')
    expect(classifyDisplayPreview(presets[2])).toBe('random_boot')
    expect(classifyDisplayPreview(presets[3])).toBe('urchin')
    expect(classifyDisplayPreview(presets[4])).toBe('slideshow')
    expect(classifyDisplayPreview(null)).toBe('static')
    expect(displayModeLabel('reactive_wpm')).toBe('Reactive WPM')
  })

  it('formats flash sizes and detects duration support', () => {
    expect(formatFlashBytes(0)).toBe('0 B')
    expect(formatFlashBytes(512)).toBe('512 B')
    expect(formatFlashBytes(4096)).toBe('4 KB')
    expect(formatFlashBytes(1536)).toBe('1.5 KB')
    expect(formatFlashBytes(1024 * 1024)).toBe('1.0 MB')
    const { presets } = makeCatalog()
    expect(presetSupportsDuration(presets[0])).toBe(false)
    expect(presetSupportsDuration(presets[3])).toBe(true)
    expect(presetSupportsDuration(presets[4])).toBe(true)
  })

  it('computes deterministic sorted diff lines ignoring comments and blanks', () => {
    const diff = buildDisplayKconfigDiffLines(
      [
        '# comment',
        '',
        'CONFIG_SHARP_MIP_PRESET_OLD=y',
        'CONFIG_SHARP_MIP_ROTATE_180=n',
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=y'
      ],
      [
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
        'CONFIG_SHARP_MIP_ROTATE_180=y',
        'CONFIG_SHARP_MIP_PRESET_NEW=y'
      ]
    )
    expect(diff).toEqual([
      { kind: 'add', text: 'CONFIG_SHARP_MIP_PRESET_NEW=y' },
      { kind: 'remove', text: 'CONFIG_SHARP_MIP_PRESET_OLD=y' },
      { kind: 'remove', text: 'CONFIG_SHARP_MIP_ROTATE_180=n' },
      { kind: 'add', text: 'CONFIG_SHARP_MIP_ROTATE_180=y' },
      { kind: 'context', text: 'CONFIG_SHARP_MIP_WIDGET_INVERTED=y' }
    ])
  })

  it('stages paired central and peripheral presets even when only one supports invert', () => {
    const catalog = makeCatalog()
    const staged = stageDisplayCombination(catalog, {
      centralPresetId: 'status-static',
      peripheralPresetId: 'gallery-slideshow',
      inverted: true,
      rotate180: true,
      durationMs: 2500,
      previousLines: [
        'CONFIG_SHARP_MIP_PRESET_STATUS_STATIC=y',
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=n',
        'CONFIG_SHARP_MIP_ROTATE_180=n'
      ]
    })

    expect(staged.lines).toEqual([
      'CONFIG_SHARP_MIP_ART_DURATION_MS=2500',
      'CONFIG_SHARP_MIP_PRESET_SLIDESHOW=y',
      'CONFIG_SHARP_MIP_PRESET_STATUS_STATIC=y',
      'CONFIG_SHARP_MIP_ROTATE_180=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y'
    ])
    expect(staged.diffLines).toEqual([
      { kind: 'add', text: 'CONFIG_SHARP_MIP_ART_DURATION_MS=2500' },
      { kind: 'add', text: 'CONFIG_SHARP_MIP_PRESET_SLIDESHOW=y' },
      { kind: 'context', text: 'CONFIG_SHARP_MIP_PRESET_STATUS_STATIC=y' },
      { kind: 'remove', text: 'CONFIG_SHARP_MIP_ROTATE_180=n' },
      { kind: 'add', text: 'CONFIG_SHARP_MIP_ROTATE_180=y' },
      { kind: 'remove', text: 'CONFIG_SHARP_MIP_WIDGET_INVERTED=n' },
      { kind: 'add', text: 'CONFIG_SHARP_MIP_WIDGET_INVERTED=y' }
    ])
    expect(staged.reflashRequired).toBe(true)
    expect(staged.notice).toBe(DISPLAY_REFLASH_NOTICE)
  })

  it('throws on missing selection or unknown preset ID', () => {
    const catalog = makeCatalog()
    expect(() => stageDisplayCombination(catalog, {})).toThrow(/Select at least one/)
    expect(() =>
      stageDisplayCombination(catalog, { centralPresetId: 'does-not-exist' })
    ).toThrow(/Unknown display preset/)
  })

  it('refuses display matching when catalog or declared metadata is missing', () => {
    const catalog = makeCatalog()
    expect(resolveDisplayMatch(null, makeDeclared()).eligible).toBe(false)
    const missing = resolveDisplayMatch(catalog, null)
    expect(missing.eligible).toBe(false)
    expect(missing.compatiblePresets).toEqual([])
    expect(missing.reasons[0]).toMatch(/Missing declared display metadata/)
  })

  it('derives DeclaredDisplayState strictly from explicit slots', () => {
    expect(deriveDeclaredDisplayStateFromSlots(null)).toBeNull()
    expect(deriveDeclaredDisplayStateFromSlots([])).toBeNull()
    const slots: DisplaySlot[] = [
      {
        role: 'central',
        driver: 'sharp_mip',
        width_px: 68,
        height_px: 160,
        orientation: 'portrait',
        rotation_deg: 180,
        x: 0,
        y: 0,
        w: 1,
        h: 2,
        replaces_positions: [0]
      },
      {
        role: 'peripheral',
        driver: 'sharp_mip',
        width_px: 68,
        height_px: 160,
        orientation: 'portrait',
        rotation_deg: 180,
        x: 10,
        y: 0,
        w: 1,
        h: 2
      }
    ]
    expect(
      deriveDeclaredDisplayStateFromSlots(slots, { split: true, zmk_version: 'v0.3', lvgl_version: 8 })
    ).toEqual({
      driver: 'sharp_mip',
      width_px: 68,
      height_px: 160,
      orientation: 'portrait',
      split: true,
      rotation_deg: 180,
      roles: ['central', 'peripheral'],
      zmk_version: 'v0.3',
      lvgl_version: 8,
      source: 'x_displays'
    })
    expect(deriveDeclaredDisplayStateFromSlots(slots)?.split).toBe(false)
  })

  it('reads display Kconfig assignments and unset comments accurately', () => {
    const catalog = makeCatalog()
    const state = readDisplayKconfigState(catalog, [
      'CONFIG_SHARP_MIP_PRESET_URCHIN_WAVE=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y # dark',
      'CONFIG_SHARP_MIP_ROTATE_180=n',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=2400',
      '# CONFIG_SHARP_MIP_WIDGET_INVERTED is not set'
    ])
    expect(state.active.has('CONFIG_SHARP_MIP_PRESET_URCHIN_WAVE')).toBe(true)
    expect(state.invertedVal).toBe(false)
    expect(state.rotateVal).toBe(false)
    expect(state.durationVal).toBe(2400)
  })

  it('resolves active and staged display previews while ignoring unavailable presets', () => {
    const catalog = makeCatalog()
    const baseLines = [
      'CONFIG_SHARP_MIP_PRESET_STATUS_STATIC=y',
      'CONFIG_SHARP_MIP_PRESET_URCHIN_WAVE=y',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=2400'
    ]
    const fromBase = resolveActiveDisplayPreviews(catalog, baseLines)
    expect(fromBase.centralPreset?.id).toBe('status-static')
    expect(fromBase.peripheralPreset?.id).toBe('urchin-wave')
    expect(fromBase.durationMs).toBe(2400)

    const staged = stageDisplayCombination(catalog, {
      peripheralPresetId: 'boot-random',
      previousLines: baseLines
    })
    const withStaged = resolveActiveDisplayPreviews(catalog, baseLines, staged)
    expect(withStaged.centralPreset?.id).toBe('status-static')
    expect(withStaged.peripheralPreset?.id).toBe('boot-random')
    expect(withStaged.durationMs).toBe(2400)

    const blockedCatalog: DisplayCatalog = {
      ...catalog,
      presets: catalog.presets.map(preset =>
        preset.id === 'gallery-slideshow'
          ? { ...preset, license: { ...preset.license, cleared: false } }
          : preset
      )
    }
    const unavailableOnly = resolveActiveDisplayPreviews(blockedCatalog, ['CONFIG_SHARP_MIP_PRESET_SLIDESHOW=y'])
    expect(unavailableOnly.peripheralPreset).toBeNull()
    expect(unavailableOnly.centralPreset).toBeNull()
  })

  it('stages and restores Bongo Cat alongside the existing peripheral configuration', () => {
    const catalog = getSharpMipDisplayCatalog()
    const catLine = 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y'
    const previousLines = ['CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y']
    const staged = stageDisplayCombination(catalog, {
      centralPresetId: 'central_bongo_cat', durationMs: 1200, previousLines
    })
    expect(staged.lines).toEqual([catLine])
    expect(staged.diffLines).toEqual([{ kind: 'add', text: catLine }])
    expect(staged.options).toEqual({})
    for (const previews of [
      resolveActiveDisplayPreviews(catalog, previousLines, staged),
      resolveActiveDisplayPreviews(catalog, [...previousLines, catLine])
    ]) {
      expect(previews.centralPreset?.id).toBe('central_bongo_cat')
      expect(previews.peripheralPreset?.id).toBe('static_balloon')
    }
    expect(resolveActiveDisplayPreviews(catalog, [catLine, '# CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT is not set'])
      .centralPreset).toBeNull()
    expect(() => stageDisplayCombination(catalog, { peripheralPresetId: 'slideshow_hammerbeam' }))
      .toThrow(/unavailable/)
  })

  it('seeds central add-ons and option values from existing .conf lines and staged state', () => {
    const catalog = getSharpMipDisplayCatalog()
    const lines = [
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME=n',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN,DE"',
      'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY=y',
      'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS=3500'
    ]
    const state = readDisplayKconfigState(catalog, lines)
    const seeded = seedCentralStyleSelection(catalog, state.active, lines)
    expect(seeded).toEqual({
      styleId: 'compact',
      explicit: false,
      addonIds: ['raw_hid_telemetry', 'rgb_control_overlay'],
      optionValues: {
        CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME: false,
        CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS: 'EN,DE',
        CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS: 3500
      }
    })

    const fromStaged = seedCentralStyleSelection(catalog, new Set(), [], {
      styleId: 'default',
      addonIds: ['raw_hid_telemetry'],
      addonOptions: { time: false, layouts: 'DE,US' }
    })
    expect(fromStaged).toEqual({
      styleId: 'default',
      explicit: true,
      addonIds: ['raw_hid_telemetry'],
      optionValues: {
        CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME: false,
        CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS: 'DE,US'
      }
    })
  })

  it('stages central styles and Raw HID telemetry standalone or alongside a peripheral preset', () => {
    const catalog = getSharpMipDisplayCatalog()
    const previousLines = [
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y',
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
      'CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y'
    ]
    const standalone = stageDisplayCombination(catalog, {
      centralStyle: {
        styleId: 'default',
        explicit: true,
        addonIds: ['raw_hid_telemetry'],
        optionValues: {
          CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME: true,
          CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS: 'EN,DE'
        }
      },
      inverted: true,
      previousLines
    })
    expect(standalone.centralPresetId).toBeNull()
    expect(standalone.peripheralPresetId).toBeNull()
    expect(standalone.centralStyle).toEqual({
      styleId: 'default',
      addonIds: ['raw_hid_telemetry'],
      addonOptions: { time: true, layouts: 'EN,DE' }
    })
    expect(standalone.lines).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y')
    expect(standalone.lines).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y')
    expect(standalone.lines).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN,DE"')
    expect(standalone.lines).toContain('CONFIG_SHARP_MIP_WIDGET_INVERTED=y')
    expect(standalone.diffLines).toContainEqual({
      kind: 'remove',
      text: 'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y'
    })
    expect(standalone.diffLines).toContainEqual({
      kind: 'remove',
      text: 'CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y'
    })

    const combined = stageDisplayCombination(catalog, {
      peripheralPresetId: 'static_mountain',
      centralStyle: {
        styleId: 'compact',
        explicit: true,
        addonIds: ['raw_hid_telemetry'],
        optionValues: {}
      },
      previousLines
    })
    expect(combined.peripheralPresetId).toBe('static_mountain')
    expect(combined.centralStyle).toEqual({ styleId: 'compact', addonIds: ['raw_hid_telemetry'] })
    expect(combined.lines).toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y')
    expect(combined.lines).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y')
    expect(combined.lines).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y')
  })
})
