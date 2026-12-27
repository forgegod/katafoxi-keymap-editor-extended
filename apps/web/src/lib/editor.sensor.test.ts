import { buildKeymapCode, parseKeyBinding } from '@keymap-editor/keymap-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { editor } from './editor.svelte.js'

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
