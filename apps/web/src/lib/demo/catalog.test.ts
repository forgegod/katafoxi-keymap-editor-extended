import { describe, expect, it, vi } from 'vitest'
import { EditorState } from '../editor.svelte.js'
import { buildDraftIdentity, deleteStoredDraft, saveStoredDraft } from '../draft-storage'
import {
  comboDictionaryIndexModel,
  parseDisplaySlotsFromInfoJson,
  parseDtsKeymap,
  shouldOfferComboDictionary,
  type LayoutKey
} from '@keymap-editor/keymap-core'
import catalogJson from '../../../../../packages/keymap-core/fixtures/demo/catalog.json'
import {
  DEMO_CATALOG,
  defaultDemoId,
  loadDemo,
  loadDemoVariant,
  readStoredDemoId,
  writeStoredDemoId
} from './catalog'
import { getKeyBoundingBox } from '../key-units'
import { loadDemoFiles } from './fixture-loaders'

function bounds(key: LayoutKey) {
  return getKeyBoundingBox(key, { u: key.u ?? key.w ?? 1, h: key.h ?? 1 },
    { x: key.rx, y: key.ry, a: key.r })
}

function overlaps(a: ReturnType<typeof bounds>, b: ReturnType<typeof bounds>) {
  return a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y
}

