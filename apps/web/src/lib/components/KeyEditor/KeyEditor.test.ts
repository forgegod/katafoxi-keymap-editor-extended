import {
  addHostLanguage,
  hostLevels,
  behaviorFirmwareNote,
  encodeKeyBinding,
  getBehaviorCatalog,
  isInstantBehavior,
  mergeHoldTapCatalog,
  normalizeZmkKeycodes,
  parseDtsKeymap,
  parseKeyBinding,
  type CatalogChoice,
  type ZmkHoldTap
} from '@keymap-editor/keymap-core'
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchBox } from '../../context'
import { editor as board } from '../../editor.svelte.js'
import type { EditorSlot } from '../../key-editor'
import { withKeyEditSession } from '../../with-key-edit-session.svelte'
import EditorKeyboardHarness from '../Keyboard/EditorKeyboardHarness.svelte'
import KeyboardHarness from '../Keyboard/KeyboardHarness.svelte'
import Harness, { type EditorScene } from './KeyEditorHarness.svelte'

// happy-dom comment nodes are not `instanceof Comment`. Svelte skips empty
// comment anchors with that check; without it, mount can throw.
const happyComment = document.createComment('')
const CommentCtor = Object.getPrototypeOf(happyComment).constructor
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: CommentCtor
  })
}

const behaviours = getBehaviorCatalog().list as EditorScene['behaviours']

const codeChoices: CatalogChoice[] = [
  { code: 'F1', context: 'Keyboard', description: 'F1' },
  { code: 'K', context: 'Keyboard', description: 'K' },
  { code: 'A', context: 'Keyboard', description: 'A' },
  { code: 'KP_N0', context: 'Keypad', description: 'keypad 0' }
]

const modChoices: CatalogChoice[] = [
  { code: 'LCTRL', description: 'Left control', isModifier: true },
  { code: 'RCTRL', description: 'Right control', isModifier: true }
]

const search: SearchBox = {
  current: {
    sources: {},
    getSearchTargets: (param: unknown) => {
      if (param === 'code') return codeChoices
      if (param === 'mod') return modChoices
      if (param === 'layer') {
        return [
          { code: 0, symbol: 'L0', description: 'Layer 0' },
          { code: 1, symbol: 'L1', description: 'Layer 1' },
          { code: 2, symbol: 'L2', description: 'Layer 2' },
          { code: 3, symbol: 'L3', description: 'Layer 3' }
        ]
      }
      return []
    }
  }
}

const filterChoices: CatalogChoice[] = [
  ...'ABCDEFGHIJKLMNOPQRST'.split('').map(code => ({
    code,
    context: 'Keyboard',
    description: code
  })),
  { code: 'KP_N0', context: 'Keypad', description: 'keypad 0' },
  { code: 'KP_N1', context: 'Keypad', description: 'keypad 1' },
  { code: 'KP_N2', context: 'Keypad', description: 'keypad 2' },
  { code: 'C_MUTE', context: 'Consumer', description: 'Mute' }
]

const filterSearch: SearchBox = {
  current: {
    sources: {},
    getSearchTargets: (param: unknown) => {
      if (param === 'code') return filterChoices
      if (param === 'mod') return modChoices
      return []
    }
  }
}

function slot(
  codeIndex: number,
  param: string,
  value: string | undefined,
  label: string
): EditorSlot {
  return { codeIndex, param, value, label }
}

function choiceTexts(root: ParentNode): string[] {
  return [...root.querySelectorAll('.key-editor-choice')].map(el =>
    (el.textContent ?? '').trim()
  )
}

