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
  expect(snippet?.split('\n').filter(line => line.startsWith('CONFIG_'))).toEqual(staged.lines)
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