describe('demo catalog', () => {
  it('lists demos alphabetically by name and keeps Corne as the default', () => {
    expect(DEMO_CATALOG.map(entry => entry.name)).toEqual([
      '3w6 Pro',
      'Corne',
      'Corne Choc Pro',
      'Corne Choc Pro BT',
      'Corne MX Pro',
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
      'Sofle Choc Pro',
      'Sofle Choc Pro BT',
      'Sweep'
    ])
    expect(DEMO_CATALOG.map(entry => entry.id)).toEqual([
      'keebart_3w6_pro',
      'corne',
      'corne_choc_pro_wired',
      'corne_choc_pro',
      'corne_mx_pro',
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
      'sofle_choc_pro_wired',
      'sofle_choc_pro',
      'cradio'
    ])
    expect(catalogJson.demos).toEqual(DEMO_CATALOG)
    expect(defaultDemoId()).toBe('corne')
    expect(DEMO_CATALOG.filter(entry => entry.default).map(entry => entry.id)).toEqual([
      'corne'
    ])
  })

  it('rejects unknown demos and layouts without companion keymaps', async () => {
    await expect(loadDemoFiles('missing')).rejects.toThrow('Demo files missing for: missing')
    await expect(loadDemoFiles('corne_choc_pro', 'unknown')).rejects.toThrow(
      'No demo keymap for corne_choc_pro layout unknown'
    )
    await expect(loadDemoFiles('sofle_choc_pro', 'five_col_layout')).rejects.toThrow(
      'No demo keymap for sofle_choc_pro layout five_col_layout'
    )
  })

  it('uses the curated companion without changing cached defaults or display geometry', async () => {
    const id = 'corne_choc_pro'
    const base = await loadDemo(id)
    const snapshot = structuredClone(base)
    const { bundle, variantKey } = await loadDemoVariant(id, { layoutName: 'five_col_layout' })
    const companion = await loadDemo(id, 'five_col_layout')
    expect(bundle.layout).toHaveLength(40)
    expect(bundle.keymap.layers).toEqual(companion.keymap.layers)
    expect(bundle.keymap.sensorBindings).toBeUndefined()
    expect(variantKey).toBe('five_col_layout:none:displays-on')
    expect(Object.keys((bundle.info as { layouts: object }).layouts)).toEqual(['five_col_layout'])
    bundle.keymap.layers[0].pop()
    expect(await loadDemo(id)).toBe(base)
    expect(base).toEqual(snapshot)
    expect((await loadDemoVariant(id, {})).bundle.layout).toHaveLength(46)
  })

  it('falls back for unavailable columns and leaves fixed templates unqualified', async () => {
    const sofle = await loadDemoVariant('sofle_choc_pro', { layoutName: 'five_col_layout' })
    expect(sofle.bundle.keymap.layout).toBe('default_layout')
    expect(sofle.variantKey).toBe('default_layout:both:displays-on')
    const fixed = await loadDemoVariant('kyria', { encoders: 'none' })
    expect(fixed.variantKey).toBeUndefined()
    expect(fixed.bundle.keymap).toEqual((await loadDemo('kyria')).keymap)
  })

  it('loads Lark only with its default layout', async () => {
    expect(await loadDemoFiles('lark', 'LAYOUT')).toEqual(await loadDemoFiles('lark'))
    await expect(loadDemoFiles('lark', 'five_col_layout')).rejects.toThrow(
      'No demo keymap for lark layout five_col_layout'
    )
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
    const originalDemos = DEMO_CATALOG.filter(entry => !entry.hardware)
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

  it('pairs every bundled layout with a matching warning-free demo keymap', async () => {
    const fixtures = import.meta.glob<{ layouts: object; x_layout_keymaps?: Record<string, string> }>(
      '../../../../../packages/keymap-core/fixtures/demo/*/info.json', { import: 'default' }
    )
    expect(Object.keys(fixtures)).toHaveLength(DEMO_CATALOG.length - 1) // Lark lives in fixtures/lark.
    for (const [path, loadInfo] of Object.entries(fixtures)) {
      const id = path.split('/').at(-2)!
      const info = await loadInfo()
      for (const [index, layoutName] of Object.keys(info.layouts).entries()) {
        if (index) expect(info.x_layout_keymaps?.[layoutName]).toBe(`${id}.${layoutName}.keymap`)
        const { keymapSource } = await loadDemoFiles(id, layoutName)
        const parsed = parseDtsKeymap(keymapSource)
        expect(parsed.warnings, id).toEqual([])
        const bundle = await loadDemo(id, layoutName)
        expect(bundle.keymap.layout).toBe(layoutName)
        expect(parsed.layers.map(layer => layer.length), id).toEqual(parsed.layers.map(() => bundle.layout.length))
        if (bundle.entry.hardware) {
          expect(keymapSource).not.toMatch(/EX[12]|extra_layer_|display sandbox|pending_coords|forgegod|unicode/i)
        }
      }
    }
  })

  it.each([
    ['keebart_3w6_pro', 36, 0, 'qmk', undefined],
    ['corne_choc_pro', 46, 40, 'zmk', 'sharp_mip'],
    ['corne_choc_pro_wired', 46, 40, 'qmk', 'oled_64x128'],
    ['corne_mx_pro', 46, 40, 'qmk', undefined],
    ['piantor_pro_bt', 42, 36, 'zmk', 'sharp_mip'],
    ['sofle_choc_pro', 60, 0, 'zmk', 'sharp_mip'],
    ['sofle_choc_pro_wired', 60, 0, 'qmk', 'oled_64x128']
  ] as const)('checks hardware and display placement for %s', async (id, count, small, firmware, driver) => {
    const { entry, info, keymap, layout } = await loadDemo(id)
    expect(JSON.stringify([catalogJson, info])).not.toMatch(/EX[12]|extra_layer_|display sandbox|pending_coords|forgegod/i)
    expect(entry.repoUrl).toBe(firmware === 'zmk'
      ? 'https://github.com/zmkee/keebart-zmk-config' : 'https://www.keebart.com/de/vergleich')
    const layouts = small ? ['default_layout', 'five_col_layout'] : ['default_layout']
    const sofle = id.startsWith('sofle')
    const replaces = id.startsWith('corne_choc')
    expect(entry.hardware).toMatchObject({
      brand: 'keebart', layouts, firmware,
      encoders: sofle || id.startsWith('corne') ? 'optional' : 'none',
      defaultEncoders: sofle ? 'both' : 'none',
      exclusive: replaces ? [['display', 'encoder']] : []
    })
    expect(entry.hardware?.display).toEqual(driver ? { driver, optional: true, defaultEnabled: true } : undefined)
    if (replaces) {
      expect(info).toMatchObject({ sensors: [
        { ref: 'left_encoder', label: 'LEFT_ENCODER' },
        { ref: 'right_encoder', label: 'RIGHT_ENCODER' }
      ] })
    }
    expect(Object.keys((info as { layouts: object }).layouts)).toEqual(layouts)
    expect(keymap.layout).toBe('default_layout')
    expect(layout).toHaveLength(count)
    for (const name of layouts) {
      const bundle = await loadDemo(id, name)
      const five = name === 'five_col_layout'
      expect(bundle.layout).toHaveLength(five ? small : count)
      expect(bundle.keymap.layers).toHaveLength(sofle ? 4 : 3)
      if (!sofle) expect(bundle.keymap.layer_names).toEqual(['QWERTY', 'NUMBER', 'SYMBOL'])
      if (replaces) expect(bundle.keymap.sensorBindings?.map(row => row.length)).toEqual([2, 2, 2])
      const slots = parseDisplaySlotsFromInfoJson(info, name)
      if (!driver) {
        expect(slots).toBeNull()
        continue
      }
      const piantor = id === 'piantor_pro_bt'
      const oled = driver === 'oled_64x128'
      expect(slots).toEqual(['central', 'peripheral'].map((role, i) => ({
        role, driver, width_px: oled ? 128 : 160, height_px: oled ? 64 : 68,
        orientation: 'portrait', rotation_deg: sofle && !oled ? 180 : 0,
        x: Number(((piantor ? 6.38 : 6.12) + 2 * i - Number(five)).toFixed(2)),
        y: piantor ? 0.55 : 0.78, w: 0.74, h: 1.76,
        replaces_positions: !replaces ? [] : five ? [5 + i, 17 + i] : [6 + i, 20 + i]
      })))
      for (const slot of slots!) {
        const screen = getKeyBoundingBox(slot, { u: slot.w, h: slot.h })
        const covered = bundle.layout.flatMap((key, index) => overlaps(bounds(key), screen) ? [index] : [])
        expect(covered, name).toEqual(slot.replaces_positions)
      }
    }
  })

  it('keeps every 3w6 key clear of its neighbours including the rotated 1.5u thumbs', async () => {
    const { layout } = await loadDemo('keebart_3w6_pro')
    expect(layout.filter(key => key.h === 1.5 && key.r)).toHaveLength(2)
    const boxes = layout.map(bounds)
    boxes.forEach((box, i) => expect(boxes.slice(i + 1).some(other => overlaps(box, other))).toBe(false))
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

it('isolates configurable drafts from legacy nine-layer, four-sensor rows and other builds', async () => {
  const id = 'corne_choc_pro'
  const { bundle, variantKey } = await loadDemoVariant(id, {})
  const legacy = buildDraftIdentity({ source: 'demo', keyboard: bundle.keymap.keyboard })!
  const old = {
    ...bundle.keymap,
    layers: Array(9).fill(bundle.keymap.layers[0]),
    sensorBindings: Array(9).fill(Array(4).fill({ value: '&trans', params: [] }))
  }
  await saveStoredDraft(legacy, old)
  const editor = new EditorState()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  try {
    const demo = { id, name: bundle.entry.name, variantKey }
    await editor.selectKeyboard({ source: 'demo', ...bundle, demo })
    const identity = editor.currentDraftIdentity()
    expect(identity?.keyboard).toContain(variantKey)
    expect(editor.draftKeymap?.layers).toHaveLength(3)
    expect(editor.draftKeymap?.sensorBindings).toBeUndefined()
    expect(editor.saveNotice).toBeNull()
    const left = await loadDemoVariant(id, { encoders: 'left' })
    await editor.selectKeyboard({ source: 'demo', ...left.bundle, demo: { ...demo, variantKey: left.variantKey } })
    expect(editor.currentDraftIdentity()).not.toEqual(identity)
    expect(editor.draftKeymap?.sensorBindings?.[0]).toHaveLength(1)
    expect(confirm).not.toHaveBeenCalled()
  } finally {
    confirm.mockRestore()
    editor.resetForTests()
    await deleteStoredDraft(legacy)
  }
})
