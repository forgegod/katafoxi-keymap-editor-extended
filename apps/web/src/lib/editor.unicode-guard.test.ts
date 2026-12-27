import { createHostDraft } from './components/KeyEditor/host-draft.svelte'
import { beforeEach, describe, expect, it } from 'vitest'
import { addHostLanguage, hostLayout, parseKeyBinding } from '@keymap-editor/keymap-core'
import { editor } from './editor.svelte.js'
import { clearHostLayoutStore } from './host-layout-store'

function useKeymap(...codes: string[]) {
  editor.draftKeymap = { layer_names: ['default'], layers: [codes.map(parseKeyBinding)] }
}

function baseGlyph(language: 'en' | 'ru', zmk: string, level = 0) {
  return hostLayout(editor.activeProfileId(language))?.byZmk.get(zmk)?.glyphs[level]
}

describe('editor &uc service-key guard', () => {
  beforeEach(async () => {
    editor.resetForTests()
    await clearHostLayoutStore()
    await editor.restoreHostProfiles()
  })

  it('counts &uc keys in the draft', () => {
    expect(editor.unicodeKeyCount).toBe(0)
    useKeymap('&uc UC_DE_AE', '&kp A', '&uc 0xE4 0')
    expect(editor.unicodeKeyCount).toBe(2)
  })

  it('holds back an unshifted English service-cell edit until confirmed', async () => {
    useKeymap('&uc UC_DE_AE')
    const draft = createHostDraft(editor.hostLegend, () => editor.unicodeKeyCount)
    const edit = { language: 'en', zmk: 'N1', patch: { 0: 'exclam', 1: 'A' } } as const
    expect(draft.stage(edit)).toBe(false)
    expect(draft.pending?.required).toBe('1')
    expect(draft.count).toBe(0)
    draft.resolve(false)
    expect(draft.count).toBe(1)
    expect(draft.levels('en', 'N1').slice(0, 2)).toEqual(['1', 'A'])
    expect(draft.stage(edit)).toBe(false)
    draft.resolve(true)
    expect(draft.count).toBe(2)
    expect(baseGlyph('en', 'N1')).toBe('1')
    expect(draft.recheck()).toBe(false)
    expect(await draft.apply()).toBe(true)
    expect(baseGlyph('en', 'N1')).toBe('!')
    expect(baseGlyph('en', 'N1', 1)).toBe('A')
  })

  it('clears only the matching service prompt when editing or reverting the base level', () => {
    const draft = createHostDraft(addHostLanguage(editor.hostLegend, 'ru'), () => 1)
    const key = { language: 'en', zmk: 'A' } as const
    expect(draft.stage({ ...key, patch: { 0: 'x' } })).toBe(false)
    draft.stage({ ...key, language: 'ru', patch: { 0: 'x' } })
    draft.stage({ ...key, zmk: 'Q', patch: { 0: 'y' } })
    draft.stage({ ...key, patch: { 1: 'X' } })
    expect(draft.pending?.edit.patch[0]).toBe('x')
    draft.stage({ ...key, patch: { 0: 'a' } })
    expect(draft.pending).toBeNull()
    expect(draft.levels('en', 'A').slice(0, 2)).toEqual(['a', 'X'])
  })

  it('keeps safe levels and scopes an override to the confirmed language, key and value', () => {
    const draft = createHostDraft(addHostLanguage(editor.hostLegend, 'ru'), () => 1)
    const key = { language: 'en', zmk: 'A' } as const
    draft.stage({ ...key, patch: { 0: 'x', 1: 'X', 2: 'y', 3: 'Y' } })
    draft.resolve(false)
    expect(draft.levels('en', 'A')).toEqual(['a', 'X', 'y', 'Y'])
    expect(draft.stage({ ...key, patch: { 0: 'x' } })).toBe(false)
    draft.resolve(true)
    draft.stage({ ...key, language: 'ru', patch: { 0: 'z' } })
    expect(draft.recheck()).toBe(false)
    expect(draft.stage({ ...key, patch: { 0: 'y' } })).toBe(false)
    draft.stage({ ...key, patch: { 0: 'x' } })
    expect(draft.pending).toBeNull()
  })

  it('rechecks all English service keys if &uc is staged later', () => {
    let count = 0
    const draft = createHostDraft(editor.hostLegend, () => count)
    for (const zmk of [...'ABCDEFU', ...[...'0123456789'].map(n => 'N' + n)]) {
      expect(draft.stage({ language: 'en', zmk, patch: { 0: 'NoSymbol', 2: 'dead_acute' } })).toBe(true)
    }
    count++
    for (let i = 0; i < 17; i++) {
      expect(draft.recheck()).toBe(true)
      draft.resolve(false)
    }
    expect(draft.recheck()).toBe(false)
    expect(draft.count).toBe(17)
    expect(editor.userLayouts).toHaveLength(0)
  })

  it('allows national, shifted, non-service and required characters', () => {
    const draft = createHostDraft(addHostLanguage(editor.hostLegend, 'ru'), () => 1)
    expect(draft.stage({ language: 'ru', zmk: 'A', patch: { 0: 'Cyrillic_ya' } })).toBe(true)
    expect(draft.stage({ language: 'en', zmk: 'A', patch: { 0: 'a', 1: 'b', 2: 'c' } })).toBe(true)
    expect(draft.stage({ language: 'en', zmk: 'G', patch: { 0: 'Greek_gamma' } })).toBe(true)
    expect(draft.pending).toBeNull()
  })
})
