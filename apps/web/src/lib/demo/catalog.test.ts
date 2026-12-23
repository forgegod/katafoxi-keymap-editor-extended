import { describe, expect, it } from 'vitest'
import {
  comboDictionaryIndexModel,
  parseDisplaySlotsFromInfoJson,
  parseDtsKeymap,
  shouldOfferComboDictionary
} from '@keymap-editor/keymap-core'
import catalogJson from '../../../../../packages/keymap-core/fixtures/demo/catalog.json'
import {
  DEMO_CATALOG,
  defaultDemoId,
  loadDemo,
  readStoredDemoId,
  writeStoredDemoId
} from './catalog'
import { loadDemoFiles } from './fixture-loaders'

const DISPLAY_TEMPLATES = [
  { id: 'corne_choc_pro', keyCount: 46, layerCount: 9 },
  { id: 'piantor_pro_bt', keyCount: 42, layerCount: 9 },
  { id: 'sofle_choc_pro', keyCount: 60, layerCount: 4 }
]

describe('demo catalog', () => {
  it('lists demos alphabetically by name and keeps Corne as the default', () => {
    expect(DEMO_CATALOG.map(entry => entry.name)).toEqual([
      'Corne',
      'Corne Choc Pro BT',
      'Glove80',
      'Kabarga',
      'Kyria',
      'Lark',
      'Lily58',
      'nice!60',
      'Piantor Pro BT',
      'Planck',
      'PNCATEHO',
      'Sofle',
      'Sofle Choc Pro BT',
      'Sweep'
    ])
    expect(DEMO_CATALOG.map(entry => entry.id)).toEqual([
      'corne',
      'corne_choc_pro',
      'glove80',
      'kabarga',
      'kyria',
      'lark',
      'lily58',
      'nice60',
      'piantor_pro_bt',
      'planck',
      'pncateho',
      'sofle',
      'sofle_choc_pro',
      'cradio'
    ])
    expect(catalogJson.demos).toEqual(DEMO_CATALOG)
    expect(defaultDemoId()).toBe('corne')
    expect(DEMO_CATALOG.filter(entry => entry.default).map(entry => entry.id)).toEqual([
      'corne'
    ])
  })

  it('loads each demo with matching layout and keymap sizes', async () => {
    for (const entry of DEMO_CATALOG) {
      const bundle = await loadDemo(entry.id)
      expect(bundle.entry.id).toBe(entry.id)
      expect(bundle.layout.length).toBeGreaterThan(0)
      expect(bundle.keymap.layers.length).toBeGreaterThan(0)
      for (const layer of bundle.keymap.layers) {
        expect(layer.length).toBe(bundle.layout.length)
      }
      expect(bundle.keymap.layers[0][0]).toMatchObject({
        value: expect.any(String),
        params: expect.any(Array)
      })
    }
  })

  it('seeds Corne with a J+K Esc combo so Combos beads show on first visit', async () => {
    const { keymap } = await loadDemo('corne')
    expect(keymap.combos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'combo_esc',
          keyPositions: [19, 20],
          timeoutMs: 50,
          binding: {
            value: '&kp',
            params: [{ value: 'ESC', params: [] }]
          }
        })
      ])
    )
  })

  it('keeps gap and anchor combos on layers 1 and 2 in the original demos', async () => {
    const originalDemos = DEMO_CATALOG.filter(entry =>
      !DISPLAY_TEMPLATES.some(template => template.id === entry.id)
    )
    for (const entry of originalDemos) {
      const { keymap } = await loadDemo(entry.id)
      const combos = keymap.combos ?? []
      expect(combos.length, entry.id).toBeGreaterThanOrEqual(4)

      expect(
        combos.some(c => c.keyPositions.length === 2),
        `${entry.id} has a 2-key combo`
      ).toBe(true)
      expect(
        combos.some(c => c.keyPositions.length >= 3),
        `${entry.id} has a 3+ key combo`
      ).toBe(true)

      if (keymap.layers.length < 3) continue

      const onL1 = combos.filter(c => c.layers?.includes(1))
      const onL2 = combos.filter(c => c.layers?.includes(2))
      expect(onL1.length, `${entry.id} L1`).toBeGreaterThanOrEqual(2)
      expect(onL2.length, `${entry.id} L2`).toBeGreaterThanOrEqual(2)
    }
  })

  it.each(DISPLAY_TEMPLATES)('loads only the base layout and clean bindings for $id', async ({
    id, keyCount, layerCount
  }) => {
    const { info, layout, keymap } = await loadDemo(id)
    const { keymapSource } = await loadDemoFiles(id)
    const parsed = parseDtsKeymap(keymapSource)

    expect(info).toHaveProperty(['layouts', 'default_layout', 'layout'])
    expect(Object.keys((info as { layouts: object }).layouts)).toEqual(['default_layout'])
    expect(keymap.layout).toBe('default_layout')
    expect(layout).toHaveLength(keyCount)
    expect(parsed.layers).toHaveLength(layerCount)
    expect(parsed.layers.every(layer => layer.length === keyCount)).toBe(true)
    expect(parsed.warnings).toEqual([])
    expect(keymapSource).not.toMatch(/unicode/i)
  })

  it.each([
    { id: 'corne_choc_pro', rotation: 0, central: [6, 20], peripheral: [7, 21] },
    { id: 'sofle_choc_pro', rotation: 180, central: [], peripheral: [] }
  ])('loads the verified Sharp MiP slots for $id', async ({ id, rotation, central, peripheral }) => {
    const { info } = await loadDemo(id)
    const slot = {
      driver: 'sharp_mip',
      width_px: 160,
      height_px: 68,
      orientation: 'portrait',
      rotation_deg: rotation,
      y: 0.78,
      w: 0.74,
      h: 1.76
    }

    expect(parseDisplaySlotsFromInfoJson(info, 'default_layout')).toEqual([
      { ...slot, role: 'central', x: 6.12, replaces_positions: central },
      { ...slot, role: 'peripheral', x: 8.12, replaces_positions: peripheral }
    ])
    expect(Object.keys((info as { x_displays: object }).x_displays)).toEqual(['default_layout'])
  })

  it('matches the replaced Corne Choc Pro BT positions to the four inner keys', async () => {
    const { layout, keymap } = await loadDemo('corne_choc_pro')
    expect([6, 7, 20, 21].map(position => [layout[position].x, layout[position].y])).toEqual([
      [6, 0.74], [8, 0.74], [6, 1.74], [8, 1.74]
    ])
    expect([6, 7, 20, 21].map(position => keymap.layers[0][position].params[0].value)).toEqual([
      'C_MUTE', 'C_PP', 'LALT', 'RALT'
    ])
  })

  it('keeps the Sofle Choc Pro BT encoders below the displays', async () => {
    const { info, layout, keymap } = await loadDemo('sofle_choc_pro')
    const slots = parseDisplaySlotsFromInfoJson(info, 'default_layout')!

    expect(layout.slice(42, 44).map(key => [key.x, key.y])).toEqual([[6, 2.74], [8, 2.74]])
    expect(slots.every(slot => slot.y + slot.h < layout[42].y)).toBe(true)
    expect(keymap.sensorBindings?.map(row => row.length)).toEqual([2, 2, 2, 0])
  })

  it('keeps Piantor Pro BT display coordinates pending', async () => {
    const { entry, info } = await loadDemo('piantor_pro_bt')
    expect(entry.display).toBe('pending_coords')
    expect(info).not.toHaveProperty('x_displays')
    expect(parseDisplaySlotsFromInfoJson(info, 'default_layout')).toBeNull()
  })

  it('loads PNCATEHO as a 20-key chord board with expanded combos', async () => {
    const { layout, keymap } = await loadDemo('pncateho')
    expect(layout).toHaveLength(20)
    expect(keymap.layers).toHaveLength(1)
    expect(keymap.layers[0]).toHaveLength(20)
    expect(keymap.combos?.length).toBe(324)
    expect(keymap.combos?.every(c => c.layers?.includes(0))).toBe(true)
  })

  it('loads Kabarga as a 42-key angled split with four layers', async () => {
    const { layout, keymap } = await loadDemo('kabarga')
    expect(layout).toHaveLength(42)
    expect(keymap.layers).toHaveLength(4)
    for (const layer of keymap.layers) {
      expect(layer).toHaveLength(42)
    }
    expect(keymap.combos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'combo_esc',
          keyPositions: [19, 20]
        })
      ])
    )
  })

  it('loads Sofle as a 60-key dual-encoder split with four layers', async () => {
    const { layout, keymap } = await loadDemo('sofle')
    expect(layout).toHaveLength(60)
    expect(keymap.layers).toHaveLength(4)
    expect(keymap.sensorBindings?.slice(0, 3).every(row => row?.length === 2)).toBe(true)
    expect(keymap.conditionalLayers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ifLayers: [1, 2], thenLayer: 3 })
      ])
    )
  })

  it('loads Planck as a 48-key ortholinear unibody', async () => {
    const { layout, keymap } = await loadDemo('planck')
    expect(layout).toHaveLength(48)
    expect(keymap.layers).toHaveLength(3)
    expect(keymap.sensorBindings).toBeUndefined()
  })

  it('loads nice!60 as a 61-key wireless unibody', async () => {
    const { layout, keymap } = await loadDemo('nice60')
    expect(layout).toHaveLength(61)
    expect(keymap.layers).toHaveLength(2)
    expect(keymap.combos?.length).toBeGreaterThanOrEqual(4)
  })

  it('loads Glove80 as an 80-key contoured split with three layers', async () => {
    const { layout, keymap } = await loadDemo('glove80')
    expect(layout).toHaveLength(80)
    expect(keymap.layers).toHaveLength(3)
    expect(keymap.combos?.length).toBeGreaterThanOrEqual(4)
  })

  it('loads Kyria as a 50-key dual-encoder split', async () => {
    const { layout, keymap } = await loadDemo('kyria')
    expect(layout).toHaveLength(50)
    expect(keymap.layers).toHaveLength(2)
    expect(keymap.sensorBindings?.every(row => row?.length === 2)).toBe(true)
  })

  it('offers a typewriter chord dictionary for PNCATEHO', async () => {
    const { layout, keymap } = await loadDemo('pncateho')
    expect(shouldOfferComboDictionary(layout, keymap.combos)).toBe(true)
    const index = comboDictionaryIndexModel(layout, keymap.combos ?? [])
    expect(index.hits.get('b')?.base?.positions.length).toBeGreaterThan(0)
    expect(index.hits.get('b')?.shift?.positions.length).toBeGreaterThan(0)
    expect(index.hits.get('e')?.base?.positions.length).toBeGreaterThan(0)
    expect(index.hits.get('f5')?.base?.positions.length).toBeGreaterThan(0)
    expect(index.other.some(item => item.label.includes('bootloader'))).toBe(true)
  })

  it('keeps Lark phantom matrix slots in the keymap but marks them absent', async () => {
    const { layout } = await loadDemo('lark')
    const absent = layout.filter(key => key.absent)
    expect(absent.map(key => key.label)).toEqual([
      '0,0',
      '0,1',
      '0,2',
      '0,3',
      '0,4',
      '0,5',
      '0,11',
      '0,10',
      '0,9',
      '0,8',
      '0,7',
      '0,6',
      '5,6',
      '6,0',
      '6,6'
    ])
    expect(layout).toHaveLength(84)
  })

  it('remembers the selected demo id', () => {
    localStorage.clear()
    expect(readStoredDemoId()).toBe('corne')
    writeStoredDemoId('lily58')
    expect(readStoredDemoId()).toBe('lily58')
    writeStoredDemoId('nope')
    localStorage.setItem('selectedDemo', 'nope')
    expect(readStoredDemoId()).toBe('corne')
  })
})
