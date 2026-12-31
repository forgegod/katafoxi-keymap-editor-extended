import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import artwork from '../data/display-preview-frames-sharp-mip.json' with { type: 'json' }
import sharpMipPresets from '../data/display-presets-sharp-mip.json' with { type: 'json' }
import { describe, expect, it } from 'vitest'
import {
  decodePreviewFramePath,
  deriveDisplayPreviewFromInfo,
  DisplayCatalogValidationError,
  emitCentralStyleKconfig,
  getCentralStylePreviewTransform,
  getSharpMipPresetPreviewFrames,
  getSharpMipPreviewFrame,
  emitDisplayPresetKconfig,
  emitPairedDisplayPresetKconfig,
  applyDisplayConfigPatch,
  findPairedIncompatibleDisplayBindings,
  parsePairedDisplayPresetKconfig,
  readDisplayRuntimeCycle,
  findIncompatibleCentralStyleForBongoCat,
  getManagedCentralDisplayKconfigSymbols,
  getSharedDisplayKconfigSymbols,
  getManagedPairedDisplayKconfigSymbols,
  getPairedDisplayPresets,
  findPairedDisplayPreset,
  isPairedDisplayPresetAvailable,
  getSharpMipDisplayCatalog,
  isCentralAddonAvailable,
  isCentralAddonCompatible,
  isCentralStyleAvailable,
  isDisplayPresetAvailable,
  InfoValidationError,
  matchDisplayCatalog,
  parseDisplaySlotsFromInfoJson,
  validateDisplayCatalog,
  type CentralStyle,
  type DeclaredDisplayState,
  type DisplayCatalog
} from './index.js'

describe('Sharp MiP catalog', () => {
  it('caches the validated catalog without importing board geometry', () => {
    const catalog = getSharpMipDisplayCatalog()
    expect(getSharpMipDisplayCatalog()).toBe(catalog)
    expect(catalog).not.toHaveProperty('x_displays_layouts')
    expect(catalog.presets.filter(isDisplayPresetAvailable).map(p => p.id)).toEqual([
      'random_boot_balloon_mountain', 'static_mountain', 'static_balloon', 'anim_urchin_loop', 'central_bongo_cat'
    ])
  })

  it('validates implementation status independently of clearance', () => {
    const input = makeCatalogInput()
    const first = (input.presets as Record<string, unknown>[])[0]!
    expect(isDisplayPresetAvailable(validateDisplayCatalog(input).presets[0]!)).toBe(true)
    first.implemented = false
    expect(isDisplayPresetAvailable(validateDisplayCatalog(input).presets[0]!)).toBe(false)
    first.implemented = 'yes'
    expect(() => validateDisplayCatalog(input)).toThrow(/implemented/)
  })
})

const pairedIds = [
  'keebart_horizon', 'famyliar', 'forest_friends', 'frog_pond', 'keebart_worldwave',
  'keebart_worldwave_crab', 'rolling', 'unix', 'vim', 'z16068'
]

describe('Sharp MiP paired catalog', () => {
  const catalog = getSharpMipDisplayCatalog()

  it('derives only compatible preview themes for validated portrait OLED pairs', () => {
    const slot = {
      driver: 'oled_64x128', width_px: 128, height_px: 64, orientation: 'portrait',
      role: 'central', rotation_deg: 0, x: 1, y: 1, w: 1, h: 2
    }
    const preview = (overrides = {}) => deriveDisplayPreviewFromInfo({
      layouts: { default: { layout: [{ x: 0, y: 0 }] } },
      x_displays: { default: [slot, { ...slot, role: 'peripheral', x: 3, ...overrides }] }
    }, catalog)
    expect(preview()).toMatchObject({ driver: 'oled_64x128', previewOnly: true, exportable: false })
    expect(preview()?.themes.map(theme => theme.id)).toEqual(['keebart_horizon', 'famyliar', 'rolling', 'unix', 'vim'])
    for (const invalid of [
      { role: 'central' }, { driver: 'sharp_mip' }, { orientation: 'landscape' },
      { width_px: 64 }, { height_px: 128 }, { rotation_deg: 90 }, { replaces_positions: [1] }, { x: NaN }
    ]) expect(preview(invalid)).toBeNull()
  })

  it('ships all ten pinned designs with measured per-half flash deltas', () => {
    const pairs = getPairedDisplayPresets(catalog)
    expect(pairs.map(p => p.id)).toEqual(pairedIds)
    expect(pairs.map(p => p.animationMode)).toEqual([
      'events', 'balanced', 'balanced', 'balanced', 'always', 'always', 'balanced', 'balanced', 'balanced', 'balanced'
    ])
    // Firmware 4f22a00 records signed flash deltas in the source catalog only.
    expect(sharpMipPresets.pairedPresets.map(({ flashDeltaBytes }) => [flashDeltaBytes.left, flashDeltaBytes.right]))
      .toEqual([
        [-45452, -15396], [-37368, -8676], [-36240, -1464], [-43256, -11700], [-34900, 19528],
        [-34900, 26368], [-46740, -16532], [-46336, -16328], [-46500, -16712], [-46808, -16328]
      ])
    expect(pairs).toEqual(sharpMipPresets.pairedPresets.map(({ flashDeltaBytes, ...pair }) => pair))
    expect(pairs.filter(p => p.displays.oled_64x128.supported).map(p => p.id))
      .toEqual(['keebart_horizon', 'famyliar', 'rolling', 'unix', 'vim'])
    for (const pair of pairs) {
      expect(pair.description).toMatch(/^Left .+\. Right .+\./)
      expect(findPairedDisplayPreset(catalog, pair.id)).toBe(pair)
      const source = pair.id === 'keebart_horizon'
        ? { sourceFork: 'Keebart/zmk-config', pinnedRef: 'cd98db39164f61fb94646432bb9293331dce58db' }
        : { sourceFork: 'zmkee/keebart-display-presets', pinnedRef: '699909b08b70ac8bfe2d445a198482fd2893961f' }
      expect(pair).toMatchObject({
        ...source,
        implemented: true,
        license: { code: 'MIT', cleared: true },
        kconfigEnableSymbol: 'CONFIG_SHARP_MIP_KEEBART_PRESET',
        kconfigSymbol: `CONFIG_SHARP_MIP_KEEBART_PRESET_${pair.id.toUpperCase()}`
      })
      const { sharp_mip_68x160: sharp, oled_64x128: oled } = pair.displays
      expect(sharp).toMatchObject({ supported: true, activeTarget: true })
      expect(sharp.boards).toEqual(['corne_choc_pro_bt', 'sofle_choc_pro_bt', 'piantor_pro_bt'])
      expect(oled.activeTarget).toBe(false)
      expect(oled.boards).toEqual(oled.supported ? ['corne_choc_pro', 'sofle_choc_pro'] : [])
      expect(isPairedDisplayPresetAvailable(pair)).toBe(true)
      expect(isPairedDisplayPresetAvailable({ ...pair, implemented: false })).toBe(false)
      expect(isPairedDisplayPresetAvailable({ ...pair, license: { ...pair.license, cleared: false } })).toBe(false)
    }
  })

  it('retains the photography and icon credits alongside the MIT code license', () => {
    const credits = (id: string) => findPairedDisplayPreset(catalog, id)!.license.attributions.join(' ')
    expect(credits('keebart_worldwave')).toContain('KPNO/NOIRLab/NSF/AURA/Ryan Steinberg and Family/Adam Block')
    expect(credits('keebart_worldwave_crab')).toContain('NASA, ESA, CSA, STScI, T. Temim')
    for (const id of ['keebart_worldwave', 'keebart_worldwave_crab']) {
      expect(credits(id)).toContain('CC BY 4.0')
    }
    expect(credits('z16068')).toMatch(/Font Awesome/)
    expect(credits('z16068')).toContain('Material Design Icons')
  })

  it('accepts a legacy catalog without exposing any pairs', () => {
    const legacy = validateDisplayCatalog(makeCatalogInput())
    expect(getPairedDisplayPresets(legacy)).toEqual([])
    expect(findPairedDisplayPreset(legacy, 'vim')).toBeNull()
    expect(getManagedPairedDisplayKconfigSymbols(legacy)).toEqual([])
  })

  it('reserves one enable switch and a distinct selector per pair', () => {
    const symbols = getManagedPairedDisplayKconfigSymbols(catalog)
    expect(symbols).toEqual(['CONFIG_SHARP_MIP_KEEBART_PRESET',
      ...pairedIds.map(id => `CONFIG_SHARP_MIP_KEEBART_PRESET_${id.toUpperCase()}`).sort()])
    const input = structuredClone(sharpMipPresets)
    input.centralStyles[0]!.kconfigSymbol = symbols[0]!
    expect(() => validateDisplayCatalog(input)).toThrow(/duplicates Kconfig/)
    expect(() => validateDisplayCatalog({ ...sharpMipPresets, pairedPresets: [...catalog.pairedPresets!, catalog.pairedPresets![0]] }))
      .toThrow(/duplicates ID/)
  })

  it('reserves future paired selectors across independent and shared symbols even in legacy catalogs', () => {
    const future = `${enablePair}_FUTURE`
    for (const pairedPresets of [undefined, sharpMipPresets.pairedPresets]) {
      const input = { ...structuredClone(sharpMipPresets), pairedPresets }
      const entries = [
        input.presets[0]!, input.centralStyles[0]!, input.centralStyles[1]!.options[0]!,
        input.centralAddons[0]!, input.centralAddons[2]!.subOptions[0]!
      ]
      for (const entry of entries) {
        const original = entry.kconfigSymbol
        entry.kconfigSymbol = future
        expect(() => validateDisplayCatalog(input)).toThrow(/KEEBART_PRESET_FUTURE/)
        entry.kconfigSymbol = original
      }
      for (const key of ['invert', 'rotate180', 'durationMs']) {
        const kconfig = { ...input.kconfig, [key]: future }
        expect(() => validateDisplayCatalog({ ...input, kconfig })).toThrow(/KEEBART_PRESET_FUTURE/)
      }
    }
  })

  it('rejects source metadata for unsupported OLED displays', () => {
    const pair = structuredClone(sharpMipPresets.pairedPresets.find(p => p.id === 'forest_friends')!)
    const { sourceFork, pinnedRef } = pair
    Object.assign(pair.displays.oled_64x128, { sourceFork, pinnedRef })
    expect(() => validateDisplayCatalog({ ...sharpMipPresets, pairedPresets: [pair] }))
      .toThrow(/oled_64x128 must only list metadata for supported displays/)
  })

  it.each([
    ['id', 'bad-id'], ['description', ''], ['name', ' '], ['tagline', 'https://example.org'],
    ['author.github', 'javascript:alert(1)'], ['author.name', null], ['sourceFork', 'https://github.com/x/y'],
    ['pinnedRef', 'main'], ['animationMode', 'fast'], ['implemented', 1],
    ['boards', ['other']], ['license.noticePath', '../outside'],
    ['displays.oled_64x128.pinnedRef', 'HEAD'],
    ['displays.sharp_mip_68x160.entry', '../outside'], ['displays.oled_64x128.entry', 'https://example.org'],
    ['kconfigSymbol', 'CONFIG_OTHER'], ['kconfigEnableSymbol', 'CONFIG_OTHER'],
    ['license.cleared', 'yes'], ['license.attributions', ['']], ['license.artwork', null], ['license.code', ''],
    ['displays.sharp_mip_68x160.activeTarget', false], ['displays.sharp_mip_68x160.supported', false],
    ['displays.sharp_mip_68x160.boards', []], ['displays.oled_64x128', null],
    ['displays.oled_64x128.activeTarget', true], ['displays.oled_64x128.supported', false],
    ['displays.oled_64x128.boards', ['duplicate', 'duplicate']]
  ] as const)('rejects invalid paired metadata at %s', (field, invalid) => {
    const pair = structuredClone(sharpMipPresets.pairedPresets[0]!)
    const path = field.split('.')
    const key = path.pop()!
    const parent = path.reduce((obj, part) => Reflect.get(obj, part), pair)
    Reflect.set(parent, key, invalid)
    expect(() => validateDisplayCatalog({ ...sharpMipPresets, pairedPresets: [pair] }))
      .toThrow(DisplayCatalogValidationError)
  })
})

