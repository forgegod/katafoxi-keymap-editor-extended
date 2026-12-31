import { afterEach, describe, expect, it, vi } from 'vitest'
import * as core from '@keymap-editor/keymap-core'
import { RepositorySelectionError } from './repository-ownership.js'
import {
  applyKconfigDisplayPatch,
  detectDisplayCapabilityState,
  detectDisplayShieldInBuildYaml,
  parseKconfigDisplayState,
  validateDisplayPatch
} from './display-config.js'

describe('detectDisplayShieldInBuildYaml', () => {
  it('detects explicit sharp_mip shield entries and ignores settings_reset', () => {
    const yaml = [
      'include:',
      '  - board: nice_nano_v2',
      '    shield: my_left sharp_mip',
      '    artifact-name: my_left_mip',
      '  - board: nice_nano_v2',
      '    shield: settings_reset',
      '    artifact-name: settings_reset',
      '  - board: nice_nano_v2',
      '    shield: settings_reset sharp_mip',
      '  - board: seeed_xiao_ble',
      '    shield: my_right sharp_mip',
      ''
    ].join('\n')

    const result = detectDisplayShieldInBuildYaml(yaml)
    expect(result.declared).toBe(true)
    expect(result.targets).toEqual([
      'my_left_mip',
      'seeed_xiao_ble (my_right sharp_mip)'
    ])
    expect(result.reason).toContain('sharp_mip')
  })

  it('filters by boardId when provided', () => {
    const yaml = `
include:
  - board: board_a
    shield: left sharp_mip
    artifact-name: board_a_left
  - board: board_b
    shield: right sharp_mip
    artifact-name: board_b_right
`
    const found = detectDisplayShieldInBuildYaml(yaml, 'board_b')
    expect(found.declared).toBe(true)
    expect(found.targets).toEqual(['board_b_right'])

    const missing = detectDisplayShieldInBuildYaml(yaml, 'board_c')
    expect(missing.declared).toBe(false)
    expect(missing.targets).toEqual([])
    expect(missing.reason).toContain('board_c')
  })

  it('returns declared=false when shield is absent, commented out, or only partially matches', () => {
    const yaml = `
include:
  - board: nice_nano_v2
    # shield: sharp_mip
    shield: sharp_mip_custom not_sharp_mip
    artifact-name: sharp_mip_filename
`
    const result = detectDisplayShieldInBuildYaml(yaml)
    expect(result.declared).toBe(false)
    expect(result.targets).toEqual([])
  })

  it('supports YAML list syntax, flow mappings, and custom shieldName', () => {
    const yaml = `
include:
  - board: board_list
    shield:
      - my_shield
      - 'custom_disp' # display shield
    artifact-name: list_target
  - { board: board_flow, shield: custom_disp, artifact-name: flow_target }
`
    const result = detectDisplayShieldInBuildYaml(yaml, undefined, 'custom_disp')
    expect(result.declared).toBe(true)
    expect(result.targets).toEqual(['list_target', 'flow_target'])
  })

  it('handles empty build.yaml cleanly', () => {
    expect(detectDisplayShieldInBuildYaml('')).toEqual({
      declared: false,
      targets: [],
      reason: 'build.yaml is empty or missing.'
    })
  })
})

describe('paired Keebart detection', () => {
  const [pair, other] = core.getPairedDisplayPresets()
  const flag = pair.kconfigEnableSymbol
  const unknown = `${flag}_FUTURE`
  const selected = `${flag} = y # paired\r\n${pair.kconfigSymbol}=y`

  it('reads a known choice regardless of availability and honors later overrides', () => {
    const report = detectDisplayCapabilityState({
      boardDefconfig: `${other.kconfigSymbol}=y\n${unknown}=y`,
      confText: [
        selected, `# ${other.kconfigSymbol} is not set`, `${unknown}=n`, `# ${flag}=n`,
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=y', 'CONFIG_SHARP_MIP_ROTATE_180=n'
      ].join('\r\n')
    })
    expect(report.kconfig).toMatchObject({
      keebartPresetEnabled: true, activeKeebartPreset: pair.id, unknownKeebartPresetSymbols: [],
      activePresets: [], inverted: true, rotate180: false
    })
  })

  it('distinguishes an absent enable flag from explicit disablement', () => {
    expect(parseKconfigDisplayState(`${pair.kconfigSymbol}=y`)).toMatchObject({
      keebartPresetEnabled: null, activeKeebartPreset: null
    })
    for (const disabled of [`${flag}=n`, `# ${flag} is not set`]) {
      expect(parseKconfigDisplayState(`${selected}\n${disabled}`)).toMatchObject({
        keebartPresetEnabled: false, activeKeebartPreset: null
      })
    }
  })

  it('reports unresolved selectors without guessing a theme', () => {
    for (const conf of [
      `${flag}=y`, `${selected}\n${other.kconfigSymbol}=y`,
      `${selected}\nCONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y`
    ]) {
      expect(parseKconfigDisplayState(conf)).toMatchObject({
        keebartPresetEnabled: true, activeKeebartPreset: null, unknownKeebartPresetSymbols: []
      })
    }
    expect(parseKconfigDisplayState(`${selected}\n${unknown}=y # new firmware`)).toMatchObject({
      keebartPresetEnabled: true, activeKeebartPreset: null, unknownKeebartPresetSymbols: [unknown]
    })
  })
})

