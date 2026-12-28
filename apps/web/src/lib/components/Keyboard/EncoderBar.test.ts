import {
  addHostLanguage,
  buildKeymapCode,
  encodeKeyBinding,
  hostLevels,
  parseKeyBinding,
  type KeyBindingNode,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editor } from '../../editor.svelte.js'
import { deriveSensorMetadata } from '../../sensor-metadata'
import EncoderBar from './EncoderBar.svelte'
import Harness from './KeyboardHarness.svelte'

// happy-dom comment nodes are not `instanceof Comment`. Svelte skips empty
// comment anchors with that check; without it, Keyboard's wrapper style is
// applied to a text node and mount throws.
const happyComment = document.createComment('')
const CommentCtor = Object.getPrototypeOf(happyComment).constructor
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: CommentCtor
  })
}

const trans: KeyBindingNode = { value: '&trans', params: [] }
const keyA: KeyBindingNode = { value: '&kp', params: [{ value: 'A', params: [] }] }
const keyB: KeyBindingNode = { value: '&kp', params: [{ value: 'B', params: [] }] }

function volPair(cw: string, ccw: string): KeyBindingNode {
  return {
    value: '&inc_dec_kp',
    params: [
      { value: cw, params: [] },
      { value: ccw, params: [] }
    ]
  }
}