function clickChip(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll('.key-editor-chip')].find(
    el => (el.textContent ?? '').trim() === label
  )
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing behaviour chip ${label}`)
  }
  button.click()
}

describe('KeyEditor value catalog', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  afterEach(() => {
    if (view) unmount(view)
    target?.remove()
  })

  function open(scene: EditorScene, searchBox: SearchBox = search) {
    target = document.createElement('div')
    document.body.appendChild(target)
    view = mount(Harness, { target, props: { search: searchBox, scene } })
    flushSync()
    return view as ReturnType<typeof mount> & { show: (next: EditorScene) => void }
  }

  it('uses the Unicode picker and blocks Apply while its input is invalid', () => {
    const changes: unknown[] = []
    open({
      bindingLabel: '&uc 0xE4 0xC4',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&uc', 'Behaviour'),
        slot(1, 'raw', '0xE4', 'Normal'),
        slot(2, 'raw', '0xC4', 'Shift')
      ],
      activeCodeIndex: 1,
      choices: [],
      onSelectBehaviour: choice => changes.push(choice),
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })
    const field = target.querySelector<HTMLInputElement>('input[aria-label="Normal Unicode character or code point"]')
    expect(field).not.toBeNull()
    field!.value = 'U+D800'
    field!.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(target.querySelector<HTMLButtonElement>('.key-editor-ok')?.disabled).toBe(true)
    field!.value = '€'
    field!.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(target.querySelector<HTMLButtonElement>('.key-editor-ok')?.disabled).toBe(false)
    expect(changes.at(-1)).toMatchObject({ code: '&uc', unicodeBinding: { value: '&uc' } })
  })

  it('blocks Apply on a new Unicode binding until a scalar is entered', () => {
    const changes: unknown[] = []
    open({
      bindingLabel: '&uc',
      behaviours,
      editorSlots: [slot(0, 'behaviour', '&uc', 'Behaviour')],
      activeCodeIndex: 0,
      choices: [],
      onSelectBehaviour: choice => changes.push(choice),
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })
    expect(target.querySelector<HTMLButtonElement>('.key-editor-ok')?.disabled).toBe(true)
    expect(changes).toEqual([])
    expect(target.textContent).toContain('A digit string is a code point')
  })

  it('keeps a standalone binding preview with actions in the footer and explains chip styles', () => {
    open({
      bindingLabel: '&kp A',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&kp', 'Behaviour'),
        slot(1, 'code', 'A', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })

    const editor = target.querySelector('.key-editor')
    const preview = editor?.querySelector('.key-editor-preview')
    const body = editor?.querySelector('.key-editor-body')
    expect(preview).toBeTruthy()
    expect(body).toBeTruthy()
    expect(body!.contains(preview as Node)).toBe(false)
    expect(preview!.querySelector('.binding')?.textContent).toBe('&kp A')
    expect(preview!.querySelector('button')).toBeNull()
    expect(editor?.querySelectorAll('.key-editor-footer button')).toHaveLength(2)
    expect(
      preview!.compareDocumentPosition(body as Node) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    const legend = target.querySelector('.key-editor-legend')
    expect(legend?.getAttribute('aria-label')).toBe('Value chip styles')
    expect(legend?.textContent).toContain('Selected')
    expect(legend?.textContent).toContain('Already used elsewhere')
    expect(legend?.textContent).toContain('Limited OS support')
    expect(legend?.textContent).toContain('Alias / alternate name')
    const values = legend?.nextElementSibling
    expect(values?.matches('.key-editor-values')).toBe(true)
    const selected = values?.querySelector('.key-editor-group .key-editor-choice.active')
    expect(selected?.textContent?.trim()).toBe('A')

    const instant = target.querySelector('[data-behaviour-group="instant"]')
    expect(instant?.querySelector('.key-editor-chip-note')?.textContent?.trim()).toBe(
      'Instant'
    )
    expect(target.querySelector('.key-editor-hold-hint')?.textContent).toContain(
      'Dashed = wrap the key'
    )
  })

  it('puts parameterless behaviours on a second chip row', () => {
    open({
      bindingLabel: '&kp A',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&kp', 'Behaviour'),
        slot(1, 'code', 'A', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })

    const withParams = target.querySelector('[data-behaviour-group="params"]')
    const instant = target.querySelector('[data-behaviour-group="instant"]')
    expect(withParams).toBeTruthy()
    expect(instant).toBeTruthy()

    const paramCodes = [...(withParams?.querySelectorAll('.key-editor-chip') ?? [])].map(el =>
      (el.textContent ?? '').trim()
    )
    const instantCodes = [...(instant?.querySelectorAll('.key-editor-chip') ?? [])].map(el =>
      (el.textContent ?? '').trim()
    )

    expect(paramCodes).toContain('&kp')
    expect(paramCodes).toContain('&kt')
    expect(paramCodes).toContain('&mo')
    expect(paramCodes).not.toContain('&trans')
    expect(instantCodes).toEqual(
      expect.arrayContaining(['&trans', '&none', '&caps_word', '&key_repeat', '&gresc', '&soft_off', '&sys_reset', '&bootloader'])
    )
    expect(instantCodes).not.toContain('&kp')
    expect(instantCodes).not.toContain('&kt')
    expect([...paramCodes, ...instantCodes]).not.toContain('&reset')
  })

  it('renders every parameterized stock behaviour in the value-taking group', () => {
    open({
      bindingLabel: '&kp A',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&kp', 'Behaviour'),
        slot(1, 'code', 'A', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })

    const parameterized = [...target.querySelectorAll('[data-behaviour-group="params"] .key-editor-chip')]
      .map(el => (el.textContent ?? '').trim())
      .sort()
    const renderedInstant =
      [...target.querySelectorAll('[data-behaviour-group="instant"] .key-editor-chip')]
        .map(el => (el.textContent ?? '').trim())
    const expected = (behaviours as CatalogChoice[])
      .filter(choice => !isInstantBehavior(choice))
      .map((choice: CatalogChoice) => String(choice.code))
      .sort()
    const expectedInstant = (behaviours as CatalogChoice[])
      .filter(choice => isInstantBehavior(choice))
      .map((choice: CatalogChoice) => String(choice.code))
      .sort()

    expect(expected.length).toBeGreaterThan(0)
    expect(parameterized).toEqual(expected)
    expect(renderedInstant.sort()).toEqual(expectedInstant)
  })

  it.each([
    ['&kt', 'https://zmk.dev/docs/keymaps/behaviors/key-toggle'],
    ['&gresc', 'https://zmk.dev/docs/keymaps/behaviors/mod-morph#behavior-binding'],
    ['&soft_off', 'https://zmk.dev/docs/keymaps/behaviors/soft-off'],
    ['&sys_reset', 'https://zmk.dev/docs/keymaps/behaviors/reset'],
    ['&bootloader', 'https://zmk.dev/docs/keymaps/behaviors/reset'],
    ['&uc', 'https://github.com/urob/zmk-unicode/blob/main/README.md'],
    ['&inc_dec_kp', 'https://zmk.dev/docs/features/encoders#rotation'],
    ['&studio_unlock', 'https://zmk.dev/docs/keymaps/behaviors/studio-unlock'],
    ['&trans', 'https://zmk.dev/docs/keymaps/behaviors/misc#transparent'],
    ['&none', 'https://zmk.dev/docs/keymaps/behaviors/misc#none']
  ])('opens %s documentation with Ctrl and Meta without staging a binding', (code, url) => {
    const selected: unknown[] = []
    const confirmed: unknown[] = []
    const opened: unknown[][] = []
    const original = window.open
    window.open = ((...args: unknown[]) => {
      opened.push(args)
      return null
    }) as typeof window.open
    try {
      open({
        bindingLabel: '&kp A',
        behaviours,
        editorSlots: [slot(0, 'behaviour', '&kp', 'Behaviour'), slot(1, 'code', 'A', 'Key')],
        activeCodeIndex: 1,
        choices: codeChoices,
        onSelectBehaviour: choice => selected.push(choice),
        onSelectValue: () => {},
        onActivateSlot: () => {},
        onConfirm: (staged: unknown) => confirmed.push(staged),
        onCancel: () => {}
      })
      const chip = [...target.querySelectorAll('.key-editor-chip')].find(
        el => el.textContent?.trim() === code
      )
      expect(chip?.getAttribute('title')).toContain('Ctrl+click: docs')
      const choice = behaviours.find((choice: CatalogChoice) => choice.code === code)!
      expect(chip?.getAttribute('title')).toContain(choice.description || choice.name)
      for (const modifier of ['ctrlKey', 'metaKey']) {
        opened.length = 0
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true })
        chip!.dispatchEvent(event)
        flushSync()
        expect(event.defaultPrevented).toBe(true)
        expect(opened).toEqual([[url, '_blank', 'noopener,noreferrer']])
        expect(selected).toEqual([])
        expect(confirmed).toEqual([])
        expect(target.querySelector('.binding')?.textContent).toBe('&kp A')
      }
      // Ordinary pointer selection still reaches the existing staging callback.
      ;(chip as HTMLButtonElement).click()
      flushSync()
      // Unicode also emits its initialized scalar draft after selection.
      expect(selected.length).toBeGreaterThan(0)
      for (const selection of selected) expect(selection).toMatchObject({ code })
      expect(selected[0]).toMatchObject({ code })
      expect(confirmed).toEqual([])
    } finally {
      window.open = original
    }
  })

  it.each(['Apply', 'Cancel'])('opens &sharp_mip_art_next docs without staging and handles %s', action => {
    const code = '&sharp_mip_art_next'
    const onUpdate = vi.fn()
    withKeyEditSession({
      sources: () => ({}), search: () => search.current,
      bindings: () => [parseKeyBinding('&kp A')],
      layerIndex: () => 0, keyIndex: () => 0, onUpdate
    }, session => {
      session.openRow(0)
      const scene = (): EditorScene => ({
        bindingLabel: session.bindingLabel, behaviours,
        editorSlots: session.slots, activeCodeIndex: session.activeSlot.codeIndex,
        choices: session.choices,
        onSelectBehaviour: choice => {
          session.selectBehaviour(choice)
          editor.show(scene())
        },
        onSelectValue: session.selectValue, onActivateSlot: session.openEditor,
        onConfirm: session.confirm, onCancel: session.closeEditor
      })
      const editor = open(scene())
      const chip = [...target.querySelectorAll<HTMLButtonElement>('.key-editor-chip')]
        .find(el => el.textContent?.trim() === code)!
      const docs = vi.spyOn(window, 'open').mockReturnValue(null)
      try {
        chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
        flushSync()
        expect(docs.mock.calls).toEqual([[
          'https://github.com/forgegod/keebart-zmk-config/blob/main/docs/display-combinations.md#runtime-artwork-switcher',
          '_blank', 'noopener,noreferrer'
        ]])
        expect(session.bindingLabel).toBe('&kp A')
        expect(target.querySelector('.key-editor-note')).toBeNull()
      } finally {
        docs.mockRestore()
      }

      chip.click()
      flushSync()
      expect(target.querySelector('.binding')?.textContent).toBe(code)
      expect(target.querySelector('.key-editor-note')?.textContent).toBe(behaviorFirmwareNote(code))
      expect(onUpdate).not.toHaveBeenCalled()
      target.querySelector<HTMLButtonElement>(`[aria-label="${action}"]`)!.click()
      expect(session.editing).toBeNull()
      if (action === 'Apply') {
        expect(onUpdate.mock.calls).toEqual([[0, 0, { value: code, params: [] }]])
      } else {
        expect(onUpdate).not.toHaveBeenCalled()
        session.openRow(0)
        expect(session.bindingLabel).toBe('&kp A')
      }
    })
  })

  it.each(['Apply', 'Cancel'])('opens &sharp_mip_central_style_next docs without staging and handles %s', action => {
    const code = '&sharp_mip_central_style_next'
    const onUpdate = vi.fn()
    withKeyEditSession({
      sources: () => ({}), search: () => search.current,
      bindings: () => [parseKeyBinding('&kp A')],
      layerIndex: () => 0, keyIndex: () => 0, onUpdate
    }, session => {
      session.openRow(0)
      const scene = (): EditorScene => ({
        bindingLabel: session.bindingLabel, behaviours,
        editorSlots: session.slots, activeCodeIndex: session.activeSlot.codeIndex,
        choices: session.choices,
        onSelectBehaviour: choice => {
          session.selectBehaviour(choice)
          editor.show(scene())
        },
        onSelectValue: session.selectValue, onActivateSlot: session.openEditor,
        onConfirm: session.confirm, onCancel: session.closeEditor
      })
      const editor = open(scene())
      const chip = [...target.querySelectorAll<HTMLButtonElement>('.key-editor-chip')]
        .find(el => el.textContent?.trim() === code)!
      const docs = vi.spyOn(window, 'open').mockReturnValue(null)
      try {
        chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
        flushSync()
        expect(docs.mock.calls).toEqual([[
          'https://github.com/forgegod/keebart-zmk-config/blob/main/docs/display-combinations.md#runtime-central-style-switcher',
          '_blank', 'noopener,noreferrer'
        ]])
        expect(session.bindingLabel).toBe('&kp A')
        expect(target.querySelector('.key-editor-note')).toBeNull()
      } finally {
        docs.mockRestore()
      }

      chip.click()
      flushSync()
      expect(target.querySelector('.binding')?.textContent).toBe(code)
      expect(target.querySelector('.key-editor-note')?.textContent).toBe(behaviorFirmwareNote(code))
      expect(onUpdate).not.toHaveBeenCalled()
      target.querySelector<HTMLButtonElement>(`[aria-label="${action}"]`)!.click()
      expect(session.editing).toBeNull()
      if (action === 'Apply') {
        expect(onUpdate.mock.calls).toEqual([[0, 0, { value: code, params: [] }]])
      } else {
        expect(onUpdate).not.toHaveBeenCalled()
        session.openRow(0)
        expect(session.bindingLabel).toBe('&kp A')
      }
    })
  })

  it('uses document proof for named-family help without staging or trusting choice hints', () => {
    const document = parseDtsKeymap(`#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