const enablePair = 'CONFIG_SHARP_MIP_KEEBART_PRESET'
const pairedCatalog = getSharpMipDisplayCatalog()

function unimplementedCatalog(id: string) {
  const catalog = structuredClone(pairedCatalog)
  findPairedDisplayPreset(catalog, id)!.implemented = false
  return catalog
}

describe('paired Kconfig', () => {
  it.each(pairedIds)('round trips %s and gates emission independently', id => {
    const lines = [`${enablePair}=y`, `${enablePair}_${id.toUpperCase()}=y`]
    const pending = unimplementedCatalog(id)
    expect(parsePairedDisplayPresetKconfig(pending, lines)).toEqual({ pairedPresetId: id })
    expect(() => emitPairedDisplayPresetKconfig(pending, id)).toThrow(/unavailable/)
    const uncleared = structuredClone(pairedCatalog)
    findPairedDisplayPreset(uncleared, id)!.license.cleared = false
    expect(() => emitPairedDisplayPresetKconfig(uncleared, id)).toThrow(/unavailable/)
    expect(emitPairedDisplayPresetKconfig(pairedCatalog, id)).toEqual(lines)
    const flags = { inverted: false, rotate180: true }
    const emitted = emitPairedDisplayPresetKconfig(pairedCatalog, id, flags)
    expect(emitted).toEqual([...lines, 'CONFIG_SHARP_MIP_ROTATE_180=y', 'CONFIG_SHARP_MIP_WIDGET_INVERTED=n'])
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, emitted.join('\r\n')))
      .toEqual({ pairedPresetId: id, ...flags })
  })

  it('respects the last assignment, inline comments and explicit unsets', () => {
    const lines = [
      `${enablePair}=y`, `${enablePair}_UNIX=y`, `${enablePair}_UNIX=n`,
      `  ${enablePair}_VIM = y # selected`, 'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      'CONFIG_SHARP_MIP_ROTATE_180=y', '# CONFIG_SHARP_MIP_ROTATE_180 is not set'
    ]
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, lines))
      .toEqual({ pairedPresetId: 'vim', inverted: true, rotate180: false })
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, [...lines, `# ${enablePair} is not set`])).toBeNull()
  })

  it('refuses incomplete, ambiguous or unknown selections', () => {
    const enable = `${enablePair}=y`
    const vim = `${enablePair}_VIM=y`
    for (const lines of [
      [enable], [vim], [enable, `${enablePair}_UNKNOWN=y`], [enable, vim, `${enablePair}_UNKNOWN=y`],
      [enable, vim, `${enablePair}_UNIX=y`], [enable, vim, 'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y']
    ]) expect(parsePairedDisplayPresetKconfig(pairedCatalog, lines)).toBeNull()
    expect(() => emitPairedDisplayPresetKconfig(pairedCatalog, 'unknown')).toThrow(/Unknown/)
    const noRotation = structuredClone(pairedCatalog)
    noRotation.capability.rotation_supported = [0]
    expect(() => emitPairedDisplayPresetKconfig(noRotation, 'vim', { rotate180: true })).toThrow(/rotation/)
  })

  it('uses the catalog panel symbols and checks runtime values and selectors', () => {
    const catalog = structuredClone(pairedCatalog)
    catalog.kconfig = { invertedSymbol: 'CONFIG_INVERT', rotate180Symbol: 'CONFIG_ROTATE' }
    const flags = { inverted: true, rotate180: false }
    const lines = emitPairedDisplayPresetKconfig(catalog, 'unix', flags)
    expect(lines).toEqual(['CONFIG_INVERT=y', 'CONFIG_ROTATE=n', `${enablePair}=y`, `${enablePair}_UNIX=y`])
    expect(parsePairedDisplayPresetKconfig(catalog, lines)).toEqual({ pairedPresetId: 'unix', ...flags })
    expect(() => emitPairedDisplayPresetKconfig(catalog, 'vim', { inverted: 'n' as never })).toThrow(/boolean/)
    findPairedDisplayPreset(catalog, 'vim')!.kconfigSymbol = 'CONFIG_OTHER=y\nCONFIG_UNRELATED'
    expect(() => emitPairedDisplayPresetKconfig(catalog, 'vim')).toThrow(/kconfigSymbol/)
  })
})

