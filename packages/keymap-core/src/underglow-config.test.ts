import { describe, expect, it } from 'vitest'
import {
  diffUnderglowSettings, hasFourRgbSlots, planUnderglowPatch, readUnderglowConfig, spatialRgbCatalog,
  STOCK_SLOT_EFFECTS, underglowConfigLines, validateUnderglowPatch
} from './underglow-config.js'

const { enable, slots } = spatialRgbCatalog.kconfig
const HEAD = [
  'CONFIG_ZMK_STUDIO=y',
  'CONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP=5',
  '  CONFIG_ZMK_RGB_UNDERGLOW_EFF_START = 1  # retained',
  '# CONFIG_ZMK_RGB_UNDERGLOW_ON_START is not set'
].join('\r\n')

describe('underglow patch', () => {
  it('reads stock values and the bundled spatial defaults only when enabled', () => {
    expect(readUnderglowConfig(HEAD + '\r\n' + slots[0] + '=40')).toMatchObject({
      settings: { start: 1, onStart: false }, slots: STOCK_SLOT_EFFECTS, spatial: false
    })
    expect(readUnderglowConfig(HEAD + '\n' + enable + '=y').slots).toEqual(spatialRgbCatalog.defaultEffects)
  })

  it('patches only changed stock assignments and preserves mixed endings and an unterminated tail', () => {
    const original = HEAD + '\rCONFIG_OTHER=y'
    const patch = { start: 2, brightness: 20, onStart: false } as const
    const result = planUnderglowPatch(original, patch, 0)
    expect(result.content).toBe(original.replace('= 1  #', '= 2  #') + '\r\nCONFIG_ZMK_RGB_UNDERGLOW_BRT_START=20')
    expect(planUnderglowPatch(result.content, patch, 0).changed).toBe(false)
    expect(result.diffLines).toHaveLength(3)
  })

  it('emits all custom slots and resets without rewriting unrelated lines', () => {
    const custom = planUnderglowPatch(HEAD, { slots: [0, 6, 13, 44] }, 4)
    expect(custom.content).toContain([
      enable + '=y', slots[0] + '=0', slots[1] + '=6', slots[2] + '=13', slots[3] + '=44'
    ].join('\r\n'))
    expect(readUnderglowConfig(custom.content).slots).toEqual([0, 6, 13, 44])
    const reset = planUnderglowPatch(custom.content, { slots: STOCK_SLOT_EFFECTS }, 4)
    expect(reset.content).toContain('\r\n# ' + enable + '=y')
    expect(reset.content).toContain('\r\n# ' + slots[3] + '=44')
    expect(reset.content.startsWith(HEAD)).toBe(true)
    expect(readUnderglowConfig(reset.content).spatial).toBe(false)
  })

  it('retains a stock reset when inherited firmware enables spatial RGB', () => {
    const reset = planUnderglowPatch(HEAD, { slots: STOCK_SLOT_EFFECTS }, 4, enable + '=y')
    expect(reset.content.endsWith(enable + '=n')).toBe(true)
    expect(readUnderglowConfig(reset.content, enable + '=y').spatial).toBe(false)
  })

  it.each(['y', 'n'])('keeps spatial assignments with enable=%s on a hue-only patch', active => {
    const source = HEAD + `\r\n${enable}=${active} # keep state\r\n${slots[0]}=44`
    const changed = planUnderglowPatch(source, { hue: 10 }, 0)
    expect(changed.content).toBe(source + '\r\nCONFIG_ZMK_RGB_UNDERGLOW_HUE_START=10')
    expect(planUnderglowPatch(changed.content, { hue: 10 }, 0).changed).toBe(false)
  })

  it('reuses commented assignments and preserves formatting across repeated mode switches', () => {
    const custom = HEAD + `\r\n  ${enable} = y # owner\r\n  ${slots[0]} = 44 # first\r\n` +
      slots.slice(1).map((symbol, i) => `${symbol}=${STOCK_SLOT_EFFECTS[i + 1]}`).join('\r\n')
    const resetPatch = { slots: STOCK_SLOT_EFFECTS }
    const customPatch = { slots: [44, 6, 13, 14] as const }
    const reset = planUnderglowPatch(custom, resetPatch, 4).content
    expect(underglowConfigLines(reset)).toContain(`#   ${enable} = y # owner`)
    expect(planUnderglowPatch(reset, resetPatch, 4).changed).toBe(false)
    expect(planUnderglowPatch(reset, customPatch, 4).content).toBe(custom)
    expect(planUnderglowPatch(custom, customPatch, 4).changed).toBe(false)
  })

  it('updates inherited-mode overrides in place and leaves explicit negatives intact', () => {
    const inherited = enable + '=y'
    const text = HEAD + `\r\n  ${enable} = y # keep override\r\n${slots[0]}=12`
    const reset = planUnderglowPatch(text, { slots: STOCK_SLOT_EFFECTS }, 4, inherited).content
    expect(reset.endsWith(`  ${enable} = n # keep override\r\n# ${slots[0]}=12`)).toBe(true)
    expect(planUnderglowPatch(reset, { slots: STOCK_SLOT_EFFECTS }, 4, inherited).changed).toBe(false)
    expect(planUnderglowPatch(reset, { slots: STOCK_SLOT_EFFECTS }, 4).changed).toBe(false)
  })

  it('requires numeric metadata and refuses unsupported slots or repository brightness', () => {
    expect(hasFourRgbSlots({ capability: { keebart_spatial_rgb: { rgbSlots: 4 } } })).toBe(true)
    expect(hasFourRgbSlots({ capability: { keebart_spatial_rgb: { rgbSlots: '4' } } })).toBe(false)
    expect(() => planUnderglowPatch(HEAD, { slots: [0, 6, 13, 44] }, 0)).toThrow(/four spatial/)
    expect(() => planUnderglowPatch(HEAD, { brightness: 31 }, 0, 'CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX=30')).toThrow(/0–30%/)
  })

  it.each([
    { slots: [0, 6, 13, 45] }, { slots: [0, 6, 13] }, { slots: [0, 6, 13, '14'] }, { slots: Array(4) },
    { brightness: 101 }, { brightness: 2.5 }, { start: 4 }, { speed: 0 }, { speed: 6 }, { hue: 360 },
    { saturation: -1 }, { autoOffIdle: 'n' }, { CONFIG_ZMK_STUDIO: false }, { onStart: 'y\nCONFIG_X=y' }, []
  ])('rejects invalid submitted settings %j', payload => expect(() => validateUnderglowPatch(payload)).toThrow())

  it('records only the touched settings in the client patch', () => {
    const base = readUnderglowConfig(HEAD)
    expect(diffUnderglowSettings(base, { ...base, settings: { ...base.settings, speed: 5 } })).toEqual({ speed: 5 })
    expect(diffUnderglowSettings(base, base)).toEqual({})
  })
})
