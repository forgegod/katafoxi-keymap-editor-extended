import { flushSync, mount, unmount } from 'svelte'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addHostLanguage,
  hostLevels,
  removeHostLanguage,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { editor } from './editor.svelte.js'
import HostBasicGaps from './components/HostBasicGaps.svelte'
import HostProfileBar from './components/HostProfileBar.svelte'

function km(code: string, keyboard = 'board-a'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

const layout = [{ x: 0, y: 0, row: 0, col: 0 }]

it('keeps both host status regions mounted through a first edit and return to the system profile', async () => {
  editor.resetForTests()
  const system = editor.activeProfileId('en')
  const target = document.createElement('div')
  const gaps = mount(HostBasicGaps, { target })
  const profile = mount(HostProfileBar, { target })
  try {
    flushSync()
    const [missing, note] = target.querySelectorAll('[role=status]')
    expect(missing?.textContent).toBe('')
    expect(note?.textContent).toBe('')
    await editor.setHostKeyLevels('en', 'A', { 0: 'x', 1: 'X' })
    flushSync()
    expect(missing.textContent).toContain('Missing')
    expect(note.textContent).toContain('Custom OS layout')
    await editor.selectLanguageProfile('en', system)
    flushSync()
    expect(target.querySelectorAll('[role=status]')[0]).toBe(missing)
    expect(target.querySelectorAll('[role=status]')[1]).toBe(note)
    expect(missing.textContent).toBe('')
    expect(note.textContent).toBe('')
  } finally {
    await unmount(gaps)
    await unmount(profile)
  }
})

it('reverts an orphaned macOS copy to the same language’s built-in Option level', async () => {
  editor.resetForTests()
  editor.hostLegend = addHostLanguage(editor.hostLegend, 'de')
  await editor.selectLanguageProfile('de', 'system-macos-de')
  const source = await editor.ensureEditableUserHostLayout('de')
  editor.beginCopyHostProfile('de')
  expect(await editor.confirmHostProfileName('German copy')).toBeNull()
  const copy = editor.activeProfileId('de')
  expect(editor.hostOriginId('de')).toBe(source)
  await editor.setHostKeyLevel('de', 'L', 2, 'Ω')
  expect(hostLevels(copy, 'L')?.glyphs[2]).toBe('Ω')

  editor.beginDeleteHostProfile('de', source)
  await editor.deleteActiveHostProfile()
  expect(editor.hostOriginId('de')).toBe('system-macos-de')
  await editor.revertHostKeyLevel('de', 'L', 2)
  expect(hostLevels(copy, 'L')?.glyphs[2]).toBe('@')
})

describe('editor legend hover clear', () => {
  beforeEach(() => {
    editor.resetForTests()
  })

  it('clears hover when selecting another keyboard', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A', 'board-a')
    })
    editor.legendHover = { kind: 'layer', layer: 0 }
    expect(editor.legendHover).not.toBeNull()

    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('B', 'board-b')
    })

    expect(editor.legendHover).toBeNull()
  })

  it('clears hover on clearLoadedKeymap (logout)', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.legendHover = { kind: 'altGr' }

    editor.clearLoadedKeymap()

    expect(editor.legendHover).toBeNull()
    expect(editor.draftKeymap).toBeNull()
  })
})

describe('editor multilangView host-legend invariant', () => {
  beforeEach(() => {
    editor.resetForTests()
  })

  it('clears multilangView when host columns drop below three', () => {
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
    editor.multilangView = true
    expect(editor.multilangViewOn).toBe(true)

    editor.hostLegend = removeHostLanguage(editor.hostLegend, 'uk')
    expect(editor.hostLegend.columns).toHaveLength(2)
    expect(editor.multilangView).toBe(false)
    expect(editor.multilangViewOn).toBe(false)
  })
})
