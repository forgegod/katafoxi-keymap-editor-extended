import {
  addHostLanguage,
  encodeKlc,
  hostLayout,
  hostLayoutToKeylayout,
  parseKeyBinding,
  type HostLegendView,
  type KeyBindingNode,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editor } from '../editor.svelte.js'
import { clearHostLayoutStore, loadUserHostLayouts } from '../host-layout-store'
import HostLegendPicker from './HostLegendPicker.svelte'

const happyComment = document.createComment('')
const CommentCtor = Object.getPrototypeOf(happyComment).constructor
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: CommentCtor
  })
}

function openLayoutId(view: HostLegendView): string | null {
  if (view.open == null) return null
  return view.columns.find(column => column.language === view.open)?.layoutId ?? null
}

function kp(code: string): KeyBindingNode {
  return { value: '&kp', params: [{ value: code, params: [] }] }
}

function keymapOf(names: string[], layer0: KeyBindingNode[] = [kp('E')]): ParsedKeymap {
  return {
    layer_names: names,
    layers: names.map((_, layer) =>
      layer0.map((node, key) =>
        layer === 0 ? node : kp(key === 0 ? `F${layer}` : 'X')
      )
    )
  }
}

describe('HostLegendPicker', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(async () => {
    editor.resetForTests()
    await clearHostLayoutStore()
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target?.remove()
    editor.resetForTests()
  })

  async function open(keymap: ParsedKeymap, { unfolded = true, forceOpen = false } = {}) {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap
    })
    view = mount(HostLegendPicker, { target, props: { forceOpen } })
    flushSync()
    if (unfolded && !forceOpen) detailsButton().click()
    flushSync()
  }

  function panelRows(): HTMLTableRowElement[] {
    return [...target.querySelectorAll('.legend-panel tbody tr')].filter(
      (el): el is HTMLTableRowElement => el instanceof HTMLTableRowElement
    )
  }

  function detailsButton() {
    return target.querySelector<HTMLButtonElement>('[aria-controls="layer-details-area"]')!
  }

  function strip() {
    return target.querySelector<HTMLElement>('[role="region"][aria-label="Layer"]')!
  }

  it('groups fixed firmware and OS columns and updates the visible layout cue', async () => {
    await open(keymapOf(['Base', 'Raise']))
    const table = () => target.querySelector<HTMLTableElement>('.legend-scroll table')!
    const headers = () => [...table().querySelectorAll('thead tr:first-child th')]
    expect(headers().map(header => header.getAttribute('scope'))).toEqual(['colgroup', 'colgroup', 'colgroup'])
    expect(headers()[1].getAttribute('colspan')).toBe('4')
    expect(headers()[0].textContent).toMatch(/Firmware \(\.keymap\)\s+HID keycodes/)
    expect(headers()[1].textContent).toMatch(/OS keyboard layout · Sample key: E\s+Preview & edit · .keymap and OS settings unchanged/)
    const cue = () => target.querySelector('.layer-details > .layout-cue')?.textContent
    expect(cue()).toContain('Select the same language in your OS keyboard settings.')

    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    expect(headers()[1].getAttribute('colspan')).toBe('7')
    expect(table().querySelectorAll('thead tr:last-child th')).toHaveLength(9)

    const firmwareBefore = editor.draftKeymap
    await editor.setHostKeyLevel('de', 'E', 0, '€')
    flushSync()
    expect(cue()).toContain('Custom OS layout is saved in this browser only (.keymap unchanged).')
    expect(cue()).toContain('Host → Export (Linux / Windows / macOS)')
    expect(editor.draftKeymap).toBe(firmwareBefore)
  })

  it.each([
    { hostSnapshotError: undefined, kind: 'shareable on GitHub', cue: 'can be shared in a GitHub commit' },
    { hostSnapshotError: 'invalid' as const, kind: 'browser-local', cue: 'is saved in this browser only' }
  ])('uses the same $kind classification for the profile and cue', async ({ hostSnapshotError, kind, cue }) => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/profile-cue', branch: 'main', keymapPath: 'config/a.keymap', headSha: 's' },
      layout: [{ x: 0, y: 0 }],
      keymap: keymapOf(['Base']),
      hostSnapshotError
    })
    editor.beginCopyHostProfile('en', 'system-us')
    expect(await editor.confirmHostProfileName('English (Custom)')).toBeNull()
    view = mount(HostLegendPicker, { target, props: { forceOpen: true } })
    flushSync()

    const trigger = target.querySelector<HTMLButtonElement>('.profile-trigger')!
    expect(trigger.getAttribute('aria-label')).toBe(`Profile English: English (Custom) · Custom · ${kind}`)
    expect(target.querySelector('.layer-details > .layout-cue')?.textContent).toContain(cue)
  })

  it('places both add controls directly under the table and keeps an empty live region mounted', async () => {
    await open(keymapOf(['Base', 'Lower', 'Raise']))
    const footer = strip().querySelector('.legend-table + .layer-action-footer')!
    expect(footer.querySelector('.add-layer + .add-when.ui-btn')?.getAttribute('data-variant')).toBe('accentOutline')
    const status = strip().querySelector('[role="status"][aria-live="polite"]')
    expect(status?.textContent).toBe('')
    strip().querySelector<HTMLButtonElement>('[data-layer-action="duplicate"]')!.click()
    flushSync()
    expect(strip().querySelector('[role="status"]')).toBe(status)
    expect(status?.textContent).toBeTruthy()
  })

  it('guards layer operations while a layer name is staged', async () => {
    await open(keymapOf(['Base', 'Raise']))
    const name = target.querySelector<HTMLButtonElement>('[data-layer-action="rename"]')!
    name.click()
    flushSync()
    expect(editor.layerOperationBlocker?.()).toMatch(/layer name/)
    target.querySelector('.action-form input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker?.()).toBeNull()
  })

  it('guards pending deletion and conditional drafts independently', async () => {
    await open(keymapOf(['Base', 'Lower', 'Raise']))
    const region = strip()
    target.querySelector('[aria-label="Delete layer Lower (1)"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker()).toMatch(/layer deletion/)
    region.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker()).toBeNull()
    ;(target.querySelector('.add-when') as HTMLButtonElement).click()
    flushSync()
    expect(editor.layerOperationBlocker()).toMatch(/conditional rule/)
    ;(target.querySelector('.when-cancel') as HTMLButtonElement).click()
    flushSync()
    expect(editor.layerOperationBlocker()).toBeNull()
  })

  it.each(['Cancel', 'Escape'])('returns keyboard focus to Add conditional layer on %s', async method => {
    await open(keymapOf(['Base', 'Lower', 'Raise']))
    const trigger = () => target.querySelector<HTMLButtonElement>('.add-when')!
    trigger().focus()
    trigger().click()
    flushSync()
    const group = target.querySelector('[role="group"][aria-label="Conditional layers"]')!
    const firstHold = group.querySelector<HTMLButtonElement>('[aria-label="Hold Base"]')!
    await vi.waitFor(() => expect(document.activeElement).toBe(firstHold))
    if (method === 'Escape') {
      firstHold.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    } else {
      group.querySelector<HTMLButtonElement>('.when-cancel')!.click()
    }
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger()))
    expect(editor.layerOperationBlocker()).toBeNull()
  })

  it.each([false, true])('restores focus after removing conditional rules (drafting: %s)', async drafting => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [
        { id: 'first', ifLayers: [0, 1], thenLayer: 2 },
        { id: 'second', ifLayers: [0, 2], thenLayer: 3 },
        { id: 'third', ifLayers: [1, 2], thenLayer: 3 }
      ]
    })
    const add = target.querySelector<HTMLButtonElement>('.add-when')!
    if (drafting) {
      add.click()
      flushSync()
      await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.when-chip')))
    }
    const [first, second, third] = target.querySelectorAll<HTMLButtonElement>('.when-remove')
    second.focus()
    second.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(third))
    third.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(first))
    first.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(drafting ? target.querySelector('.when-chip') : add))
  })

  it('keeps all firmware layers manageable while languages are stacked', async () => {
    await open(keymapOf(['default', 'raise', 'adjust']))
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
    editor.multilangView = true
    flushSync()
    expect(panelRows().map(row => row.querySelector('.layer-name')?.textContent)).toEqual(['default', 'raise', 'adjust'])
    expect(panelRows()[1].querySelector('th')?.getAttribute('aria-label')).toContain('L1 raise, hidden on keycaps in Stack mode')
    for (const row of panelRows()) expect(row.querySelectorAll('.row-actions button')).toHaveLength(5)
    panelRows()[2].querySelector<HTMLButtonElement>('[data-layer-action="rename"]')!.click()
    flushSync()
    expect(strip().querySelector('.rename-row input')).toHaveProperty('value', 'adjust')
    const russian = target.querySelector('.legend-panel [aria-label="Russian stays on the key while languages are stacked"]')
    expect(russian).toHaveProperty('disabled', true)
    const text = (panelRows()[0]?.textContent ?? '').replace(/\s+/g, '')
    expect(text).toContain('eE')
    expect(text).toContain('уУ')
  })

  it('shows every layer as a toggle before the table is unfolded', async () => {
    const names = Array.from({ length: 9 }, (_, i) => `L${i}`)
    await open(keymapOf(names), { unfolded: false })
    expect(panelRows()).toHaveLength(0)
    expect(strip().querySelector('.remember')).toBeNull()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('false')
    expect([...strip().querySelectorAll('.switch-name')].map(el => el.textContent)).toEqual(names)
    const switches = [...strip().querySelectorAll<HTMLButtonElement>('.layer-switch')]
    expect(detailsButton().textContent?.trim()).toBe('Table & rules')
    expect(detailsButton().getAttribute('aria-label')).toBe('Expand table & rules')
    expect(detailsButton().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(detailsButton().parentElement?.lastElementChild).toBe(detailsButton())
    expect(switches.map(button => button.querySelector('.layer-index')?.textContent)).toEqual(names)
    expect(strip().querySelector('.switch-state')).toBeNull()
    expect(switches.every(button => button.hasAttribute('aria-pressed'))).toBe(true)
    switches[8]!.focus()
    switches[8]!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toMatchObject({ layer: 8 })
    expect(panelRows()).toHaveLength(0)
    switches[8]!.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toBeNull()

    detailsButton().click()
    flushSync()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('true')
    expect(panelRows().map(row => row.querySelector('.layer-name')?.textContent?.trim())).toEqual(names)
    expect(strip().querySelector('.remember')).toBeInstanceOf(HTMLButtonElement)
    expect(detailsButton().getAttribute('aria-label')).toBe('Collapse table & rules')
    expect(panelRows().map(row => row.querySelector('th strong')?.textContent)).toEqual(names)
    expect(strip().querySelector('.action-list, .layer-actions')).toBeNull()
    strip().dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
    strip().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(panelRows()).toHaveLength(names.length)

    detailsButton().click()
    flushSync()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('false')
    expect(panelRows()).toHaveLength(0)
  })

  it('shows the in-flow table when forced open by the coach tour', async () => {
    await open(keymapOf(['Base', 'Raise']), { forceOpen: true })
    expect(detailsButton().getAttribute('aria-expanded')).toBe('true')
    expect(strip().querySelector('[data-tour="legend-main"] table')).toBeInstanceOf(HTMLTableElement)
    expect(strip().querySelector('[data-tour="layer-eye"]')).toBeInstanceOf(HTMLButtonElement)
  })

  it('anchors the legend sample on the layer0 &kp E key', async () => {
    await open(
      keymapOf(['base', 'num'], [kp('A'), kp('E')])
    )
    editor.layerView = { ...editor.layerView, shown: [0, 1] }
    flushSync()
    // Sample key is E (not A); row cells show composed host glyphs for that key.
    const basePair = panelRows()[0]?.querySelector('td')?.textContent?.trim()
    expect(basePair).toBe('eE')
    expect(strip().querySelector('thead')?.textContent).toContain('Sample key: E')
  })

  it('names the first letter fallback and distinguishes firmware and Unicode samples from missing levels', async () => {
    const keymap = keymapOf(['Base', 'Nav', 'Unicode', 'Hold'], [kp('F1'), kp('A')])
    keymap.layers[1][1] = { value: '&mo', params: [{ value: 2, params: [] }] }
    keymap.layers[2][1] = { value: '&uc', params: [{ value: '0x41', params: [] }] }
    keymap.layers[3][1] = { value: '&lt', params: [{ value: 1, params: [] }, { value: 'E', params: [] }] }
    await open(keymap)
    expect(strip().querySelector('thead')?.textContent).toContain('Sample key: A')
    const rows = panelRows()
    expect(rows[0].querySelector('.alt')?.textContent?.trim()).toBe('')
    for (const row of rows.slice(1, 3)) {
      expect(row.querySelector('td [aria-label="Not OS-mapped"]')?.textContent).toBe('—')
    }
    expect(rows[3].querySelector('td')?.textContent?.trim()).toBe('eE')
  })

  it.each([
    ['&kp HASH', 'No sample glyph for this key'],
    ['&kp LS(E)', 'No sample glyph for this key'],
    ['&kp SPACE', 'No sample glyph for this key'],
    ['&kp LSHIFT', 'No sample glyph for this key'],
    ['&kp F1', 'No sample glyph for this key'],
    ['&mt LCTRL F1', 'No sample glyph for this key'],
    ['&gresc', 'No sample glyph for this key'],
    ['&key_repeat', 'No sample glyph for this key'],
    ['&trans', 'Transparent, inherits lower layer'],
    ['&bt BT_CLR', 'Not OS-mapped'],
    ['&none', 'Not OS-mapped']
  ])('explains why %s has no sample glyph', async (binding, reason) => {
    const keymap = keymapOf(['Base', 'Other'])
    keymap.layers[1][0] = parseKeyBinding(binding)
    await open(keymap)
    const marker = panelRows()[1].querySelector('td [role="img"]')
    expect(marker?.textContent).toBe('—')
    expect(marker?.getAttribute('aria-label')).toBe(reason)
    expect(marker?.getAttribute('title')).toBe(reason)
  })

  it('explains missing samples for zero-argument macros and mod-morphs', async () => {
    const keymap = keymapOf(['Base', 'Macro', 'Morph'])
    keymap.layers[1][0] = parseKeyBinding('&greeting')
    keymap.layers[2][0] = parseKeyBinding('&punct')
    keymap.macros = [{
      code: '&greeting', label: 'greeting', nodeName: 'greeting', container: 'macros', arity: 0,
      steps: [{ kind: 'behavior', binding: '&kp A' }], editable: true, diagnostics: []
    }]
    keymap.behaviorDefinitions = [{
      code: '&punct', label: 'punct', nodeName: 'punct', compatible: 'zmk,behavior-mod-morph',
      arity: 0, cellProperty: '#binding-cells', bindings: ['&kp DOT', '&kp COMMA'],
      properties: { mods: 2 }, editable: true, diagnostics: []
    }]
    await open(keymap)
    for (const row of panelRows().slice(1)) {
      expect(row.querySelector('td [role="img"]')?.getAttribute('aria-label')).toBe('No sample glyph for this key')
    }
  })

  it('preserves nested keycode arguments in the sample header', async () => {
    await open(keymapOf(['Base'], [parseKeyBinding('&kp LS(E)')]))
    expect(strip().querySelector('thead')?.textContent).toContain('Sample key: &kp LS(E)')
  })

  it('toggles layer0 to a raw ZMK row instead of hiding it', async () => {
    await open(keymapOf(['default', 'raise']), { unfolded: false })
    const shownBefore = editor.layerView.shown
    const eye = target.querySelector('.legend-panel [aria-label="Show host legend L0 default"]')
    if (!(eye instanceof HTMLButtonElement)) throw new Error('missing layer0 eye')
    expect(eye.getAttribute('aria-pressed')).toBe('true')
    eye.click()
    flushSync()
    expect(eye.querySelectorAll('svg path')).toHaveLength(2)
    expect(editor.layerView.layer0Raw).toBe(true)
    expect(editor.layerView.shown).toEqual(shownBefore)
    expect(eye.getAttribute('aria-pressed')).toBe('false')
    eye.click()
    flushSync()
    expect(eye.querySelectorAll('svg path')).toHaveLength(1)
    expect(editor.layerView.layer0Raw).toBe(false)
    expect(eye.getAttribute('aria-pressed')).toBe('true')
  })

  it('toggles visibility through toggleShownLayer while folded', async () => {
    await open(keymapOf(['default', 'raise']), { unfolded: false })
    const eye = target.querySelector('.legend-panel [aria-label="Show L1 raise"]')
    if (!(eye instanceof HTMLButtonElement)) throw new Error('missing raise eye')
    eye.click()
    flushSync()
    expect(editor.layerView.shown).toEqual([0, 2, 3])
  })

  it('adds a transparent Layer #2 from the table footer', async () => {
    await open(keymapOf(['default', 'raise']), { unfolded: false })
    expect(target.querySelector('.legend-panel .add-layer')).toBeNull()
    detailsButton().click()
    flushSync()

    const add = target.querySelector('.legend-panel .add-layer')
    if (!(add instanceof HTMLButtonElement)) throw new Error('missing Add Layer')
    add.click()
    flushSync()
    expect(editor.draftKeymap?.layer_names).toEqual(['default', 'raise', 'Layer #2'])
    expect(editor.draftKeymap?.layers).toHaveLength(3)
    expect(editor.draftKeymap?.layers[2]).toEqual([{ value: '&trans', params: [] }])
  })

  it('shows a conditional layer on the then-layer row and adds one from the table footer', async () => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [
        { id: 'when_lower_raise', ifLayers: [1, 2], thenLayer: 3 }
      ]
    })

    const adjust = target.querySelector('.legend-panel tr[data-layer="3"]')
    expect(adjust?.textContent).not.toContain('when Lower')
    expect(adjust?.classList.contains('when-then')).toBe(true)
    expect(adjust?.querySelector('.layer-name')?.getAttribute('title')).toBe(
      'When Lower and Raise are held, show Adjust'
    )
    adjust?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layers', layers: [1, 2], source: 3 })
    expect(
      target.querySelector('.legend-panel tr[data-layer="1"]')?.classList.contains('when-peer')
    ).toBe(true)
    expect(adjust?.classList.contains('when-peer')).toBe(false)

    const lower = target.querySelector('.legend-panel tr[data-layer="1"]')
    lower?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1 })
    expect(adjust?.classList.contains('when-peer')).toBe(true)

    const addWhen = target.querySelector('.legend-panel .add-when')
    if (!(addWhen instanceof HTMLButtonElement)) throw new Error('missing Add conditional layer')
    addWhen.click()
    flushSync()
    const draft = target.querySelector('.legend-panel .when-draft')
    if (!(draft instanceof HTMLElement)) throw new Error('missing conditional-layer draft')
    expect(target.querySelector('.legend-panel .when-hint')?.textContent).toMatch(/Hold two or more/)
    const holdBase = draft.querySelector('[aria-label="Hold Base"]')
    const holdLower = draft.querySelector('[aria-label="Hold Lower"]')
    const showRaise = draft.querySelector('[aria-label="Show Raise"]')
    if (
      !(holdBase instanceof HTMLButtonElement) ||
      !(holdLower instanceof HTMLButtonElement) ||
      !(showRaise instanceof HTMLButtonElement)
    ) {
      throw new Error('missing conditional-layer chips')
    }
    await vi.waitFor(() => expect(document.activeElement).toBe(holdBase))
    holdBase.click()
    holdLower.click()
    showRaise.click()
    flushSync()
    const commit = [...target.querySelectorAll('.legend-panel .when-commit')].find(
      el => el instanceof HTMLButtonElement
    )
    if (!(commit instanceof HTMLButtonElement)) throw new Error('missing Add')
    commit.click()
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.add-when')))
    expect(editor.draftKeymap?.conditionalLayers?.map(rule => rule.id)).toEqual([
      'when_lower_raise',
      'when_base_lower'
    ])
    expect(editor.draftKeymap?.conditionalLayers?.[1]).toMatchObject({
      ifLayers: [0, 1],
      thenLayer: 2
    })

    editor.undo()
    flushSync()
    expect(editor.draftKeymap?.conditionalLayers?.map(rule => rule.id)).toEqual([
      'when_lower_raise'
    ])
  })

  it('drops a conditional layer when deleting its shown layer', async () => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [
        { id: 'when_lower_raise', ifLayers: [1, 2], thenLayer: 3 }
      ]
    })
    const remove = target.querySelector('.legend-panel [aria-label="Delete layer Adjust (3)"]')
    if (!(remove instanceof HTMLButtonElement)) throw new Error('missing delete')
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    flushSync()
    const confirm = target.querySelector('.legend-panel .confirm-delete')
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('missing confirm')
    confirm.click()
    flushSync()
    expect(editor.draftKeymap?.layer_names).toEqual(['Base', 'Lower', 'Raise'])
    expect(editor.draftKeymap?.conditionalLayers).toEqual([])
  })

  it('focuses Delete in the alertdialog and cancels on Escape', async () => {
    await open(keymapOf(['Base', 'Lower']))
    const region = strip()
    const remove = target.querySelector('.legend-panel [aria-label="Delete layer Lower (1)"]')
    if (!(remove instanceof HTMLButtonElement)) throw new Error('missing delete')
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    flushSync()

    const dialog = target.querySelector('.legend-panel [role="alertdialog"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    const confirm = target.querySelector('.legend-panel .confirm-delete')
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('missing confirm')
    expect(document.activeElement).toBe(confirm)

    region.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(target.querySelector('.legend-panel [role="alertdialog"]')).toBeNull()
    expect(editor.draftKeymap?.layer_names).toEqual(['Base', 'Lower'])
  })

  it('closes the import pane with Escape before the profile menu', async () => {
    await open(keymapOf(['default']))
    const english = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile English')
    )
    if (!(english instanceof HTMLButtonElement)) throw new Error('missing English profile')
    english.click()
    flushSync()
    expect(target.querySelector('.profile-list')).not.toBeNull()

    const importItem = [...target.querySelectorAll('.profile-action')].find(
      el => el.textContent?.includes('Import xkb')
    )
    if (!(importItem instanceof HTMLButtonElement)) throw new Error('missing import item')
    importItem.click()
    flushSync()

    const pane = target.querySelector('.profile-import[aria-label="Import xkb"]')
    expect(pane?.getAttribute('aria-modal')).toBe('true')
    expect(pane?.contains(document.activeElement)).toBe(true)

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(target.querySelector('.profile-import')).toBeNull()
    expect(target.querySelector('.profile-list')).not.toBeNull()

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(target.querySelector('.profile-list')).toBeNull()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('true')
  })

  it('puts a profile menu after each language flag', async () => {
    await open(keymapOf(['default']))
    const triggers = [...target.querySelectorAll('.legend-panel .profile-trigger')]
    expect(triggers.map(el => el.getAttribute('aria-label'))).toEqual([
      'Profile English: System · OS built-in'
    ])
    expect(target.querySelector('.legend-panel .prompt-label')?.textContent).toBe(
      'Computer language'
    )
    const english = triggers[0]
    if (!(english instanceof HTMLButtonElement)) throw new Error('missing English profile')
    expect(english.textContent?.trim()).toBe('OS built-in')
    english.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items).toEqual(['System', 'macOS US'])
    const system = [...target.querySelectorAll('.profile-list .profile-item')].find(
      el => el.textContent?.trim() === 'System'
    )
    if (!(system instanceof HTMLButtonElement)) throw new Error('missing system option')
    system.click()
    flushSync()
    expect(editor.hostLegend.columns[0].layoutId).toBe('system-us')
    expect(editor.activeProfileId('en')).toBe('system-us')
  })

  it('lists Russian system variants and copies from a row', async () => {
    await open(keymapOf(['default']))
    chooseLanguage('ru')
    const russian = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile Russian')
    )
    if (!(russian instanceof HTMLButtonElement)) throw new Error('missing Russian profile')
    russian.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items[0]).toBe('System')
    expect(items).toContain('phonetic')
    expect(items.at(-1)).toBe('phonetic_mac')
    const phonetic = [...target.querySelectorAll('.profile-list .profile-item')].find(
      el => el.textContent?.trim() === 'phonetic'
    )
    if (!(phonetic instanceof HTMLButtonElement)) throw new Error('missing phonetic')
    phonetic.click()
    flushSync()
    expect(openLayoutId(editor.hostLegend)).toBe('system-ru-phonetic')
    expect(editor.activeProfileId('ru')).toBe('system-ru-phonetic')
  })

  function languageLabel(value: string): string {
    if (value === '__remove__') return 'Remove language'
    if (value === 'ru') return 'Russian'
    if (value === 'uk') return 'Ukrainian'
    if (value === 'de') return 'German'
    return value
  }

  function openAddLanguageMenu() {
    const add = target.querySelector('.legend-panel .add-language')
    if (!(add instanceof HTMLButtonElement)) throw new Error('missing add language')
    if (add.getAttribute('aria-expanded') !== 'true') {
      add.click()
      flushSync()
    }
  }

  function chooseLanguage(value: string) {
    const label = languageLabel(value)
    let menuItem = [...target.querySelectorAll('.legend-panel .lang-item')].find(el => {
      if (!(el instanceof HTMLButtonElement) || el.disabled) return false
      return el.textContent?.replace(/\s+/g, ' ').trim() === label
    })
    if (!(menuItem instanceof HTMLButtonElement)) {
      openAddLanguageMenu()
      menuItem = [...target.querySelectorAll('.legend-panel .lang-item')].find(el => {
        if (!(el instanceof HTMLButtonElement) || el.disabled) return false
        return el.textContent?.replace(/\s+/g, ' ').trim() === label
      })
    }
    if (!(menuItem instanceof HTMLButtonElement)) throw new Error(`missing language ${label}`)
    // Real clicks send pointerdown first; the menu's outside-close listener must not
    // eat the following click (especially Remove language).
    menuItem.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    )
    menuItem.click()
    flushSync()
  }

  function languageMenuLabels(): string[] {
    return [...target.querySelectorAll('.legend-panel .lang-item')]
      .map(el => el.textContent?.replace(/\s+/g, ' ').trim())
      .filter((text): text is string => Boolean(text))
  }

  it('adds Ukrainian after the language is chosen', async () => {
    await open(keymapOf(['default']))
    openAddLanguageMenu()
    expect(languageMenuLabels()).toEqual([
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'German',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish',
      'Ukrainian'
    ])
    chooseLanguage('uk')
    expect(openLayoutId(editor.hostLegend)).toBe('system-ua')
    const flags = [...target.querySelectorAll('.legend-panel .lang-flag img')].map(el =>
      el.getAttribute('src')
    )
    expect(flags).toEqual(['/flags/us.svg', '/flags/ua.svg'])
    const triggers = [...target.querySelectorAll('.legend-panel .profile-trigger')]
      .filter(el => !el.closest('.lang-head.narrow'))
      .map(el => el.getAttribute('aria-label'))
    expect(triggers).toEqual(['Profile English: System · OS built-in', 'Profile Ukrainian: System · OS built-in'])
    const ukrainian = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile Ukrainian')
    )
    if (!(ukrainian instanceof HTMLButtonElement)) throw new Error('missing Ukrainian profile')
    ukrainian.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items[0]).toBe('System')
    expect(items).toEqual([
      'System',
      'macOS',
      'legacy',
      'winkeys',
      'typewriter',
      'phonetic',
      'homophonic'
    ])
    const copies = [...target.querySelectorAll('.profile-list .profile-icon')].filter(
      el => el.getAttribute('title') === 'Copy profile'
    )
    expect(copies).toHaveLength(items.length)
    expect(target.querySelector('.legend-panel .lang-list')).toBeNull()
    const flag = target.querySelector('.legend-panel button.lang-flag')
    if (!(flag instanceof HTMLButtonElement)) throw new Error('missing language flag')
    flag.click()
    flushSync()
    expect(languageMenuLabels()).toEqual([
      'Ukrainian',
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'German',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish',
      'Remove language'
    ])
  })

  it('adds German after Ukrainian and lists its system variants', async () => {
    await open(keymapOf(['default']))
    chooseLanguage('uk')
    const addAgain = target.querySelector('.legend-panel .add-language')
    if (!(addAgain instanceof HTMLButtonElement)) throw new Error('missing second add language')
    addAgain.click()
    flushSync()
    expect(languageMenuLabels()).toEqual([
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'German',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish'
    ])
    chooseLanguage('de')
    expect(openLayoutId(editor.hostLegend)).toBe('system-de')
    const flags = [...target.querySelectorAll('.legend-panel .lang-flag img')].map(el =>
      el.getAttribute('src')
    )
    expect(flags).toEqual(['/flags/us.svg', '/flags/ua.svg', '/flags/de.svg'])
    const german = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile German')
    )
    if (!(german instanceof HTMLButtonElement)) throw new Error('missing German profile')
    german.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items[0]).toBe('System')
    expect(items).toContain('nodeadkeys')
    expect(items).toContain('neo')
    expect(items.slice(-2)).toEqual(['noted', 'macOS German'])
    const copies = [...target.querySelectorAll('.profile-list .profile-icon')].filter(
      el => el.getAttribute('title') === 'Copy profile'
    )
    expect(copies).toHaveLength(items.length)
    const germanFlag = [...target.querySelectorAll('.legend-panel button.lang-flag')].find(
      el => el.getAttribute('aria-label') === 'Language German'
    )
    if (!(germanFlag instanceof HTMLButtonElement)) throw new Error('missing German flag')
    germanFlag.click()
    flushSync()
    expect(languageMenuLabels()).toEqual([
      'German',
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish',
      'Remove language'
    ])
    chooseLanguage('__remove__')
    expect(
      [...target.querySelectorAll('.legend-panel .lang-flag img')].map(el => el.getAttribute('src'))
    ).toEqual(['/flags/us.svg', '/flags/ua.svg'])
    expect(target.querySelector('.legend-panel .add-language')).toBeInstanceOf(HTMLButtonElement)
  })

  it('renames explicitly with Apply and restores focus after either outcome', async () => {
    await open(keymapOf(['default', 'raise']))
    const name = strip().querySelector('.layer-name')
    expect(name?.tagName).toBe('SPAN')
    const rename = strip().querySelector<HTMLButtonElement>('[data-layer-action="rename"]')!
    const enterName = () => {
      rename.click()
      flushSync()
      const input = strip().querySelector<HTMLInputElement>('.action-form input')!
      expect(input.closest('td')?.colSpan).toBe(6)
      expect(input.closest('tr')?.previousElementSibling).toBe(rename.closest('tr'))
      expect(input.labels?.[0]?.textContent?.trim()).toBe('Layer name')
      expect(document.activeElement).toBe(input)
      input.value = 'Lower'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
      return input
    }

    enterName().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(rename))
    expect(editor.draftKeymap?.layer_names).toEqual(['default', 'raise'])

    enterName()
    const apply = strip().querySelector<HTMLButtonElement>('.action-form [data-variant="accent"]')!
    expect(apply.textContent).toBe('Apply')
    apply.click()
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(rename))
    expect(editor.draftKeymap?.layer_names).toEqual(['Lower', 'raise'])
    expect(name?.textContent).toBe('Lower')
  })

  const importedXkb = `
    xkb_symbols "basic" {
      name[Group1]= "Imported EN";
      key <AD03> {[ Greek_alpha, Greek_ALPHA, at, numbersign ]};
    };
  `

  function englishPair(): string {
    const row = target.querySelector('.legend-panel tbody tr')
    const cells = row ? [...row.querySelectorAll('td')] : []
    return cells[0]?.textContent?.replace(/\s+/g, '') ?? ''
  }

  async function assignImportedFile() {
    const english = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile English')
    )
    if (!(english instanceof HTMLButtonElement)) throw new Error('missing English profile')
    english.click()
    flushSync()
    const importItem = [...target.querySelectorAll('.profile-action')].find(
      el => el.textContent?.includes('Import xkb')
    )
    if (!(importItem instanceof HTMLButtonElement)) throw new Error('missing import item')
    importItem.click()
    flushSync()
    const input = target.querySelector('input[type="file"][aria-label="xkb file"]')
    if (!(input instanceof HTMLInputElement)) throw new Error('missing file input')
    const file = new File([importedXkb], 'imported.xkb', { type: 'text/plain' })
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(async () => {
      expect(editor.activeProfileId('en')).toMatch(/^user:/)
      expect(await loadUserHostLayouts()).toHaveLength(1)
    })
    flushSync()
  }

  it('imports an xkb file into the column and keeps it after reload', async () => {
    await clearHostLayoutStore()
    await open(keymapOf(['default']))
    expect(englishPair()).toBe('eE')

    await assignImportedFile()
    expect(editor.activeProfileId('en')).toMatch(/^user:/)
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb',
      fileName: 'imported.xkb',
      section: 'basic'
    })
    expect(englishPair()).toBe('αΑ')

    if (view) unmount(view)
    view = undefined
    editor.resetForTests()
    await editor.restoreHostProfiles()
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: keymapOf(['default'])
    })
    view = mount(HostLegendPicker, { target })
    flushSync()
    detailsButton().click()
    flushSync()
    expect(editor.activeProfileId('en')).toMatch(/^user:/)
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb',
      fileName: 'imported.xkb',
      section: 'basic'
    })
    expect(englishPair()).toBe('αΑ')
  })

  it('imports a direct keylayout as an Option profile after rejecting stateful XML', async () => {
    await open(keymapOf(['default']))
    target.querySelector<HTMLButtonElement>('.profile-trigger')!.click()
    flushSync()
    const action = [...target.querySelectorAll<HTMLButtonElement>('.profile-action')]
      .find(button => button.textContent?.includes('Import .keylayout'))!
    action.click()
    flushSync()
    const paste = (text: string) => {
      const input = target.querySelector<HTMLTextAreaElement>('[aria-label="keylayout text"]')!
      input.value = text
      input.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
      target.querySelector<HTMLButtonElement>('.profile-import-actions button')!.click()
    }
    paste('<keyboard><terminators/></keyboard>')
    await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent).toContain('terminators'))
    expect(editor.userLayouts).toHaveLength(0)
    paste(hostLayoutToKeylayout(hostLayout('system-macos-us')!, { name: 'Work' }))
    await vi.waitFor(() => expect(target.querySelector('[aria-label="Option"]')?.textContent?.trim()).toBe('⌥'))
    expect(editor.userLayouts[0]?.origin).toEqual({ from: 'keylayout', fileName: 'paste' })
  })

  it('imports a klc file into the column', async () => {
    await clearHostLayoutStore()
    await open(keymapOf(['default']))
    expect(englishPair()).toBe('eE')

    const english = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile English')
    )
    if (!(english instanceof HTMLButtonElement)) throw new Error('missing English profile')
    english.click()
    flushSync()
    const importItem = [...target.querySelectorAll('.profile-action')].find(
      el => el.textContent?.includes('Import klc')
    )
    if (!(importItem instanceof HTMLButtonElement)) throw new Error('missing klc import')
    importItem.click()
    flushSync()
    const input = target.querySelector('input[type="file"][aria-label="klc file"]')
    if (!(input instanceof HTMLInputElement)) throw new Error('missing klc file input')
    const bytes = encodeKlc(
      [
        'KBD\tTest\t"Imported KLC"',
        'LOCALEID\t"00000409"',
        'SHIFTSTATE',
        '',
        '0',
        '1',
        '2',
        '',
        'LAYOUT',
        '',
        '12\tE\t1\t03b2\t0392\t-1'
      ].join('\r\n')
    )
    const file = new File([bytes], 'imported.klc')
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(async () => {
      expect(editor.activeProfileId('en')).toMatch(/^user:/)
      expect(englishPair()).toBe('βΒ')
    })
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'klc',
      fileName: 'imported.klc',
      role: 'single'
    })
    expect(editor.userLayouts[0]?.name).toBe('Imported KLC')
  })

  it('lets the user pick a section when the file has several', async () => {
    await clearHostLayoutStore()
    await open(keymapOf(['default']))
    const english = [...target.querySelectorAll('.legend-panel .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile English')
    )
    if (!(english instanceof HTMLButtonElement)) throw new Error('missing English profile')
    english.click()
    flushSync()
    const importItem = [...target.querySelectorAll('.profile-action')].find(
      el => el.textContent?.includes('Import xkb')
    )
    if (!(importItem instanceof HTMLButtonElement)) throw new Error('missing import item')
    importItem.click()
    flushSync()

    const textarea = target.querySelector('textarea[aria-label="xkb text"]')
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error('missing paste field')
    textarea.value = `
      xkb_symbols "one" {
        name[Group1]= "First";
        key <AD03> {[ a, A, at, numbersign ]};
      };
      xkb_symbols "two" {
        name[Group1]= "Second";
        key <AD03> {[ Greek_alpha, Greek_ALPHA, at, numbersign ]};
      };
    `
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    const select = target.querySelector('select[aria-label="xkb section"]')
    if (!(select instanceof HTMLSelectElement)) throw new Error('missing section select')
    expect([...select.options].map(option => option.textContent)).toEqual(['First', 'Second'])
    select.value = 'two'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    const confirm = [...target.querySelectorAll('.profile-import button')].find(
      el => el.textContent?.trim() === 'Import'
    )
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('missing import confirm')
    confirm.click()
    await vi.waitFor(() => {
      expect(editor.userLayouts[0]?.origin).toEqual({
        from: 'xkb',
        fileName: 'paste',
        section: 'two'
      })
    })
    flushSync()
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb',
      fileName: 'paste',
      section: 'two'
    })
    expect(englishPair()).toBe('αΑ')
  })

  it('distinguishes saved built-in layouts by language on both chip buttons', async () => {
    await open(keymapOf(['Base']))
    await editor.rememberHostAssembly()
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    await editor.selectLanguageProfile('de', 'system-de-noted')
    await editor.rememberHostAssembly()
    flushSync()

    const labels = (selector: string) =>
      [...target.querySelectorAll(`.legend-panel .chip ${selector}`)].map(el => el.getAttribute('aria-label'))
    const single = 'OS built-in (English)'
    const pair = 'OS built-in + noted (English + German)'
    expect(labels('.show')).toEqual([single, pair])
    expect(labels('.forget')).toEqual([`Forget ${single}`, `Forget ${pair}`])
  })

  it('edits an assembly label and OS tag and keeps the remembered columns', async () => {
    await open(keymapOf(['Base']))
    await editor.rememberHostAssembly()
    flushSync()
    const before = editor.draftKeymap
    target.querySelector<HTMLButtonElement>('.chip .edit')!.click()
    flushSync()
    const form = target.querySelector<HTMLFormElement>('.assembly-editor')!
    const label = form.querySelector('input')!
    label.value = 'Work'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    const os = form.querySelector('select')!
    os.value = 'macos'
    os.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => {
      expect(target.querySelector('.assembly-editor')).toBeNull()
      expect(target.querySelector('.chip.on .show')?.getAttribute('aria-label')).toBe('macOS · Work')
    })
    expect(editor.hostLegend.columns[0].layoutId).toBe('system-us')
    expect(editor.draftKeymap).toBe(before)
  })

  it('remembers a column set and switches back to it', async () => {
    const keymap = keymapOf(['Base'])
    await open(keymap)
    const remember = () => {
      const button = target.querySelector('.legend-panel .remember')
      if (!(button instanceof HTMLButtonElement)) throw new Error('missing remember')
      return button
    }
    const chipLabels = () =>
      [...target.querySelectorAll('.legend-panel .chip .show')].map(el =>
        [...el.querySelectorAll('.name')].map(name => name.textContent?.trim()).join(' + ')
      )

    expect(remember().textContent?.trim()).toBe('Save layout pair')
    expect(target.querySelector('.save-hint')?.textContent).toBe('Keep these language and layout choices.')
    remember().click()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in'])
    })
    expect(remember().disabled).toBe(true)
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (1/8):')

    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'ru'))
    flushSync()
    expect(target.querySelector('.legend-panel .chip.on')).toBeNull()
    expect(remember().disabled).toBe(false)

    remember().click()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in', 'OS built-in + OS built-in'])
    })
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (2/8):')
    const second = target.querySelectorAll('.legend-panel .chip .show')[1]
    expect(
      [...(second?.querySelectorAll('img') ?? [])].map(img => img.getAttribute('src'))
    ).toEqual(['/flags/us.svg', '/flags/ru.svg'])
    const pairLabel = 'OS built-in + OS built-in (English + Russian)'
    expect(second?.getAttribute('aria-label')).toBe(pairLabel)
    expect(second?.getAttribute('title')).toBe(pairLabel)

    const first = target.querySelector('.legend-panel .chip .show')
    if (!(first instanceof HTMLButtonElement)) throw new Error('missing assembly')
    expect(first.getAttribute('aria-label')).toBe('OS built-in (English)')
    expect(first.title).toBe('OS built-in (English)')
    first.click()
    await vi.waitFor(() => {
      expect(editor.hostLegend.columns.map(column => column.language)).toEqual(['en'])
    })
    flushSync()
    expect(target.querySelector('.legend-panel .chip.on .show')?.textContent?.trim()).toBe('OS built-in')

    const forget = target.querySelector(
      `.legend-panel [aria-label="Forget ${pairLabel}"]`
    )
    if (!(forget instanceof HTMLButtonElement)) throw new Error('missing forget')
    expect(forget.title).toBe(`Forget ${pairLabel}`)
    forget.click()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in'])
    })
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (1/8):')

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap
    })
    flushSync()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in'])
    })

    for (const language of ['ru', 'de', 'fr', 'es', 'it', 'pt', 'pl'] as const) {
      await editor.commitHostMap(addHostLanguage(editor.hostLegend, language))
      flushSync()
      remember().click()
      flushSync()
    }
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'uk'))
    flushSync()
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (8/8):')
    expect(target.querySelector('.save-hint')?.textContent).toBe('Forget a saved pair to make room.')
    expect(remember().disabled).toBe(true)
    expect(chipLabels()).toHaveLength(8)
  })
})
