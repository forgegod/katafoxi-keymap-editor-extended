import { describe, expect, it } from 'vitest'
import {
  DisplayCatalogValidationError,
  emitDisplayPresetKconfig,
  getSharpMipDisplayCatalog,
  isDisplayPresetAvailable,
  InfoValidationError,
  matchDisplayCatalog,
  parseDisplaySlotsFromInfoJson,
  validateDisplayCatalog,
  type DeclaredDisplayState,
  type DisplayCatalog
} from './index.js'

describe('Sharp MiP catalog', () => {
  it('caches the validated catalog without importing board geometry', () => {
    const catalog = getSharpMipDisplayCatalog()
    expect(getSharpMipDisplayCatalog()).toBe(catalog)
    expect(catalog).not.toHaveProperty('x_displays_layouts')
    expect(catalog.presets.filter(isDisplayPresetAvailable).map(p => p.id)).toEqual([
      'random_boot_balloon_mountain', 'static_mountain', 'static_balloon', 'anim_urchin_loop'
    ])
    expect(catalog.presets.slice(4)).toMatchObject([
      { implemented: false, license: { cleared: false } },
      { implemented: false, license: { cleared: false } }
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
