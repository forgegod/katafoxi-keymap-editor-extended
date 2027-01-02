import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  addHostLanguage,
  effectiveShownLayers,
  getBehaviorCatalog,
  getKeycodeCatalog,
  parseKeyBinding,
  primarySystemLayoutId,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'

import * as context from '../../context'
import { buildDraftIdentity, deleteStoredDraft } from '../../draft-storage'
import { editor } from '../../editor.svelte.js'
import { deriveSensorMetadata } from '../../sensor-metadata'
import { clearHostLayoutStore } from '../../host-layout-store'
import EditorHarness from './EditorKeyboardHarness.svelte'
import Keyboard from './Keyboard.svelte'
import Harness from './KeyboardHarness.svelte'
import KeyHarness from './Keys/KeyHarness.svelte'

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

type HarnessView = ReturnType<typeof mount> & {
  getKeymap: () => ParsedKeymap
  getUpdateCount: () => number
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function clickButton(root: ParentNode, selector: string) {
  const button = root.querySelector(selector)
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing button ${selector}`)
  }
  button.click()
  flushSync()
  return button
}

function unfoldLayerDetails(root: ParentNode) {
  const toggle = clickButton(root, 'button[aria-controls="layer-details-area"]')
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
}

function layerItem(root: ParentNode, index: number) {
  const item = root.querySelector(`.legend-panel tr[data-layer="${index}"]`)
  if (!(item instanceof HTMLTableRowElement)) {
    throw new Error(`missing layer ${index}`)
  }
  return item
}

function renameField(root: ParentNode) {
  return root.querySelector('.legend-table .action-form input')
}

function startRename(root: ParentNode) {
  unfoldLayerDetails(root)
  const trigger = clickButton(root, '.legend-table button[aria-label="Rename layer Base (0)"]')
  const input = renameField(root)
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('rename field did not appear')
  }
  expect(document.activeElement).toBe(input)
  return { input, trigger }
}

function clickRenameButton(input: HTMLInputElement, label: 'Apply' | 'Cancel') {
  const form = input.closest('.action-form')
  const button = [...(form?.querySelectorAll('button') ?? [])].find(
    control => control.textContent?.trim() === label
  )
  if (!button) throw new Error(`missing rename button ${label}`)
  button.focus()
  button.click()
  flushSync()
}

function layerSlot(root: ParentNode, keyIndex: number, layer = 0) {
  const key = root.querySelectorAll('.key')[keyIndex]
  const slot = key?.querySelector(`.layer-slot[data-layer="${layer}"]`)
  if (!(slot instanceof HTMLButtonElement)) {
    throw new Error(`missing layer-slot ${layer} on key ${keyIndex}`)
  }
  return slot
}

function pickChoice(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll('.key-editor-choice')].find(
    el => (el.textContent ?? '').trim() === label
  )
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing key choice ${label}`)
  }
  return button
}