describe('parseKconfigDisplayState', () => {
  it('detects an explicit central preset alongside the peripheral choice', () => {
    const bongo = 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT'
    const balloon = 'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON'
    const conf = `${balloon}=y\n${bongo}=y # cat\n`
    expect(parseKconfigDisplayState(conf).activePresets).toEqual([balloon, bongo])
    for (const disabled of [`${bongo}=n`, `# ${bongo} is not set`]) {
      expect(parseKconfigDisplayState(conf + disabled).activePresets).toEqual([balloon])
    }
  })

  it('parses active display keys and ignores all commented lines', () => {
    const conf = [
      '# CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      '# CONFIG_SHARP_MIP_ROTATE_180 is not set',
      '# CONFIG_SHARP_MIP_ART_DURATION_MS=9999',
      '# CONFIG_SHARP_MIP_DISPLAY_PRESET_COMMENTED=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      'CONFIG_SHARP_MIP_ROTATE_180=n',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=4500 # milliseconds',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_ALPHA=y',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_BETA=y',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_ALPHA=n'
    ].join('\n')

    expect(parseKconfigDisplayState(conf)).toEqual({
      inverted: true,
      rotate180: false,
      durationMs: 4500,
      activePresets: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_BETA']
    })
  })

  it('returns null/empty defaults when keys are absent or malformed', () => {
    const conf = [
      'CONFIG_ZMK_SLEEP=y',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=not_a_number',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=maybe'
    ].join('\n')

    expect(parseKconfigDisplayState(conf)).toEqual({
      inverted: null,
      rotate180: null,
      durationMs: null,
      activePresets: []
    })
  })
})

describe('validateDisplayPatch', () => {
  it('accepts the central Bongo Cat preset with supported options only', () => {
    const patch = { confPath: 'config/device.conf', presetId: 'central_bongo_cat', inverted: true, rotate180: false }
    expect(validateDisplayPatch(patch)).toMatchObject(patch)
    expect(() => validateDisplayPatch({ ...patch, durationMs: 1200 })).toThrow(/Invalid display preset options/)
    expect(() => validateDisplayPatch({ ...patch, presetId: 'slideshow_hammerbeam' })).toThrow(/Unavailable display preset/)
  })

  it('accepts a peripheral choice paired with Bongo Cat and enforces both roles', () => {
    const patch = {
      confPath: 'config/device.conf',
      presetId: 'anim_urchin_loop',
      centralPresetId: 'central_bongo_cat',
      durationMs: 1200
    }
    expect(validateDisplayPatch(patch)).toMatchObject(patch)
    for (const invalid of [
      { centralPresetId: 'static_balloon' },
      { centralPresetId: 'slideshow_hammerbeam' },
      { presetId: 'central_bongo_cat' }
    ]) {
      expect(() => validateDisplayPatch({ ...patch, ...invalid })).toThrow(/Unavailable central display preset/)
    }
  })

  it('accepts standalone central style + Raw HID add-on patches and rejects invalid or incompatible combinations', () => {
    const rawHidPatch = {
      confPath: 'config/device.conf',
      centralStyleId: 'compact',
      centralAddonIds: ['raw_hid_telemetry', 'modifiers'],
      centralAddonOptions: { time: true, volume: false, layout: true, layouts: 'DE,US' },
      inverted: true,
      rotate180: true
    }
    expect(validateDisplayPatch(rawHidPatch)).toEqual(rawHidPatch)

    const combinedPatch = {
      confPath: 'config/device.conf',
      presetId: 'static_mountain',
      centralStyleId: 'default',
      centralAddonIds: ['raw_hid_telemetry']
    }
    expect(validateDisplayPatch(combinedPatch)).toEqual(combinedPatch)

    expect(() => validateDisplayPatch({ confPath: 'config/device.conf' })).toThrow(/Invalid display config/)
    expect(() => validateDisplayPatch({ confPath: 'config/device.conf', centralAddonIds: ['raw_hid_telemetry'] })).toThrow(/Invalid display config/)
    expect(() => validateDisplayPatch({ confPath: 'config/device.conf', centralStyleId: 'default', durationMs: 1200 })).toThrow(/Invalid display config/)
    expect(() => validateDisplayPatch({ confPath: 'config/device.conf', centralStyleId: 'gem' })).toThrow(/Unavailable central display style/)
    expect(() => validateDisplayPatch({
      confPath: 'config/device.conf',
      centralStyleId: 'strata',
      centralAddonIds: ['raw_hid_telemetry']
    })).toThrow(/Invalid central display options/)
    expect(() => validateDisplayPatch({
      confPath: 'config/device.conf',
      centralStyleId: 'default',
      centralAddonIds: ['raw_hid_telemetry'],
      centralAddonOptions: { layouts: 'EN\nCONFIG_BAD=y' }
    })).toThrow(/Invalid central display options/)

    for (const invalidOptions of [
      { timeout_ms: Number.NaN },
      { timeout_ms: Number.POSITIVE_INFINITY },
      { timeout_ms: 499 },
      { timeout_ms: 10001 },
      { unknown_option: true }
    ]) {
      expect(() => validateDisplayPatch({
        confPath: 'config/device.conf',
        centralStyleId: 'default',
        centralAddonIds: ['raw_hid_telemetry'],
        centralAddonOptions: invalidOptions
      })).toThrow(/Invalid display config|Invalid central display options/)
    }
  })
})

