import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import artwork from '../data/display-preview-frames-sharp-mip.json' with { type: 'json' }
import sharpMipPresets from '../data/display-presets-sharp-mip.json' with { type: 'json' }
import { describe, expect, it } from 'vitest'
import {
  decodePreviewFramePath,
  DisplayCatalogValidationError,
  emitCentralStyleKconfig,
  getCentralStylePreviewTransform,
  getSharpMipPresetPreviewFrames,
  getSharpMipPreviewFrame,
  emitDisplayPresetKconfig,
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

function makeCentralCatalogInput() {
  const { centralStyles, centralAddons } = sharpMipPresets
  return { ...makeCatalogInput(), centralStyles: structuredClone(centralStyles), centralAddons: structuredClone(centralAddons) }
}

describe('Sharp MiP central catalog', () => {
  const catalog = getSharpMipDisplayCatalog()
  const defaultStyle = catalog.centralStyles![0]!
  const strataStyle = catalog.centralStyles![1]!
  const modifiers = catalog.centralAddons![0]!
  const telemetry = catalog.centralAddons![2]!

  it('validates all bundled styles and add-ons and keeps Bongo Cat disabled', () => {
    expect(catalog.schemaVersion).toBe(1)
    expect(catalog.centralStyles).toEqual(sharpMipPresets.centralStyles)
    expect(catalog.centralAddons).toEqual(sharpMipPresets.centralAddons)
    expect(catalog.centralStyles?.map(({ id, usesWpm, implemented }) => [id, usesWpm, implemented])).toEqual([
      ['default', true, true], ['strata', false, false], ['gem', true, false],
      ['battery', false, false], ['elemental', false, false], ['compact', true, false]
    ])
    expect(catalog.centralAddons?.map(({ id, implemented, defaultEnabled }) => [id, implemented, defaultEnabled])).toEqual([
      ['modifiers', false, false], ['hid_indicators', false, false], ['raw_hid_telemetry', false, false]
    ])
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
    expect(bongoCat).toMatchObject({ implemented: false, license: { cleared: false } })
    expect(isDisplayPresetAvailable(bongoCat)).toBe(false)
  })

  it('accepts either optional array on its own and preserves existing presets', () => {
    const { centralStyles, centralAddons, ...legacy } = makeCentralCatalogInput()
    const before = validateDisplayCatalog(legacy)
    expect(before).not.toHaveProperty('centralStyles')
    expect(before).not.toHaveProperty('centralAddons')
    expect(validateDisplayCatalog({ ...legacy, centralStyles })).toEqual({ ...before, centralStyles })
    expect(validateDisplayCatalog({ ...legacy, centralAddons })).toEqual({ ...before, centralAddons })
  })

  it('checks implementation and license separately from compatibility', () => {
    expect(isCentralStyleAvailable(defaultStyle)).toBe(true)
    expect(isCentralStyleAvailable({ ...defaultStyle, implemented: false })).toBe(false)
    expect(isCentralStyleAvailable({ ...defaultStyle, license: { ...defaultStyle.license, cleared: false } })).toBe(false)
    expect(isCentralAddonAvailable(modifiers)).toBe(false)
    expect(isCentralAddonAvailable({ ...modifiers, implemented: true })).toBe(true)
    expect(isCentralAddonAvailable({ ...telemetry, implemented: true })).toBe(false)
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
    style.compatibleAddons.push('missing')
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
    options.push({ ...options[1]! })
    expect(() => validateDisplayCatalog(input)).toThrow(/options.*duplicates ID/)
  })

  it('ships self-contained monochrome SVGs at every catalog preview path', () => {
    for (const style of sharpMipPresets.centralStyles) {
      const { assetPath, animated, widthPx, heightPx } = style.preview
      expect(assetPath).toBe(`display-previews/central-${style.id}.svg`)
      expect([widthPx, heightPx]).toEqual([68, 160])
      const svg = readFileSync(new URL(`../../../apps/web/static/${assetPath}`, import.meta.url), 'utf8')
      expect(svg).toContain('viewBox="0 0 68 160"')
      expect(svg).toContain('shape-rendering="crispEdges"')
      expect(svg).not.toMatch(/https?:\/\/|<script|<foreignObject|<text|\bhref\s*=|\burl\s*\(/i)
      expect(svg.match(/<animate\b/) !== null).toBe(animated)
      const paints = Array.from(svg.matchAll(/\b(?:fill|stroke)="([^"]+)"/g), match => match[1])
      expect(new Set(paints)).toEqual(new Set(['#000000', '#ffffff', ...(paints.includes('none') ? ['none'] : [])]))
    }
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
    expect(() => emitCentralStyleKconfig(strataStyle)).toThrow(/style "strata" is unavailable/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, supportsInvert: false }, { inverted: true })).toThrow(/inversion/)
    expect(() => emitCentralStyleKconfig({ ...defaultStyle, supportsRotate180: false }, { rotate180: true })).toThrow(/rotation/)
    expect(() => emitCentralStyleKconfig(defaultStyle, { addonIds: ['missing'] })).toThrow(/Unknown central add-on/)
    expect(() => emitCentralStyleKconfig({ ...strataStyle, implemented: true }, { addonIds: ['modifiers'] })).toThrow(/incompatible/)
    expect(() => emitCentralStyleKconfig(defaultStyle, { addonIds: ['modifiers'] })).toThrow(/add-on "modifiers" is unavailable/)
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

  it.each([[0, false], [0, true], [180, false], [180, true]] as const)(
    'returns the portrait center and polarity for %i° and invert=%s',
    (rotation, inverted) => {
      expect(getCentralStylePreviewTransform(rotation, inverted)).toEqual({
        transform: `rotate(${rotation} 34 80)`, inverted
      })
    }
  )
})

describe('Sharp MIP preview artwork', () => {
  const urchin = Array.from({ length: 12 }, (_, i) => `corro${String(i + 1).padStart(2, '0')}`)
  const ids = ['balloon', 'mountain', ...urchin]
  const catalog = getSharpMipDisplayCatalog()

  it('ships the same MIT notice with the artwork and the web app', () => {
    const notice = readFileSync(new URL('../data/sharp-mip-artwork-LICENSE.txt', import.meta.url))
    const published = readFileSync(new URL('../../../apps/web/public/licenses/sharp-mip-artwork-LICENSE.txt', import.meta.url))
    expect(published).toEqual(notice)
    expect(notice.toString()).toContain('Permission is hereby granted')
  })

  it('bundles only reviewed frames with verifiable source and bitmap hashes', () => {
    expect(artwork).toMatchObject({
      sourceRepo: 'forgegod/keebart-zmk-config',
      sourceCommit: 'bea2b8fc2b05ce69a01dcd34aa5df9fd9413a256',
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
        }
      ]
    })
    expect(artwork.frames.map(frame => frame.id)).toEqual(ids)
    const hashes = artwork.frames.map(({ id, sha256 }) => `${id}:${sha256}`).sort().join('\n')
    expect(createHash('sha256').update(hashes).digest('hex'))
      .toBe('d1c8ed9ceacf0b285ec6b7ed36285b8c7b2d008e1a3807e37790aa969a2d62cd')
    expect(JSON.stringify(artwork)).not.toMatch(/(?:https?|file|data|blob):/i)
    for (const id of ids) {
      const frame = getSharpMipPreviewFrame(id)!
      expect(frame).toMatchObject({
        id, width: 140, height: 68, stride: 18, format: 'lv_img_cf_indexed_1bit_msb',
        inkBit: 0, portraitRotate: '90ccw'
      })
      const bytes = Buffer.from(frame.dataBase64, 'base64')
      expect(bytes).toHaveLength(1224)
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
      central_bongo_cat: []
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
      expect([width, height]).toEqual(portrait ? [68, 140] : [140, 68])
      const expected = new Uint8Array(width * height)
      const bytes = Buffer.from(frame.dataBase64, 'base64')
      for (let y = 0; y < 68; y++) {
        for (let x = 0; x < 140; x++) {
          const index = portrait ? (139 - x) * width + y : y * width + x
          if (!(bytes[y * 18 + Math.floor(x / 8)] & (128 >> (x % 8)))) expected[index] = 1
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