describe('display configuration mode changes', () => {
  const confPath = 'config/test.conf'
  const paired = { confPath, pairedPresetId: 'vim', inverted: true }
  const unrelated = '# My config\r\nCONFIG_OTHER="a # b"\n\r\nCONFIG_SHARP_MIP_CUSTOM=y\r\n'

  const rgb = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY'
  const timeout = rgb + '_TIMEOUT_MS'
  const cat = 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT'

  it('applies panel flags on a standalone Bongo Cat clear and checks rotation support', () => {
    const patch = { confPath, bongoCat: false, inverted: true, rotate180: true }
    expect(applyDisplayConfigPatch(pairedCatalog, '', patch)).toBe(
      `${cat}=n\nCONFIG_SHARP_MIP_ROTATE_180=y\nCONFIG_SHARP_MIP_WIDGET_INVERTED=y\n`
    )
    const catalog = structuredClone(pairedCatalog)
    catalog.capability.rotation_supported = [0]
    expect(() => applyDisplayConfigPatch(catalog, '', patch)).toThrow(/rotation/)
    expect(applyDisplayConfigPatch(catalog, '', { ...patch, inverted: false, rotate180: false })).toBe(
      `${cat}=n\nCONFIG_SHARP_MIP_ROTATE_180=n\nCONFIG_SHARP_MIP_WIDGET_INVERTED=n\n`
    )
  })

  it('preserves shared RGB and timeout across both mode changes', () => {
    const source = `${rgb}=y # shared\r\n${timeout}=900\r\n`
    const custom = source + 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y\r\n'
    const next = applyDisplayConfigPatch(pairedCatalog, custom, paired)
    expect(next.startsWith(source)).toBe(true)
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, next)).toEqual({
      pairedPresetId: 'vim', inverted: true, rgbControlOverlay: true, rgbControlOverlayTimeoutMs: 900
    })
    const back = applyDisplayConfigPatch(pairedCatalog, next, { confPath, centralStyleId: 'compact' })
    expect(back.startsWith(source)).toBe(true)
    expect(back).toContain(`\r\n${enablePair}=n\r\n`)
  })

  it('normalizes legacy RGB options and rejects contradictory or malformed settings', () => {
    const legacy = { centralAddonIds: ['rgb_control_overlay'], centralAddonOptions: { timeout_ms: 500 } }
    const enabled = applyDisplayConfigPatch(pairedCatalog, '', { ...paired, ...legacy })
    expect(enabled).toContain(`${rgb}=y\n${timeout}=500`)
    const disabled = applyDisplayConfigPatch(pairedCatalog, enabled, { ...paired, rgbControlOverlay: false })
    expect(disabled).toContain(`${rgb}=n\n# ${timeout}=500`)
    expect(emitPairedDisplayPresetKconfig(pairedCatalog, 'vim', { rgbControlOverlay: true }))
      .toContain(`${timeout}=2000`)
    for (const extra of [
      { ...legacy, rgbControlOverlay: false }, { ...legacy, rgbControlOverlayTimeoutMs: 501 },
      { rgbControlOverlayTimeoutMs: 900 }, { rgbControlOverlay: false, rgbControlOverlayTimeoutMs: 900 },
      ...[499, 500.5, 10001, NaN].map(rgbControlOverlayTimeoutMs => ({ rgbControlOverlay: true, rgbControlOverlayTimeoutMs }))
    ]) expect(() => applyDisplayConfigPatch(pairedCatalog, '', { ...paired, ...extra })).toThrow()
  })

  it('retires all runtime switches and reports unique incompatible bindings', () => {
    const symbols = ['CENTRAL_RUNTIME_SWITCH', 'CENTRAL_RUNTIME_PERSIST', 'RUNTIME_ART_SWITCH',
      'RUNTIME_ART_PERSIST', 'RUNTIME_ART_ANIM'].map(name => 'CONFIG_SHARP_MIP_' + name)
    const source = symbols.map(symbol => symbol + '=y').join('\n')
    const next = applyDisplayConfigPatch(pairedCatalog, source, paired)
    for (const symbol of symbols) expect(next.split('\n')).not.toContain(symbol + '=y')
    const art = { value: '&sharp_mip_art_next', params: [] }
    const style = { value: '&sharp_mip_central_style_next', params: [] }
    expect(findPairedIncompatibleDisplayBindings({
      layers: [[art, art]], combos: [{ id: 'cycle', keyPositions: [0, 1], binding: style }]
    })).toEqual([art.value, style.value])
    expect(findPairedIncompatibleDisplayBindings({ layers: [[{ ...art, value: art.value + '_other' }]] })).toEqual([])
  })

  it('clears stale Bongo Cat on a style change or explicit disable and rejects explicit conflicts', () => {
    const source = `CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y\n${cat}=y # cat\n`
    for (const options of [{ centralStyleId: 'compact' }, { centralStyleId: 'default', bongoCat: false }]) {
      const next = applyDisplayConfigPatch(pairedCatalog, source, { confPath, ...options })
      expect(next).toContain(`${cat}=n # cat`)
    }
    expect(() => applyDisplayConfigPatch(pairedCatalog, source, {
      confPath, centralStyleId: 'compact', bongoCat: true
    })).toThrow(/requires Keebart Mod/)
  })

  it('comments obsolete assignments in place and preserves unrelated bytes and shared flags', () => {
    const obsolete = [
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y # host',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="us,ru"',
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y',
      'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_URCHIN_LOOP=y',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=900',
      `${enablePair}_UNIX=y`
    ]
    const original = unrelated + obsolete.join('\r\n') +
      '\r\nCONFIG_SHARP_MIP_ROTATE_180=y\r\n  CONFIG_SHARP_MIP_WIDGET_INVERTED = n # panel\r\n'
    const next = applyDisplayConfigPatch(pairedCatalog, original, paired)
    expect(next).toBe(unrelated + obsolete.map(line => '# ' + line).join('\r\n') +
      '\r\nCONFIG_SHARP_MIP_ROTATE_180=y\r\n  CONFIG_SHARP_MIP_WIDGET_INVERTED = y # panel\r\n' +
      `${enablePair}=y\r\n${enablePair}_VIM=y\r\n`)
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, next))
      .toEqual({ pairedPresetId: 'vim', inverted: true, rotate180: true })
    expect(applyDisplayConfigPatch(pairedCatalog, next, paired)).toBe(next)
  })

  it('updates the last occurrence even after an explicit unset and preserves no final newline', () => {
    const source = `${enablePair}=n\n# ${enablePair} is not set\n${enablePair}_VIM=y\nCONFIG_USER=y`
    const next = applyDisplayConfigPatch(pairedCatalog, source, { confPath, pairedPresetId: 'vim' })
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, next)).toEqual({ pairedPresetId: 'vim' })
    expect(next.endsWith('CONFIG_USER=y')).toBe(true)
    expect(applyDisplayConfigPatch(pairedCatalog, next, { confPath, pairedPresetId: 'vim' })).toBe(next)
  })

  it.each([
    { presetId: 'static_mountain' },
    { centralStyleId: 'compact' },
    { presetId: 'static_mountain', centralStyleId: 'compact', centralAddonIds: ['raw_hid_telemetry'] }
  ])('deactivates the pair when returning to $presetId / $centralStyleId', selection => {
    const source = unrelated + `${enablePair}=y\r\n${enablePair}_VIM=y\r\n`
    const next = applyDisplayConfigPatch(pairedCatalog, source, { confPath, ...selection })
    expect(next.startsWith(unrelated + `# ${enablePair}=y\r\n# ${enablePair}_VIM=y\r\n`)).toBe(true)
    expect(parsePairedDisplayPresetKconfig(pairedCatalog, next)).toBeNull()
    if (selection.presetId) expect(next).toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y')
    if (selection.centralStyleId) expect(next).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y')
    if (selection.centralAddonIds) expect(next).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y')
  })

  it('rejects mixed patches and never bypasses availability', () => {
    for (const other of [
      { presetId: 'static_balloon' }, { centralPresetId: 'central_bongo_cat' }, { durationMs: 900 },
      { centralStyleId: 'default' }, { centralAddonIds: ['modifiers'] },
      { centralStyleOptions: { capitalization: false } }, { centralAddonOptions: { time: true } }
    ]) {
      expect(() => applyDisplayConfigPatch(pairedCatalog, '', { ...paired, ...other })).toThrow(/cannot combine/i)
    }
    expect(() => applyDisplayConfigPatch(unimplementedCatalog(paired.pairedPresetId), '', paired)).toThrow(/unavailable/)
  })

  it('never silently enables a second choice from a newer firmware catalog', () => {
    const source = `${enablePair}_FUTURE=y`
    expect(() => applyDisplayConfigPatch(pairedCatalog, source, paired)).toThrow(/unknown/i)
    expect(applyDisplayConfigPatch(pairedCatalog, '', paired))
      .toBe(`${enablePair}=y\n${enablePair}_VIM=y\nCONFIG_SHARP_MIP_WIDGET_INVERTED=y\n`)
  })

  it('rejects active unknown selectors on return to independent mode but respects explicit unsets', () => {
    const source = `${enablePair}=y\n${enablePair}_FUTURE=y # newer firmware\n`
    const patch = { confPath, centralStyleId: 'compact' }
    expect(() => applyDisplayConfigPatch(pairedCatalog, source, patch)).toThrow(/unknown paired display selector/i)
    const disabled = source + `# ${enablePair}_FUTURE is not set\n`
    expect(applyDisplayConfigPatch(pairedCatalog, disabled, patch))
      .toContain(`# ${enablePair}=y\n${enablePair}_FUTURE=y # newer firmware\n# ${enablePair}_FUTURE is not set\n`)
  })

  it('disables the paired switch with a legacy catalog and refuses selectors it cannot identify', () => {
    const legacy = validateDisplayCatalog({ ...sharpMipPresets, pairedPresets: undefined })
    const patch = { confPath, presetId: 'static_mountain' }
    const source = unrelated + `${enablePair}=y\r\n`
    expect(applyDisplayConfigPatch(legacy, source, patch))
      .toBe(unrelated + `# ${enablePair}=y\r\nCONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y\r\n${enablePair}=n\r\n`)
    expect(() => applyDisplayConfigPatch(legacy, source + `${enablePair}_VIM=y`, patch))
      .toThrow(/unknown paired display selector/i)
  })

  it('uses the standard panel and duration symbols when the catalog omits overrides', () => {
    const catalog = validateDisplayCatalog({ ...pairedCatalog, kconfig: {} })
    const flags = { inverted: true, rotate180: false }
    const source = 'CONFIG_SHARP_MIP_ART_DURATION_MS=2000\n'
    const next = applyDisplayConfigPatch(catalog, source, { ...paired, ...flags })
    expect(next).toContain('# ' + source)
    expect(parsePairedDisplayPresetKconfig(catalog, next)).toEqual({ pairedPresetId: 'vim', ...flags })
    const independent = applyDisplayConfigPatch(catalog, next, { confPath, presetId: 'anim_urchin_loop' })
    expect(independent).toContain('\nCONFIG_SHARP_MIP_ART_DURATION_MS=9600\n')
    expect(independent).toContain('CONFIG_SHARP_MIP_WIDGET_INVERTED=y\n')
    expect(independent).toContain('CONFIG_SHARP_MIP_ROTATE_180=n\n')
  })

  it('retains the independent role and style constraints on return', () => {
    const selection = { confPath, presetId: 'static_balloon', centralPresetId: 'central_bongo_cat' }
    expect(applyDisplayConfigPatch(pairedCatalog, 'CONFIG_OTHER=y', selection))
      .toBe('CONFIG_OTHER=y\nCONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\nCONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y')
    for (const invalid of [
      {}, { centralStyleId: 'missing' }, { presetId: 'missing' }, { centralAddonIds: ['modifiers'] },
      { centralPresetId: 'static_balloon' }, { ...selection, centralStyleId: 'strata' },
      { centralStyleId: 'compact', durationMs: 1200 }
    ]) expect(() => applyDisplayConfigPatch(pairedCatalog, '', { confPath, ...invalid })).toThrow()
  })
})

function makeCentralCatalogInput() {
  const { centralStyles, centralAddons } = sharpMipPresets
  return { ...makeCatalogInput(), centralStyles: structuredClone(centralStyles), centralAddons: structuredClone(centralAddons) }
}

function decodeSvgEntities(svg: string): string {
  const named: Record<string, string> = {
    amp: '&', apos: "'", gt: '>', lt: '<', quot: '"',
    colon: ':', sol: '/', Tab: '\t', NewLine: '\n'
  }
  return svg.replace(/&(#x[\da-f]+|#\d+|[a-z][\da-z]*);/gi, (entity, name: string) => {
    if (!name.startsWith('#')) return Object.hasOwn(named, name) ? named[name]! : entity
    const hex = name[1]?.toLowerCase() === 'x'
    return String.fromCodePoint(Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10))
  })
}