/ {
  behaviors {
    kestrel: arbitrary { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; };
    opaque: opaque { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; unsupported-property; };
  };
  keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; };
};`)
    const selected: unknown[] = []
    const applied: unknown[] = []
    const opened: unknown[][] = []
    const original = window.open
    window.open = ((...args: unknown[]) => { opened.push(args); return null }) as typeof window.open
    try {
      open({
        bindingLabel: '&kp A',
        behaviours: [...mergeHoldTapCatalog(getBehaviorCatalog(), document.holdTaps).list,
          { code: '&hm_lookalike', holdTap: true, params: ['code', 'code'] },
          { code: '&unknown', params: ['code', 'code'] }, { code: '&reset', params: [] }],
        helpContext: document,
        editorSlots: [slot(0, 'behaviour', '&kp', 'Behaviour'), slot(1, 'code', 'A', 'Key')],
        activeCodeIndex: 1, choices: codeChoices,
        onSelectBehaviour: choice => selected.push(choice), onSelectValue: () => {}, onActivateSlot: () => {},
        onConfirm: staged => applied.push(staged), onCancel: () => {}
      })
      for (const code of ['&kestrel', '&opaque', '&hm_lookalike', '&unknown', '&reset']) {
        const chip = [...target.querySelectorAll('.key-editor-chip')].find(el => el.textContent?.trim() === code)!
        if (code === '&kestrel') expect(chip.getAttribute('title')).toContain('hold-tap family, not this definition')
        else expect(chip.getAttribute('title')).not.toContain('Ctrl+click: docs')
        for (const modifier of ['ctrlKey', 'metaKey']) {
          opened.length = 0
          chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }))
          flushSync()
          expect(opened).toEqual(code === '&kestrel' ? [['https://zmk.dev/docs/keymaps/behaviors/hold-tap', '_blank', 'noopener,noreferrer']] : [])
          expect(selected).toEqual([])
          expect(applied).toEqual([])
          expect(target.querySelector('.binding')?.textContent).toBe('&kp A')
        }
      }
      target.querySelector<HTMLButtonElement>('[aria-label="Apply"]')!.click()
      expect(applied).toEqual([{}])
    } finally { window.open = original }
  })

  it('keeps unknown and legacy chips descriptive but without invented help', () => {
    const selected: unknown[] = []
    const opened: unknown[] = []
    const original = window.open
    window.open = ((...args: unknown[]) => { opened.push(args); return null }) as typeof window.open
    try {
      open({
        bindingLabel: '&kp A',
        behaviours: [
          ...behaviours,
          { code: '&custom', name: 'External binding', params: ['raw', 'raw'] },
          { code: '&reset', name: 'Legacy binding', params: [] }
        ],
        editorSlots: [slot(0, 'behaviour', '&kp', 'Behaviour'), slot(1, 'code', 'A', 'Key')],
        activeCodeIndex: 1,
        choices: codeChoices,
        onSelectBehaviour: (choice: CatalogChoice) => selected.push(choice),
        onSelectValue: () => {}, onActivateSlot: () => {},
        onConfirm: () => { throw new Error('help must not confirm') }, onCancel: () => {}
      })
      for (const code of ['&custom', '&reset']) {
        const chip = [...target.querySelectorAll('.key-editor-chip')].find(el => el.textContent?.trim() === code)!
        expect(chip.getAttribute('title')).toContain(code === '&custom' ? 'External binding' : 'Legacy binding')
        expect(chip.getAttribute('title')).not.toContain('Ctrl+click: docs')
        for (const modifier of ['ctrlKey', 'metaKey']) {
          chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }))
          flushSync()
        }
      }
      expect(opened).toEqual([])
      expect(selected).toEqual([])
      expect(target.querySelector('.binding')?.textContent).toBe('&kp A')
    } finally {
      window.open = original
    }
  })

  it('shows pointing commands instead of Keyboard+Keypad', () => {
    const handlers = {
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    }
    let scene: EditorScene = {
      bindingLabel: '&kp ESC',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&kp', 'Behaviour'),
        slot(1, 'code', 'ESC', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      ...handlers
    }
    const editor = open(scene)
    scene = {
      ...scene,
      onSelectBehaviour: choice => {
        const code = String(choice.code ?? '')
        scene = {
          ...scene,
          bindingLabel: code,
          editorSlots: [
            slot(0, 'behaviour', code, 'Behaviour'),
            slot(1, 'command', undefined, 'Command')
          ],
          activeCodeIndex: 1
        }
        editor.show(scene)
      }
    }
    editor.show(scene)
    flushSync()

    expect(choiceTexts(target)).toContain('F1')

    for (const [chip, commands] of [
      ['&mkp', ['LCLK', 'RCLK', 'MCLK', 'MB4', 'MB5']],
      ['&msc', ['SCRL⬆', 'SCRL⬇', 'SCRL⬅', 'SCRL➡']],
      ['&mmv', ['MOVE_UP', 'MOVE_DOWN', 'MOVE_LEFT', 'MOVE_RIGHT']]
    ] as const) {
      clickChip(target, chip)
      flushSync()
      const shown = choiceTexts(target)
      expect(shown, chip).toEqual([...commands])
      expect(shown, chip).not.toContain('F1')
    }
  })

  it('shows the modifier row and the key grid together for &mt', () => {
    const activated: number[] = []
    const selected: string[] = []
    const base: EditorScene = {
      bindingLabel: '&mt',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&mt', 'Behaviour'),
        slot(1, 'mod', undefined, 'Modifier'),
        slot(2, 'code', undefined, 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: choice => {
        selected.push(String(choice.code))
      },
      onActivateSlot: codeIndex => {
        activated.push(codeIndex)
      },
      onConfirm: () => {},
      onCancel: () => {}
    }
    const editor = open(base)

    expect(choiceTexts(target)).toContain('F1')
    expect(choiceTexts(target)).toContain('K')
    expect(
      [...target.querySelectorAll('[data-slot-values] .key-editor-choice')].map(el =>
        el.getAttribute('title')
      )
    ).toContain('Left control')
    expect(target.querySelector('[data-binding-slots]')).toBeNull()
    expect(target.querySelector('[data-slot-values] .key-editor-section-label')?.textContent).toBe(
      'Modifier'
    )
    expect(
      [...target.querySelectorAll('.key-editor-section-label')].map(el =>
        (el.textContent ?? '').trim()
      )
    ).toEqual(expect.arrayContaining(['Modifier', 'Value']))
    const choiceBlock = target.querySelector('[data-behavior-choice]')
    expect(choiceBlock?.querySelector('[data-behaviour-group="params"]')).toBeTruthy()
    expect(choiceBlock?.querySelector('[data-behavior-presets]')).toBeTruthy()
    expect(choiceBlock?.querySelector('[data-slot-values]')).toBeNull()

    const ctrl = [...target.querySelectorAll('[data-slot-values] .key-editor-choice')].find(
      el => el.getAttribute('title') === 'Left control'
    )
    if (!(ctrl instanceof HTMLButtonElement)) throw new Error('missing modifier choice')
    ctrl.click()
    expect(activated).toEqual([1])
    expect(selected).toEqual(['LCTRL'])

    editor.show({
      ...base,
      bindingLabel: '&mt RCTRL',
      editorSlots: [
        slot(0, 'behaviour', '&mt', 'Behaviour'),
        slot(1, 'mod', 'RCTRL', 'Modifier'),
        slot(2, 'code', undefined, 'Key')
      ],
      activeCodeIndex: 2
    })
    flushSync()

    expect(choiceTexts(target)).toContain('F1')
    expect(target.querySelector('[data-slot-values]')).toBeTruthy()
    expect(
      [...target.querySelectorAll('.key-editor-group h3')].map(el => el.textContent)
    ).toContain('Keyboard')
    const key = [...target.querySelectorAll('.key-editor-choice')].find(
      el => (el.textContent ?? '').trim() === 'K'
    )
    if (!(key instanceof HTMLButtonElement)) throw new Error('missing key choice')
    key.click()
    expect(activated.at(-1)).toBe(2)
    expect(selected.at(-1)).toBe('K')
  })

  it('leaves Enter to the focused choice for both incomplete and finished hold-taps', () => {
    let confirmed = 0
    const filled: EditorScene = {
      bindingLabel: '&mt RCTRL K',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&mt', 'Behaviour'),
        slot(1, 'mod', 'RCTRL', 'Modifier'),
        slot(2, 'code', 'K', 'Key')
      ],
      activeCodeIndex: 2,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {
        confirmed += 1
      },
      onCancel: () => {}
    }
    const editor = open({
      ...filled,
      editorSlots: [
        slot(0, 'behaviour', '&mt', 'Behaviour'),
        slot(1, 'mod', 'RCTRL', 'Modifier'),
        slot(2, 'code', undefined, 'Key')
      ]
    })

    const keyButton = () =>
      [...target.querySelectorAll('.key-editor-choice')].find(
        el => (el.textContent ?? '').trim() === 'K'
      )

    const unfinished = keyButton()
    expect(unfinished).toBeInstanceOf(HTMLButtonElement)
    expect(unfinished?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )).toBe(true)
    expect(confirmed).toBe(0)

    editor.show(filled)
    flushSync()
    expect(target.querySelector('.binding')?.textContent).toBe('&mt RCTRL K')

    const finished = keyButton()
    expect(finished).toBeInstanceOf(HTMLButtonElement)
    if (!(finished instanceof HTMLButtonElement)) {
      throw new Error('expected key choice button')
    }
    finished.focus()
    expect(finished.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )).toBe(true)
    expect(confirmed).toBe(0)
  })

  const filterScene: EditorScene = {
    bindingLabel: '&kp A',
    behaviours,
    editorSlots: [
      slot(0, 'behaviour', '&kp', 'Behaviour'),
      slot(1, 'code', 'A', 'Key')
    ],
    activeCodeIndex: 1,
    choices: filterChoices,
    onSelectBehaviour: () => {},
    onSelectValue: () => {},
    onActivateSlot: () => {},
    onConfirm: () => {},
    onCancel: () => {}
  }

  it('matches combo Firmware markings and the legend to the OS Characters tab without a board key', () => {
    open(filterScene, filterSearch)
    const osTab = target.querySelector<HTMLButtonElement>('.key-editor-modes button:last-child')!
    expect(osTab.textContent).toContain('OS Characters')
    osTab.click()
    flushSync()
    expect(target.querySelector('.os-characters')?.textContent).toContain('Affects every key that sends A')
    expect(target.querySelector('.os-characters [data-host-edit]')).toBeTruthy()

    target.querySelector<HTMLButtonElement>('.key-editor-modes button:first-child')!.click()
    flushSync()
    const letter = target.querySelector<HTMLButtonElement>('.key-editor-values .key-editor-choice.active')!
    expect(letter.classList.contains('os-mapped')).toBe(true)
    expect(letter.title).toContain('OS-mapped')
    expect(target.querySelector('.key-editor-legend .key-editor-mapped')?.parentElement?.textContent)
      .toContain('OS-mapped character')
  })

  it('shows the filter field while the Keyboard+Keypad chip is active', () => {
    open(filterScene, filterSearch)

    expect(target.querySelector('.key-editor-filter')).toBeInstanceOf(HTMLInputElement)
    const homeChip = [...target.querySelectorAll('.key-editor-taxonomy .key-editor-chip')].find(
      el => (el.textContent ?? '').trim() === 'Keyboard+Keypad'
    )
    expect(homeChip?.classList.contains('active')).toBe(true)
  })

  it('shows Keypad matches while taxonomy chips stay visible', () => {
    open(filterScene, filterSearch)

    const filter = target.querySelector('.key-editor-filter')
    expect(filter).toBeInstanceOf(HTMLInputElement)
    if (!(filter instanceof HTMLInputElement)) throw new Error('missing filter')
    filter.value = 'KP_N'
    filter.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    const shown = choiceTexts(target)
    expect(shown).toContain('0')
    expect(shown).toContain('1')
    expect(
      [...target.querySelectorAll('.key-editor-taxonomy .key-editor-chip')].map(el =>
        (el.textContent ?? '').trim()
      )
    ).toEqual(['Keyboard+Keypad', 'Consumer'])
  })

  it('restores the selected-chip group after the filter is cleared', () => {
    open(filterScene, filterSearch)

    const filter = target.querySelector('.key-editor-filter')
    expect(filter).toBeInstanceOf(HTMLInputElement)
    if (!(filter instanceof HTMLInputElement)) throw new Error('missing filter')
    filter.value = 'KP_N'
    filter.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(choiceTexts(target)).toContain('0')
    expect(choiceTexts(target)).not.toContain('A')

    filter.value = ''
    filter.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    expect(choiceTexts(target)).toContain('A')
    expect(choiceTexts(target)).toContain('0')
  })

  it('confirms a complete binding when Enter is pressed in the filter field', () => {
    let confirmed = 0
    open(
      {
        ...filterScene,
        onConfirm: () => {
          confirmed += 1
        }
      },
      filterSearch
    )

    const filter = target.querySelector('.key-editor-filter')
    expect(filter).toBeInstanceOf(HTMLInputElement)
    filter?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
    expect(confirmed).toBe(1)
  })

  it('activates the empty Key slot when Enter is pressed in the filter field', () => {
    let confirmed = 0
    const activated: number[] = []
    open(
      {
        ...filterScene,
        bindingLabel: '&kp',
        editorSlots: [
          slot(0, 'behaviour', '&kp', 'Behaviour'),
          slot(1, 'code', undefined, 'Key')
        ],
        onConfirm: () => {
          confirmed += 1
        },
        onActivateSlot: codeIndex => {
          activated.push(codeIndex)
        }
      },
      filterSearch
    )

    const filter = target.querySelector('.key-editor-filter')
    expect(filter).toBeInstanceOf(HTMLInputElement)
    filter?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
    expect(confirmed).toBe(0)
    expect(activated).toEqual([1])
  })

  it('shows keymap hold-tap timing under the behaviour chips', () => {
    const withTiming = behaviours.map(behavior =>
      behavior.code === '&mt'
        ? { ...behavior, tappingTermMs: 300, flavor: 'tap-preferred' }
        : behavior
    )
    withTiming.push({
      code: '&hm',
      name: 'Hold-tap',
      description: 'Hold-tap, 280 ms, tap preferred',
      params: ['code', 'code'],
      tappingTermMs: 280,
      flavor: 'tap-preferred'
    })
    open({
      bindingLabel: '&hm LCTRL A',
      behaviours: withTiming,
      editorSlots: [
        slot(0, 'behaviour', '&hm', 'Behaviour'),
        slot(1, 'code', 'LCTRL', 'Key'),
        slot(2, 'code', 'A', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })

    const chips = [...target.querySelectorAll('.key-editor-chip')].map(el =>
      (el.textContent ?? '').trim()
    )
    expect(chips).toContain('&hm')
    expect(target.querySelector('[data-hold-tap-fields] .key-editor-section-label')?.textContent).toBe(
      'Timing'
    )
    expect(target.querySelector('[data-hold-tap-note]')?.textContent?.trim()).toBe(
      'Changes every key that uses &hm.'
    )
    expect(target.textContent).not.toContain('Every &hm')
  })

  it('opens the hold-tap docs from a preset without selecting it', () => {
    const selected: string[] = []
    const opened: string[] = []
    const original = window.open
    window.open = ((url?: string | URL) => {
      opened.push(String(url))
      return null
    }) as typeof window.open
    try {
      open({
        bindingLabel: '&mt LCTRL J',
        behaviours,
        editorSlots: [
          slot(0, 'behaviour', '&mt', 'Behaviour'),
          slot(1, 'mod', 'LCTRL', 'Modifier'),
          slot(2, 'code', 'J', 'Key')
        ],
        activeCodeIndex: 1,
        choices: codeChoices,
        onSelectBehaviour: choice => {
          selected.push(String(choice.code))
        },
        onSelectValue: () => {},
        onActivateSlot: () => {},
        onConfirm: () => {},
        onCancel: () => {}
      })

      const homerow = target.querySelector('[data-behavior-preset="&hm"]')
      const autoshift = target.querySelector('[data-behavior-preset="&as"]')
      expect(homerow?.getAttribute('title')).toContain('Ctrl+click: docs')
      expect(autoshift?.getAttribute('title')).toContain('Ctrl+click: docs')
      homerow?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
      )
      expect(opened).toEqual(['https://zmk.dev/docs/keymaps/behaviors/hold-tap'])
      expect(selected).toEqual([])
    } finally {
      window.open = original
    }
  })

  it('stages shared timing and replaces the draft when switching to a preset', () => {
    const applied: unknown[] = []
    let selected = ''
    open({
      bindingLabel: '&mt LCTRL J',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&mt', 'Behaviour'),
        slot(1, 'mod', 'LCTRL', 'Modifier'),
        slot(2, 'code', 'J', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      holdTaps: [{ code: '&mt', override: true, tappingTermMs: 300, flavor: 'tap-preferred' }],
      onSelectBehaviour: choice => {
        selected = String(choice.code)
      },
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: staged => {
        applied.push(staged)
      },
      onCancel: () => {}
    })

    expect(target.querySelector('[data-add-custom-behavior]')).toBeNull()
    const term = target.querySelector('[data-hold-tap-term]')
    expect(term).toBeInstanceOf(HTMLInputElement)
    expect((term as HTMLInputElement).value).toBe('300')
    ;(term as HTMLInputElement).value = '280'
    term?.dispatchEvent(new Event('input', { bubbles: true }))
    term?.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    expect(applied).toHaveLength(0)
    expect(target.querySelector('.key-editor-count')?.textContent).toContain('1 layer')

    const homerow = target.querySelector('[data-behavior-preset="&hm"]')
    expect(homerow).toBeInstanceOf(HTMLButtonElement)
    expect(homerow?.getAttribute('aria-label')).toBe('Homerow')
    ;(homerow as HTMLButtonElement).click()
    flushSync()
    expect(selected).toBe('&hm')
    expect(applied).toHaveLength(0)
    expect((term as HTMLInputElement).value).toBe('280')

    const apply = target.querySelector('[aria-label="Apply"]')
    if (!(apply instanceof HTMLButtonElement)) throw new Error('missing Apply')
    apply.click()
    const created = (applied[0] as { holdTaps?: Array<{
      code: string
      tappingTermMs?: number
      requirePriorIdleMs?: number
    }> }).holdTaps
    expect(created?.some(node => node.code === '&mt')).toBe(true)
    expect(
      created?.some(
        node => node.code === '&hm' && node.tappingTermMs === 280 && node.requirePriorIdleMs === 150
      )
    ).toBe(true)
  })

  it('switches from the active &mt chip to a preset', () => {
    open({
      bindingLabel: '&mt LCTRL J',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&mt', 'Behaviour'),
        slot(1, 'mod', 'LCTRL', 'Modifier'),
        slot(2, 'code', 'J', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      holdTaps: [{ code: '&mt', override: true, tappingTermMs: 300, flavor: 'tap-preferred' }],
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {}
    })

    clickChip(target, '&mt')
    flushSync()
    clickChip(target, '&hm')
    flushSync()
    const homerow = target.querySelector('[data-behavior-preset="&hm"]')
    const autoshift = target.querySelector('[data-behavior-preset="&as"]')
    expect(homerow?.classList.contains('active')).toBe(true)
    expect(target.querySelector('.binding')?.textContent).toContain('&hm')
    expect(
      [...target.querySelectorAll('.key-editor-chip')].find(
        el => (el.textContent ?? '').trim() === '&mt'
      )?.classList.contains('active')
    ).toBe(false)

    ;(autoshift as HTMLButtonElement).click()
    flushSync()
    expect(autoshift?.classList.contains('active')).toBe(true)
    expect(homerow?.classList.contains('active')).toBe(false)
    expect(target.querySelector('.binding')?.textContent).toContain('&as')
    expect(target.querySelector('[data-hold-tap-flavor]')).toBeNull()
  })

  it('links encoder mode tabs to the active turn and marks OS choices without hold-tap presets', () => {
    const activated: number[] = []
    open({
      bindingLabel: '&inc_dec_kp PG_UP A',
      variant: 'encoder',
      behaviours: [
        {
          code: '&inc_dec_kp',
          name: 'Encoder',
          params: ['code', 'code']
        }
      ],
      editorSlots: [
        slot(0, 'behaviour', '&inc_dec_kp', 'Behaviour'),
        slot(1, 'code', 'PG_UP', 'Key'),
        slot(2, 'code', 'A', 'Key')
      ],
      activeCodeIndex: 2,
      choices: codeChoices,
      onSelectBehaviour: () => {},
      onSelectValue: () => {},
      onActivateSlot: index => activated.push(index),
      onConfirm: () => {},
      onCancel: () => {}
    })

    expect(target.querySelector('.key-editor-tabs, .key-editor-revert')).toBeNull()
    const [firmware, os] = target.querySelectorAll<HTMLButtonElement>('.key-editor-modes [role=tab]')
    expect(firmware.textContent).toContain('Firmware (.keymap)')
    expect(os.textContent).toContain('OS Characters')
    for (const tab of [firmware, os]) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)
      expect(panel?.getAttribute('role')).toBe('tabpanel')
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id)
    }
    expect(target.querySelector('.key-editor-context .binding')?.textContent).toBe('&inc_dec_kp PG_UP A')
    expect(target.querySelector('.key-editor-legend .key-editor-mapped')).toBeTruthy()
    expect(target.querySelector<HTMLButtonElement>('.key-editor-choice.active.os-mapped')?.title).toContain('OS-mapped')
    os.click()
    flushSync()
    expect(target.querySelector('.os-characters')?.textContent).toContain('Affects every key that sends A')
    firmware.click()
    flushSync()
    expect(target.querySelector('[data-behavior-presets]')).toBeNull()
    expect(target.querySelector('[data-behavior-recipe="&rgblayer"]')).toBeNull()
    expect(target.querySelector('[data-keycode-slots]')).toBeInstanceOf(HTMLElement)
    const cw = target.querySelector('[data-keycode-slot="1"]')
    const ccw = target.querySelector('[data-keycode-slot="2"]')
    expect(cw?.textContent?.replace(/\s+/g, ' ').trim()).toContain('Clockwise')
    expect(ccw?.textContent?.replace(/\s+/g, ' ').trim()).toContain('Counter-clockwise')
    expect(ccw?.classList.contains('active')).toBe(true)

    ;(cw as HTMLButtonElement).click()
    flushSync()
    expect(activated).toEqual([1])
  })

  it.each(['none', 'hold-tap', 'recipe'])('keeps recipe and miscellaneous binding help outside %s staging and color controls', staged => {
    const selected: unknown[] = []
    const applied: unknown[] = []
    const changed: unknown[] = []
    const opened: unknown[][] = []
    const original = window.open
    window.open = ((...args: unknown[]) => { opened.push(args); return null }) as typeof window.open
    try {
      open({
        bindingLabel: '&kp A', behaviours,
        editorSlots: [slot(0, 'behaviour', '&kp', 'Behaviour'), slot(1, 'code', 'A', 'Key')],
        activeCodeIndex: 1, choices: codeChoices,
        onSelectBehaviour: choice => selected.push(choice), onSelectValue: () => {}, onActivateSlot: () => {},
        onSelectHsb: color => changed.push(color),
        onConfirm: value => applied.push(value), onCancel: () => {}
      })
      if (staged === 'hold-tap') target.querySelector<HTMLButtonElement>('[data-behavior-preset="&hm"]')!.click()
      if (staged === 'recipe') {
        const color = target.querySelector<HTMLInputElement>('[data-rgblayer-color="2"] input')!
        color.value = '#00ff00'
        color.dispatchEvent(new Event('input', { bubbles: true }))
      }
      flushSync()
      const before = target.querySelector('.binding')?.textContent
      const picks = JSON.stringify(selected)
      const colors = () => [...target.querySelectorAll<HTMLInputElement>('[data-hsb-picker] input')].map(el => el.value)
      const beforeColors = colors()
      const chips = [...target.querySelectorAll<HTMLButtonElement>('[data-behavior-recipe], [data-behavior-preset]')]
      expect(chips).toHaveLength(6)
      for (const chip of chips) {
        const recipe = chip.hasAttribute('data-behavior-recipe')
        expect(chip.title).toContain(recipe ? 'release restores black' : 'Ctrl+click: docs')
        expect(chip.title).toContain(recipe ? 'ZMK macro pattern, not exact editor recipe documentation' : 'hold-tap family')
        for (const modifier of ['ctrlKey', 'metaKey']) {
          opened.length = 0
          const event = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true })
          chip.dispatchEvent(event)
          flushSync()
          expect(event.defaultPrevented).toBe(true)
          expect(opened).toEqual([[recipe ? 'https://zmk.dev/docs/keymaps/behaviors/macros#layer--underglow-color' : 'https://zmk.dev/docs/keymaps/behaviors/hold-tap', '_blank', 'noopener,noreferrer']])
          expect(JSON.stringify(selected)).toBe(picks)
          expect(changed).toEqual([])
          expect(applied).toEqual([])
          expect(colors()).toEqual(beforeColors)
          expect(target.querySelector('.binding')?.textContent).toBe(before)
        }
      }
      for (const [code, url] of [
        ['&trans', 'https://zmk.dev/docs/keymaps/behaviors/misc#transparent'],
        ['&none', 'https://zmk.dev/docs/keymaps/behaviors/misc#none']
      ]) {
        const chip = [...target.querySelectorAll<HTMLButtonElement>('.key-editor-chip')].find(el => el.textContent?.trim() === code)!
        for (const modifier of ['ctrlKey', 'metaKey']) {
          opened.length = 0
          chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }))
          flushSync()
          expect(opened).toEqual([[url, '_blank', 'noopener,noreferrer']])
          expect(JSON.stringify(selected)).toBe(picks)
          expect(changed).toEqual([])
          expect(applied).toEqual([])
          expect(colors()).toEqual(beforeColors)
          expect(target.querySelector('.binding')?.textContent).toBe(before)
        }
      }
      opened.length = 0
      const color = target.querySelector<HTMLInputElement>('[data-rgblayer-color="1"] input')!
      expect(color.closest('label')!.title).not.toContain('Ctrl+click')
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
      color.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(opened).toEqual([])
      // Inspect private local flags through the existing Apply payload, not a test-only hook.
      target.querySelector<HTMLButtonElement>('[aria-label="Apply"]')!.click()
      if (staged === 'hold-tap') expect(applied).toEqual([{ holdTaps: [expect.objectContaining({ code: '&hm' })] }])
      else expect(applied).toEqual([staged === 'recipe' ? { rgbLayerRecipe: true } : {}])
    } finally { window.open = original }
  })

  it('offers per-layer &rgblayer chips in Presets', () => {
    const selected: Array<{ code: string; layer?: number }> = []
    open({
      bindingLabel: '&kp A',
      behaviours,
      editorSlots: [
        slot(0, 'behaviour', '&kp', 'Behaviour'),
        slot(1, 'code', 'A', 'Key')
      ],
      activeCodeIndex: 1,
      choices: codeChoices,
      onSelectBehaviour: choice => {
        selected.push({
          code: String(choice.code),
          layer: (choice as { layer?: number }).layer
        })
      },
      onSelectValue: () => {},
      onActivateSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {},
    })

    const presets = target.querySelector('[data-behavior-presets]')
    expect(presets).toBeInstanceOf(HTMLElement)
    expect(presets?.querySelector('[data-behavior-preset="&hm"]')).toBeInstanceOf(
      HTMLButtonElement
    )
    expect(presets?.querySelector('[data-rgblayer-layer="0"]')).toBeInstanceOf(
      HTMLButtonElement
    )
    expect(presets?.querySelector('[data-rgblayer-layer="3"]')).toBeInstanceOf(
      HTMLButtonElement
    )
    expect(presets?.querySelector('[data-rgblayer-color="1"]')).toBeInstanceOf(
      HTMLElement
    )
    const recipe = presets?.querySelector('[data-rgblayer-layer="2"]')
    expect(recipe?.textContent?.trim()).toBe('&rgblayer_2')
    ;(recipe as HTMLButtonElement).click()
    flushSync()
    expect(selected).toEqual([{ code: '&rgblayer', layer: 2 }])
  })

  it('edits HSB from the Presets swatch and arms the recipe on Apply', () => {
    const picks: Array<{ layer?: number; hsb?: { h: number; s: number; b: number } }> =
      []
    const hsbUpdates: Array<{ h: number; s: number; b: number }> = []
    const applied: unknown[] = []
    open({
      bindingLabel: '&rgblayer 1 RGB_COLOR_HSB(128,100,100)',
      behaviours: [
        {
          code: '&rgblayer',
          name: 'Layer + RGB',
          params: ['layer', 'hsb']
        }
      ],
      editorSlots: [
        slot(0, 'behaviour', '&rgblayer', 'Behaviour'),
        slot(1, 'layer', '1', 'Layer'),
        slot(2, 'hsb', 'RGB_COLOR_HSB(128,100,100)', 'Color')
      ],
      activeCodeIndex: 1,
      choices: [],
      onSelectBehaviour: choice => {
        picks.push({
          layer: (choice as { layer?: number }).layer,
          hsb: (choice as { hsb?: { h: number; s: number; b: number } }).hsb
        })
      },
      onSelectValue: () => {},
      onSelectHsb: color => {
        hsbUpdates.push(color)
      },
      onActivateSlot: () => {},
      onConfirm: staged => {
        applied.push(staged)
      },
      onCancel: () => {}
    })

    expect(target.querySelector('[data-rgblayer-params]')).toBeNull()
    expect(target.querySelector('[data-slot-values]')).toBeNull()
    expect(target.querySelector('.key-editor-values')).toBeNull()
    expect(target.querySelector('[data-hold-tap-fields]')).toBeNull()
    expect(
      target.querySelector('[data-rgblayer-layer="1"]')?.classList.contains('active')
    ).toBe(true)

    const layerChip = target.querySelector('[data-rgblayer-layer="2"]')
    expect(layerChip).toBeInstanceOf(HTMLButtonElement)
    ;(layerChip as HTMLButtonElement).click()
    flushSync()
    expect(picks.at(-1)?.layer).toBe(2)

    const color = target.querySelector(
      '[data-rgblayer-color="1"] [aria-label="Color for layer 1"]'
    )
    expect(color).toBeInstanceOf(HTMLInputElement)
    ;(color as HTMLInputElement).value = '#00ff00'
    color?.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(hsbUpdates.at(-1)).toMatchObject({ s: 255, b: 255 })
    expect(hsbUpdates.at(-1)?.h).toBeGreaterThan(60)
    expect(hsbUpdates.at(-1)?.h).toBeLessThan(120)

    const apply = target.querySelector('[aria-label="Apply"]')
    if (!(apply instanceof HTMLButtonElement)) throw new Error('missing Apply')
    apply.click()
    expect(applied[0]).toEqual({ rgbLayerRecipe: true })
  })
})

describe('KeyEditor board session', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount>

  afterEach(() => {
    unmount(view)
    target.remove()
    board.resetForTests()
  })

  function button(selector: string) {
    const element = target.querySelector<HTMLButtonElement>(selector)
    if (!element) throw new Error(`Missing ${selector}`)
    return element
  }

  function click(selector: string) {
    button(selector).click()
    flushSync()
  }

  function prepareBoard() {
    board.resetForTests()
    board.layerView = { shown: [0, 1], layer0Raw: false }
    target = document.createElement('div')
    document.body.appendChild(target)
    target.innerHTML = '<div id="modal-root"></div>'
  }

  function open(
    layer = 0,
    bindings = ['&kp A', '&kp B', '&uc UC_DE_AE', '&mo 1', '&trans', '&bt BT_CLR_ALL'],
    holdTaps?: ZmkHoldTap[],
    languages: ('de' | 'ru')[] = []
  ) {
    prepareBoard()
    for (const language of languages) board.hostLegend = addHostLanguage(board.hostLegend, language)
    view = mount(KeyboardHarness, {
      target,
      props: {
        initialKeymap: {
          holdTaps,
          layer_names: ['Base', 'Raise', 'Symbols', 'Lower', 'Nav', 'Radio'].slice(0, bindings.length),
          layers: bindings.map(binding => [parseKeyBinding(binding), parseKeyBinding('&kp A')])
        }
      }
    })
    flushSync()
    click(`.key .layer-slot[data-layer="${layer}"]`)
    expect(tabs()).toHaveLength(bindings.length)
  }

  const tabs = () => [...target.querySelectorAll<HTMLButtonElement>('.key-editor-tabs > button')]
  const live = () => target.querySelector('.key-editor [aria-live="polite"]')?.textContent
  const output = () => target.querySelector('.key-editor-output')?.textContent
  const bindings = () => board.draftKeymap!.layers.map(layer => encodeKeyBinding(layer[0]))

  function select(index: number) {
    tabs()[index].click()
    flushSync()
  }

  function choose(code: string) {
    click(`.key-editor-choice[title^="${code} —"]`)
  }

  const osTab = '.key-editor-modes button:last-child'
  const firmwareTab = '.key-editor-modes button:first-child'
  const slot = (language: string, level: number) => `[data-host-edit][data-language="${language}"][data-level="${level}"]`
  const adapt = (from: string, level: number | 'all') => `.adapt[data-from="${from}"][data-level="${level}"]`

  function openEncoder(raise = '&inc_dec_kp C LS(D)') {
    prepareBoard()
    board.layerTonesOn = true
    view = mount(KeyboardHarness, {
      target,
      props: {
        initialKeymap: {
          layer_names: ['Base', 'Lower', 'Raise', 'adjust_layer', 'Extra'],
          layers: Array.from({ length: 5 }, () => [parseKeyBinding('&kp A'), parseKeyBinding('&kp B')]),
          sensorBindings: [
            [parseKeyBinding('&inc_dec_kp LC(A) B')],
            [parseKeyBinding('&rgb_encoder')],
            [parseKeyBinding(raise)],
            [],
            [parseKeyBinding('&none')]
          ]
        }
      }
    })
    flushSync()
    // Leave a captured matrix snapshot behind without opening its editor.
    const matrix = button('.key .layer-slot[data-layer="0"]')
    matrix.addEventListener('click', event => event.stopPropagation(), { once: true, capture: true })
    matrix.click()
    click('[data-encoder-turn="ccw"]')
    expect(target.querySelectorAll('.key-editor')).toHaveLength(1)
    expect(tabs()).toHaveLength(5)
  }

  it('keeps CCW across wrapped turns, zero-arg and omitted layers with accessible tab navigation', async () => {
    openEncoder()
    await tick()
    expect(document.activeElement).toBe(button(firmwareTab))
    expect(target.querySelectorAll('#key-editor-binding')).toHaveLength(1)
    const identity = () => target.querySelector('.key-editor-identity')?.textContent
    expect(identity()).toContain('Encoder 1 · L0 Base · CCW')
    expect(tabs()[2].textContent).toContain('⊘')
    expect(tabs()[2].getAttribute('style')).toContain('--layer-tone')
    expect(tabs()[3].textContent).toContain('&trans (passes L0)')
    const navigate = async (key: string, index: number) => {
      const current = button('.key-editor-tabs [aria-selected=true]')
      current.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await tick()
      const tab = tabs()[index]
      expect(document.activeElement).toBe(tab)
      expect(tab.tabIndex).toBe(0)
      expect(tab.getAttribute('aria-selected')).toBe('true')
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)
      expect(panel?.getAttribute('role')).toBe('tabpanel')
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id)
      expect(live()).toContain(`Editing L${index}`)
    }
    click(osTab)
    await navigate('ArrowRight', 1)
    expect(target.querySelector('.key-editor-modes')).toBeNull()
    expect(target.querySelector('.firmware-panel[hidden]')).toBeNull()
    expect(target.querySelector('.key-editor-empty')?.textContent).toContain('0 args · Behaviors')
    expect(identity()).not.toContain('CCW')
    await navigate('End', 4)
    expect(identity()).toContain('&none')
    const choices = () => [...target.querySelectorAll('[data-behavior-choice] button')].map(b => b.textContent?.trim())
    expect(choices()).toEqual(['&inc_dec_kp', '&trans'])
    flushSync(() => clickChip(target, '&trans'))
    click('.key-editor-revert')
    expect(identity()).toContain('&none')
    await navigate('ArrowLeft', 3)
    expect(target.querySelector('.key-editor-modes')).toBeNull()
    await navigate('ArrowLeft', 2)
    expect(identity()).toMatch(/L2 Raise.*CCW/)
    expect(button('[aria-label="Counter-clockwise"]').textContent).toContain('D')
    click('[aria-label="Clockwise"]')
    await navigate('Home', 0)
    expect(identity()).toContain('Encoder 1 · L0 Base · CW')
    expect(button('[aria-label="Clockwise"]').textContent).toContain('A')
    expect(button('[aria-label="Clockwise"]').getAttribute('aria-pressed')).toBe('true')
    click('.key-editor-cancel')
    expect(board.undoStack).toHaveLength(0)
  })

  it('toggles holds on individual encoder turns and hides them for custom two-argument behaviors', () => {
    openEncoder('&custom_turn C D')
    const shift = '.key-editor-holds button[aria-label^="LS hold"]'
    click(shift)
    expect(tabs()[0].textContent).toContain('&inc_dec_kp LC(A) LS(B)')
    select(2)
    expect(target.querySelector('.key-editor-holds')).toBeNull()
    expect(button('[aria-label="Counter-clockwise"]').getAttribute('aria-pressed')).toBe('true')
    select(0)
    expect(button(shift).classList.contains('active')).toBe(true)
    click(shift)
    click('[aria-label="Clockwise"]')
    click('.key-editor-holds button[aria-label^="LC hold"]')
    expect(tabs()[0].textContent).toContain('&inc_dec_kp A B')
    click('.key-editor-ok')
    expect(board.draftKeymap?.sensorBindings?.[0]).toEqual([parseKeyBinding('&inc_dec_kp A B')])
    expect(board.draftKeymap?.sensorBindings?.[2]).toEqual([parseKeyBinding('&custom_turn C D')])
  })

  it('restores CCW when configuring an omitted layer and blocks a missing CW even from another tab', () => {
    openEncoder()
    select(3)
    flushSync(() => clickChip(target, '&inc_dec_kp'))
    expect(button('[aria-label="Counter-clockwise"]').getAttribute('aria-pressed')).toBe('true')
    choose('Q')
    expect(tabs()[3].textContent).toContain('Incomplete')
    select(0)
    click('.key-editor-ok')
    expect(live()).toMatch(/CW and CCW.*L3 adjust_layer/)
    expect(tabs()[3].getAttribute('aria-selected')).toBe('true')
    expect(board.undoStack).toHaveLength(0)
    click('.key-editor-revert')
    expect(tabs()[3].textContent).toContain('&trans (passes L0)')
    expect(target.querySelector('.key-editor-modes')).toBeNull()
    click('.key-editor-ok')
    expect(board.draftKeymap?.sensorBindings?.[3]).toEqual([])
    expect(board.undoStack).toHaveLength(0)
  })

  it('reverts a custom layer independently and applies multiple turns from an unchanged tab with Enter', () => {
    openEncoder()
    choose('SEMI')
    select(1)
    flushSync(() => clickChip(target, '&trans'))
    expect(tabs()[1].textContent).toContain('● Edited')
    select(2)
    choose('Q')
    select(1)
    click('.key-editor-revert')
    expect(live()).toContain('Reverted L1 Lower')
    expect(tabs()[1].textContent).toContain('&rgb_encoder')
    expect(tabs()[1].textContent).not.toContain('Edited')
    expect(target.querySelector('.key-editor-count')?.textContent).toContain('2 layers · 0 OS characters staged')
    expect(board.undoStack).toHaveLength(0)
    tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    flushSync()
    expect(target.querySelector('.key-editor')).toBeNull()
    expect(board.draftKeymap?.sensorBindings?.map(row => row.map(encodeKeyBinding))).toEqual([
      ['&inc_dec_kp LC(A) SEMI'], ['&rgb_encoder'], ['&inc_dec_kp C LS(Q)'], [], ['&none']
    ])
    expect(bindings()).toEqual(Array(5).fill('&kp A'))
    expect(board.undoStack).toHaveLength(1)
  })

  it('navigates modes without applying and discards both drafts, including a picker edit', async () => {
    open(0, ['&kp A'], undefined, ['de'])
    choose('SEMI')
    button(firmwareTab).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await tick()
    expect(document.activeElement).toBe(button(osTab))
    expect(button(firmwareTab).tabIndex).toBe(-1)
    button(osTab).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    flushSync()
    const panel = target.querySelector('.os-characters')!
    expect(panel.textContent).toContain('binding not applied yet')
    expect(panel.textContent).toContain('Affects every key that sends SEMI')
    expect(panel.textContent).toContain('EV_KEY_SEMICOLON')
    expect(panel.textContent).toContain('VK_OEM')
    expect(panel.querySelector('[aria-modal]')).toBeNull()
    click(adapt('de', 2))
    click(slot('en', 1))
    click('.host-symbol-picker .clear-slot')
    expect(target.querySelector('.key-editor-count')?.textContent).toContain('1 layer · 2 OS characters staged')
    click(firmwareTab)
    click(osTab)
    expect(button(slot('en', 2)).dataset.keysym).toBe('dead_doubleacute')
    click('.key-editor-cancel')
    expect(bindings()).toEqual(['&kp A'])
    expect(board.userLayouts).toHaveLength(0)
    expect(board.undoStack).toHaveLength(0)
  })

  it('explains a profile switch and keeps both drafts until the original profile is restored', async () => {
    open(0, ['&kp A'])
    const original = board.activeProfileId('en')
    choose('Q')
    click(osTab)
    click(slot('en', 1))
    click('.clear-slot')
    await board.selectLanguageProfile('en', 'system-macos-us')
    click('.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.os-failure[role=alert]')?.textContent)
      .toMatch(/^Cancel and reopen the editor.*profile changed/i))
    expect(bindings()).toEqual(['&kp A'])
    expect(board.userLayouts).toHaveLength(0)
    await board.selectLanguageProfile('en', original)
    click('.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(bindings()).toEqual(['&kp Q'])
    expect(hostLevels(board.activeProfileId('en'), 'Q')?.keysyms[1]).toBe('NoSymbol')
  })

  it('keeps firmware staged on host failure and commits multiple HID keys on retry', async () => {
    open(0, ['&kp A', '&kp Q'], undefined, ['de'])
    choose('SEMI')
    click(osTab)
    click(adapt('de', 'all'))
    select(1)
    click(slot('de', 1))
    click('.clear-slot')
    board.hostRecoveryBusy = true
    click('.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.os-failure')).toBeTruthy())
    expect(bindings()).toEqual(['&kp A', '&kp Q'])
    expect(board.userLayouts).toHaveLength(0)
    board.hostRecoveryBusy = false
    click('.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(bindings()).toEqual(['&kp SEMI', '&kp Q'])
    expect(hostLevels(board.activeProfileId('en'), 'SEMI')?.keysyms[2]).toBe('dead_doubleacute')
    expect(hostLevels(board.activeProfileId('de'), 'Q')?.keysyms[1]).toBe('NoSymbol')
    expect(board.undoStack).toHaveLength(1)
  })

  it.each([0, 'all'] as const)('guards English service-key Adapt for %s and keeps firmware clean', async level => {
    open(0, ['&kp A', '&uc UC_DE_AE'], undefined, ['ru'])
    click(osTab)
    expect(target.querySelector('[data-unicode-guard="note"]')).toBeTruthy()
    click(adapt('ru', level))
    expect(target.querySelector('[data-unicode-guard="confirm"]')?.textContent).toContain('1 &uc key')
    expect(button('.key-editor-ok').disabled).toBe(true)
    click('[data-unicode-keep]')
    expect(button(slot('en', 0)).dataset.keysym).toBe('a')
    expect(button(slot('en', 1)).dataset.keysym).toBe(
      level === 'all' ? button(slot('ru', 1)).dataset.keysym : 'A'
    )
    click(adapt('ru', level))
    click('[data-unicode-override]')
    expect(board.userLayouts).toHaveLength(0)
    click('.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(hostLevels(board.activeProfileId('en'), 'A')?.glyphs[0]).toBe('ф')
    expect(board.undoStack).toHaveLength(0)
  })

  it('restores the original service key on Keep after a confirmed override', async () => {
    open(0, ['&kp A', '&uc UC_DE_AE'], undefined, ['ru'])
    click(osTab)
    click(adapt('ru', 'all'))
    click('[data-unicode-override]')
    expect(button(slot('en', 0)).dataset.keysym).toBe(button(slot('ru', 0)).dataset.keysym)
    click(slot('en', 0))
    click('.clear-slot')
    click('[data-unicode-keep]')
    expect(button(slot('en', 0)).dataset.keysym).toBe('a')
    expect(button(slot('en', 1)).dataset.keysym).toBe(button(slot('ru', 1)).dataset.keysym)
    click(adapt('ru', 0))
    expect(target.querySelector('[data-unicode-guard="confirm"]')).toBeTruthy()
    click('[data-unicode-keep]')
    click('.key-editor-ok')
    await vi.waitFor(() => expect(target.querySelector('.key-editor')).toBeNull())
    expect(hostLevels(board.activeProfileId('en'), 'A')?.glyphs.slice(0, 2)).toEqual(['a', 'Ф'])
    expect(board.undoStack).toHaveLength(0)
  })

  it('rechecks earlier OS edits when another layer stages a Unicode binding', async () => {
    open(0, ['&kp A', '&kp B'], undefined, ['ru'])
    click(osTab)
    click(adapt('ru', 0))
    await tick()
    click(firmwareTab)
    select(1)
    clickChip(target, '&uc')
    flushSync()
    click('[data-unicode-alias="UC_DE_OE"]')
    expect(board.unicodeKeyCount).toBe(0)
    click('.key-editor-ok')
    expect(target.querySelector('[data-unicode-guard="confirm"]')?.textContent).toContain('1 &uc key')
    click('[data-unicode-keep]')
    await tick()
    expect(target.querySelector('.key-editor-count')?.textContent).toContain('0 OS characters staged')
    click('.key-editor-cancel')
    expect(bindings()).toEqual(['&kp A', '&kp B'])
    expect(board.userLayouts).toHaveLength(0)
  })

  it('selects the keycap pair, swaps columns and offers an explanation for firmware-only keys', () => {
    open(0, ['&kp A', '&kp BSPC', '&mo 1', '&trans', '&uc UC_DE_AE'], undefined, ['de', 'ru'])
    click(osTab)
    expect(button(osTab).textContent).toContain('EN · RU')
    const left = target.querySelector<HTMLSelectElement>('[aria-label="Left language column"]')!
    left.value = 'de'
    left.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    expect(button(osTab).textContent).toContain('DE · RU')
    for (const index of [1, 2, 3, 4]) {
      select(index)
      const panel = target.querySelector('.os-characters')!
      expect(panel.textContent).toContain('Choose an underlined OS-mapped character key on Firmware to edit its OS layout.')
      expect(panel.querySelector('.key-editor-mapped')?.textContent).toBe('OS-mapped')
      expect(target.querySelector('.decode-table')).toBeNull()
    }
  })

  it('marks plain and modifier-wrapped character choices as OS-mapped, including in tooltips', () => {
    prepareBoard()
    const mapped = ['LBKT', 'LS(LBKT)', 'RA(RS(LBKT))', 'COLON']
    const unmapped = ['BSPC', 'C_VOL_UP', 'LS(C_VOL_UP)']
    const list = normalizeZmkKeycodes([...mapped, ...unmapped].map(code => ({ names: [code] })))
    board.definitions = {
      behaviours: getBehaviorCatalog(),
      keycodes: { list, byCode: Object.fromEntries(list.map(key => [key.code, key])) }
    }
    board.layout = [{ x: 0, y: 0 }]
    board.draftKeymap = { layers: [[parseKeyBinding('&kp LBKT')]] }
    view = mount(EditorKeyboardHarness, { target })
    flushSync()
    click('.key .layer-slot')
    click('[data-band="punct"] .key-editor-codes-toggle')

    const choices = [...target.querySelectorAll<HTMLButtonElement>('.key-editor-values .key-editor-choice')]
    for (const code of [...mapped, ...unmapped]) {
      const choice = choices.find(item => item.title.split(/\s/, 1)[0] === code)
      expect(choice?.classList.contains('os-mapped'), code).toBe(mapped.includes(code))
      expect(choice?.title.includes('OS-mapped'), code).toBe(mapped.includes(code))
    }
  })

  it('only tints layer tabs while Colors is on', () => {
    open()
    expect(tabs()[1].style.getPropertyValue('--layer-tone')).toBe('')
    board.layerTonesOn = true
    flushSync()
    expect(tabs()[1].style.getPropertyValue('--layer-tone')).toBe('var(--layer-tone-1)')
  })

  it.each([true, false])('uses visible staggered rows for position (row metadata %s)', withRows => {
    prepareBoard()
    board.initCatalogs()
    board.layout = [
      { x: 0, y: -1, row: -1, absent: true },
      { x: 0, y: withRows ? 0.65 : 0.3, row: 0 },
      { x: 1, y: 0, row: 0 },
      { x: 0, y: 1.3, row: 1 },
      { x: 0, y: 2, row: 2 },
      { x: 1, y: 2.3, row: 2 },
      { x: 1, y: 4, row: 3, absent: true }
    ].map(key => withRows ? key : { ...key, row: undefined })
    board.draftKeymap = { layers: [board.layout.map(() => parseKeyBinding('&kp A'))] }
    view = mount(EditorKeyboardHarness, { target })
    flushSync()
    for (const [position, label] of [
      [1, 'Key 1 Top-left · Row 1'], [3, 'Key 3 Middle-left · Row 2'], [4, 'Key 4 Bottom-left · Row 3']
    ]) {
      click(`.key:nth-child(${position}) .layer-slot`)
      expect(target.querySelector('.key-editor-identity')?.textContent).toContain(label)
      click('.key-editor-cancel')
    }
  })

  it('labels absent scheme keys beyond the physical rows as Top and Bottom', () => {
    prepareBoard()
    board.initCatalogs()
    board.schemeMode = true
    board.layout = [0, 1, 2, 3].map(row => ({ x: 0, y: row, row, col: 0, absent: row === 0 || row === 3 }))
    board.draftKeymap = { layers: [board.layout.map(() => parseKeyBinding('&none'))] }
    view = mount(EditorKeyboardHarness, { target })
    flushSync()
    for (const [position, label] of [[1, 'Key 0 Top'], [4, 'Key 3 Bottom']]) {
      click(`.key:nth-child(${position}) .layer-slot`)
      expect(target.querySelector('.key-editor-identity')?.textContent).toContain(label)
      click('.key-editor-cancel')
    }
  })

  it('pads missing bindings on short layers without discarding other edits', () => {
    prepareBoard()
    board.initCatalogs()
    board.layout = [0, 1, 2].map(x => ({ x, y: 0 }))
    board.draftKeymap = {
      layers: [['&kp A', '&kp B', '&kp C'], ['&kp D']].map(row => row.map(parseKeyBinding))
    }
    view = mount(EditorKeyboardHarness, { target })
    flushSync()
    click('.key:nth-child(3) .layer-slot[data-layer="0"]')
    choose('Q')
    select(1)
    clickChip(target, '&kp')
    flushSync()
    choose('W')
    click('.key-editor-ok')
    expect(board.draftKeymap.layers.map(row => row.map(encodeKeyBinding))).toEqual([
      ['&kp A', '&kp B', '&kp Q'], ['&kp D', '&none', '&kp W']
    ])
    expect(board.undoStack).toHaveLength(1)
  })

  function setTiming(field: 'term' | 'flavor', value: string) {
    const input = target.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-hold-tap-${field}]`)!
    input.value = value
    if (input instanceof HTMLSelectElement) {
      // happy-dom 15 lacks option :checked, which Svelte uses for bind:value.
      const query = input.querySelector.bind(input)
      const spy = vi.spyOn(input, 'querySelector').mockImplementation(selector =>
        selector === ':checked' ? input.selectedOptions[0] : query(selector))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      spy.mockRestore()
    } else {
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    flushSync()
  }

  const timing = { code: '&mt', override: true, tappingTermMs: 200, flavor: 'balanced' }

  it('replays only the remaining layer’s timing fields after a revert', () => {
    open(0, ['&mt LCTRL A', '&mt LCTRL B'], [timing])
    setTiming('term', '250')
    select(1)
    setTiming('flavor', 'tap-preferred')
    select(0)
    click('.key-editor-revert')
    expect(target.querySelector<HTMLInputElement>('[data-hold-tap-term]')?.value).toBe('200')
    expect(tabs()[0].textContent).not.toContain('Edited')
    expect(tabs()[1].textContent).toContain('Edited')
    click('.key-editor-ok')
    expect(board.draftKeymap?.holdTaps).toEqual([{ ...timing, flavor: 'tap-preferred' }])
    expect(board.undoStack).toHaveLength(1)
  })

  it('clears Edited when timing returns to the original value', () => {
    open(0, ['&mt LCTRL A'], [timing])
    setTiming('term', '250')
    expect(tabs()[0].textContent).toContain('Edited')
    setTiming('term', '200')
    expect(tabs()[0].textContent).not.toContain('Edited')
    expect(button('.key-editor-revert').disabled).toBe(true)
    click('.key-editor-ok')
    expect(board.undoStack).toHaveLength(0)
  })

  it.each(['revert', 'change behaviour'])('clears a sibling timing edit that now matches baseline on %s', action => {
    open(0, ['&mt LCTRL A', '&mt LCTRL B'], [timing])
    setTiming('term', '250')
    select(1)
    setTiming('term', '200')
    expect(tabs()[1].textContent).toContain('Edited')
    select(0)
    if (action === 'revert') click('.key-editor-revert')
    else {
      clickChip(target, '&none')
      flushSync()
    }
    expect(tabs()[1].textContent).not.toContain('Edited')
    select(1)
    expect(button('.key-editor-revert').disabled).toBe(true)
    click('.key-editor-ok')
    expect(board.draftKeymap?.holdTaps).toEqual([timing])
    expect(board.undoStack).toHaveLength(action === 'revert' ? 0 : 1)
  })

  it('drops the previous hold-tap timing when switching behaviour and preserves sibling edits', () => {
    open(0, ['&mt LCTRL A', '&mt LCTRL B'], [timing])
    setTiming('term', '250')
    select(1)
    setTiming('flavor', 'tap-preferred')
    select(0)
    clickChip(target, '&none')
    flushSync()
    click('.key-editor-ok')
    expect(bindings()).toEqual(['&none', '&mt LCTRL B'])
    expect(board.draftKeymap?.holdTaps).toEqual([{ ...timing, flavor: 'tap-preferred' }])
  })

  it.each([['&kp A'], ['&kp A', '&trans']].map(layers => ({ layers })))(
    'keeps the visible action name and describes incomplete or invalid input for $layers',
    ({ layers }) => {
      open(0, layers)
      const apply = button('.key-editor-ok')
      const checkAction = (reason: RegExp) => {
        const name = document.getElementById(apply.getAttribute('aria-labelledby')!)!
        expect(apply.contains(name)).toBe(true)
        expect(name.textContent).toBe(layers.length > 1 ? 'Apply all' : 'Apply')
        expect(document.getElementById(apply.getAttribute('aria-describedby')!)?.textContent).toMatch(reason)
      }
      clickChip(target, '&mt')
      flushSync()
      checkAction(/finish/i)
      clickChip(target, '&uc')
      flushSync()
      expect(apply.disabled).toBe(true)
      checkAction(/Unicode/)
      click('.key-editor-revert')
      expect(apply.hasAttribute('aria-describedby')).toBe(false)
    }
  )

  it('starts on the clicked layer and exposes every binding, hidden layers and host output', async () => {
    open(1)
    await tick()
    expect(target.querySelector('.key-editor-identity')?.textContent).toContain('Key 0 Top-left · Row 1 · Col 1 · Left hand')
    expect(target.querySelector('.key-editor-preview')).toBeNull()
    expect(target.querySelectorAll('#key-editor-binding')).toHaveLength(1)
    expect(output()).toContain('OS-mapped')
    expect(output()).toContain('bB')
    const letter = button('.key-editor-choice[title^="Q —"]')
    expect(letter.title).toContain('OS-mapped')
    expect(letter.classList.contains('os-mapped')).toBe(true)
    expect(target.querySelector('.key-editor-mapping')?.textContent).toContain('&kp')
    expect(tabs()[1].textContent).toContain('Raise')
    expect(tabs()[1].getAttribute('role')).toBe('tab')
    expect(tabs()[1].parentElement?.getAttribute('role')).toBe('tablist')
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true')
    expect(tabs()[2].getAttribute('aria-label')).toContain('hidden on board')
    expect(tabs()[2].querySelector('[title="Hidden on board"]')?.textContent).toBe('⊘')
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
      for (const key of ['ArrowRight', 'Tab']) {
        const event = new KeyboardEvent('keydown', {
          key, shiftKey: key === 'Tab', [modifier]: true, bubbles: true, cancelable: true
        })
        tabs()[1].dispatchEvent(event)
        await tick()
        expect(event.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(tabs()[1])
      }
    }
    expect(tabs()[4].textContent).toContain('&trans (passes L0)')
    expect(target.querySelector('.key-editor [role="tab"] button, [role="tablist"] .key-editor-revert')).toBeNull()
    expect(target.querySelector('.key-editor-footer .key-editor-ok')?.textContent).toContain('Apply all')
    for (const [key, index, status] of [
      ['ArrowRight', 2, 'Unicode macro'], ['ArrowRight', 3, 'Firmware only'],
      ['End', 5, 'Firmware only'], ['Home', 0, 'OS-mapped'], ['ArrowLeft', 5, 'Firmware only']
    ] as const) {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await tick()
      expect(output()).toContain(status)
      const hint = target.querySelector('.key-editor-mapping')?.textContent
      expect(hint).toContain(bindings()[index].split(' ')[0])
      const active = tabs()[index]
      expect(document.activeElement).toBe(active)
      expect(tabs().filter(tab => tab.tabIndex === 0)).toEqual([active])
      expect(live()).toContain(`L${index}`)
      const panel = target.querySelector('.key-editor [role="tabpanel"]')!
      expect(panel.id).toBe(active.getAttribute('aria-controls'))
      expect(panel.getAttribute('aria-labelledby')).toBe(active.id)
    }
  })

  it('distinguishes identical bindings by physical position and keeps focus on the active tab', async () => {
    open(0, ['&kp A', '&kp A'])
    click('.key-editor-cancel')
    click('.key:nth-child(2) .layer-slot[data-layer="1"]')
    await tick()
    expect(target.querySelector('.key-editor-identity')?.textContent).toContain('Key 1 Top-right')
    expect(document.activeElement).toBe(tabs()[1])
    const apply = button('.key-editor-ok')
    apply.focus()
    apply.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(tabs()[1])
    choose('Q')
    click('.key-editor-ok')
    expect(bindings()).toEqual(['&kp A', '&kp A'])
    expect(encodeKeyBinding(board.draftKeymap!.layers[1][1])).toBe('&kp Q')
  })

  it('reverts only the active layer and commits the remaining drafts as one undo step', () => {
    open()
    const before = bindings()
    choose('Q')
    expect(output()).toContain('qQ')
    select(1)
    choose('W')
    select(4)
    clickChip(target, '&none')
    flushSync()
    expect(bindings()).toEqual(before)
    expect(target.querySelector('.key-editor-count')?.textContent).toContain('3 layers · 0 OS characters staged')
    select(1)
    expect(tabs()[1].textContent).toContain('● Edited')
    click('.key-editor-revert')
    expect(live()).toContain('Reverted L1 Raise')
    expect(tabs()[1].textContent).toContain('&kp B')
    expect(button('.key-editor-revert').disabled).toBe(true)
    select(0)
    expect(target.querySelector('#key-editor-binding')?.textContent).toBe('&kp Q')
    click('.key-editor-ok')
    expect(bindings()).toEqual(before.with(0, '&kp Q').with(4, '&none'))
    expect(board.undoStack).toHaveLength(1)
    expect(board.draftKeymap!.layers.every(row => encodeKeyBinding(row[1]) === '&kp A')).toBe(true)
    board.undo()
    expect(bindings()).toEqual(before)
  })

  it('discards all edits on Cancel or Escape and creates no undo entry', () => {
    open()
    const before = bindings()
    choose('Q')
    select(1)
    choose('W')
    click('.key-editor-cancel')
    click('.key .layer-slot[data-layer="0"]')
    expect(target.querySelector('.key-editor-edited')).toBeNull()
    choose('X')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    flushSync()
    expect(tabs()).toHaveLength(0)
    expect(bindings()).toEqual(before)
    expect(board.undoStack).toHaveLength(0)
  })

  it('blocks partial drafts on other layers and keeps invalid Unicode input until reverted', () => {
    open()
    choose('Q')
    select(1)
    clickChip(target, '&mt')
    flushSync()
    select(0)
    click('.key-editor-ok')
    expect(live()).toContain('Finish or revert L1')
    expect(board.undoStack).toHaveLength(0)
    click('.key-editor-revert')
    select(2)
    const field = () => target.querySelector<HTMLInputElement>('[aria-label^="Normal Unicode"]')!
    field().value = 'U+D800'
    field().dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(button('.key-editor-ok').disabled).toBe(true)
    select(0)
    click('.key-editor-ok')
    expect(live()).toContain('Finish or revert L2')
    expect(field().value).toBe('U+D800')
    click('.key-editor-revert')
    expect(button('.key-editor-ok').disabled).toBe(false)
    expect(tabs()[2].textContent).toContain('UC_DE_AE')
    click('.key-editor-ok')
    expect(bindings().slice(0, 3)).toEqual(['&kp Q', '&kp B', '&uc UC_DE_AE'])
  })

  it('keeps timing, HSB and Unicode drafts together until Enter', () => {
    open()
    click('[data-behavior-preset="&as"]')
    choose('Q')
    const term = target.querySelector<HTMLInputElement>('[data-hold-tap-term]')!
    term.value = '275'
    term.dispatchEvent(new Event('input', { bubbles: true }))
    term.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    select(1)
    click('[data-rgblayer-layer="2"]')
    const swatch = target.querySelector<HTMLInputElement>('[data-rgblayer-color="2"] input')!
    swatch.value = '#ff0000'
    swatch.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    select(2)
    click('[data-unicode-alias="UC_DE_OE"]')
    select(0)
    expect(target.querySelector<HTMLInputElement>('[data-hold-tap-term]')?.value).toBe('275')
    expect(board.draftKeymap?.holdTaps).toBeUndefined()
    expect(board.undoStack).toHaveLength(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    flushSync()
    expect(bindings().slice(0, 3)).toEqual(['&as LS(Q) Q', '&rgblayer 2 RGB_COLOR_HSB(0,255,255)', '&uc UC_DE_OE'])
    expect(board.draftKeymap?.holdTaps).toMatchObject([{ code: '&as', tappingTermMs: 275 }])
    expect(board.draftKeymap?.rgbLayerRecipe).toBe(true)
    expect(board.undoStack).toHaveLength(1)
  })

  it('does not publish abandoned presets or reverted recipes', () => {
    open()
    click('[data-behavior-preset="&as"]')
    const term = target.querySelector<HTMLInputElement>('[data-hold-tap-term]')!
    term.value = '250'
    term.dispatchEvent(new Event('input', { bubbles: true }))
    term.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    clickChip(target, '&none')
    flushSync()
    select(1)
    click('[data-rgblayer-layer="2"]')
    click('.key-editor-revert')
    click('.key-editor-ok')
    expect(bindings().slice(0, 2)).toEqual(['&none', '&kp B'])
    expect(board.draftKeymap?.holdTaps).toBeUndefined()
    expect(board.draftKeymap?.rgbLayerRecipe).toBeUndefined()
  })

  it('drops shared timing changes on Cancel and does not apply when Enter targets a footer control', () => {
    open(0, ['&mt LCTRL A', '&kp B'])
    const term = target.querySelector<HTMLInputElement>('[data-hold-tap-term]')!
    term.value = '235'
    term.dispatchEvent(new Event('input', { bubbles: true }))
    term.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    expect(tabs()[0].textContent).toContain('Edited')
    button('.key-editor-cancel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    flushSync()
    expect(board.undoStack).toHaveLength(0)
    click('.key-editor-cancel')
    expect(board.draftKeymap?.holdTaps).toBeUndefined()
    expect(board.undoStack).toHaveLength(0)
  })
})
