import { expect, it } from 'vitest'
import { previewUnderglow, previewUnderglowChanges } from './underglow-preview'

const report = {
  ledStrip: true,
  rgbSlots: 4 as const,
  confLines: ['CONFIG_ZMK_RGB_UNDERGLOW_EFF_START=1', 'CONFIG_ZMK_RGB_UNDERGLOW_BRT_START=20'],
  inheritedLines: ['CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX=30']
}

it('restores a staged draft and previews only edited startup settings', () => {
  const source = previewUnderglow(report, { start: 2, slots: [29, 6, 13, 14] })
  expect(source.current).toMatchObject({ spatial: true, slots: [29, 6, 13, 14], settings: { brightness: 20, start: 2 } })
  expect(previewUnderglowChanges(source, source.current, report.rgbSlots).patch).toEqual({
    start: 2, slots: [29, 6, 13, 14]
  })
  expect(previewUnderglowChanges(source, source.baseline, report.rgbSlots).diffLines).toEqual([])
})

it('keeps an unsupported custom preview while withholding the .conf changes', () => {
  const source = previewUnderglow(report)
  const current = { ...source.current, spatial: true, slots: [29, 6, 13, 14] as const }
  expect(previewUnderglowChanges(source, current, 0)).toMatchObject({
    patch: { slots: current.slots }, diffLines: [], error: expect.stringMatching(/four spatial/)
  })
})