describe('Sharp MiP central catalog', () => {
  const catalog = getSharpMipDisplayCatalog()
  const defaultStyle = catalog.centralStyles![0]!
  const strataStyle = catalog.centralStyles![1]!
  const modifiers = catalog.centralAddons![0]!
  const telemetry = catalog.centralAddons![2]!
  const rgbOverlay = catalog.centralAddons!.find(addon => addon.id === 'rgb_control_overlay')!

  it('validates bundled styles and add-ons and keeps Hammerbeam disabled', () => {
    expect(catalog.schemaVersion).toBe(1)
    expect(catalog.centralStyles).toEqual(sharpMipPresets.centralStyles)
    expect(catalog.centralAddons).toEqual(sharpMipPresets.centralAddons)
    expect(catalog.centralStyles?.map(({ id, usesWpm, implemented, license }) =>
      [id, usesWpm, implemented, license.cleared]
    )).toEqual([
      ['default', true, true, true],
      ['strata', false, true, true],
      ['gem', true, false, false],
      ['battery', false, false, false],
      ['elemental', false, false, false],
      ['compact', true, true, true],
      ['wpm_gauge', true, true, true],
      ['battery_minimal', false, true, true],
      ['bold_type', false, true, true]
    ])
    expect(catalog.centralAddons?.map(({ id, implemented, defaultEnabled, license }) =>
      [id, implemented, defaultEnabled, license.cleared]
    )).toEqual([
      ['modifiers', true, false, true],
      ['hid_indicators', true, false, true],
      ['raw_hid_telemetry', true, false, true],
      ['rgb_control_overlay', true, false, true]
    ])
    expect(strataStyle.options[0]).toMatchObject({
      kconfigSymbol: 'CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND',
      default: false
    })
    const elemental = catalog.centralStyles?.find(style => style.id === 'elemental')
    expect(elemental?.options.find(option => option.id === 'capitalization')?.default).toBe(false)
    expect(telemetry).toMatchObject({
      sourceFork: 'forgegod/zzeneg-qmk-hid-host',
      pinnedRef: 'fceaea1c81887fcb869662c7a62b065083166273',
      license: { code: 'MIT (clean-room against MIT qmk-hid-host protocol)' }
    })
    expect(telemetry.subOptions.map(option => option.kconfigSymbol)).toEqual(expect.arrayContaining([
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_VOLUME',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUT',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS'
    ]))
    expect(telemetry.companionApp).toMatchObject({
      sourceFork: 'forgegod/zzeneg-qmk-hid-host',
      docsPath: 'docs/qmk-hid-host.md',
      license: 'MIT'
    })
    const bongoCat = catalog.presets.find(preset => preset.id === 'central_bongo_cat')!
    expect(bongoCat).toMatchObject({
      implemented: true, frameCount: 4, estimatedFlashBytes: 1472,
      sourceFork: null, pinnedRef: null,
      license: {
        code: 'MIT',
        artwork: 'MIT (original 68×40 pixel art by keebart-zmk-config Contributors)',
        noticePath: 'THIRD_PARTY_NOTICES.md',
        cleared: true
      }
    })
    expect(isDisplayPresetAvailable(bongoCat)).toBe(true)
    const hammerbeam = catalog.presets.find(preset => preset.id === 'slideshow_hammerbeam')!
    expect(hammerbeam).toMatchObject({ implemented: false, license: { cleared: false } })
    expect(isDisplayPresetAvailable(hammerbeam)).toBe(false)
  })

  it('limits the RGB control overlay to the six implemented central styles', () => {
    const compatibleIds = ['default', 'strata', 'compact', 'wpm_gauge', 'battery_minimal', 'bold_type']
    expect(isCentralAddonAvailable(rgbOverlay)).toBe(true)
    expect(rgbOverlay).toMatchObject({
      kconfigSymbol: 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY',
      license: { code: 'MIT' },
      compatibleStyles: compatibleIds
    })
    expect(rgbOverlay.subOptions).toMatchObject([{
      id: 'timeout_ms',
      kconfigSymbol: 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS',
      type: 'int',
      default: 2000,
      min: 500,
      max: 10000
    }])
    expect(catalog.centralStyles!.filter(style => style.compatibleAddons.includes(rgbOverlay.id))
      .map(style => style.id)).toEqual(compatibleIds)
  })

  it('accepts either optional array on its own and preserves existing presets', () => {
    const { centralStyles, centralAddons, ...legacy } = makeCentralCatalogInput()
    for (const style of centralStyles) style.compatibleAddons = []
    for (const addon of centralAddons) addon.compatibleStyles = []
    const before = validateDisplayCatalog(legacy)
    expect(before).not.toHaveProperty('centralStyles')
    expect(before).not.toHaveProperty('centralAddons')
    expect(validateDisplayCatalog({ ...legacy, centralStyles })).toEqual({ ...before, centralStyles })
    expect(validateDisplayCatalog({ ...legacy, centralAddons })).toEqual({ ...before, centralAddons })
  })

  it('rejects compatibility references when the corresponding array is absent', () => {
    const { centralStyles, centralAddons, ...legacy } = makeCentralCatalogInput()
    expect(() => validateDisplayCatalog({ ...legacy, centralStyles })).toThrow(/compatibleAddons.*unknown add-on/)
    expect(() => validateDisplayCatalog({ ...legacy, centralAddons })).toThrow(/compatibleStyles.*unknown style/)
  })

  it('checks implementation and license separately from compatibility', () => {
    expect(isCentralStyleAvailable(defaultStyle)).toBe(true)
    expect(isCentralStyleAvailable({ ...defaultStyle, implemented: false })).toBe(false)
    expect(isCentralStyleAvailable({ ...defaultStyle, license: { ...defaultStyle.license, cleared: false } })).toBe(false)
    expect(isCentralAddonAvailable(modifiers)).toBe(true)
    expect(isCentralAddonAvailable(telemetry)).toBe(true)
    expect(isCentralAddonAvailable({ ...telemetry, implemented: false })).toBe(false)
    expect(isCentralAddonAvailable({ ...modifiers, license: { ...modifiers.license, cleared: false } })).toBe(false)
    expect(isCentralAddonCompatible(defaultStyle, modifiers)).toBe(true)
    expect(isCentralAddonCompatible(strataStyle, modifiers)).toBe(false)
    expect(isCentralAddonCompatible(defaultStyle, { ...modifiers, compatibleStyles: [] })).toBe(false)
    expect(isCentralAddonCompatible({ ...defaultStyle, compatibleAddons: [] }, modifiers)).toBe(false)
  })

  it.each(['centralStyles', 'centralAddons'] as const)('rejects duplicate IDs in %s', key => {
    const input = makeCentralCatalogInput()
    Object.assign(input[key][1]!, { id: input[key][0]!.id })
    expect(() => validateDisplayCatalog(input)).toThrow(new RegExp(`${key}.*duplicates ID`))
  })

  it('preserves local add-on descriptions and accepts catalogs that omit them', () => {
    const input = makeCentralCatalogInput()
    const description = 'Shows active modifier keys on the display.'
    input.centralAddons[0]!.description = description
    Reflect.deleteProperty(input.centralAddons[1]!, 'description')
    const addons = validateDisplayCatalog(input).centralAddons!
    expect(addons[0]?.description).toBe(description)
    expect(addons[1]).not.toHaveProperty('description')
  })

  it.each([
    ['empty text', ''],
    ['whitespace only', '   '],
    ['a URL', 'See https://example.invalid for details.'],
    ['a protocol-relative URL', '//example.invalid/details'],
    ['a control character', 'Shows active\nmodifier keys.'],
    ['a non-string value', null]
  ])('rejects an add-on description with %s', (_kind, description) => {
    const input = makeCentralCatalogInput()
    Object.assign(input.centralAddons[0]!, { description })
    expect(() => validateDisplayCatalog(input)).toThrow(/centralAddons\[0\]\.description/)
  })

  it.each([
    ['https://cdn.example.invalid/preview.svg'],
    ['//cdn.example.invalid/preview.svg'],
    ['file:preview.svg'],
    ['/display-previews/central-default.svg'],
    ['display-previews/../central-default.svg'],
    ['display-previews/%2e%2e/central-default.svg'],
    ['display-previews\\central-default.svg'],
    [' display-previews/central-default.svg']
  ])('rejects unsafe preview path %s', assetPath => {
    const input = makeCentralCatalogInput()
    input.centralStyles[0]!.preview.assetPath = assetPath
    expect(() => validateDisplayCatalog(input)).toThrow(/preview\.assetPath/)
  })

  it.each([
    ['style', input => input.centralStyles[0]!],
    ['add-on', input => input.centralAddons[0]!],
    ['style option', input => input.centralStyles[1]!.options[0]!],
    ['add-on sub-option', input => input.centralAddons[2]!.subOptions[0]!]
  ] satisfies [string, (input: ReturnType<typeof makeCentralCatalogInput>) => object][])(
    'rejects invalid %s Kconfig symbols',
    (_kind, select) => {
      const input = makeCentralCatalogInput()
      Object.assign(select(input), { kconfigSymbol: 'CONFIG_bad=1' })
      expect(() => validateDisplayCatalog(input)).toThrow(/kconfigSymbol.*CONFIG_\*/)
    }
  )

  it('rejects Kconfig symbols reused anywhere in the central catalog', () => {
    const input = makeCentralCatalogInput()
    const symbol = input.centralStyles[0]!.kconfigSymbol
    const entries = [
      input.centralStyles[1]!,
      input.centralAddons[0]!,
      input.centralStyles[1]!.options[0]!,
      input.centralAddons[2]!.subOptions[0]!
    ]
    for (const entry of entries) {
      const original = entry.kconfigSymbol
      entry.kconfigSymbol = symbol
      expect(() => validateDisplayCatalog(input)).toThrow(/kconfigSymbol.*duplicates/)
      entry.kconfigSymbol = original
    }
  })

  it('rejects malformed entries, license details, preview metadata, and companion paths', () => {
    const input = makeCentralCatalogInput()
    expect(() => validateDisplayCatalog({ ...input, centralAddons: null })).toThrow(/centralAddons must be an array/)
    const preview = input.centralStyles[0]!.preview
    Object.assign(preview, { widthPx: 0 })
    expect(() => validateDisplayCatalog(input)).toThrow(/preview\.widthPx/)
    Object.assign(preview, { widthPx: 68, heightPx: 1.5 })
    expect(() => validateDisplayCatalog(input)).toThrow(/preview\.heightPx/)
    Object.assign(preview, { heightPx: 160, animated: 'yes' })
    expect(() => validateDisplayCatalog(input)).toThrow(/preview\.animated/)
    Object.assign(preview, { animated: false })
    const license = input.centralStyles[0]!.license
    Object.assign(license, { fonts: '' })
    expect(() => validateDisplayCatalog(input)).toThrow(/license\.fonts/)
    Object.assign(license, { fonts: 'None', cleared: 'yes' })
    expect(() => validateDisplayCatalog(input)).toThrow(/license\.cleared/)
    Object.assign(license, { cleared: true })
    Object.assign(input.centralAddons[2]!.companionApp!, { docsPath: '../external.md' })
    expect(() => validateDisplayCatalog(input)).toThrow(/companionApp\.docsPath/)
  })

  it('rejects unknown compatibility IDs in both directions and one-sided compatibility', () => {
    const input = makeCentralCatalogInput()
    const style = input.centralStyles[0]!
    const addon = input.centralAddons[0]!
    style.compatibleAddons = [...style.compatibleAddons, 'missing']
    expect(() => validateDisplayCatalog(input)).toThrow(/compatibleAddons.*unknown add-on "missing"/)
    style.compatibleAddons.pop()
    addon.compatibleStyles.push('missing')
    expect(() => validateDisplayCatalog(input)).toThrow(/compatibleStyles.*unknown style "missing"/)
    addon.compatibleStyles.pop()
    addon.compatibleStyles.shift()
    expect(() => validateDisplayCatalog(input)).toThrow(/compatibleAddons.*no reciprocal reference/)
  })

  it.each([
    [{ min: 101 }, /\.default/],
    [{ max: 99 }, /\.default/],
    [{ min: 110, max: 100 }, /\.min/],
    [{ min: 1.5 }, /\.min/],
    [{ max: '100' }, /\.max/],
    [{ default: 10.5 }, /\.default/],
    [{ default: '100' }, /\.default/],
    [{ type: 'bool', default: true, min: 0 }, /\.min/]
  ])('rejects invalid option bounds or defaults %j', (overrides, error) => {
    const input = makeCentralCatalogInput()
    Object.assign(input.centralStyles[2]!.options[1]!, overrides)
    expect(() => validateDisplayCatalog(input)).toThrow(error)
  })

  it('accepts integer defaults at either bound and rejects duplicate option IDs', () => {
    const input = makeCentralCatalogInput()
    const options = input.centralStyles[2]!.options
    Object.assign(options[1]!, { min: 100, max: 100 })
    expect(validateDisplayCatalog(input).centralStyles![2]!.options[1]).toMatchObject({
      min: 100, max: 100, default: 100
    })
    options[options.length] = { ...options[1]! }
    expect(() => validateDisplayCatalog(input)).toThrow(/options.*duplicates ID/)
  })

  it('bounds every bundled integer option with a positive minimum', () => {
    const options: CentralStyle['options'] = [
      ...catalog.centralStyles!.flatMap(style => style.options),
      ...catalog.centralAddons!.flatMap(addon => addon.subOptions)
    ]
    for (const { id, type, min, max, default: value } of options) {
      if (type !== 'int') continue
      expect([min, value, max].every(Number.isInteger), id).toBe(true)
      expect(min).toBeGreaterThan(0)
      expect(value).toBeGreaterThanOrEqual(min!)
      expect(value).toBeLessThanOrEqual(max!)
    }
  })

  it('ships self-contained monochrome SVGs at every catalog preview path', () => {
    for (const style of sharpMipPresets.centralStyles) {
      const { assetPath, animated, widthPx, heightPx } = style.preview
      expect(assetPath).toBe(`display-previews/central-${style.id.replaceAll('_', '-')}.svg`)
      expect([widthPx, heightPx]).toEqual([68, 160])
      const svg = readFileSync(new URL(`../../../apps/web/public/${assetPath}`, import.meta.url), 'utf8')
      const root = svg.match(/^\s*<svg\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/)?.[0] ?? ''
      const attribute = /\s+([\w:.-]+)\s*=\s*(["'])(.*?)\2/gs
      const rootAttributes = Object.fromEntries(Array.from(root.matchAll(attribute), ([, name, , value]) => [name, value]))
      const namespace = 'http://www.w3.org/2000/svg'
      expect(rootAttributes).toMatchObject({
        xmlns: namespace, width: '68', height: '160', viewBox: '0 0 68 160', 'shape-rendering': 'crispEdges'
      })
      const rootWithoutNamespace = root.replace(attribute, (match, name, _quote, value) =>
        name === 'xmlns' && value === namespace ? '' : match
      )
      const decoded = decodeSvgEntities(rootWithoutNamespace + svg.slice(root.length))
      expect(decoded).not.toMatch(/(?:https?|ftp|data|javascript|blob|file):|\/\/|\burl\s*\(/i)
      expect(decoded).not.toMatch(/<(?:[\w.-]+:)?(?:style|image|script|foreignObject|text)\b|<!DOCTYPE|<\?xml-stylesheet/i)
      expect(decoded).not.toMatch(/\bfont-(?:family|size)\b|\s(?:[\w.-]+:)?(?:href|style|on[\w.-]*)\s*=/i)
      expect(/<animate\b/.test(decoded)).toBe(animated)
      const paints = Array.from(decoded.matchAll(/\s(?:fill|stroke)\s*=\s*(["'])(.*?)\1/gis), match => match[2])
      expect(new Set(paints)).toEqual(new Set(['#000000', '#ffffff', ...(paints.includes('none') ? ['none'] : [])]))
    }
  })

  it('rejects invalid style structure, IDs, and newline-injected Kconfig symbols', () => {
    const kconfigSymbol = 'CONFIG_TEST\nCONFIG_INJECTED=y'
    const option = { ...strataStyle.options[0]!, kconfigSymbol }
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, id: 'invalid id' })).toThrow(/style\.id/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, requiresLvgl: -1 })).toThrow(/style\.requiresLvgl/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, kconfigSymbol })).toThrow(/style\.kconfigSymbol/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, options: [option] })).toThrow(/options.*kconfigSymbol/)
  })

  it('emits the default explicitly and sorts rotation, inversion, and options deterministically', () => {
    expect(emitCentralStyleKconfig(defaultStyle)).toEqual(['CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y'])
    const style: CentralStyle = {
      ...defaultStyle,
      options: [
        { id: 'value', label: 'Value', kconfigSymbol: 'CONFIG_TEST_VALUE', type: 'int', default: 4, min: 1, max: 8 },
        { id: 'name', label: 'Name', kconfigSymbol: 'CONFIG_TEST_NAME', type: 'string', default: '' },
        { id: 'flag', label: 'Flag', kconfigSymbol: 'CONFIG_TEST_FLAG', type: 'bool', default: true }
      ]
    }
    const styleOptions = { name: 'a"b\\c', flag: false }
    const expected = [
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y',
      'CONFIG_SHARP_MIP_ROTATE_180=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=n',
      'CONFIG_TEST_FLAG=n',
      String.raw`CONFIG_TEST_NAME="a\"b\\c"`,
      'CONFIG_TEST_VALUE=4'
    ]
    expect(emitCentralStyleKconfig(style, { styleOptions, inverted: false, rotate180: true })).toEqual(expected)
    expect(emitCentralStyleKconfig({ ...style, options: [...style.options].reverse() }, {
      styleOptions: { flag: false, name: styleOptions.name }, rotate180: true, inverted: false
    })).toEqual(expected)
    expect(() => emitCentralStyleKconfig(style, { styleOptions: { value: 9 } })).toThrow(/Invalid value.*value/)
    expect(() => emitCentralStyleKconfig(style, { styleOptions: { name: 'a\nb' } })).toThrow(/Invalid value.*name/)
    expect(() => emitCentralStyleKconfig(style, { styleOptions: { missing: true } })).toThrow(/Unknown central style option/)
  })

  it('rejects unavailable styles, unsupported transforms and unknown, incompatible, or unavailable add-ons', () => {
    const gem = catalog.centralStyles!.find(style => style.id === 'gem')!
    expect(() => emitCentralStyleKconfig(gem)).toThrow(/style "gem" is unavailable/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, supportsInvert: false }, { inverted: true })).toThrow(/inversion/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, supportsRotate180: false }, { rotate180: true })).toThrow(/rotation/)
    expect(() => emitCentralStyleKconfig(defaultStyle, { addonIds: ['missing'] })).toThrow(/Unknown central add-on/)
    expect(() => emitCentralStyleKconfig(strataStyle, { addonIds: ['modifiers'] })).toThrow(/incompatible/)
    telemetry.implemented = false
    try {
      expect(() => emitCentralStyleKconfig(defaultStyle, { addonIds: [telemetry.id] })).toThrow(/add-on "raw_hid_telemetry" is unavailable/)
    } finally {
      telemetry.implemented = true
    }
    expect(() => emitCentralStyleKconfig(defaultStyle, { addonOptions: { time: true } })).toThrow(/Unknown central add-on option/)
  })

  it('emits enabled add-on symbols and their selected or default sub-options', () => {
    const { implemented, license } = telemetry
    Object.assign(telemetry, { implemented: true, license: { ...license, cleared: true } })
    try {
      const lines = emitCentralStyleKconfig(defaultStyle, {
        addonIds: [telemetry.id, telemetry.id], addonOptions: { time: false, layouts: 'EN,DE' }
      })
      expect(lines).toEqual([...new Set(lines)].sort())
      expect(lines).toEqual(expect.arrayContaining([
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUT=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN,DE"',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME=n',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_VOLUME=y',
        'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y'
      ]))
    } finally {
      Object.assign(telemetry, { implemented, license })
    }
  })

  it('emits the RGB control overlay only when enabled and enforces the timeout bounds', () => {
    const styleLine = 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y'
    const options = { addonIds: ['rgb_control_overlay'] }
    expect(emitCentralStyleKconfig(defaultStyle)).toEqual([styleLine])
    expect(emitCentralStyleKconfig(defaultStyle, options)).toEqual([
      'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY=y',
      'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS=2000',
      styleLine
    ])
    for (const timeout_ms of [500, 10000]) {
      expect(emitCentralStyleKconfig(defaultStyle, { ...options, addonOptions: { timeout_ms } }))
        .toContain(`CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS=${timeout_ms}`)
    }
    for (const timeout_ms of [499, 10001]) {
      expect(() => emitCentralStyleKconfig(defaultStyle, { ...options, addonOptions: { timeout_ms } }))
        .toThrow('Invalid value for central add-on option "timeout_ms".')
    }
  })

  it('checks enabled add-on sub-option symbols at emission time', () => {
    const { implemented, license } = telemetry
    const option = telemetry.subOptions[0]!
    const { kconfigSymbol } = option
    Object.assign(telemetry, { implemented: true, license: { ...license, cleared: true } })
    try {
      option.kconfigSymbol = 'CONFIG_TEST\nCONFIG_INJECTED=y'
      expect(() => emitCentralStyleKconfig(defaultStyle, { addonIds: [telemetry.id] })).toThrow(/kconfigSymbol/)
    } finally {
      option.kconfigSymbol = kconfigSymbol
      Object.assign(telemetry, { implemented, license })
    }
  })

  it.each([[0, false], [0, true], [180, false], [180, true]] as const)(
    'returns the portrait center and polarity for %i° and invert=%s',
    (rotation, inverted) => {
      expect(getCentralStylePreviewTransform(rotation, inverted)).toEqual({
        transform: `rotate(${rotation} 34 80)`, inverted
      })
    }
  )

  it('lists managed central style, add-on, and option Kconfig symbols without presets', () => {
    const managed = getManagedCentralDisplayKconfigSymbols(getSharpMipDisplayCatalog())
    expect(managed).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT')
    expect(managed).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT')
    expect(managed).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA')
    expect(managed).toContain('CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND')
    expect(managed).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID')
    expect(managed).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME')
    expect(managed).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS')
    const shared = getSharedDisplayKconfigSymbols(getSharpMipDisplayCatalog())
    expect(shared).toContain('CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS')
    expect(shared).toContain('CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY')
    for (const symbol of shared) expect(managed).not.toContain(symbol)
    expect(managed).not.toContain('CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT')
    expect(managed).not.toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN')
  })
})