function clickChip(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll('.key-editor-chip')].find(
    el => (el.textContent ?? '').trim() === label
  )
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing behaviour chip ${label}`)
  }
  button.click()
  flushSync()
}

function closeDialog() {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  )
  flushSync()
}

function keySlotTitles(root: ParentNode): string[] {
  return [...root.querySelectorAll('.key .layer-slot[data-layer="0"]')].map(el =>
    (el.getAttribute('aria-label') ?? '').replace(/, layer \d.*$/, '').trim()
  )
}

function keycapFace(root: ParentNode, keyIndex: number): string {
  const key = root.querySelectorAll('.key')[keyIndex]
  return (key?.querySelector('.keycap')?.textContent ?? '').replace(/\s+/g, '')
}

const twinAKeymap: ParsedKeymap = {
  layer_names: ['Base'],
  layers: [
    [
      { value: '&kp', params: [{ value: 'A', params: [] }] },
      { value: '&kp', params: [{ value: 'A', params: [] }] }
    ]
  ]
}

describe('Keyboard host legend redraw', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: HarnessView | undefined

  beforeEach(async () => {
    editor.resetForTests()
    await clearHostLayoutStore()
    target = document.createElement('div')
    document.body.appendChild(target)
    modalRoot = document.createElement('div')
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

  function open(initialKeymap?: ParsedKeymap) {
    view = mount(Harness, {
      target,
      props: initialKeymap ? { initialKeymap } : {}
    }) as HarnessView
    flushSync()
    return view
  }

  it('edits the shifted OS level of a dictionary-only combo without rewriting the combo', async () => {
    const combos = Array.from({ length: 12 }, (_, i) => ({
      id: 'chord_' + i, keyPositions: [0, 1],
      binding: { value: '&kp', params: [{ value: i ? 'D' : 'LS(Q)', params: [] }] }
    }))
    open({ ...twinAKeymap, combos })
    clickButton(target, '.index-half[aria-label="Q shift chord"]')
    const armHold = vi.spyOn(editor, 'armHoldTapsForNextUpdate')
    const armRecipe = vi.spyOn(editor, 'armRgbLayerRecipeForNextUpdate')
    onTestFinished(() => { armHold.mockRestore(); armRecipe.mockRestore() })
    clickButton(target, '.dict-os')
    await vi.waitFor(() => expect(target.querySelector('.os-characters .decode-table')).toBeTruthy())
    expect(target.querySelector('.os-characters')?.textContent).toContain('every key that sends Q')
    expect(target.querySelector('[data-behavior-presets], [data-hold-tap-fields]')).toBeNull()
    expect(target.querySelector('.slot[aria-pressed=true]')?.getAttribute('data-level')).toBe('1')
    clickButton(target, '.clear-slot')
    clickButton(target, '.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(armHold).not.toHaveBeenCalled()
    expect(armRecipe).not.toHaveBeenCalled()
    expect(editor.draftKeymap?.combos).toEqual(combos)
    expect(editor.userLayouts).toHaveLength(1)
    expect(editor.undoStack).toHaveLength(0)
  })

  it('repaints the same keycap after an in-place host level edit', async () => {
    open(twinAKeymap)
    await editor.selectLanguageProfile('en', primarySystemLayoutId('en')!)
    flushSync()
    const layoutId = await editor.ensureEditableUserHostLayout('en')
    flushSync()
    const before = keycapFace(target, 0)
    expect(before).toContain('aA')
    const viewId = editor.activeProfileId('en')
    expect(viewId).toBe(layoutId)
    const revisionBefore = editor.hostLayoutRevision
    const columnsBefore = editor.hostLegend.columns.map(column => ({ ...column }))

    const edited = await editor.setHostKeyLevel('en', 'A', 0, 'α')
    flushSync()

    expect(edited).toMatchObject({ ok: true, layoutId })
    expect(editor.activeProfileId('en')).toBe(layoutId)
    expect(editor.hostLegend.columns).toEqual(columnsBefore)
    expect(editor.hostLayoutRevision).toBe(revisionBefore + 1)
    const after = keycapFace(target, 0)
    expect(after).not.toBe(before)
    expect(after).toContain('αA')
    expect(after).not.toContain('aA')
  })

  it('shows the same in-place edit on every key that uses that host key', async () => {
    open(twinAKeymap)
    await editor.selectLanguageProfile('en', primarySystemLayoutId('en')!)
    flushSync()
    await editor.ensureEditableUserHostLayout('en')
    flushSync()
    expect(keycapFace(target, 0)).toBe(keycapFace(target, 1))
    expect(keycapFace(target, 0)).toContain('aA')

    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    flushSync()

    expect(keycapFace(target, 0)).toContain('αA')
    expect(keycapFace(target, 1)).toContain('αA')
    expect(keycapFace(target, 0)).toBe(keycapFace(target, 1))
  })

  it('mounts Symbol difference marks directly above the keys in the keyboard stage', () => {
    open(twinAKeymap)
    const selector = '[aria-label="Symbol difference marks"]'
    expect(target.querySelector(selector)).toBeNull()

    editor.hostLegend = addHostLanguage(editor.hostLegend, 'de')
    editor.symbolAlignOn = true
    flushSync()

    const marks = target.querySelector(selector)
    expect(marks?.parentElement).toBe(target.querySelector('.keyboard-stage'))
    expect(marks).toBe(target.querySelector('.keyboard-stage')?.firstElementChild)
    expect(marks?.nextElementSibling?.classList.contains('keyboard-fit')).toBe(true)

    editor.symbolAlignOn = false
    flushSync()
    expect(target.querySelector(selector)).toBeNull()
  })

  it('keeps onBoardWidth stable as the legend resizes under --chrome-width', async () => {
    vi.spyOn(context, 'getDefinitionsContext').mockReturnValue({
      current: { keycodes: getKeycodeCatalog(), behaviours: getBehaviorCatalog() }
    })
    let notifyMarksResize: () => void
    vi.stubGlobal('ResizeObserver', class extends ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super(callback)
        this.observe = element => {
          if (element.matches('.align-key')) notifyMarksResize = () => callback([], this)
        }
      }
    })
    onTestFinished(() => { vi.unstubAllGlobals() })
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'de')
    editor.symbolAlignOn = true
    const onBoardWidth = vi.fn<(width: number) => void>()
    const keyboard = mount(Keyboard, {
      target,
      props: {
        layout: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
        keymap: twinAKeymap,
        onUpdate: vi.fn(),
        onBoardWidth
      }
    })
    onTestFinished(() => unmount(keyboard))
    flushSync()

    const stage = target.querySelector<HTMLElement>('.keyboard-stage')!
    const marks = stage.querySelector<HTMLElement>('.align-key')!
    const fit = stage.querySelector<HTMLElement>('.keyboard-fit')!
    stage.style.setProperty('--chrome-width', 'max(1264px, var(--board-width, 100%))')
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 2560, 900))
    vi.spyOn(stage.parentElement!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 2560, 900))
    vi.spyOn(marks, 'getBoundingClientRect').mockImplementation(() =>
      new DOMRect(0, 0, 1500, marks.classList.contains('expanded') ? 96 : 28))

    async function measure() {
      notifyMarksResize()
      await new Promise(resolve => requestAnimationFrame(resolve))
      flushSync()
      return parseFloat(fit.style.height)
    }
    const compactHeight = await measure()
    const width = onBoardWidth.mock.lastCall![0]
    expect(width).toBeGreaterThan(1264)
    clickButton(marks, '.mark-details')
    expect(await measure()).toBeCloseTo(compactHeight - 68, 1)
    expect(onBoardWidth).toHaveBeenLastCalledWith(width)
    clickButton(marks, '.mark-details')
    expect(await measure()).toBeCloseTo(compactHeight, 1)
    expect(onBoardWidth).toHaveBeenLastCalledWith(width)
  })

  it('does not bump hostLayoutRevision when the pointer only hovers a key', async () => {
    open(twinAKeymap)
    const before = editor.hostLayoutRevision
    const slot = layerSlot(target, 0, 0)
    slot.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(document.querySelector('.legend-decode')).toBeNull()
    expect(editor.hostLayoutRevision).toBe(before)
    slot.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
    flushSync()
    expect(editor.hostLayoutRevision).toBe(before)
  })
})

describe('Keyboard layers', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: HarnessView | undefined

  beforeEach(() => {
    editor.resetForTests()
    target = document.createElement('div')
    document.body.appendChild(target)
    modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    // Keep the portal inside the Svelte mount so delegated clicks reach the dialog.
    target.appendChild(modalRoot)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target?.remove()
    editor.resetForTests()
    vi.restoreAllMocks()
  })

  function open(initialKeymap?: ParsedKeymap) {
    view = mount(Harness, {
      target,
      props: initialKeymap ? { initialKeymap } : {}
    }) as HarnessView
    flushSync()
    return view
  }

  function openWithEncoders(activation: string) {
    editor.layerView = { shown: [0, 1], layer0Raw: false }
    const turns = ['&inc_dec_kp UP DOWN', '&inc_dec_kp LEFT RIGHT'].map(parseKeyBinding)
    open({
      layer_names: ['Base', 'Raise'],
      layers: [
        ['&kp A', '&kp C'].map(parseKeyBinding),
        ['&kp B', '&trans'].map(parseKeyBinding)
      ],
      sensorBindings: [turns, turns]
    })
    // KeyboardHarness omits the app's reactive legendHover prop. KeyHarness forwards it.
    const activator = mount(KeyHarness, {
      target,
      props: { layerBindings: [parseKeyBinding(activation)] }
    })
    onTestFinished(() => unmount(activator))
    flushSync()
    return layerSlot(target, 2)
  }

  it.each(['base', 'raise', 'multilang'])('keeps %s key hover and focus out of both encoder cards', face => {
    if (face === 'multilang') {
      editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
      editor.multilangView = true
    }
    const layer = face === 'raise' ? 1 : 0
    const activator = openWithEncoders(layer === 1 ? '&mo 1' : '&to 0')
    const slot = layerSlot(target, 0, layer)
    expect(slot.classList.contains('multilang-face')).toBe(face === 'multilang')
    expect(target.querySelectorAll(`.sensor-row[data-layer="${layer}"]`)).toHaveLength(2)
    const checkKeyHover = () => {
      expect(editor.legendHover).toEqual({ kind: 'layer', layer, origin: 'key' })
      expect(target.querySelector('.sensor-row.highlighted')).toBeNull()
      expect(activator.querySelector('.legend-hit')).not.toBeNull()
    }
    flushSync(() => slot.dispatchEvent(new MouseEvent('mouseenter')))
    checkKeyHover()
    flushSync(() => slot.dispatchEvent(new MouseEvent('mouseleave')))
    expect(editor.legendHover).toBeNull()

    vi.spyOn(slot, 'matches').mockImplementation(selector => selector === ':focus-visible')
    flushSync(() => slot.focus())
    checkKeyHover()
    flushSync(() => slot.blur())
    expect(editor.legendHover).toBeNull()
  })

  it('previews conditional activators from keys and encoders but isolates sensor rows from keys', () => {
    editor.layerView = { shown: [0, 1, 2, 3], layer0Raw: false }
    const turns = ['&inc_dec_kp UP DOWN', '&inc_dec_kp LEFT RIGHT'].map(parseKeyBinding)
    open({
      layer_names: ['Base', 'Lower', 'Raise', 'Adjust'],
      layers: ['A', 'B', 'C', 'D'].map(code => [parseKeyBinding(`&kp ${code}`), parseKeyBinding('&trans')]),
      sensorBindings: [turns, turns, turns, turns],
      conditionalLayers: [{ id: 'adjust', ifLayers: [1, 2], thenLayer: 3 }]
    })
    // KeyHarness forwards the live legendHover prop, like the app.
    for (const binding of ['&mo 1', '&mo 2', '&lt 1 A', '&lt 2 B', '&mo 3']) {
      const key = mount(KeyHarness, { target, props: { layerBindings: [parseKeyBinding(binding)] } })
      onTestFinished(() => unmount(key))
    }
    unfoldLayerDetails(target)
    const slot = layerSlot(target, 0, 3)
    const sensor = target.querySelector('.sensor-row[data-layer="3"]')!
    const expectPreview = (origin: 'key' | 'encoder') => {
      expect(editor.legendHover).toEqual({ kind: 'layers', layers: [1, 2], source: 3, origin })
      expect(target.querySelectorAll('.zmk-row.legend-hit')).toHaveLength(3)
      expect(target.querySelectorAll('.hold.legend-hit')).toHaveLength(2)
      expect(target.querySelectorAll('.layer-switch.highlighted')).toHaveLength(3)
      expect(target.querySelectorAll('tr.highlighted')).toHaveLength(3)
      expect(target.querySelectorAll('.sensor-row.highlighted')).toHaveLength(origin === 'key' ? 0 : 6)
    }
    flushSync(() => slot.dispatchEvent(new MouseEvent('mouseenter')))
    expectPreview('key')
    flushSync(() => slot.dispatchEvent(new MouseEvent('mouseleave')))
    vi.spyOn(slot, 'matches').mockImplementation(selector => selector === ':focus-visible')
    flushSync(() => slot.focus())
    expectPreview('key')
    flushSync(() => slot.blur())
    expect(target.querySelector('.legend-hit, .highlighted')).toBeNull()

    flushSync(() => sensor.dispatchEvent(new MouseEvent('mouseenter')))
    expectPreview('encoder')
    flushSync(() => sensor.dispatchEvent(new MouseEvent('mouseleave')))
    expect(editor.legendHover).toBeNull()
    expect(target.querySelector('.legend-hit, .highlighted')).toBeNull()
  })

  it('switches L1 highlights between a key, legend controls and both encoder cards', () => {
    const activator = openWithEncoders('&mo 1')
    unfoldLayerDetails(target)
    const slot = layerSlot(target, 0, 1)
    const pill = target.querySelector('button[aria-label="Show L1 Raise"]')!
    const row = target.querySelector('.sensor-row[data-layer="1"]')!
    const expectRaiseHighlight = (showSensors: boolean) => {
      flushSync()
      expect(activator.querySelector('.legend-hit')).not.toBeNull()
      const highlighted = target.querySelectorAll<HTMLElement>('.sensor-row.highlighted')
      expect([...highlighted].map(el => el.dataset.layer)).toEqual(showSensors ? ['1', '1'] : [])
    }

    slot.dispatchEvent(new MouseEvent('mouseenter'))
    expectRaiseHighlight(false)
    pill.dispatchEvent(new MouseEvent('mouseenter'))
    expectRaiseHighlight(true)
    slot.dispatchEvent(new MouseEvent('mouseenter'))
    expectRaiseHighlight(false)
    row.dispatchEvent(new MouseEvent('mouseenter'))
    expectRaiseHighlight(true)
    row.dispatchEvent(new MouseEvent('mouseleave'))
    expect(editor.legendHover).toBeNull()
    const turns = row.querySelectorAll('button')
    expect(turns).toHaveLength(2)
    for (const turn of turns) {
      turn.focus()
      expectRaiseHighlight(true)
      turn.blur()
      expect(editor.legendHover).toBeNull()
    }
    layerItem(target, 1).dispatchEvent(new MouseEvent('mouseenter'))
    expectRaiseHighlight(true)
  })

  function configureSecondEncoder(dock: Element) {
    clickButton(dock, '[data-encoder="1"] .sensor-empty')
    clickChip(modalRoot, '&inc_dec_kp')
    clickButton(modalRoot, '.key-editor-choice[title^="Q —"]')
    clickButton(modalRoot, 'button[aria-label="Counter-clockwise"]')
    clickButton(modalRoot, '.key-editor-choice[title^="W —"]')
    clickButton(modalRoot, '.key-editor-ok')
  }

  it.each([0, 1, 2])('keeps both encoder slots after clearing the final binding with %i metadata entries', count => {
    const keymap = {
      ...twinAKeymap,
      sensorBindings: [['&trans', '&inc_dec_kp A B'].map(parseKeyBinding)]
    }
    editor.baselineKeymap = clone(keymap)
    editor.sensorMetadata = deriveSensorMetadata(count)
    const harness = open(keymap)
    const dock = target.querySelector('.encoder-bar')!
    clickButton(dock, '[data-encoder="1"] [data-encoder-turn="cw"]')
    clickChip(modalRoot, '&trans')
    expect(modalRoot.querySelector('.key-editor-empty')?.textContent).toContain('No lower layer; rotation does nothing.')
    clickButton(modalRoot, '.key-editor-ok')
    expect(harness.getKeymap().sensorBindings).toEqual([[]])
    expect(target.querySelector('.encoder-bar')).toBe(dock)
    expect(dock.querySelectorAll('.sensor-card')).toHaveLength(2)

    configureSecondEncoder(dock)
    expect(harness.getKeymap().sensorBindings).toEqual([
      ['&trans', '&inc_dec_kp Q W'].map(parseKeyBinding)
    ])
  })

  it('keeps named cards editable after copying a keymap without the last binding', () => {
    const keymap = { ...twinAKeymap, sensorBindings: [['&trans', '&inc_dec_kp A B'].map(parseKeyBinding)] }
    editor.source = 'clipboard'
    editor.baselineKeymap = clone(keymap)
    editor.sensorMetadata = deriveSensorMetadata(2, { sensors: ['Right', 'Left'] })
    const harness = open(keymap)
    flushSync(() => editor.updateSensorBinding(0, 1, parseKeyBinding('&trans')))
    flushSync(() => editor.applyClipboardCopied(twinAKeymap, harness.getKeymap()))
    expect(harness.getKeymap().sensorBindings).toBeUndefined()
    const dock = target.querySelector('.encoder-bar')!
    expect([...dock.querySelectorAll('h3')].map(el => el.textContent?.trim())).toEqual(['Left', 'Right'])
    expect(dock.querySelectorAll('.sensor-empty')).toHaveLength(2)
    configureSecondEncoder(dock)
    expect(harness.getKeymap().sensorBindings).toEqual([['&trans', '&inc_dec_kp Q W'].map(parseKeyBinding)])
  })

  it('keeps the dock hidden on boards without encoders', () => {
    open(twinAKeymap)
    expect(target.querySelector('.encoder-bar')).toBeNull()
  })

  it('keeps the dock hidden on USB even with sensor slots', () => {
    editor.source = 'usb'
    open({ ...twinAKeymap, sensorBindings: [[parseKeyBinding('&inc_dec_kp A B')]] })
    expect(target.querySelector('.encoder-bar')).toBeNull()
  })

  it('keeps the sensor dock stacked while syncing layer highlights with the legend', () => {
    editor.layerView = { ...editor.layerView, shown: [1] }
    const harness = open({
      layer_names: ['Base', 'Raise'],
      layers: [
        [
          { value: '&kp', params: [{ value: 'A', params: [] }] },
          { value: '&kp', params: [{ value: 'B', params: [] }] }
        ],
        [
          { value: '&trans', params: [] },
          { value: '&trans', params: [] }
        ]
      ],
      sensorBindings: [
        [
          {
            value: '&inc_dec_kp',
            params: [
              { value: 'C_VOL_UP', params: [] },
              { value: 'C_VOL_DN', params: [] }
            ]
          }
        ],
        [
          {
            value: '&inc_dec_kp',
            params: [
              { value: 'C_MUTE', params: [] },
              { value: 'C_VOL_DN', params: [] }
            ]
          }
        ]
      ]
    })

    const dock = target.querySelector<HTMLElement>('section.encoder-bar')!
    expect(dock.previousElementSibling).toBe(target.querySelector('.keyboard-stage'))
    expect(document.getElementById(dock.getAttribute('aria-labelledby')!)?.textContent)
      .toBe('Sensor bindings')
    const rows = () => [...dock.querySelectorAll<HTMLElement>('.sensor-row')]
    const shownLayers = () => rows().map(row => Number(row.dataset.layer))
    const expectedLayers = () => effectiveShownLayers(editor.layerView, harness.getKeymap().layers.length)
    const highlightedLayers = () => rows()
      .filter(row => row.classList.contains('highlighted'))
      .map(row => Number(row.dataset.layer))
    const clockwiseTurns = () =>
      [...dock.querySelectorAll<HTMLButtonElement>('[data-encoder-turn="cw"]')]
    const [baseTurn, raiseTurn] = clockwiseTurns()
    expect(expectedLayers()).toEqual([0, 1])
    expect(shownLayers()).toEqual(expectedLayers())
    expect(baseTurn.getAttribute('aria-label')).toBe('CW C_VOL_UP (Clockwise), Encoder 1, layer 0')
    expect(raiseTurn.getAttribute('aria-label')).toBe('CW C_MUTE (Clockwise), Encoder 1, layer 1')
    expect(dock.querySelector('[aria-label="Encoder layer"]')).toBeNull()
    expect(highlightedLayers()).toEqual([])

    function expectStableDock() {
      expect(shownLayers()).toEqual([0, 1])
      expect(clockwiseTurns()[0]).toBe(baseTurn)
      expect(clockwiseTurns()[1]).toBe(raiseTurn)
      expect(document.querySelector('[role="dialog"][aria-label="Edit encoder"]')).toBeNull()
    }

    unfoldLayerDetails(target)
    const raiseLegend = layerItem(target, 1)
    raiseLegend.dispatchEvent(new MouseEvent('mouseenter'))
    flushSync()
    expect(highlightedLayers()).toEqual([1])
    expectStableDock()

    raiseLegend.dispatchEvent(new MouseEvent('mouseleave'))
    flushSync()
    expect(highlightedLayers()).toEqual([])

    raiseTurn.focus()
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1, origin: 'encoder' })
    expect(highlightedLayers()).toEqual([1])
    expectStableDock()

    raiseTurn.blur()
    flushSync()
    expect(editor.legendHover).toBeNull()
    expect(highlightedLayers()).toEqual([])

    editor.legendHover = { kind: 'layers', layers: [0], source: 1 }
    flushSync()
    expect(highlightedLayers()).toEqual([0, 1])
    expectStableDock()

    clickButton(target, 'button[aria-label="Show L1 Raise"]')
    expect(expectedLayers()).toEqual([0])
    expect(shownLayers()).toEqual(expectedLayers())
  })

  it('adds a transparent Layer #2 when Add Layer is clicked', () => {
    const harness = open()
    unfoldLayerDetails(target)
    clickButton(target, '.layer-action-footer .add-layer')

    const keymap = harness.getKeymap()
    expect(keymap.layers).toHaveLength(3)
    expect(keymap.layer_names).toEqual(['Base', 'Raise', 'Layer #2'])
    expect(clone(keymap.layers[2])).toEqual([
      { value: '&trans', params: [] },
      { value: '&trans', params: [] }
    ])
  })

  it('edits only the selected layer and key through the key dialog', () => {
    const harness = open()
    const original = clone(harness.getKeymap())

    expect(target.querySelectorAll('.key').length).toBe(2)
    layerSlot(target, 0, 1).click()
    flushSync()

    const dialog = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    if (!(dialog instanceof HTMLElement)) throw new Error('missing key dialog')

    pickChoice(dialog, 'Q').click()
    flushSync()

    const apply = dialog.querySelector('[aria-label="Apply"]')
    expect(apply).toBeInstanceOf(HTMLButtonElement)
    ;(apply as HTMLButtonElement).click()
    flushSync()

    expect(document.querySelector('[role="dialog"][aria-label="Edit key"]')).toBeNull()

    const next = clone(harness.getKeymap())
    expect(next.layers[0]).toEqual(original.layers[0])
    expect(next.layers[1][1]).toEqual(original.layers[1][1])
    expect(next.layers[1][0]).not.toEqual(original.layers[1][0])
    expect(next.layers[1][0]).toEqual({
      value: '&kp',
      params: [{ value: 'Q', params: [] }]
    })
  })

  it.each(['Apply', 'Enter'])('renames the active layer through %s', action => {
    const harness = open()
    const { input, trigger } = startRename(target)

    input.value = 'Lower'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(harness.getKeymap().layer_names).toEqual(['Base', 'Raise'])
    expect(harness.getUpdateCount()).toBe(0)
    if (action === 'Apply') {
      clickRenameButton(input, 'Apply')
    } else {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      )
      flushSync()
    }

    expect(renameField(target)).toBeNull()
    expect(harness.getKeymap().layer_names).toEqual(['Lower', 'Raise'])
    expect(harness.getUpdateCount()).toBe(1)
    expect(layerItem(target, 0).querySelector('th')?.textContent?.trim()).toBe('L0 Lower')
    expect(trigger.getAttribute('aria-label')).toBe('Rename layer Lower (0)')
    expect(document.activeElement).toBe(trigger)
  })

  it('cancels rename on Escape without calling onUpdate', () => {
    const harness = open()
    const { input, trigger } = startRename(target)

    input.value = 'Lower'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()

    expect(renameField(target)).toBeNull()
    expect(harness.getKeymap().layer_names).toEqual(['Base', 'Raise'])
    expect(harness.getUpdateCount()).toBe(0)
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps the staged name on an outside click and discards it through Cancel', () => {
    const harness = open()
    const { input, trigger } = startRename(target)

    input.value = 'Lower'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    document.body.click()
    flushSync()

    expect(renameField(target)).toBe(input)
    expect(input.value).toBe('Lower')
    expect(harness.getKeymap().layer_names).toEqual(['Base', 'Raise'])
    expect(harness.getUpdateCount()).toBe(0)

    clickRenameButton(input, 'Cancel')
    expect(renameField(target)).toBeNull()
    expect(harness.getKeymap().layer_names).toEqual(['Base', 'Raise'])
    expect(harness.getUpdateCount()).toBe(0)
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps the layer when delete is cancelled', () => {
    const harness = open()

    unfoldLayerDetails(target)
    clickButton(target, '.legend-table button[aria-label="Delete layer Base (0)"]')

    const dialog = target.querySelector('[role=alertdialog][aria-label="Delete layer"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.textContent).toContain('Delete layer Base (0)?')

    clickButton(target, '.cancel-delete')

    expect(target.querySelector('[role=alertdialog]')).toBeNull()
    expect(harness.getKeymap().layers).toHaveLength(2)
    expect(harness.getKeymap().layer_names).toEqual(['Base', 'Raise'])
    expect(harness.getUpdateCount()).toBe(0)
  })

  it('removes the last layer and keeps an active remaining layer', () => {
    const harness = open()

    unfoldLayerDetails(target)
    clickButton(target, '.legend-table button[aria-label="Delete layer Raise (1)"]')
    clickButton(target, '.confirm-delete')

    expect(target.querySelector('[role=alertdialog]')).toBeNull()
    expect(harness.getKeymap().layers).toHaveLength(1)
    expect(harness.getKeymap().layer_names).toEqual(['Base'])
    expect(layerItem(target, 0).textContent).toContain('Base')
    expect(target.querySelector('.legend-panel tr[data-layer="1"]')).toBeNull()
    expect(target.querySelectorAll('.key').length).toBe(2)
  })

  it('clears used marks for keycodes that lived only on the deleted layer', () => {
    open()
    layerSlot(target, 0, 0).click()
    flushSync()

    const before = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(before).toBeInstanceOf(HTMLElement)
    expect(pickChoice(before as HTMLElement, 'F4').classList.contains('used')).toBe(true)
    expect(pickChoice(before as HTMLElement, 'F4').title).toMatch(/L0 · L1/)
    expect(pickChoice(before as HTMLElement, 'F12').classList.contains('used')).toBe(true)
    expect(pickChoice(before as HTMLElement, 'F12').title).toMatch(/L1/)

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()

    unfoldLayerDetails(target)
    clickButton(target, '.legend-table button[aria-label="Delete layer Raise (1)"]')
    clickButton(target, '.confirm-delete')

    expect(document.querySelector('[role="dialog"][aria-label="Edit key"]')).toBeNull()
    layerSlot(target, 0, 0).click()
    flushSync()

    const after = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(after).toBeInstanceOf(HTMLElement)
    expect(pickChoice(after as HTMLElement, 'F4').classList.contains('used')).toBe(true)
    expect(pickChoice(after as HTMLElement, 'F4').title).toMatch(/L0/)
    expect(pickChoice(after as HTMLElement, 'F4').title).not.toMatch(/L1/)
    expect(pickChoice(after as HTMLElement, 'F12').classList.contains('used')).toBe(false)
    expect(pickChoice(after as HTMLElement, 'F12').title).not.toMatch(/layer/)
  })

  it('marks a newly applied key and leaves the open value undimmed', () => {
    open()
    layerSlot(target, 0, 0).click()
    flushSync()

    const editing = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(editing).toBeInstanceOf(HTMLElement)
    pickChoice(editing as HTMLElement, 'Q').click()
    flushSync()
    ;(editing?.querySelector('[aria-label="Apply"]') as HTMLButtonElement).click()
    flushSync()

    layerSlot(target, 1, 0).click()
    flushSync()

    const dialog = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    const assigned = pickChoice(dialog as HTMLElement, 'Q')
    const current = pickChoice(dialog as HTMLElement, 'F4')
    expect(assigned.classList.contains('used')).toBe(true)
    expect(assigned.title).toMatch(/on layer L0/)
    expect(current.classList.contains('active')).toBe(true)
    expect(current.classList.contains('used')).toBe(false)
    expect(pickChoice(dialog as HTMLElement, 'A').classList.contains('used')).toBe(false)

    closeDialog()
    layerSlot(target, 0, 0).click()
    flushSync()

    const reopened = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(reopened).toBeInstanceOf(HTMLElement)
    const selected = pickChoice(reopened as HTMLElement, 'Q')
    expect(selected.classList.contains('active')).toBe(true)
    expect(selected.classList.contains('used')).toBe(false)
    expect(selected.title).toMatch(/on layer L0/)
  })

  it('marks the RET chip when the layer uses the ENTER alias', () => {
    open({
      layer_names: ['Base'],
      layers: [
        [
          { value: '&kp', params: [{ value: 'ENTER', params: [] }] },
          { value: '&kp', params: [{ value: 'A', params: [] }] }
        ]
      ]
    })

    layerSlot(target, 1, 0).click()
    flushSync()

    const dialog = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    const ret = [...(dialog as HTMLElement).querySelectorAll('.key-editor-choice')].find(
      el => el instanceof HTMLButtonElement && /^RET\b/.test(el.title)
    )
    expect(ret).toBeInstanceOf(HTMLButtonElement)
    if (!(ret instanceof HTMLButtonElement)) throw new Error('missing RET chip')
    expect(ret.classList.contains('used')).toBe(true)
    expect(ret.classList.contains('active')).toBe(false)
    expect(ret.title).toMatch(/on layer L0/)
  })

  it('marks a mouse command already placed when &mkp is open', () => {
    open({
      layer_names: ['Base'],
      layers: [
        [
          { value: '&mkp', params: [{ value: 'LCLK', params: [] }] },
          { value: '&kp', params: [{ value: 'A', params: [] }] }
        ]
      ]
    })

    layerSlot(target, 1, 0).click()
    flushSync()
    const dialog = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    clickChip(dialog as HTMLElement, '&mkp')

    const left = pickChoice(dialog as HTMLElement, 'LCLK')
    expect(left.classList.contains('used')).toBe(true)
    expect(left.classList.contains('active')).toBe(false)
    expect(pickChoice(dialog as HTMLElement, 'RCLK').classList.contains('used')).toBe(false)
  })

  it('shows the former next layer after the active first layer is deleted', () => {
    open()

    unfoldLayerDetails(target)
    clickButton(target, '.legend-table button[aria-label="Delete layer Base (0)"]')
    clickButton(target, '.confirm-delete')

    expect(target.querySelector('[role=alertdialog]')).toBeNull()
    expect(layerItem(target, 0).textContent).toContain('Raise')
    expect(target.querySelector('.legend-panel tr[data-layer="1"]')).toBeNull()

    layerSlot(target, 0, 0).click()
    flushSync()

    const dialog = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    const current = pickChoice(dialog as HTMLElement, 'F4')
    const moved = pickChoice(dialog as HTMLElement, 'F12')
    expect(current.classList.contains('active')).toBe(true)
    expect(current.classList.contains('used')).toBe(false)
    expect(current.title).toMatch(/on layer L0/)
    expect(current.title).not.toMatch(/L1/)
    expect(moved.classList.contains('used')).toBe(true)
    expect(moved.title).toMatch(/on layer L0/)
    expect(moved.title).not.toMatch(/L1/)
  })
})

describe('Keyboard draft undo', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(async () => {
    editor.resetForTests()
    editor.initCatalogs()
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'undo-board' })
    if (identity) await deleteStoredDraft(identity)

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
  })

  it('restores the key legend and a clean status after Undo', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [
        { x: 0, y: 0, row: 0, col: 0 },
        { x: 1, y: 0, row: 0, col: 1 }
      ],
      keymap: {
        keyboard: 'undo-board',
        layer_names: ['Base'],
        layers: [
          [
            { value: '&kp', params: [{ value: 'A', params: [] }] },
            { value: '&kp', params: [{ value: 'B', params: [] }] }
          ]
        ]
      }
    })

    view = mount(EditorHarness, { target })
    flushSync()

    expect(target.querySelector('.editor-status')?.textContent).toBe('Up to date with disk')
    expect(keySlotTitles(target)).toEqual(['&kp A', '&kp B'])

    layerSlot(target, 0, 0).click()
    flushSync()
    const dialog = document.querySelector('[role="dialog"][aria-label="Edit key"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    pickChoice(dialog as HTMLElement, 'Q').click()
    flushSync()
    ;(dialog?.querySelector('[aria-label="Apply"]') as HTMLButtonElement).click()
    flushSync()

    expect(keySlotTitles(target)).toEqual(['&kp Q', '&kp B'])
    expect(target.querySelector('.editor-status')?.textContent).toMatch(/^Draft/)
    const undo = target.querySelector('.undo')
    expect(undo).toBeInstanceOf(HTMLButtonElement)
    expect((undo as HTMLButtonElement).disabled).toBe(false)
    ;(undo as HTMLButtonElement).click()
    flushSync()

    expect(keySlotTitles(target)).toEqual(['&kp A', '&kp B'])
    expect(target.querySelector('.editor-status')?.textContent).toBe('Up to date with disk')
    expect((undo as HTMLButtonElement).disabled).toBe(true)
  })
})
