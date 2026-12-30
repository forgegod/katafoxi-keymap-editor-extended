import { afterEach, expect, it, vi } from 'vitest'
import * as core from '@keymap-editor/keymap-core'
import { buildDisplayConfExport, resolveActiveDisplayPreviews, stageDisplayCombination } from './display-combinations'
import { editor } from './editor.svelte.js'
import { publishKeymap } from './publish-keymap'

const catalog = core.getSharpMipDisplayCatalog()
const pair = catalog.pairedPresets![0]
const pending = structuredClone(catalog)
pending.pairedPresets![0].implemented = false
const selection = { pairedPresetId: pair.id, inverted: true, rotate180: false }

afterEach(() => {
  vi.restoreAllMocks()
  editor.resetForTests()
})

it('replaces independent settings in the paired diff and restores independent mode on restaging', () => {
  const previousLines = [
    'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
    'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
    'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y',
    'CONFIG_SHARP_MIP_ART_DURATION_MS=900',
    'CONFIG_SHARP_MIP_DISPLAY_PRESET_URCHIN_LOOP=y'
  ]
  const staged = stageDisplayCombination(catalog, { ...selection, previousLines: [...previousLines, 'CONFIG_OTHER=y'] })
  expect(staged.diffLines.filter(d => d.kind === 'remove').map(d => d.text)).toEqual(previousLines.sort())
  expect(resolveActiveDisplayPreviews(catalog, previousLines, staged).paired).toEqual(selection)
  expect(resolveActiveDisplayPreviews(catalog, staged.lines).paired).toEqual(selection)
  const snippet = buildDisplayConfExport(staged.diffLines, { paired: pair.name })
  expect(snippet).toContain('# Paired theme: ' + pair.name)
  const disabled = previousLines.filter(line => line.endsWith('=y')).map(line => line.replace(/=y$/, '=n'))
  expect(snippet?.split('\n').filter(line => line.startsWith('CONFIG_'))).toEqual([...disabled, ...staged.lines].sort())
  const mix = stageDisplayCombination(catalog, { previousLines: staged.lines, peripheralPresetId: 'anim_urchin_loop' })
  expect(mix.diffLines.filter(d => d.kind === 'remove').map(d => d.text))
    .toEqual([pair.kconfigEnableSymbol + '=y', pair.kconfigSymbol + '=y'])
  expect(resolveActiveDisplayPreviews(catalog, staged.lines, mix).paired).toBeUndefined()
})

it('rejects mixed, unsupported and unknown selections', () => {
  expect(() => stageDisplayCombination(catalog, { ...selection, durationMs: 1200 })).toThrow(/combine/)
  expect(() => stageDisplayCombination(catalog, { ...selection, centralPresetId: 'central_bongo_cat' })).toThrow(/combine/)
  expect(() => stageDisplayCombination(pending, selection)).toThrow(/unavailable/)
  expect(() => stageDisplayCombination(catalog, { pairedPresetId: 'unknown' })).toThrow(/Unknown/)
})

it('rechecks firmware support when publishing a staged pair', async () => {
  await editor.selectKeyboard({
    source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 's', keymapPath: 'config/a.keymap' },
    displayConfig: { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf' },
    layout: [{ x: 0, y: 0, row: 0, col: 0 }],
    keymap: { keyboard: 'test', layer_names: ['base'], layers: [[{ value: '&kp', params: [{ value: 'A', params: [] }] }]] }
  })
  editor.stageDisplayConfig(stageDisplayCombination(catalog, selection))
  vi.spyOn(core, 'getSharpMipDisplayCatalog').mockReturnValue(pending)
  const write = vi.fn()
  expect(await publishKeymap(editor, { write, reload: vi.fn() })).toBe(false)
  expect(write).not.toHaveBeenCalled()
})

it('preserves RGB and timeout in both previews and exports until explicitly disabled', () => {
  const rgb = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY'
  const previousLines = [rgb + '=y', rgb + '_TIMEOUT_MS=900']
  const paired = stageDisplayCombination(catalog, { ...selection, previousLines })
  expect(resolveActiveDisplayPreviews(catalog, [], paired).paired).toMatchObject({
    ...selection, rgbControlOverlay: true, rgbControlOverlayTimeoutMs: 900
  })
  const centralStyle = { styleId: 'compact', explicit: true, addonIds: [], optionValues: {} }
  const custom = stageDisplayCombination(catalog, { centralStyle, previousLines: paired.lines })
  expect(custom.lines).toContain(pair.kconfigEnableSymbol + '=n')
  for (const staged of [custom, paired]) {
    expect(staged.lines).toEqual(expect.arrayContaining(previousLines))
    expect(buildDisplayConfExport(staged.diffLines, {})).toContain(previousLines.join('\n'))
  }
  const disabled = stageDisplayCombination(catalog, { ...selection, previousLines, rgbControlOverlay: false })
  expect(buildDisplayConfExport(disabled.diffLines, {})).toContain(rgb + '=n')
  expect(buildDisplayConfExport(disabled.diffLines, {})).not.toContain('TIMEOUT_MS')
})

it.each(['compact', 'default'])('shows a Bongo Cat clear in the %s diff', styleId => {
  const cat = 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT'
  const previousLines = [cat + '=y']
  const staged = stageDisplayCombination(catalog, {
    centralStyle: { styleId, explicit: true, addonIds: [], optionValues: {} }, bongoCat: false, previousLines
  })
  expect(staged.diffLines).toContainEqual({ kind: 'add', text: cat + '=n' })
  expect(resolveActiveDisplayPreviews(catalog, previousLines, staged).centralPreset).toBeNull()
})

it('identifies conflicting runtime bindings during paired staging', () => {
  const keymap = { layers: [[{ value: '&sharp_mip_central_style_next', params: [] }]] }
  expect(() => stageDisplayCombination(catalog, { ...selection, keymap })).toThrow(/Remove &sharp_mip_central_style_next/)
})

it.each(['paired', 'legacy custom'])('publishes canonical shared RGB fields from a %s stage', async mode => {
  const keymapPath = 'config/a.keymap'
  const confPath = 'config/a.conf'
  const keymap = { layers: [[{ value: '&trans', params: [] }]] }
  await editor.selectKeyboard({
    source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 's', keymapPath },
    displayConfig: { supported: true, driver: 'sharp_mip', confPath },
    layout: [{ x: 0, y: 0, row: 0, col: 0 }], keymap
  })
  const shared = { rgbControlOverlay: true, rgbControlOverlayTimeoutMs: 900 }
  const input = mode === 'paired' ? { ...selection, ...shared } : {
    centralStyle: {
      styleId: 'default', explicit: true, addonIds: ['rgb_control_overlay'],
      optionValues: { CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS: 900 }
    }
  }
  editor.stageDisplayConfig(stageDisplayCombination(catalog, input))
  const write = vi.fn().mockResolvedValue({})
  const reload = vi.fn().mockResolvedValue({ keymap, keymapPath, headSha: 'next' })
  expect(await publishKeymap(editor, { write, reload })).toBe(true)
  expect(write.mock.calls[0][1]).toEqual({
    confPath, ...shared, ...(mode === 'paired' ? selection : { centralStyleId: 'default' })
  })
})