describe('findIncompatibleCentralStyleForBongoCat', () => {
  const catalog = getSharpMipDisplayCatalog()
  const strata = 'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA'
  const runtime = 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH'

  it.each([
    [],
    ['CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y'],
    [`${strata}=y`, `${runtime} = y # allow Default at runtime`],
    [`${strata}=y`, `${strata}=n # disable Strata`],
    [`${strata}=y`, `# ${strata} is not set`],
    [`# ${strata}=y`]
  ].map(lines => ({ lines })))('allows Bongo Cat with $lines', ({ lines }) => {
    expect(findIncompatibleCentralStyleForBongoCat(catalog, lines)).toBeNull()
  })

  it.each([
    [`${strata} = y # enable Strata`],
    [`${strata}=y`, `${runtime}=y`, `${runtime}=n`],
    [`${strata}=y`, `${runtime}=y`, `# ${runtime} is not set`],
    [`${strata}=y`, `# ${runtime}=y`],
    [`${strata}=n`, `${strata}=y`]
  ].map(lines => ({ lines })))('identifies active Strata without runtime switching in $lines', ({ lines }) => {
    expect(findIncompatibleCentralStyleForBongoCat(catalog, lines.join('\r\n'))).toMatchObject({
      kconfigSymbol: strata,
      label: 'Strata'
    })
  })
})