function accessibleName(el: Element): string {
  const labelled = el.getAttribute('aria-label')
  if (labelled) return labelled.replace(/\s+/g, ' ').trim()
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function byRole(
  role: string,
  name: string | RegExp,
  root: ParentNode = document
): HTMLElement {
  const nodes =
    role === 'button'
      ? [...root.querySelectorAll('button, [role="button"]')]
      : role === 'dialog'
        ? [...root.querySelectorAll('dialog, [role="dialog"]')]
        : role === 'searchbox'
          ? [...root.querySelectorAll('input[type="search"], [role="searchbox"]')]
          : [...root.querySelectorAll(`[role="${role}"]`)]
  const match = nodes.find(el => {
    const label = accessibleName(el)
    return typeof name === 'string' ? label === name : name.test(label)
  })
  if (!(match instanceof HTMLElement)) {
    throw new Error(`missing ${role} ${String(name)}`)
  }
  return match
}

function keymapWithSensors(sensorBindings: KeyBindingNode[][]): ParsedKeymap {
  return {
    layer_names: ['Base', 'Raise', 'Adjust'],
    layers: [
      [keyA, keyB],
      [trans, trans],
      [trans, trans]
    ],
    sensorBindings
  }
}

describe('sensor metadata', () => {
  it('sorts by explicit side without changing the firmware indexes', () => {
    const info = {
      sensors: [
        { label: 'Right encoder', compatible: ['vendor,other', 'alps,ec11'] },
        { label: 'Bright selector', compatible: 'vendor,alps,ec11' },
        { label: 'Volume', ref: 'encoder_left' }
      ]
    }
    expect(deriveSensorMetadata(3, info)).toEqual([
      { sensorIndex: 2, label: 'Volume', side: 'left', rotary: false },
      { sensorIndex: 1, label: 'Bright selector', side: 'neutral', rotary: false },
      { sensorIndex: 0, label: 'Right encoder', side: 'right', rotary: true }
    ])
  })

  it('uses matching discovery labels and requires an explicit compatible', () => {
    expect(deriveSensorMetadata(2, {
      sensors: [{ label: 'Wrong count' }],
      discovery: { sensorLabels: ['encoder_right', 'encoder_left'] }
    })).toEqual([
      { sensorIndex: 1, label: 'encoder_left', side: 'left', rotary: false },
      { sensorIndex: 0, label: 'encoder_right', side: 'right', rotary: false }
    ])
    expect(deriveSensorMetadata(1, {
      sensors: [{ label: 'left right rotary ec11', rotary: true }]
    })).toEqual([
      { sensorIndex: 0, label: 'left right rotary ec11', side: 'neutral', rotary: false }
    ])
  })

  it('falls back to neutral slots for absent or mismatched metadata', () => {
    const fallback = [
      { sensorIndex: 0, label: 'Encoder 1', side: 'neutral', rotary: false },
      { sensorIndex: 1, label: 'Encoder 2', side: 'neutral', rotary: false }
    ]
    expect(deriveSensorMetadata(2)).toEqual(fallback)
    expect(deriveSensorMetadata(2, {
      sensors: [{ label: 'Left', compatible: 'alps,ec11' }],
      discovery: { sensorLabels: ['encoder_right'] }
    })).toEqual(fallback)
  })

  it('replaces metadata on selection and clears it on reset', async () => {
    const keymap = keymapWithSensors([[volPair('A', 'B')], [], []])
    await editor.selectKeyboard({
      source: 'clipboard', keymap, info: { discovery: { sensorLabels: ['right_encoder'] } }
    })
    expect(editor.sensorMetadata[0]).toMatchObject({ label: 'right_encoder', side: 'right' })
    await editor.selectKeyboard({ source: 'demo', keymap })
    expect(editor.sensorMetadata[0]).toMatchObject({ label: 'Encoder 1', side: 'neutral' })
    editor.resetForTests()
    expect(editor.sensorMetadata).toEqual([])
  })
})

describe('EncoderBar', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    editor.resetForTests()
    target = document.createElement('div')
    document.body.appendChild(target)
    const modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    target.appendChild(modalRoot)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target?.remove()
    editor.resetForTests()
    vi.restoreAllMocks()
  })

  it('uses the natural scale when mounted without keyboard measurements', () => {
    const keymap = keymapWithSensors([[volPair('A', 'B')], [], []])
    view = mount(EncoderBar, { target, props: { keymap } })
    flushSync()
    const dock = target.querySelector<HTMLElement>('.encoder-bar')!
    expect(dock.style.getPropertyValue('--encoder-scale')).toBe('1')
  })

  function open(sensorBindings: KeyBindingNode[][]) {
    view = mount(Harness, {
      target,
      props: { initialKeymap: keymapWithSensors(sensorBindings) }
    })
    flushSync()
  }

  function hoverLayer(layer: number) {
    editor.legendHover = { kind: 'layer', layer }
    flushSync()
  }

  function editDialog(): HTMLElement {
    return byRole('dialog', 'Edit encoder')
  }

  function pickCode(code: string) {
    const dialog = editDialog()
    const filter = dialog.querySelector('input[type="search"]')
    if (filter instanceof HTMLInputElement) {
      filter.value = code
      filter.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
    }
    const choice = [...dialog.querySelectorAll('.key-editor-values button')].find(el => {
      const title = el.getAttribute('title') ?? ''
      const label = accessibleName(el)
      return title.startsWith(code) || label === code || label.includes(code)
    })
    if (!(choice instanceof HTMLButtonElement)) {
      throw new Error(`missing key choice ${code}`)
    }
    choice.click()
    flushSync()
  }

  function applyEdit() {
    byRole('button', 'Apply', editDialog()).click()
    flushSync()
  }

  it('guards layer operations while an encoder turn is staged', () => {
    open([[volPair('C_VOL_UP', 'C_VOL_DN')], [], []])
    byRole('button', /^CCW C_VOL_DN/).click()
    flushSync()
    expect(editor.layerOperationBlocker?.()).toMatch(/encoder binding/)
    byRole('button', 'Cancel', editDialog()).click()
    flushSync()
    expect(editor.layerOperationBlocker?.()).toBeNull()
  })

  it('edits the original slot of a visually sorted sensor directly on a non-base layer', () => {
    editor.sensorMetadata = deriveSensorMetadata(2, { sensors: ['Right', 'Left'] })
    open([
      [volPair('A', 'B'), volPair('C', 'D')],
      [],
      [volPair('PG_UP', 'PG_DN'), volPair('C_MUTE', 'C_VOL_DN')]
    ])
    const spy = vi.spyOn(editor, 'updateSensorBindings')
    expect([...target.querySelectorAll('.sensor-card')].map(card => card.getAttribute('data-encoder')))
      .toEqual(['1', '0'])
    byRole('button', /^CW C_MUTE.*Left, layer 2$/).click()
    flushSync()
    expect(editDialog().querySelector('.key-editor-identity')?.textContent).toMatch(/Left.*L2 Adjust.*CW/)

    pickCode('C_VOL_UP')
    applyEdit()

    expect(document.querySelector('[role="dialog"][aria-label="Edit encoder"]')).toBeNull()
    expect(spy).toHaveBeenCalledOnce()
    expect(spy).toHaveBeenCalledWith(1, new Map([[2, volPair('C_VOL_UP', 'C_VOL_DN')]]))
    expect(encodeKeyBinding(editor.draftKeymap!.sensorBindings![2][1])).toBe(
      '&inc_dec_kp C_VOL_UP C_VOL_DN'
    )
    expect(encodeKeyBinding(editor.draftKeymap!.sensorBindings![0][1])).toBe(
      '&inc_dec_kp C D'
    )
  })

  it('edits counter-clockwise without changing clockwise, and hides hold-tap presets', () => {
    open([[volPair('C_VOL_UP', 'C_VOL_DN')], [], []])
    const spy = vi.spyOn(editor, 'updateSensorBindings')
    byRole('button', /^CCW C_VOL_DN/).click()
    flushSync()
    const dialog = editDialog()
    expect(dialog.querySelector('[data-behavior-presets]')).toBeNull()
    expect(dialog.querySelector('[data-keycode-slots]')).toBeInstanceOf(HTMLElement)
    expect(byRole('button', 'Counter-clockwise', dialog).className).toMatch(/active/)

    pickCode('PG_DN')
    applyEdit()

    expect(spy).toHaveBeenCalledOnce()
    expect(spy).toHaveBeenCalledWith(0, new Map([[0, volPair('C_VOL_UP', 'PG_DN')]]))
  })

  function clickInEditor(selector: string) {
    const button = editDialog().querySelector<HTMLButtonElement>(selector)
    if (!button) throw new Error(`Missing ${selector}`)
    flushSync(() => button.click())
  }

  const osMode = '.key-editor-modes button:last-child'
  const firmwareMode = '.key-editor-modes button:first-child'

  it('opens the requested turn, follows direction changes and cancels both drafts', async () => {
    editor.sensorMetadata = deriveSensorMetadata(1, { sensors: [{ label: 'Dial', side: 'right' }] })
    open([[volPair('C_VOL_UP', 'A')], [], []])
    const turn = byRole('button', /^CW C_VOL_UP/)
    turn.focus()
    flushSync(() => turn.click())
    const dialog = editDialog()
    const identity = dialog.querySelector('.key-editor-identity')!
    expect(identity.textContent).toMatch(/Dial.*right.*L0 Base.*CW/i)
    const firmware = byRole('tab', /^Firmware/, dialog)
    firmware.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await tick()
    expect(document.activeElement).toBe(byRole('tab', /^OS Characters/, dialog))
    expect(dialog.querySelector('.os-characters')?.textContent).toContain('Choose an underlined OS-mapped character key')
    expect(dialog.querySelector('.os-characters .key-editor-mapped')?.textContent).toBe('OS-mapped')
    expect(dialog.querySelector('[data-host-edit]')).toBeNull()
    clickInEditor(firmwareMode)
    clickInEditor('[data-keycode-slot="2"]')
    expect(identity.textContent).toContain('CCW')
    pickCode('SEMI')
    clickInEditor(osMode)
    expect(dialog.querySelector('.os-characters')?.textContent).toContain('Affects every key that sends SEMI')
    clickInEditor('[data-host-edit][data-language=en][data-level="1"]')
    clickInEditor('.clear-slot')
    expect(dialog.querySelector('.key-editor-count')?.textContent).toContain('1 layer · 1 OS character staged')
    clickInEditor('.key-editor-cancel')
    expect(document.activeElement).toBe(turn)
    expect(editor.userLayouts).toHaveLength(0)
    expect(editor.undoStack).toHaveLength(0)
    expect(editor.draftKeymap!.sensorBindings![0][0]).toEqual(volPair('C_VOL_UP', 'A'))
  })

  it('applies host edits alone without writing the sensor binding or firmware history', async () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'de')
    open([[volPair('SEMI', 'C_MUTE')], [], []])
    const before = buildKeymapCode(editor.layout!, editor.draftKeymap!).code
    const update = vi.spyOn(editor, 'updateSensorBindings')
    flushSync(() => byRole('button', /^CW SEMI/).click())
    clickInEditor(osMode)
    expect(editDialog().querySelector('.adapt[data-from=en][data-level="2"]')).toBeNull()
    clickInEditor('.adapt[data-from=de][data-level="2"]')
    expect(editDialog().querySelector('.key-editor-count')?.textContent).toContain('0 layers · 1 OS character staged')
    applyEdit()
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(hostLevels(editor.activeProfileId('en'), 'SEMI')?.keysyms[2]).toBe('dead_doubleacute')
    expect(update).not.toHaveBeenCalled()
    expect(editor.undoStack).toHaveLength(0)
    expect(buildKeymapCode(editor.layout!, editor.draftKeymap!).code).toBe(before)
  })

  it('edits CCW after a wrapped CW, saving firmware only after the OS save succeeds', async () => {
    const binding = parseKeyBinding('&inc_dec_kp LC(A) B')
    open([[binding], [], []])
    flushSync(() => byRole('button', /^CCW B/).click())
    expect(editDialog().querySelector('.key-editor-identity')?.textContent).toContain('CCW')
    clickInEditor(osMode)
    expect(editDialog().querySelector('.os-characters')?.textContent).toContain('Affects every key that sends B')
    clickInEditor(firmwareMode)
    clickInEditor('[data-behaviour-group=params] button')
    pickCode('SEMI')
    clickInEditor(osMode)
    clickInEditor('[data-host-edit][data-language=en][data-level="1"]')
    clickInEditor('.clear-slot')
    editor.hostRecoveryBusy = true
    applyEdit()
    await vi.waitFor(() => expect(target.querySelector('.os-failure')).toBeTruthy())
    expect(editor.draftKeymap!.sensorBindings![0][0]).toEqual(binding)
    expect(editor.undoStack).toHaveLength(0)
    editor.hostRecoveryBusy = false
    applyEdit()
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(hostLevels(editor.activeProfileId('en'), 'SEMI')?.keysyms[1]).toBe('NoSymbol')
    expect(buildKeymapCode(editor.layout!, editor.draftKeymap!).code)
      .toContain('sensor-bindings = <&inc_dec_kp LC(A) SEMI>;')
    expect(editor.undoStack).toHaveLength(1)
  })

  it('guards English service keys for single and whole-key Adapt from a turn', async () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    open([[volPair('C_MUTE', 'A')], [], []])
    editor.draftKeymap!.layers[0][0] = parseKeyBinding('&uc UC_DE_AE')
    flushSync(() => byRole('button', /^CCW A/).click())
    clickInEditor(osMode)
    for (const level of ['0', 'all']) {
      clickInEditor(`.adapt[data-from=ru][data-level="${level}"]`)
      expect(editDialog().querySelector('[data-unicode-guard="confirm"]')?.textContent).toContain('1 &uc key')
      expect(editDialog().querySelector<HTMLButtonElement>('.key-editor-ok')?.disabled).toBe(true)
      clickInEditor(firmwareMode)
      flushSync(() => byRole('button', '&trans', editDialog()).click())
      expect(editDialog().querySelector('[data-unicode-guard="confirm"]')).toBeTruthy()
      expect(editDialog().querySelector('.binding')?.textContent).toBe('&inc_dec_kp C_MUTE A')
      clickInEditor('[data-unicode-keep]')
      await tick()
      const serviceKey = editDialog().querySelector<HTMLElement>('[data-host-edit][data-language=en][data-level="0"]')
      expect(document.activeElement).toBe(serviceKey)
      expect(serviceKey?.dataset.keysym).toBe('a')
    }
    clickInEditor('.key-editor-cancel')
    expect(editor.userLayouts).toHaveLength(0)
  })

  it('wraps one turn in a modifier without adding sensor arguments', () => {
    open([[volPair('A', 'B')], [], []])
    flushSync(() => byRole('button', /^CCW B/).click())
    clickInEditor('.key-editor-holds button[aria-label^="LS hold"]')
    expect(editDialog().querySelector('.binding')?.textContent).toBe('&inc_dec_kp A LS(B)')
    expect(byRole('button', 'Counter-clockwise').getAttribute('aria-pressed')).toBe('true')
    clickInEditor(osMode)
    expect(editDialog().querySelector('.os-characters')?.textContent).toContain('Affects every key that sends B')
    applyEdit()
    expect(encodeKeyBinding(editor.draftKeymap!.sensorBindings![0][0])).toBe('&inc_dec_kp A LS(B)')
  })

  it('still edits an unknown encoder behaviour via a synthetic catalog entry', () => {
    const unknown: KeyBindingNode = {
      value: '&not_a_catalog_enc',
      params: [
        { value: 'C_MUTE', params: [] },
        { value: 'C_VOL_DN', params: [] }
      ]
    }
    open([[unknown], [], []])
    const spy = vi.spyOn(editor, 'updateSensorBindings')
    byRole('button', /^CW C_MUTE/).click()
    flushSync()
    expect(editDialog()).toBeInstanceOf(HTMLElement)
    expect(editDialog().textContent).toContain('&not_a_catalog_enc')

    pickCode('C_VOL_UP')
    applyEdit()

    expect(spy).toHaveBeenCalledOnce()
    expect(spy).toHaveBeenCalledWith(0, new Map([
      [0, parseKeyBinding('&not_a_catalog_enc C_VOL_UP C_VOL_DN')]
    ]))
  })

  it('offers replacement of zero-arg behaviors and leaves other arities opaque', () => {
    open([
      [{ value: '&dial', params: [] }],
      [{ value: '&one', params: [{ value: 'A', params: [] }] }],
      [{ value: '&many', params: ['B', 'C', 'D'].map(value => ({ value, params: [] })) }]
    ])
    const dock = target.querySelector('.encoder-bar')!
    expect(dock.textContent).toContain('&dial')
    expect(dock.textContent).toContain('0 args · Behaviors')
    expect(dock.textContent).toContain('&one A')
    expect(dock.textContent).toContain('&many B C D')
    expect(dock.querySelectorAll('button')).toHaveLength(1)
    flushSync(() => byRole('button', /Edit .*&dial/, dock).click())
    expect(editDialog().textContent).toContain('0 args · Behaviors')
    expect(editDialog().querySelector('.key-editor-modes')).toBeNull()
    flushSync(() => byRole('button', '&trans', editDialog()).click())
    clickInEditor('.key-editor-revert')
    expect(editDialog().querySelector('.binding')?.textContent).toBe('&dial')
    flushSync(() => byRole('tab', /^L1 Raise/, editDialog()).click())
    expect(editDialog().querySelector('.key-editor-empty')?.textContent).toContain('1 arg · Behaviors')
    applyEdit()
    expect(editor.undoStack).toHaveLength(0)
  })

  it('restores focus to the replacement control on the original sensor and layer after Apply all', async () => {
    editor.sensorMetadata = deriveSensorMetadata(2, { sensors: ['Right', 'Left'] })
    open([[], [trans, volPair('A', 'B')], []])
    const row = target.querySelector('[data-encoder="1"] [data-layer="1"]')!
    const ccw = byRole('button', /^CCW B/, row)
    ccw.focus()
    flushSync(() => ccw.click())
    flushSync(() => byRole('button', '&trans', editDialog()).click())
    expect(editDialog().textContent).toContain('Rotation passes through to lower layers.')
    flushSync(() => byRole('tab', /^L0 Base/, editDialog()).click())
    applyEdit()
    await tick()
    expect(editor.draftKeymap?.sensorBindings).toEqual([[], [], []])
    expect(ccw.isConnected).toBe(false)
    const empty = byRole('button', /Edit Left, layer 1.*no binding/, row)
    await vi.waitFor(() => expect(document.activeElement).toBe(empty))

    flushSync(() => empty.click())
    flushSync(() => byRole('button', '&inc_dec_kp', editDialog()).click())
    pickCode('SEMI')
    flushSync(() => byRole('button', 'Counter-clockwise', editDialog()).click())
    pickCode('C_MUTE')
    applyEdit()
    await tick()
    expect(empty.isConnected).toBe(false)
    const cw = byRole('button', /^CW SEMI/, row)
    await vi.waitFor(() => expect(document.activeElement).toBe(cw))
    expect(editor.draftKeymap?.sensorBindings).toEqual([[], [trans, volPair('SEMI', 'C_MUTE')], []])
  })

  it('opens omitted and transparent positions directly and applies only complete layers', () => {
    const original = [[volPair('A', 'B'), volPair('C', 'D')], [], [volPair('E', 'F'), trans]]
    open(original)
    const update = vi.spyOn(editor, 'updateSensorBindings')
    flushSync(() => byRole('button', /Edit Encoder 2, layer 1.*no binding/).click())
    const dialog = editDialog()
    expect(dialog.querySelector('.key-editor-identity')?.textContent).toContain('L1 Raise')
    expect(dialog.querySelector('.key-editor-modes')).toBeNull()
    const select = (name: string) => flushSync(() => byRole('button', name, dialog).click())
    select('&inc_dec_kp')
    expect(byRole('tab', /^OS Characters/, dialog)).toBeTruthy()
    pickCode('SEMI')
    select('&inc_dec_kp')
    expect(byRole('button', 'Clockwise', dialog).textContent).toContain('SEMI')
    flushSync(() => byRole('tab', /^L0 Base/, dialog).click())
    select('&trans')
    expect(dialog.querySelector('.key-editor-count')?.textContent).toContain('2 layers · 0 OS characters staged')
    applyEdit()
    expect(update).not.toHaveBeenCalled()
    expect(editor.draftKeymap?.sensorBindings).toEqual(original)
    expect(dialog.querySelector('.encoder-reason')?.textContent).toMatch(/CW and CCW.*L1 Raise/)
    expect(byRole('tab', /^L1 Raise/, dialog).getAttribute('aria-selected')).toBe('true')
    select('Counter-clockwise')
    pickCode('C_MUTE')
    applyEdit()
    expect(update).toHaveBeenCalledOnce()
    expect(update).toHaveBeenCalledWith(1, new Map([[0, trans], [1, volPair('SEMI', 'C_MUTE')]]))
    expect(editor.draftKeymap?.sensorBindings).toEqual([
      [volPair('A', 'B'), trans], [trans, volPair('SEMI', 'C_MUTE')], original[2]
    ])
    flushSync(() => byRole('button', /Edit Encoder 2, layer 2.*&trans/).click())
    expect(editDialog().querySelector('.key-editor-identity')?.textContent).toContain('L2 Adjust')
    clickInEditor('.key-editor-cancel')
    expect(editor.undoStack).toHaveLength(1)
    editor.undo()
    expect(editor.draftKeymap?.sensorBindings).toEqual(original)
  })

  it('renders only the effective shown layers and highlights in both directions', () => {
    editor.layerView = { ...editor.layerView, shown: [1] }
    open([[volPair('C_VOL_UP', 'C_VOL_DN')], [], [volPair('C_MUTE', 'C_VOL_DN')]])
    const bar = target.querySelector('.encoder-bar')!
    const rows = [...bar.querySelectorAll('.sensor-row')]
    expect(rows.map(row => row.getAttribute('data-layer'))).toEqual(['0', '1'])
    expect(rows[1].textContent).toContain('— no binding on Raise')
    expect(rows[1].getAttribute('style') ?? '').not.toContain('--layer-tone')
    editor.layerTonesOn = true
    flushSync()
    expect(rows[1].getAttribute('style')).toContain('var(--layer-tone-1)')
    expect(byRole('button', /Edit .*no binding on Raise/, rows[1])).toBeTruthy()
    hoverLayer(1)
    expect(rows[1].classList.contains('highlighted')).toBe(true)
    rows[0].dispatchEvent(new MouseEvent('mouseenter'))
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0, origin: 'encoder' })
    rows[0].dispatchEvent(new MouseEvent('mouseleave'))
    flushSync()
    expect(editor.legendHover).toBeNull()
    const turn = byRole('button', /^CW C_VOL_UP/, rows[0])
    turn.focus()
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0, origin: 'encoder' })
    turn.blur()
    flushSync()
    expect(editor.legendHover).toBeNull()
  })

  it('distinguishes key and legend origins for the same conditional layers', () => {
    editor.layerView = { ...editor.layerView, shown: [0, 1, 2] }
    open([[volPair('A', 'B'), volPair('C', 'D')], [], []])
    flushSync(() => editor.updateConditionalLayers([{ id: 'adjust', ifLayers: [0, 1], thenLayer: 2 }]))
    const adjust = byRole('button', 'Show L2 Adjust')
    const hover = { kind: 'layers' as const, layers: [0, 1], source: 2 }
    const highlighted = () => [...target.querySelectorAll<HTMLElement>('.sensor-row.highlighted')]
      .map(row => row.dataset.layer)
    flushSync(() => adjust.dispatchEvent(new MouseEvent('mouseenter')))
    expect(editor.legendHover).toEqual(hover)
    expect(highlighted()).toEqual(['0', '1', '2', '0', '1', '2'])
    flushSync(() => editor.setLegendHover({ ...hover, origin: 'key' }))
    expect(highlighted()).toEqual([])
    flushSync(() => editor.setLegendHover({ ...hover, origin: 'legend' }))
    expect(highlighted()).toEqual(['0', '1', '2', '0', '1', '2'])
  })

  it('restores conditional encoder previews across focus and pointer changes', () => {
    editor.layerView = { ...editor.layerView, shown: [0, 1, 2] }
    open([[volPair('A', 'B')], [], [volPair('C', 'D')]])
    flushSync(() => editor.updateConditionalLayers([{ id: 'adjust', ifLayers: [0, 1], thenLayer: 2 }]))
    const adjust = byRole('group', 'Layer 2, Adjust')
    const turn = byRole('button', /^CW C/, adjust)
    const base = byRole('group', 'Layer 0, Base')
    const hover = { kind: 'layers' as const, layers: [0, 1], source: 2, origin: 'encoder' as const }

    flushSync(() => turn.focus())
    expect(editor.legendHover).toEqual(hover)
    flushSync(() => base.dispatchEvent(new MouseEvent('mouseenter')))
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0, origin: 'encoder' })
    flushSync(() => base.dispatchEvent(new MouseEvent('mouseleave')))
    expect(editor.legendHover).toEqual(hover)
    flushSync(() => turn.blur())
    expect(editor.legendHover).toBeNull()

    flushSync(() => adjust.dispatchEvent(new MouseEvent('mouseenter')))
    expect(editor.legendHover).toEqual(hover)
    expect(target.querySelectorAll('.sensor-row.highlighted')).toHaveLength(3)
    editor.setLegendHover({ ...hover, origin: 'key' })
    flushSync(() => adjust.dispatchEvent(new MouseEvent('mouseleave')))
    expect(editor.legendHover).toEqual({ ...hover, origin: 'key' })
    expect(target.querySelector('.sensor-row.highlighted')).toBeNull()
  })

  it('does not restore an encoder fallback over a newer key or legend hover', () => {
    open([[volPair('A', 'B')], [volPair('C', 'D')], []])
    const turn = byRole('button', /^CW A/)
    const raise = byRole('group', 'Layer 1, Raise')
    turn.focus()
    raise.dispatchEvent(new MouseEvent('mouseenter'))
    editor.setLegendHover({ kind: 'layer', layer: 1, origin: 'key' })
    flushSync(() => raise.dispatchEvent(new MouseEvent('mouseleave')))
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1, origin: 'key' })
    expect(target.querySelector('.sensor-row.highlighted')).toBeNull()

    turn.blur()
    raise.dispatchEvent(new MouseEvent('mouseenter'))
    turn.focus()
    hoverLayer(0)
    flushSync(() => turn.blur())
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0 })
  })

  it('restores focus on mouseleave and restores hover on blur', () => {
    open([[volPair('A', 'B')], [volPair('C', 'D')], []])
    const turn = byRole('button', /^CW A/)
    const raise = byRole('group', 'Layer 1, Raise')
    const enter = () => raise.dispatchEvent(new MouseEvent('mouseenter'))
    const leave = () => raise.dispatchEvent(new MouseEvent('mouseleave'))

    flushSync(() => turn.focus())
    flushSync(enter)
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1, origin: 'encoder' })
    flushSync(leave)
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0, origin: 'encoder' })

    flushSync(() => turn.blur())
    flushSync(enter)
    flushSync(() => turn.focus())
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0, origin: 'encoder' })
    flushSync(() => turn.blur())
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1, origin: 'encoder' })
    flushSync(leave)
    expect(editor.legendHover).toBeNull()
  })
})
