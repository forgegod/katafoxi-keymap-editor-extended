import { buildKeymapCode, diffKeymaps, parseKeyBinding } from '@keymap-editor/keymap-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { editor } from './editor.svelte.js'
import { declaredSensorCount } from './sensor-metadata'

const vol = {
  value: '&inc_dec_kp',
  params: [
    { value: 'C_VOL_UP', params: [] },
    { value: 'C_VOL_DN', params: [] }
  ]
}

describe('editor encoders', () => {
  beforeEach(() => {
    editor.resetForTests()
    editor.layout = [{ x: 0, y: 0, row: 0, col: 0 }]
    const keymap = {
      layers: [[{ value: '&kp', params: [{ value: 'A', params: [] }] }]],
      layer_names: ['default'],
      sensorBindings: [[vol]]
    }
    editor.baselineKeymap = structuredClone(keymap)
    editor.draftKeymap = structuredClone(keymap)
  })

  it('counts declared slots, falling back to discovery only without a nonempty sensors array', () => {
    const discovery = { sensorLabels: ['right', 'left'] }
    expect(declaredSensorCount()).toBe(0)
    expect(declaredSensorCount({ sensors: [], discovery: { sensorLabels: [] } })).toBe(0)
    expect(declaredSensorCount({ sensors: 'invalid', discovery: { sensorLabels: 2 } })).toBe(0)
    expect(declaredSensorCount({ sensors: [], discovery })).toBe(2)
    expect(declaredSensorCount({ sensors: [{}], discovery })).toBe(1)
  })

  it('configures a discovered encoder from an omitted property and reverts without a diff', async () => {
    const keymap = { layers: [[parseKeyBinding('&kp A')], [parseKeyBinding('&kp B')]] }
    await editor.selectKeyboard({
      source: 'clipboard', layout: editor.layout, keymap,
      info: { discovery: { sensorLabels: ['right', 'left'] } }
    })
    expect(editor.sensorMetadata.map(sensor => sensor.label)).toEqual(['left', 'right'])
    expect(editor.draftKeymap?.sensorBindings).toBeUndefined()
    const trans = parseKeyBinding('&trans')
    editor.updateSensorBinding(1, 1, vol)
    expect(editor.draftKeymap?.sensorBindings).toEqual([[], [trans, vol]])
    editor.updateSensorBinding(1, 1, trans)
    expect(editor.draftKeymap?.sensorBindings).toEqual([[], []])
    expect(diffKeymaps(keymap, editor.draftKeymap!)).toEqual([])
    expect(editor.isDirty).toBe(false)
  })

  it('drops previous sensor metadata on a board without encoders and refuses edits', async () => {
    await editor.selectKeyboard({ source: 'local', keymap: editor.draftKeymap })
    expect(editor.sensorMetadata).toHaveLength(1)
    await editor.selectKeyboard({ source: 'local', keymap: { layers: [[parseKeyBinding('&kp A')]] }, userInitiated: true })
    expect(editor.sensorMetadata).toEqual([])
    editor.updateSensorBinding(0, 0, vol)
    expect(editor.draftKeymap?.sensorBindings).toBeUndefined()
    expect(editor.undoStack).toHaveLength(0)
  })

  it('ignores declared and bound sensors in USB Studio sessions', async () => {
    await editor.selectKeyboard({
      source: 'usb', layout: editor.layout!, keymap: editor.draftKeymap!, info: { sensors: ['Left'] },
      usb: { deviceName: 'Test', isCurrent: () => true },
      studio: {
        layerIds: [0], behaviors: [], physicalLayouts: { activeLayoutIndex: 0, layouts: [] },
        availableLayers: 1, maxLayerNameLength: 16
      }
    })
    expect(editor.source).toBe('usb')
    expect(editor.sensorMetadata).toEqual([])
    expect(editor.resolvedSensorCount(editor.draftKeymap)).toBe(0)
    editor.updateSensorBinding(0, 0, parseKeyBinding('&trans'))
    expect(editor.draftKeymap?.sensorBindings).toEqual([[vol]])
    expect(editor.undoStack).toHaveLength(0)
  })

  it('copies encoder turns onto a new layer and drops them with the layer', () => {
    editor.addLayer()
    expect(editor.draftKeymap?.sensorBindings).toHaveLength(2)
    expect(editor.draftKeymap?.sensorBindings?.[1]).toEqual([vol])

    editor.deleteLayer(1)
    expect(editor.draftKeymap?.sensorBindings).toEqual([[vol]])
  })

  it('materializes positional siblings and clears transparent rows in a single undo step', () => {
    const trans = parseKeyBinding('&trans')
    const custom = parseKeyBinding('&rgb_encoder')
    const turns = parseKeyBinding('&inc_dec_kp LC(A) B')
    const before = [[custom, vol], [trans, vol], [vol, custom], []]
    const keymap = {
      layers: before.map(() => [trans]),
      layer_names: ['base', 'lower', 'raise', 'adjust_layer'],
      sensorBindings: before
    }
    editor.baselineKeymap = structuredClone(keymap)
    editor.draftKeymap = structuredClone(keymap)
    const previous = editor.draftKeymap.sensorBindings!
    editor.updateSensorBindings(1, new Map([[0, trans], [1, trans], [3, turns]]))

    const after = [[custom, trans], [], [vol, custom], [trans, turns]]
    const updated = editor.draftKeymap.sensorBindings!
    expect(updated).toEqual(after)
    expect(updated[0][0]).not.toBe(previous[0][0])
    expect(updated[2][0].params[0]).not.toBe(previous[2][0].params[0])
    expect(editor.undoStack).toHaveLength(1)
    const code = buildKeymapCode(editor.layout!, editor.draftKeymap!).code
    expect(code.match(/sensor-bindings =/g)).toHaveLength(3)
    expect(code).toContain('sensor-bindings = <&trans &inc_dec_kp LC(A) B>;')
    editor.undo()
    expect(editor.draftKeymap?.sensorBindings).toEqual(before)
    editor.redo()
    expect(editor.draftKeymap?.sensorBindings).toEqual(after)
    editor.updateSensorBinding(3, 1, trans)
    expect(editor.draftKeymap?.sensorBindings?.[3]).toEqual([])
  })

  it('does not partially commit invalid batches or record empty batches', () => {
    const trans = parseKeyBinding('&trans')
    editor.updateSensorBindings(0, new Map([[0, trans], [1, trans]]))
    editor.updateSensorBindings(1, new Map([[0, trans]]))
    editor.updateSensorBindings(0, new Map())
    expect(editor.draftKeymap?.sensorBindings).toEqual([[vol]])
    expect(editor.undoStack).toHaveLength(0)
  })

  it('replaces one turn without touching the keys', () => {
    editor.updateSensorBinding(0, 0, {
      value: '&inc_dec_kp',
      params: [
        { value: 'PG_UP', params: [] },
        { value: 'PG_DN', params: [] }
      ]
    })
    expect(editor.draftKeymap?.layers[0][0]).toEqual({
      value: '&kp',
      params: [{ value: 'A', params: [] }]
    })
    expect(editor.draftKeymap?.sensorBindings?.[0][0].params.map(p => p.value)).toEqual([
      'PG_UP',
      'PG_DN'
    ])
  })
})