describe('Sharp MIP preview artwork', () => {
  const urchin = Array.from({ length: 12 }, (_, i) => `corro${String(i + 1).padStart(2, '0')}`)
  const bongo = ['bongo_cat_idle', 'bongo_cat_left', 'bongo_cat_right', 'bongo_cat_fast']
  const ids = ['balloon', 'mountain', ...urchin, ...bongo]
  const catalog = getSharpMipDisplayCatalog()

  it('ships the same MIT notice with the artwork and the web app', () => {
    const notice = readFileSync(new URL('../data/sharp-mip-artwork-LICENSE.txt', import.meta.url))
    const published = readFileSync(new URL('../../../apps/web/public/licenses/sharp-mip-artwork-LICENSE.txt', import.meta.url))
    expect(published).toEqual(notice)
    expect(notice.toString()).toContain('Permission is hereby granted')
    expect(notice.toString()).toContain('Copyright (c) 2026 keebart-zmk-config Contributors')
  })

  it('bundles only reviewed frames with verifiable source and bitmap hashes', () => {
    expect(artwork).toMatchObject({
      sourceRepo: 'forgegod/keebart-zmk-config',
      sourceCommit: '8907b7e509443edf39735c7bfb71998fde82e93a',
      spdx: 'MIT',
      files: [
        {
          path: 'boards/shields/sharp_mip/widgets/art.c',
          sha256: 'fc6e51c980e2e9bebcff61f492f67291a8abac49ebcb9b07b8e14922cfd97e97',
          frameIds: ['balloon', 'mountain']
        },
        {
          path: 'boards/shields/sharp_mip/widgets/art_urchin.c',
          sha256: '428c841ae5a8e548bb51e6f843089031da7ae6d6a908c33dfe5ed2c645531a4b',
          sourceFork: 'forgegod/GPeye-urchin-peripheral-animation',
          pinnedRef: '8b79464acfa8bb4c668e53049ad28b57889f2fe1',
          frameIds: urchin
        },
        {
          path: 'boards/shields/sharp_mip/widgets/bongo_cat_art.c',
          sha256: '2e2b73c59780bf0dd363abf17e17bed63df9f8be7b1f63966359a1e2d692f44a',
          frameIds: bongo
        }
      ]
    })
    expect(artwork.frames.map(frame => frame.id)).toEqual(ids)
    const hashes = artwork.frames.map(({ id, sha256 }) => `${id}:${sha256}`).sort().join('\n')
    expect(createHash('sha256').update(hashes).digest('hex'))
      .toBe('f9efa2d722ddcaef075a30e288504e3b5bcc2815af3ee2cb06f8792e170df5cd')
    expect(JSON.stringify(artwork)).not.toMatch(/(?:https?|file|data|blob):/i)
    for (const id of ids) {
      const frame = getSharpMipPreviewFrame(id)!
      const cat = bongo.includes(id)
      expect(frame).toMatchObject({ id, format: 'lv_img_cf_indexed_1bit_msb' })
      expect(frame).toMatchObject(cat
        ? { width: 68, height: 40, stride: 9, inkBit: 1, portraitRotate: 'none' }
        : { width: 140, height: 68, stride: 18, inkBit: 0, portraitRotate: '90ccw' })
      const bytes = Buffer.from(frame.dataBase64, 'base64')
      expect(bytes).toHaveLength(cat ? 360 : 1224)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(frame.sha256)
    }
    expect(getSharpMipPreviewFrame('corro13')).toBeNull()
  })

  it('resolves validated presets in firmware order and enforces both availability guards', () => {
    expect(Object.fromEntries(catalog.presets.map(preset => [
      preset.id, getSharpMipPresetPreviewFrames(preset).map(frame => frame.id)
    ]))).toEqual({
      random_boot_balloon_mountain: ['balloon', 'mountain'],
      static_mountain: ['mountain'],
      static_balloon: ['balloon'],
      anim_urchin_loop: urchin,
      slideshow_hammerbeam: [],
      central_bongo_cat: bongo
    })
    const preset = catalog.presets[0]
    for (const input of [
      null, undefined, { ...preset, implemented: false },
      { ...preset, license: { ...preset.license, cleared: false } },
      { ...preset, id: 'unknown', previewFrames: ['balloon', 'mountain'] }
    ]) expect(getSharpMipPresetPreviewFrames(input)).toEqual([])
  })

  it.each(['portrait', 'landscape'] as const)('maps every ink pixel into %s SVG runs', orientation => {
    for (const frame of artwork.frames) {
      const { width, height, path } = decodePreviewFramePath(frame, orientation)
      const portrait = orientation === 'portrait'
      const cat = bongo.includes(frame.id)
      expect([width, height]).toEqual(cat
        ? (portrait ? [68, 40] : [40, 68])
        : (portrait ? [68, 140] : [140, 68]))
      const expected = new Uint8Array(width * height)
      const bytes = Buffer.from(frame.dataBase64, 'base64')
      for (let y = 0; y < frame.height; y++) {
        for (let x = 0; x < frame.width; x++) {
          const bit = Boolean(bytes[y * frame.stride + Math.floor(x / 8)] & (128 >> (x % 8)))
          if (bit !== cat) continue
          const index = cat
            ? (portrait ? y * width + x : x * width + 39 - y)
            : (portrait ? (139 - x) * width + y : y * width + x)
          expected[index] = 1
        }
      }
      const rendered = new Uint8Array(width * height)
      expect(path).not.toBe('')
      const remainder = path.replace(/M(\d+) (\d+)h([1-9]\d*)v1h-\3z/g, (_, x, y, length) => {
        const start = Number(y) * width + Number(x)
        rendered.fill(1, start, start + Number(length))
        return ''
      })
      expect(remainder).toBe('')
      expect(rendered).toEqual(expected)
    }
  })

  it('preserves all four corners, a full row and blank rows through the 90° CCW turn', () => {
    const bytes = Buffer.alloc(68 * 18, 0xff)
    for (const y of [0, 67]) {
      bytes[y * 18] = 0x7f // x = 0
      bytes[y * 18 + 17] = 0xef // x = 139, before four padding bits
    }
    bytes.fill(0, 10 * 18, 11 * 18)
    const frame = { ...artwork.frames[0], dataBase64: bytes.toString('base64') }
    expect(decodePreviewFramePath(frame, 'landscape')).toEqual({
      width: 140, height: 68,
      path: 'M0 0h1v1h-1zM139 0h1v1h-1zM0 10h140v1h-140zM0 67h1v1h-1zM139 67h1v1h-1z'
    })
    // The full row becomes column 10. Only the first and last rows also contain corners.
    expect(decodePreviewFramePath(frame, 'portrait')).toEqual({
      width: 68, height: 140,
      path: Array.from({ length: 140 }, (_, y) => {
        const pixel = `M10 ${y}h1v1h-1z`
        return y === 0 || y === 139 ? `M0 ${y}h1v1h-1z${pixel}M67 ${y}h1v1h-1z` : pixel
      }).join('')
    })
  })

  it.runIf(process.env.SHARP_MIP_SOURCE_DIR)('reproduces all files from the reviewed checkout', () => {
    const script = fileURLToPath(new URL('../../../scripts/extract-sharp-mip-previews.mjs', import.meta.url))
    execFileSync(process.execPath, [script, '--check'], { stdio: 'inherit' })
  })
})

function makeCatalogInput(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    capability: {
      driver: 'sharp_mip',
      width_px: 160,
      height_px: 68,
      orientation: 'landscape',
      split: true,
      rotation_supported: [0, 180],
      zmk_version: 'v0.3',
      lvgl_version: 8
    },
    kconfig: {
      presetPrefix: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_',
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
        kconfigSymbol: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_STATUS_STATIC',
        frameCount: 1,
        estimatedFlashBytes: 4096,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
        sourceFork: 'example/display-widgets',
        pinnedRef: 'abcdef123456',
        previewFrames: ['previews/status-static-0.png'],
        license: {
          code: 'MIT',
          artwork: 'CC0-1.0',
          cleared: true
        }
      },
      {
        id: 'boot-random',
        label: 'Random Boot Gallery',
        role: 'peripheral',
        mode: 'random_boot',
        kconfigSymbol: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_BOOT_RANDOM',
        frameCount: 6,
        estimatedFlashBytes: 32768,
        flashWarning: true,
        supportsInvert: true,
        reflashRequired: true,
        requiresLvgl: 8,
        previewFrames: ['previews/boot-0.png', 'previews/boot-1.png'],
        license: {
          code: 'MIT',
          artwork: 'CC-BY-4.0',
          cleared: true
        }
      },
      {
        id: 'loop-slideshow',
        label: 'Slideshow Loop',
        role: 'peripheral',
        mode: 'slideshow',
        kconfigSymbol: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_SLIDESHOW',
        frameCount: 4,
        defaultDurationMs: 5000,
        estimatedFlashBytes: 24576,
        supportsInvert: false,
        reflashRequired: true,
        requiresLvgl: 8,
        license: {
          code: 'Apache-2.0',
          artwork: 'CC0-1.0',
          cleared: true
        }
      }
    ]
  }
}

