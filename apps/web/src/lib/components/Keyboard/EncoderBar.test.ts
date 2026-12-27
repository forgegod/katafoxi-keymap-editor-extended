import { encodeKeyBinding, type KeyBindingNode, type ParsedKeymap } from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editor } from '../../editor.svelte.js'
import { deriveSensorMetadata } from '../../sensor-metadata'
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
    const choice = [...dialog.querySelectorAll('button')].find(el => {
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
    const spy = vi.spyOn(editor, 'updateSensorBinding')
    expect([...target.querySelectorAll('.sensor-card')].map(card => card.getAttribute('data-encoder')))
      .toEqual(['1', '0'])
    byRole('button', /^CW C_MUTE.*Left, layer 2$/).click()
    flushSync()
    expect(editDialog()).toBeInstanceOf(HTMLElement)

    pickCode('C_VOL_UP')
    applyEdit()

    expect(document.querySelector('[role="dialog"][aria-label="Edit encoder"]')).toBeNull()
    expect(spy).toHaveBeenCalledOnce()
    expect(spy.mock.calls[0][0]).toBe(2)
    expect(spy.mock.calls[0][1]).toBe(1)
    expect(encodeKeyBinding(spy.mock.calls[0][2] as KeyBindingNode)).toBe(
      '&inc_dec_kp C_VOL_UP C_VOL_DN'
    )
    expect(encodeKeyBinding(editor.draftKeymap!.sensorBindings![2][1])).toBe(
      '&inc_dec_kp C_VOL_UP C_VOL_DN'
    )
    expect(encodeKeyBinding(editor.draftKeymap!.sensorBindings![0][1])).toBe(
      '&inc_dec_kp C D'
    )
  })

  it('edits counter-clockwise without changing clockwise, and hides hold-tap presets', () => {
    open([[volPair('C_VOL_UP', 'C_VOL_DN')], [], []])
    const spy = vi.spyOn(editor, 'updateSensorBinding')
    byRole('button', /^CCW C_VOL_DN/).click()
    flushSync()
    const dialog = editDialog()
    expect(dialog.querySelector('[data-behavior-presets]')).toBeNull()
    expect(dialog.querySelector('[data-keycode-slots]')).toBeInstanceOf(HTMLElement)
    expect(byRole('button', 'Counter-clockwise', dialog).className).toMatch(/active/)

    pickCode('PG_DN')
    applyEdit()

    expect(spy).toHaveBeenCalledOnce()
    expect(encodeKeyBinding(spy.mock.calls[0][2] as KeyBindingNode)).toBe(
      '&inc_dec_kp C_VOL_UP PG_DN'
    )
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
    const spy = vi.spyOn(editor, 'updateSensorBinding')
    byRole('button', /^CW C_MUTE/).click()
    flushSync()
    expect(editDialog()).toBeInstanceOf(HTMLElement)
    expect(editDialog().textContent).toContain('&not_a_catalog_enc')

    pickCode('C_VOL_UP')
    applyEdit()

    expect(spy).toHaveBeenCalledOnce()
    expect(spy.mock.calls[0][0]).toBe(0)
    expect(spy.mock.calls[0][1]).toBe(0)
    expect(encodeKeyBinding(spy.mock.calls[0][2] as KeyBindingNode)).toBe(
      '&not_a_catalog_enc C_VOL_UP C_VOL_DN'
    )
  })

  it('shows zero, one and several arguments without adding edit targets', () => {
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
    expect(dock.querySelectorAll('button')).toHaveLength(0)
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
    expect(rows[1].querySelector('button')).toBeNull()
    hoverLayer(1)
    expect(rows[1].classList.contains('highlighted')).toBe(true)
    rows[0].dispatchEvent(new MouseEvent('mouseenter'))
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0 })
    rows[0].dispatchEvent(new MouseEvent('mouseleave'))
    flushSync()
    expect(editor.legendHover).toBeNull()
    const turn = byRole('button', /^CW C_VOL_UP/, rows[0])
    turn.focus()
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0 })
    turn.blur()
    flushSync()
    expect(editor.legendHover).toBeNull()
  })

  it('restores focus on mouseleave and restores hover on blur', () => {
    open([[volPair('A', 'B')], [volPair('C', 'D')], []])
    const turn = byRole('button', /^CW A/)
    const raise = byRole('group', 'Layer 1, Raise')
    const enter = () => raise.dispatchEvent(new MouseEvent('mouseenter'))
    const leave = () => raise.dispatchEvent(new MouseEvent('mouseleave'))

    flushSync(() => turn.focus())
    flushSync(enter)
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1 })
    flushSync(leave)
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0 })

    flushSync(() => turn.blur())
    flushSync(enter)
    flushSync(() => turn.focus())
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 0 })
    flushSync(() => turn.blur())
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1 })
    flushSync(leave)
    expect(editor.legendHover).toBeNull()
  })
})