describe('detectDisplayCapabilityState', () => {
  it('returns supported=false without throwing when metadata is missing', () => {
    const report = detectDisplayCapabilityState({})
    expect(report.supported).toBe(false)
    expect(report.slots).toBeNull()
    expect(report.kconfig).toEqual({
      inverted: null,
      rotate180: null,
      durationMs: null,
      activePresets: []
    })
    expect(report.reason.length).toBeGreaterThan(0)
  })

  it('detects support from build.yaml and merges boardDefconfig overridden by confText', () => {
    const report = detectDisplayCapabilityState({
      buildYaml: `
include:
  - board: nice_nano_v2
    shield: sample_left sharp_mip
`,
      boardDefconfig: [
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
        'CONFIG_SHARP_MIP_ROTATE_180=y',
        'CONFIG_SHARP_MIP_ART_DURATION_MS=2000',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_DEFAULT=y'
      ].join('\n'),
      confText: [
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=n',
        'CONFIG_SHARP_MIP_ART_DURATION_MS=6000',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_DEFAULT=n',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_MINIMAL=y'
      ].join('\n')
    })

    expect(report.supported).toBe(true)
    if (!report.supported) return
    expect(report.driver).toBe('sharp_mip')
    expect(report.slots).toBeNull()
    expect(report.rotate180Declared).toBe(true)
    expect(report.kconfig).toEqual({
      inverted: false,
      rotate180: true,
      durationMs: 6000,
      activePresets: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_MINIMAL']
    })
  })

  it('reads valid x_displays from top-level infoJson.x_displays, infoJson[layoutName], and infoJson.layouts[layoutName]', () => {
    const validSlot = {
      role: 'peripheral',
      driver: 'sharp_mip',
      width_px: 160,
      height_px: 68,
      orientation: 'portrait',
      rotation_deg: 0,
      x: 8.12,
      y: 0.78,
      w: 0.74,
      h: 1.76
    }
    const topLevelReport = detectDisplayCapabilityState({
      infoJson: {
        x_displays: {
          LAYOUT_DEFAULT: [validSlot]
        }
      },
      layoutName: 'LAYOUT_DEFAULT'
    })
    expect(topLevelReport.supported).toBe(true)
    if (topLevelReport.supported) {
      expect(topLevelReport.slots).toEqual([validSlot])
      expect(topLevelReport.driver).toBe('sharp_mip')
    }

    const directInfo = {
      LAYOUT_DEFAULT: {
        x_displays: [validSlot]
      }
    }
    const directReport = detectDisplayCapabilityState({
      infoJson: directInfo,
      layoutName: 'LAYOUT_DEFAULT'
    })
    expect(directReport.supported).toBe(true)
    if (!directReport.supported) return
    expect(directReport.slots).toEqual([validSlot])
    expect(directReport.rotate180Declared).toBe(false)

    const nestedInfo = {
      layouts: {
        LAYOUT_SPLIT: {
          layout: [],
          x_displays: {
            left: { ...validSlot, role: 'central' },
            right: validSlot
          }
        }
      }
    }
    const nestedReport = detectDisplayCapabilityState({
      infoJson: nestedInfo,
      layoutName: 'LAYOUT_SPLIT'
    })
    expect(nestedReport.supported).toBe(true)
    if (!nestedReport.supported) return
    expect(nestedReport.slots).toEqual({
      left: { ...validSlot, role: 'central' },
      right: validSlot
    })
  })

  it('uses explicit sidecarJson with x_displays and no layouts as fallback', () => {
    const validSlot = {
      role: 'peripheral',
      driver: 'sharp_mip',
      width_px: 160,
      height_px: 68,
      orientation: 'portrait',
      rotation_deg: 0,
      x: 8.12,
      y: 0.78,
      w: 0.74,
      h: 1.76
    }
    const validSidecar = detectDisplayCapabilityState({
      sidecarJson: {
        x_displays: [validSlot]
      }
    })
    expect(validSidecar.supported).toBe(true)
    if (validSidecar.supported) {
      expect(validSidecar.slots).toEqual([validSlot])
    }

    const invalidMinimalSidecar = detectDisplayCapabilityState({
      sidecarJson: {
        x_displays: [{ id: 'side', width: 160, height: 68 }]
      }
    })
    expect(invalidMinimalSidecar.supported).toBe(false)
    expect(invalidMinimalSidecar.slots).toBeNull()

    const rejectedWithLayouts = detectDisplayCapabilityState({
      sidecarJson: {
        layouts: {},
        x_displays: [validSlot]
      }
    })
    expect(rejectedWithLayouts.supported).toBe(false)
    expect(rejectedWithLayouts.slots).toBeNull()

    const invalidEmptySlots = detectDisplayCapabilityState({
      sidecarJson: {
        x_displays: []
      }
    })
    expect(invalidEmptySlots.supported).toBe(false)
    expect(invalidEmptySlots.reason).toContain('invalid')
  })
})