function makeDeclared(overrides: Partial<DeclaredDisplayState> = {}): DeclaredDisplayState {
  return {
    driver: 'sharp_mip',
    width_px: 160,
    height_px: 68,
    orientation: 'landscape',
    split: true,
    rotation_deg: 0,
    zmk_version: 'v0.3',
    lvgl_version: 8,
    source: 'x_displays',
    ...overrides
  }
}

function validCatalog(): DisplayCatalog {
  return validateDisplayCatalog(makeCatalogInput())
}

describe('parseDisplaySlotsFromInfoJson', () => {
  it('returns null when x_displays or the requested layout is absent', () => {
    expect(parseDisplaySlotsFromInfoJson(null, 'default')).toBeNull()
    expect(parseDisplaySlotsFromInfoJson({ layouts: { default: { layout: [] } } }, 'default')).toBeNull()
    expect(
      parseDisplaySlotsFromInfoJson(
        { x_displays: { other: [] } },
        'default'
      )
    ).toBeNull()
  })

  it('extracts valid slots including replaces_positions without mutating input', () => {
    const info = {
      layouts: { default: { layout: [{ x: 0, y: 0 }] } },
      x_displays: {
        default: [
          {
            role: 'peripheral',
            driver: 'sharp_mip',
            width_px: 160,
            height_px: 68,
            orientation: 'landscape',
            rotation_deg: 180,
            x: 10,
            y: 1.5,
            w: 3,
            h: 1.25,
            replaces_positions: [42, 43]
          }
        ]
      }
    }
    const snapshot = structuredClone(info)

    const slots = parseDisplaySlotsFromInfoJson(info, 'default')
    expect(slots).toEqual([
      {
        role: 'peripheral',
        driver: 'sharp_mip',
        width_px: 160,
        height_px: 68,
        orientation: 'landscape',
        rotation_deg: 180,
        x: 10,
        y: 1.5,
        w: 3,
        h: 1.25,
        replaces_positions: [42, 43]
      }
    ])
    slots![0].replaces_positions!.push(99)
    expect(info).toEqual(snapshot)
  })

  it('rejects malformed x_displays containers and slot fields with InfoValidationError', () => {
    expect(() => parseDisplaySlotsFromInfoJson({ x_displays: [] }, 'default'))
      .toThrow(InfoValidationError)
    expect(() => parseDisplaySlotsFromInfoJson({ x_displays: { default: {} } }, 'default'))
      .toThrow(InfoValidationError)
    expect(() =>
      parseDisplaySlotsFromInfoJson(
        {
          x_displays: {
            default: [
              {
                role: 'invalid',
                driver: '',
                width_px: -1,
                height_px: 68.5,
                orientation: 'diagonal',
                rotation_deg: 45,
                x: Number.NaN,
                y: 0,
                w: 0,
                h: -2,
                replaces_positions: [1, 1, -3]
              }
            ]
          }
        },
        'default'
      )
    ).toThrow(InfoValidationError)
  })
})

describe('validateDisplayCatalog', () => {
  it('accepts a valid schema v1 catalog', () => {
    const catalog = validCatalog()
    expect(catalog.schemaVersion).toBe(1)
    expect(catalog.presets).toHaveLength(3)
    expect(catalog.presets[0].id).toBe('status-static')
  })

  it('refuses wrong schemaVersion and duplicate preset IDs', () => {
    const badSchema = makeCatalogInput()
    badSchema.schemaVersion = 2
    expect(() => validateDisplayCatalog(badSchema)).toThrow(DisplayCatalogValidationError)

    const duplicate = makeCatalogInput()
    const presets = duplicate.presets as Array<Record<string, unknown>>
    presets[1].id = presets[0].id
    expect(() => validateDisplayCatalog(duplicate)).toThrow(/duplicates preset id/)
  })

  it('refuses bad dimensions and non-positive byte counts', () => {
    const badCap = makeCatalogInput()
    ;(badCap.capability as Record<string, unknown>).width_px = 0
    expect(() => validateDisplayCatalog(badCap)).toThrow(/width_px/)

    const badBytes = makeCatalogInput()
    const presets = badBytes.presets as Array<Record<string, unknown>>
    presets[0].estimatedFlashBytes = -100
    expect(() => validateDisplayCatalog(badBytes)).toThrow(/estimatedFlashBytes/)

    const badFrames = makeCatalogInput()
    const framePresets = badFrames.presets as Array<Record<string, unknown>>
    framePresets[0].frameCount = 0
    expect(() => validateDisplayCatalog(badFrames)).toThrow(/frameCount/)
  })

  it('refuses missing or incomplete license metadata', () => {
    const missingLicense = makeCatalogInput()
    delete (missingLicense.presets as Array<Record<string, unknown>>)[0].license
    expect(() => validateDisplayCatalog(missingLicense)).toThrow(/license/)

    const missingArtwork = makeCatalogInput()
    ;((missingArtwork.presets as Array<Record<string, unknown>>)[0].license as Record<string, unknown>).artwork = ''
    expect(() => validateDisplayCatalog(missingArtwork)).toThrow(/license\.artwork/)
  })

  it('refuses runtime URLs and unsafe asset paths', () => {
    const urlPreview = makeCatalogInput()
    ;(urlPreview.presets as Array<Record<string, unknown>>)[0].previewFrames = [
      'https://cdn.example.invalid/frame.png'
    ]
    expect(() => validateDisplayCatalog(urlPreview)).toThrow(/runtime URL/)

    const urlFork = makeCatalogInput()
    ;(urlFork.presets as Array<Record<string, unknown>>)[0].sourceFork =
      'https://github.com/example/fork'
    expect(() => validateDisplayCatalog(urlFork)).toThrow(/runtime URL/)

    const traversal = makeCatalogInput()
    ;(traversal.presets as Array<Record<string, unknown>>)[0].previewFrames = [
      '../outside.png'
    ]
    expect(() => validateDisplayCatalog(traversal)).toThrow(/relative asset path/)
  })
})

describe('matchDisplayCatalog', () => {
  it('disables presets strictly when declared metadata is missing', () => {
    const result = matchDisplayCatalog(validCatalog(), null)
    expect(result.eligible).toBe(false)
    expect(result.compatiblePresets).toEqual([])
    expect(result.reasons.length).toBeGreaterThan(0)
  })

  it('matches exact hardware capability and 180-degree rotation when supported', () => {
    const catalog = validCatalog()
    const exact = matchDisplayCatalog(catalog, makeDeclared())
    expect(exact.eligible).toBe(true)
    expect(exact.reasons).toEqual([])
    expect(exact.warnings).toEqual([])
    expect(exact.compatiblePresets).toHaveLength(3)

    const rotated = matchDisplayCatalog(catalog, makeDeclared({ rotation_deg: 180 }))
    expect(rotated.eligible).toBe(true)
    expect(rotated.reasons).toEqual([])
  })

  it('rejects 180-degree rotation when unsupported and rejects non-0/180 angles', () => {
    const input = makeCatalogInput()
    ;(input.capability as Record<string, unknown>).rotation_supported = [0]
    const catalog = validateDisplayCatalog(input)

    const rotated = matchDisplayCatalog(catalog, makeDeclared({ rotation_deg: 180 }))
    expect(rotated.eligible).toBe(false)
    expect(rotated.reasons.some(r => r.includes('180'))).toBe(true)

    const quarter = matchDisplayCatalog(catalog, makeDeclared({ rotation_deg: 90 }))
    expect(quarter.eligible).toBe(false)
    expect(quarter.reasons.some(r => r.includes('90'))).toBe(true)
  })

  it('rejects mismatched driver, resolution, orientation, and non-split keyboards', () => {
    const catalog = validCatalog()

    const badDriver = matchDisplayCatalog(catalog, makeDeclared({ driver: 'ssd1306' }))
    expect(badDriver.eligible).toBe(false)
    expect(badDriver.reasons.some(r => r.includes('driver mismatch'))).toBe(true)

    const badRes = matchDisplayCatalog(catalog, makeDeclared({ width_px: 128, height_px: 32 }))
    expect(badRes.eligible).toBe(false)
    expect(badRes.reasons.some(r => r.includes('resolution mismatch'))).toBe(true)

    const badOrient = matchDisplayCatalog(catalog, makeDeclared({ orientation: 'portrait' }))
    expect(badOrient.eligible).toBe(false)
    expect(badOrient.reasons.some(r => r.includes('orientation mismatch'))).toBe(true)

    const nonSplit = matchDisplayCatalog(catalog, makeDeclared({ split: false }))
    expect(nonSplit.eligible).toBe(false)
    expect(nonSplit.reasons.some(r => r.includes('split'))).toBe(true)
  })

  it('warns on ZMK and LVGL version mismatches while remaining eligible', () => {
    const result = matchDisplayCatalog(
      validCatalog(),
      makeDeclared({ zmk_version: 'v0.2', lvgl_version: 9 })
    )
    expect(result.eligible).toBe(true)
    expect(result.warnings).toHaveLength(2)
    expect(result.warnings[0]).toContain('ZMK version mismatch')
    expect(result.warnings[1]).toContain('LVGL version mismatch')
  })
})

