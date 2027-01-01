import { expect, it } from 'vitest'
import { inspectCompanion } from './underglow.js'

async function inspectUnderglow(...args: Parameters<typeof inspectCompanion>) {
  return (await inspectCompanion(...args)).underglow
}

const metadata = { capability: { keebart_spatial_rgb: { rgbSlots: 4 } } }
const keymap = 'config/alpha.keymap'
const left = 'boards/example/alpha_left_defconfig'
const right = 'boards/example/alpha_right_defconfig'
const unrelated = 'boards/example/other_defconfig'
const inherited = 'CONFIG_ZMK_RGB_UNDERGLOW=y\nCONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX=30'

it('requires support on both selected halves, and ignores unrelated boards', async () => {
  const sources = new Map([
    [left, inherited], [right, inherited], [unrelated, inherited]
  ])
  const read = async (path: string) => sources.get(path) ?? null
  const inspect = (conf: string) => inspectUnderglow([...sources.keys()], keymap, true, conf, null, metadata, read)
  expect(await inspect('CONFIG_ZMK_STUDIO=y')).toEqual({
    ledStrip: true, rgbSlots: 4, confLines: [], inheritedLines: inherited.split('\n')
  })
  sources.set(right, '')
  expect(await inspect('')).toMatchObject({ ledStrip: false, rgbSlots: 4 })
  sources.set(right, inherited)
  expect(await inspect('# CONFIG_ZMK_RGB_UNDERGLOW is not set')).toMatchObject({ ledStrip: false })
})

it('checks a selected overlay for an underglow device', async () => {
  const overlay = '/ { chosen { zmk,underglow = &led_strip; }; };'
  expect((await inspectUnderglow([], keymap, false, '', null, metadata, async () => overlay)).ledStrip).toBe(true)
  expect((await inspectUnderglow([], keymap, false, '', null, metadata, async () => '/* ' + overlay + ' */')).ledStrip).toBe(false)
})