describe('paired Keebart patches', () => {
  const catalog = core.getSharpMipDisplayCatalog()
  const [pair, other] = core.getPairedDisplayPresets(catalog)
  const flag = pair.kconfigEnableSymbol
  const unknown = `${flag}_FUTURE`
  const selected = `${flag}=y\r\n${pair.kconfigSymbol}=y`
  const confPath = 'config/device.conf'
  const patch = { confPath, pairedPresetId: pair.id, inverted: true, rotate180: false }
  const artwork = 'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON'
  const style = 'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT'

  afterEach(() => vi.restoreAllMocks())

  it('refuses unknown, unimplemented and uncleared IDs at both entry points', () => {
    function expectRejected(pairedPresetId: string) {
      expect(() => validateDisplayPatch({ confPath, pairedPresetId })).toThrow(RepositorySelectionError)
      expect(() => applyKconfigDisplayPatch('', { pairedPresetId })).toThrow(RepositorySelectionError)
    }
    expectRejected('future')
    const fixture = structuredClone(catalog)
    const [pending, uncleared] = core.getPairedDisplayPresets(fixture)
    pending.implemented = false
    uncleared.license.cleared = false
    vi.spyOn(core, 'getSharpMipDisplayCatalog').mockReturnValue(fixture)
    expectRejected(pending.id)
    expectRejected(uncleared.id)
  })

  it('rejects mixed modes, malformed options and raw symbol overrides', () => {
    for (const extra of [
      { presetId: 'static_balloon' }, { centralPresetId: 'central_bongo_cat' },
      { centralStyleId: 'compact' }, { centralAddonIds: [] }, { centralStyleOptions: {} },
      { centralAddonOptions: {} }, { durationMs: 1200 }, { inverted: 1 }, { rotate180: 'y' },
      { pairedPresetId: null, presetId: 'static_balloon' }, { setAssignments: { [flag]: 'y' } }
    ]) {
      expect(() => validateDisplayPatch({ ...patch, ...extra })).toThrow(RepositorySelectionError)
    }
    expect(() => applyKconfigDisplayPatch('', {
      pairedPresetId: pair.id, enablePresetSymbol: artwork
    })).toThrow(RepositorySelectionError)
    for (const symbol of [flag, other.kconfigSymbol, unknown]) {
      expect(() => applyKconfigDisplayPatch('', { enablePresetSymbol: symbol })).toThrow(RepositorySelectionError)
      expect(() => applyKconfigDisplayPatch('', { setAssignments: { [symbol]: 'y' } })).toThrow(RepositorySelectionError)
    }
  })

  it('accepts shared RGB in both modes and rejects invalid or contradictory payloads', () => {
    const rgb = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY'
    const source = `${rgb}=y\n${rgb}_TIMEOUT_MS=900\n`
    const paired = applyKconfigDisplayPatch(source, patch).content
    expect(parseKconfigDisplayState(paired)).toMatchObject({
      activeKeebartPreset: pair.id, rgbControlOverlay: true, rgbControlOverlayTimeoutMs: 900
    })
    for (const selection of [patch, { confPath, centralStyleId: 'compact' }]) {
      const enabled = { ...selection, rgbControlOverlay: true, rgbControlOverlayTimeoutMs: 10000 }
      expect(applyKconfigDisplayPatch(source, enabled).content).toContain(`${rgb}_TIMEOUT_MS=10000`)
      expect(applyKconfigDisplayPatch(source, { ...selection, rgbControlOverlay: false }).content)
        .toContain(`${rgb}=n\n# ${rgb}_TIMEOUT_MS=900`)
      for (const extra of [
        { rgbControlOverlay: 1 }, { rgbControlOverlayTimeoutMs: 10001 }, { rgbControlOverlayTimeoutMs: 800.5 },
        { centralAddonIds: ['rgb_control_overlay'], centralAddonOptions: { timeout_ms: 900 } },
        { [rgb]: 'y' }, { bongoCat: 'n' }
      ]) expect(() => validateDisplayPatch({ ...enabled, ...extra })).toThrow(RepositorySelectionError)
    }
  })

  it('replaces an old pair and preserves shared panel settings when omitted', () => {
    const original = [
      `${flag}=y`, `${other.kconfigSymbol}=y # old`, `# ${pair.kconfigSymbol} is not set`,
      'CONFIG_SHARP_MIP_ROTATE_180=y', ''
    ].join('\n')
    const { content } = applyKconfigDisplayPatch(original, { pairedPresetId: pair.id })
    expect(content).toBe([
      `${flag}=y`, `# ${other.kconfigSymbol}=y # old`, `${pair.kconfigSymbol}=y`,
      'CONFIG_SHARP_MIP_ROTATE_180=y', ''
    ].join('\n'))
  })

  it('round trips a paired theme without disturbing user settings or line endings', () => {
    const untouched = '# user settings\r\n\n  CONFIG_OTHER = "a#b"  # keep\r\n'
    const independent = [
      `${artwork}=y # artwork`, `${style}=y`, 'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="DE,US"', 'CONFIG_SHARP_MIP_ART_DURATION_MS=3000',
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y'
    ]
    const original = untouched + independent.join('\r\n') + '\r\nCONFIG_SHARP_MIP_WIDGET_INVERTED=n # panel'
    expect(validateDisplayPatch(patch)).toEqual(patch)
    const result = applyKconfigDisplayPatch(original, validateDisplayPatch(patch))
    expect(result.changed).toBe(true)
    expect(result.diffLines).toContain(`+${pair.kconfigSymbol}=y`)
    expect(result.content.startsWith(untouched)).toBe(true)
    for (const line of independent) expect(result.content).toContain(`# ${line}\r\n`)
    expect(result.content).toContain('CONFIG_SHARP_MIP_WIDGET_INVERTED=y # panel')
    expect(parseKconfigDisplayState(result.content)).toMatchObject({
      keebartPresetEnabled: true, activeKeebartPreset: pair.id,
      activePresets: [], durationMs: null, inverted: true, rotate180: false
    })
    expect(applyKconfigDisplayPatch(result.content, patch)).toEqual({
      content: result.content, changed: false, diffLines: []
    })
    const back = applyKconfigDisplayPatch(result.content, validateDisplayPatch({
      confPath, presetId: 'static_balloon', centralStyleId: 'compact', centralAddonIds: ['raw_hid_telemetry']
    }))
    expect(back.content.startsWith(untouched)).toBe(true)
    expect(back.content).toContain(`\r\n${style}=y`)
    expect(back.content).toContain('\r\nCONFIG_SHARP_MIP_CENTRAL_RAW_HID=y')
    expect(parseKconfigDisplayState(back.content).activePresets).toEqual([artwork])
    for (const symbol of [flag, pair.kconfigSymbol]) expect(core.isKconfigSymbolEnabled(back.content, symbol)).toBe(false)
    for (const { content } of [result, back]) {
      expect(content.endsWith('\n')).toBe(false)
      expect(content.slice(untouched.length).replaceAll('\r\n', '')).not.toContain('\n')
    }
  })

  it('clears the pair for independent commit assignments but keeps it for panel edits', () => {
    for (const updates of [
      { enablePresetSymbols: [artwork] }, { setAssignments: { [style]: 'y' } },
      { enablePresetSymbol: 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT' }
    ]) {
      const { content } = applyKconfigDisplayPatch(selected, updates)
      expect(content).toContain(`# ${flag}=y\r\n# ${pair.kconfigSymbol}=y\r\n`)
      expect(content.endsWith(`\r\n${flag}=n`)).toBe(true)
      expect(content.endsWith('\n')).toBe(false)
    }
    const { content } = applyKconfigDisplayPatch(selected, { inverted: false })
    expect(parseKconfigDisplayState(content).activeKeebartPreset).toBe(pair.id)
  })

  it('refuses to overwrite active unknown choices in either mode', () => {
    const conf = `${selected}\n${unknown}=y`
    for (const updates of [patch, { enablePresetSymbol: artwork }, { setAssignments: { [style]: 'y' } }]) {
      expect(() => applyKconfigDisplayPatch(conf, updates)).toThrow(/unknown paired/i)
    }
    const { content } = applyKconfigDisplayPatch(`${conf}\n# ${unknown} is not set`, { pairedPresetId: pair.id })
    expect(parseKconfigDisplayState(content).activeKeebartPreset).toBe(pair.id)
  })

  it('refuses a pair while an unknown peripheral choice is active', () => {
    const future = 'CONFIG_SHARP_MIP_DISPLAY_PRESET_FUTURE'
    const conf = `${artwork}=y\n${future} = y # new firmware`
    for (const updates of [patch, { pairedPresetId: pair.id }]) {
      expect(() => applyKconfigDisplayPatch(conf, updates)).toThrow(/unknown peripheral/i)
      for (const off of [`${future}=n`, `# ${future} is not set`]) {
        const { content } = applyKconfigDisplayPatch(`${conf}\n${off}`, updates)
        expect(parseKconfigDisplayState(content).activeKeebartPreset).toBe(pair.id)
      }
    }
  })

  it('keeps paired mode off over an enabled board default after independent edits', () => {
    const boardDefconfig = selected
    const overrides = [`  ${flag} = n  # override`, `# ${flag} is not set`]
    for (const updates of [
      { confPath, presetId: 'static_balloon' },
      { enablePresetSymbols: [artwork] },
      { setAssignments: { [style]: 'y' } }
    ]) {
      for (const source of [...overrides, selected, `${pair.kconfigSymbol}=y`, 'CONFIG_OTHER=y']) {
        const { content } = applyKconfigDisplayPatch(source, updates, boardDefconfig)
        if (overrides.includes(source)) expect(content.startsWith(source)).toBe(true)
        if (source === 'CONFIG_OTHER=y') expect(content).not.toContain(pair.kconfigSymbol)
        expect(detectDisplayCapabilityState({ boardDefconfig, confText: content }).kconfig).toMatchObject({
          keebartPresetEnabled: false, activeKeebartPreset: null
        })
        expect(applyKconfigDisplayPatch(content, updates, boardDefconfig).changed).toBe(false)
      }
    }
  })

  it('ignores commented reminders when choosing how to terminate appended assignments', () => {
    for (const reminder of [`# ${flag}=y`, `# Try ${pair.kconfigSymbol} later`, `CONFIG_OTHER="${flag}"`]) {
      const { content } = applyKconfigDisplayPatch(reminder, { enablePresetSymbol: artwork })
      expect(content).toBe(`${reminder}\n${artwork}=y\n`)
    }
  })
})

describe('applyKconfigDisplayPatch', () => {
  it('preserves comments, blank lines, unrelated keys, and LF line endings byte-for-byte', () => {
    const original = [
      '# Top header comment',
      '',
      'CONFIG_ZMK_SLEEP=y',
      '# CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=n  # keep inline comment',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=3000',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD=y',
      'CONFIG_OTHER_SETTING=42',
      ''
    ].join('\n')

    const patched = applyKconfigDisplayPatch(original, {
      enablePresetSymbol: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_NEW',
      allPresetSymbols: [
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_NEW'
      ],
      inverted: true,
      durationMs: 7500,
      rotate180: true
    })

    expect(patched.changed).toBe(true)
    expect(patched.content).toBe(
      [
        '# Top header comment',
        '',
        'CONFIG_ZMK_SLEEP=y',
        '# CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=y  # keep inline comment',
        'CONFIG_SHARP_MIP_ART_DURATION_MS=7500',
        '# CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD=y',
        'CONFIG_OTHER_SETTING=42',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_NEW=y',
        'CONFIG_SHARP_MIP_ROTATE_180=y',
        ''
      ].join('\n')
    )
    expect(patched.diffLines).toContain('--- a/conf')
    expect(patched.diffLines).toContain('+++ b/conf')
    expect(patched.diffLines).toContain('-CONFIG_SHARP_MIP_WIDGET_INVERTED=n  # keep inline comment')
    expect(patched.diffLines).toContain('+CONFIG_SHARP_MIP_WIDGET_INVERTED=y  # keep inline comment')
    expect(patched.diffLines).toContain('-CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD=y')
    expect(patched.diffLines).toContain('+# CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD=y')
    expect(patched.diffLines).toContain('+CONFIG_SHARP_MIP_DISPLAY_PRESET_NEW=y')
    expect(patched.diffLines).toContain('+CONFIG_SHARP_MIP_ROTATE_180=y')
  })

  it('preserves CRLF line endings and no-trailing-newline when patching in place', () => {
    const original = [
      '# CRLF header',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=n',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=1000',
      'CONFIG_ZMK_DISPLAY=y'
    ].join('\r\n')

    const patched = applyKconfigDisplayPatch(original, {
      inverted: true,
      durationMs: 2500
    })

    expect(patched.changed).toBe(true)
    expect(patched.content).toBe(
      [
        '# CRLF header',
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
        'CONFIG_SHARP_MIP_ART_DURATION_MS=2500',
        'CONFIG_ZMK_DISPLAY=y'
      ].join('\r\n')
    )
    expect(patched.content.endsWith('\r\n')).toBe(false)
    expect(patched.content.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('uses CRLF when appending missing keys to a CRLF file', () => {
    const original = 'CONFIG_ZMK_DISPLAY=y\r\nCONFIG_ZMK_SLEEP=y'
    const patched = applyKconfigDisplayPatch(original, {
      enablePresetSymbol: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_A'
    })

    expect(patched.changed).toBe(true)
    expect(patched.content).toBe(
      'CONFIG_ZMK_DISPLAY=y\r\nCONFIG_ZMK_SLEEP=y\r\nCONFIG_SHARP_MIP_DISPLAY_PRESET_A=y\r\n'
    )
  })

  it('comments out custom preset symbols listed in allPresetSymbols when switching', () => {
    const original = [
      'CONFIG_CUSTOM_PRESET_ONE=y',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_TWO=y',
      'CONFIG_CUSTOM_PRESET_KEEP=y',
      ''
    ].join('\n')

    const patched = applyKconfigDisplayPatch(original, {
      enablePresetSymbol: 'CONFIG_CUSTOM_PRESET_THREE',
      allPresetSymbols: ['CONFIG_CUSTOM_PRESET_ONE', 'CONFIG_CUSTOM_PRESET_THREE']
    })

    expect(patched.changed).toBe(true)
    expect(patched.content).toBe(
      [
        '# CONFIG_CUSTOM_PRESET_ONE=y',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_TWO=y',
        'CONFIG_CUSTOM_PRESET_KEEP=y',
        'CONFIG_CUSTOM_PRESET_THREE=y',
        ''
      ].join('\n')
    )
  })

  it('is idempotent and returns changed=false with empty diffLines when already applied', () => {
    const original = [
      '# Already configured',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=5000',
      'CONFIG_SHARP_MIP_ROTATE_180=n',
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_CLOCK=y',
      ''
    ].join('\n')

    const patched = applyKconfigDisplayPatch(original, {
      enablePresetSymbol: 'CONFIG_SHARP_MIP_DISPLAY_PRESET_CLOCK',
      allPresetSymbols: [
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_CLOCK',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_ART'
      ],
      inverted: true,
      durationMs: 5000,
      rotate180: false
    })

    expect(patched.changed).toBe(false)
    expect(patched.content).toBe(original)
    expect(patched.diffLines).toEqual([])
  })

  it('rejects invalid preset symbol names and invalid durationMs values', () => {
    expect(() =>
      applyKconfigDisplayPatch('', { enablePresetSymbol: 'INVALID\nCONFIG_FOO=y' })
    ).toThrow('Invalid Kconfig preset symbol')

    expect(() =>
      applyKconfigDisplayPatch('', { durationMs: -1 })
    ).toThrow(RangeError)

    expect(() =>
      applyKconfigDisplayPatch('', { durationMs: 1.5 })
    ).toThrow(RangeError)
    expect(() =>
      applyKconfigDisplayPatch('', { durationMs: 299 })
    ).toThrow(RangeError)
    expect(() =>
      applyKconfigDisplayPatch('', { durationMs: 600001 })
    ).toThrow(RangeError)
    expect(applyKconfigDisplayPatch('', { durationMs: 300 }).content).toBe(
      'CONFIG_SHARP_MIP_ART_DURATION_MS=300\n'
    )
    expect(applyKconfigDisplayPatch('', { durationMs: 600000 }).content).toBe(
      'CONFIG_SHARP_MIP_ART_DURATION_MS=600000\n'
    )
    expect(
      applyKconfigDisplayPatch('# CONFIG_SHARP_MIP_WIDGET_INVERTED is not set\n', {
        inverted: true
      }).content
    ).toBe('CONFIG_SHARP_MIP_WIDGET_INVERTED=y\n')
    expect(
      parseKconfigDisplayState('# CONFIG_SHARP_MIP_WIDGET_INVERTED is not set\n').inverted
    ).toBe(false)
    expect(
      applyKconfigDisplayPatch(
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD=y\nCONFIG_SHARP_MIP_CENTRAL_KEEP=y\n',
        {
          enablePresetSymbols: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_NEW'],
          allPresetSymbols: [
            'CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD',
            'CONFIG_SHARP_MIP_DISPLAY_PRESET_NEW'
          ]
        }
      ).content
    ).toBe(
      '# CONFIG_SHARP_MIP_DISPLAY_PRESET_OLD=y\nCONFIG_SHARP_MIP_CENTRAL_KEEP=y\nCONFIG_SHARP_MIP_DISPLAY_PRESET_NEW=y\n'
    )

    expect(
      applyKconfigDisplayPatch(
        [
          '# keep',
          'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN#1,DE"  # layout comment',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIMEOUT_MS=5000 # ms',
          ''
        ].join('\r\n'),
        {
          setAssignments: {
            CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT: 'y',
            CONFIG_SHARP_MIP_CENTRAL_RAW_HID: 'y',
            CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS: '"DE,US"',
            CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIMEOUT_MS: '2500'
          },
          managedSymbols: [
            'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT',
            'CONFIG_SHARP_MIP_CENTRAL_RAW_HID',
            'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS',
            'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIMEOUT_MS'
          ]
        }
      ).content
    ).toBe(
      [
        '# keep',
        'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="DE,US"  # layout comment',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIMEOUT_MS=2500 # ms',
        ''
      ].join('\r\n')
    )

    expect(
      applyKconfigDisplayPatch(
        [
          '# keep',
          'CONFIG_OTHER=y',
          'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
          'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN,DE"',
          ''
        ].join('\r\n'),
        {
          setAssignments: {
            CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA: 'y',
            CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND: 'n'
          },
          managedSymbols: [
            'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT',
            'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA',
            'CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND',
            'CONFIG_SHARP_MIP_CENTRAL_RAW_HID',
            'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS'
          ]
        }
      ).content
    ).toBe(
      [
        '# keep',
        'CONFIG_OTHER=y',
        '# CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
        '# CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
        '# CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="EN,DE"',
        'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y',
        'CONFIG_SHARP_MIP_STRATA_BASE_LAYER_SECOND=n',
        ''
      ].join('\r\n')
    )
    expect(
      detectDisplayCapabilityState({
        infoJson: { x_displays: { LAYOUT_DEFAULT: [] } },
        layoutName: 'LAYOUT_DEFAULT'
      }).supported
    ).toBe(false)
    expect(
      detectDisplayCapabilityState({
        infoJson: {
          x_displays: {
            LAYOUT_DEFAULT: [
              {
                role: 'central',
                driver: 'sharp_mip',
                width_px: 160,
                height_px: 68,
                orientation: 'portrait',
                rotation_deg: 0,
                x: 0,
                y: 0,
                w: 1,
                h: 2
              },
              {
                role: 'peripheral',
                driver: 'ssd1306',
                width_px: 128,
                height_px: 32,
                orientation: 'landscape',
                rotation_deg: 0,
                x: 5,
                y: 0,
                w: 2,
                h: 1
              }
            ]
          }
        },
        layoutName: 'LAYOUT_DEFAULT'
      }).supported
    ).toBe(false)
  })
})

describe('runtime display patch schema', () => {
  const patch = {
    confPath: 'config/keyboard.conf',
    centralStyleId: 'compact', centralRuntimeSwitch: true, centralRuntimePersist: false,
    centralRuntimeCycleIds: ['compact', 'default', 'strata'],
    presetId: 'static_mountain', runtimeArtSwitch: true, runtimeArtPersist: true, runtimeArtAnim: true,
    runtimeArtCycleIds: ['static_mountain', 'static_balloon', 'anim_urchin_loop'], durationMs: 4800
  }

  it('round-trips capability-gated arrays and persistence through the GitHub writer', () => {
    expect(validateDisplayPatch(patch)).toEqual(patch)
    const result = applyKconfigDisplayPatch('# keep\r\n', patch, [], {
      runtimeCycleSubsets: true, runtimeCycleOrder: true
    })
    expect(result.content).toContain('CONFIG_SHARP_MIP_RUNTIME_ART_ORDER="mountain,balloon,urchin_loop"\r\n')
    expect(result.content).toContain('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_PERSIST=n\r\n')
    expect(applyKconfigDisplayPatch('', { ...patch, durationMs: undefined }).content).not.toMatch(/_INCLUDE_|_ORDER/)
  })

  it('copies only the two runtime flags from the capability input', () => {
    const apply = vi.spyOn(core, 'applyDisplayConfigPatch')
    try {
      const capabilities = { runtimeCycleSubsets: true, runtimeCycleOrder: true, driver: 'unexpected', supported: true }
      applyKconfigDisplayPatch('', patch, [], capabilities)
      expect(apply.mock.calls[0][0].capability).toEqual({
        ...core.getSharpMipDisplayCatalog().capability, runtimeCycleSubsets: true, runtimeCycleOrder: true
      })
    } finally {
      apply.mockRestore()
    }
  })

  it.each([
    { centralRuntimeSwitch: 'yes' },
    { runtimeArtPersist: 1 },
    { centralRuntimeCycleIds: ['compact'] },
    { centralRuntimeCycleIds: ['compact', 'compact'] },
    { centralRuntimeCycleIds: ['compact', 'static_balloon'] },
    { runtimeArtCycleIds: ['static_mountain', 'random_boot_balloon_mountain'] },
    { runtimeArtCycleIds: 'static_mountain,static_balloon' },
    { runtimeArtCycleIds: ['static_mountain', 2] },
    { pairedPresetId: 'famyliar' }
  ])('rejects invalid cycle settings %j', invalid => {
    expect(() => validateDisplayPatch({ ...patch, ...invalid })).toThrow(RepositorySelectionError)
  })
})