describe('emitDisplayPresetKconfig', () => {
  it('emits the central Bongo Cat toggle and keeps Hammerbeam fail-closed', () => {
    const catalog = getSharpMipDisplayCatalog()
    expect(emitDisplayPresetKconfig(catalog, 'central_bongo_cat', { inverted: true })).toEqual([
      'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y'
    ])
    expect(() => emitDisplayPresetKconfig(catalog, 'central_bongo_cat', { durationMs: 1200 }))
      .toThrow(/does not support durationMs/)
    expect(() => emitDisplayPresetKconfig(catalog, 'slideshow_hammerbeam')).toThrow(/unavailable/)
  })

  it('emits deterministic sorted lines for random_boot with invert and rotate180', () => {
    const lines = emitDisplayPresetKconfig(validCatalog(), 'boot-random', {
      inverted: true,
      rotate180: true
    })
    expect(lines).toEqual([
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_BOOT_RANDOM=y',
      'CONFIG_SHARP_MIP_ROTATE_180=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y'
    ])
  })

  it('emits defaultDurationMs and overrides with explicit durationMs for slideshow', () => {
    const catalog = validCatalog()
    expect(emitDisplayPresetKconfig(catalog, 'loop-slideshow', {})).toEqual([
      'CONFIG_SHARP_MIP_ART_DURATION_MS=5000',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_SLIDESHOW=y'
    ])

    expect(
      emitDisplayPresetKconfig(catalog, 'loop-slideshow', {
        durationMs: 12000,
        rotate180: false
      })
    ).toEqual([
      'CONFIG_SHARP_MIP_ART_DURATION_MS=12000',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_SLIDESHOW=y',
      'CONFIG_SHARP_MIP_ROTATE_180=n'
    ])
  })

  it('throws on unknown preset, unsupported invert, unsupported durationMs, and unsupported rotate180', () => {
    const catalog = validCatalog()
    expect(() => emitDisplayPresetKconfig(catalog, 'does-not-exist', {}))
      .toThrow(/Unknown display preset/)
    expect(() => emitDisplayPresetKconfig(catalog, 'loop-slideshow', { inverted: true }))
      .toThrow(/does not support inversion/)
    expect(() => emitDisplayPresetKconfig(catalog, 'status-static', { durationMs: 3000 }))
      .toThrow(/does not support durationMs/)
    expect(() => emitDisplayPresetKconfig(catalog, 'loop-slideshow', { durationMs: 0 }))
      .toThrow(/positive integer/)

    const noRotateInput = makeCatalogInput()
    ;(noRotateInput.capability as Record<string, unknown>).rotation_supported = [0]
    const noRotateCatalog = validateDisplayCatalog(noRotateInput)
    expect(() => emitDisplayPresetKconfig(noRotateCatalog, 'status-static', { rotate180: true }))
      .toThrow(/180-degree rotation/)
  })
})

describe('Sharp MiP runtime cycles', () => {
  const catalog = getSharpMipDisplayCatalog()
  const confPath = 'config/keyboard.conf'
  const centralOrder = 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_ORDER'
  const artOrder = 'CONFIG_SHARP_MIP_RUNTIME_ART_ORDER'

  it('uses the companion enum order rotated to Start without emitting an order for a rotation', () => {
    expect(catalog.centralStyles?.find(style => style.id === 'default')).toMatchObject({
      label: 'Keebart Mod', kconfigSymbol: 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT'
    })
    const ids = readDisplayRuntimeCycle(catalog, 'central', '', 'compact').ids
    expect(ids).toEqual(['compact', 'wpm_gauge', 'battery_minimal', 'bold_type', 'default', 'strata'])
    const content = applyDisplayConfigPatch(catalog, '', {
      confPath, centralStyleId: 'compact', centralRuntimeSwitch: true, centralRuntimeCycleIds: ids
    })
    expect(content).not.toContain(centralOrder)
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_PERSIST=y')
  })

  it('clears stale order and restores an inherited negative include when returning to default order', () => {
    const source = `${centralOrder}="compact,default,bold_type"\r\n# keep\r\n`
    const patch = {
      confPath, centralStyleId: 'compact', centralRuntimeSwitch: true,
      centralRuntimeCycleIds: ['compact', 'bold_type', 'default']
    }
    const content = applyDisplayConfigPatch(catalog, source, patch, [
      `${centralOrder}="compact,default,bold_type"\nCONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_DEFAULT=n`
    ])
    expect(content).toContain(`${centralOrder}=""\r\n# keep\r\n`)
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_DEFAULT=y\r\n')
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_STRATA=n\r\n')
    expect(applyDisplayConfigPatch(catalog, source, patch)).toContain(`# ${centralOrder}=`)
    const disabled = applyDisplayConfigPatch(catalog, source, { confPath, centralRuntimeSwitch: false })
    expect(disabled).toContain(`# ${centralOrder}=`)
  })

  it('enables settings for styles in the active runtime subset and uses runtime Urchin duration', () => {
    const content = applyDisplayConfigPatch(catalog, 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\n', {
      confPath, centralStyleId: 'strata', centralRuntimeSwitch: true, centralRuntimeCycleIds: ['strata', 'default', 'compact'],
      centralAddonIds: ['modifiers'], centralStyleOptions: { base_layer_second: true },
      presetId: 'static_mountain', runtimeArtSwitch: true, runtimeArtPersist: false,
      runtimeArtCycleIds: ['static_mountain', 'static_balloon', 'anim_urchin_loop'], durationMs: 4800
    })
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y')
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y')
    expect(content).toContain('CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND=y')
    expect(content).toContain(`${artOrder}="mountain,balloon,urchin_loop"`)
    expect(content).toContain('CONFIG_SHARP_MIP_RUNTIME_ART_ANIM=y')
    expect(content).toContain('CONFIG_SHARP_MIP_RUNTIME_ART_PERSIST=n')
    expect(content).toContain('CONFIG_SHARP_MIP_ART_DURATION_MS=4800')
    expect(readDisplayRuntimeCycle(catalog, 'peripheral', content, 'static_mountain').ids)
      .toEqual(['static_mountain', 'static_balloon', 'anim_urchin_loop'])
    expect(applyDisplayConfigPatch(catalog, content, { confPath, centralRuntimeSwitch: false }))
      .toContain('CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=n')
  })

  it('keeps the explicit duration when Urchin Loop is also the startup artwork', () => {
    const content = applyDisplayConfigPatch(catalog, '', {
      confPath, presetId: 'anim_urchin_loop', runtimeArtSwitch: true,
      runtimeArtCycleIds: ['anim_urchin_loop', 'static_balloon'], durationMs: 4800
    })
    expect(content.match(/^CONFIG_SHARP_MIP_ART_DURATION_MS=.*$/gm)).toEqual([
      'CONFIG_SHARP_MIP_ART_DURATION_MS=4800'
    ])
  })

  it('keeps included styles and artwork enabled when a board or companion already sets them to y', () => {
    const compact = 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_COMPACT'
    const balloon = 'CONFIG_SHARP_MIP_RUNTIME_ART_INCLUDE_BALLOON'
    const board = `${compact}=y\n${balloon}=y`
    const patch = {
      confPath, centralStyleId: 'strata', centralRuntimeSwitch: true,
      centralRuntimeCycleIds: ['strata', 'compact'], presetId: 'static_mountain', runtimeArtSwitch: true,
      runtimeArtCycleIds: ['static_mountain', 'static_balloon']
    }
    const source = `${compact}=y # keep central\n${balloon}=y # keep artwork\n`
    const content = applyDisplayConfigPatch(catalog, source, patch, [board])
    expect(content.startsWith(source)).toBe(true)
    const inherited = applyDisplayConfigPatch(catalog, '', patch, [board])
    expect(inherited).not.toContain(compact)
    expect(inherited).not.toContain(balloon)
    const restored = applyDisplayConfigPatch(catalog, `# ${compact} is not set\n${balloon}=n\n`, patch, [board])
    expect(restored).toContain(`${compact}=y`)
    expect(restored).toContain(`${balloon}=y`)
    const effective = [board, inherited].join('\n')
    expect(readDisplayRuntimeCycle(catalog, 'central', effective, 'strata').ids).toEqual(['strata', 'compact'])
    expect(readDisplayRuntimeCycle(catalog, 'peripheral', effective, 'static_mountain').ids)
      .toEqual(['static_mountain', 'static_balloon'])
  })

  it('omits modern artwork subset assignments on a legacy firmware when switching to a matched set', () => {
    const legacy = { ...catalog, capability: { ...catalog.capability, runtimeCycleSubsets: false } }
    const board = [
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_DEFAULT=y',
      'CONFIG_SHARP_MIP_RUNTIME_ART_INCLUDE_BALLOON=y',
      'CONFIG_SHARP_MIP_RUNTIME_ART_INCLUDE_MOUNTAIN=y',
      'CONFIG_SHARP_MIP_RUNTIME_ART_ANIM=y'
    ].join('\n')
    const content = applyDisplayConfigPatch(legacy, '', { confPath, pairedPresetId: 'famyliar' }, [board])
    expect(content).not.toContain('_INCLUDE_')
    expect(content).toContain('CONFIG_SHARP_MIP_RUNTIME_ART_ANIM=n')
  })

  it('clears inherited and requested Bongo Cat when the active cycle excludes Keebart Mod', () => {
    const cat = 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT'
    const patch = {
      confPath, centralRuntimeSwitch: true, centralRuntimeCycleIds: ['strata', 'compact'], centralStyleId: 'strata'
    }
    for (const input of [patch, { ...patch, bongoCat: true }, { ...patch, presetId: 'central_bongo_cat' }]) {
      const updated = applyDisplayConfigPatch(catalog, `${cat}=y\n`, input, [`${cat}=y`])
      expect(updated).toContain(`${cat}=n`)
      expect(updated).not.toContain(`${cat}=y`)
    }
    const existing = [
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y',
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y',
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_DEFAULT=n',
      `${cat}=y`
    ].join('\n')
    expect(applyDisplayConfigPatch(catalog, existing, { confPath, presetId: 'static_balloon' })).toContain(`${cat}=n`)
  })

  it('clears both independent cycles for Matched sets and leaves old forks on the fixed cycle', () => {
    const patch = {
      confPath, centralStyleId: 'compact', centralRuntimeSwitch: true,
      centralRuntimeCycleIds: ['compact', 'default'], presetId: 'static_balloon', runtimeArtSwitch: true,
      runtimeArtCycleIds: ['static_balloon', 'anim_urchin_loop']
    }
    const legacy = { ...catalog, capability: { ...catalog.capability, runtimeCycleSubsets: false, runtimeCycleOrder: false } }
    expect(applyDisplayConfigPatch(legacy, '', patch)).not.toMatch(/_INCLUDE_|_ORDER/)
    const source = `${applyDisplayConfigPatch(catalog, '', patch)}${artOrder}="balloon,urchin_loop"\n`
    const paired = applyDisplayConfigPatch(catalog, source, { confPath, pairedPresetId: 'famyliar' })
    expect(paired).not.toMatch(/^CONFIG_SHARP_MIP_.*RUNTIME_/m)
    expect(() => applyDisplayConfigPatch(catalog, '', { ...patch, pairedPresetId: 'famyliar' })).toThrow(/Cannot combine/)
  })
})
