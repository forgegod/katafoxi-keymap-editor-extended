import {
  hostSymbolShelves,
  type HostLanguageId
} from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editor } from '../editor.svelte.js'
import { clearHostLayoutStore } from '../host-layout-store'
import HostSymbolPicker, { hostSymbolExpandedByLanguage } from './HostSymbolPicker.svelte'

function catalog(): HTMLElement | null {
  return document.querySelector('section[aria-label="Host symbol catalog"]')
}

describe('HostSymbolPicker', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(async () => {
    editor.resetForTests()
    hostSymbolExpandedByLanguage.clear()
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
    modalRoot?.remove()
    target?.remove()
    editor.resetForTests()
    hostSymbolExpandedByLanguage.clear()
    vi.restoreAllMocks()
  })

  function mountPicker(
    language: HostLanguageId = 'en',
    handlers: { onPick?: (text: string) => void } = {}
  ) {
    const onPick = handlers.onPick ?? vi.fn()
    view = mount(HostSymbolPicker, {
      target,
      props: {
        language,
        onPick
      }
    })
    flushSync()
    return { onPick }
  }

  it('renders open shelves and keeps collapsed glyphs out of the tree until expanded', () => {
    mountPicker('en')
    const dialog = catalog()
    expect(dialog).toBeInstanceOf(HTMLElement)

    const shelves = hostSymbolShelves('en')
    const openIds = shelves.filter(shelf => shelf.open).map(shelf => shelf.id)
    const collapsed = shelves.find(shelf => !shelf.open)
    expect(collapsed).toBeDefined()
    if (!collapsed) throw new Error('expected a collapsed shelf')

    for (const id of openIds) {
      expect(dialog?.querySelector(`[data-shelf="${id}"][data-open="true"]`)).toBeInstanceOf(
        HTMLElement
      )
    }

    const sample = collapsed.entries[0]
    expect(sample).toBeDefined()
    const label = sample.dead
      ? `Dead key ${sample.glyph} ${sample.keysym}`
      : sample.glyph
        ? `${sample.glyph} ${sample.keysym}`
        : sample.keysym
    expect(
      dialog?.querySelector(`button.glyph[aria-label="${CSS.escape(label)}"]`)
    ).toBeNull()

    const toggle = dialog?.querySelector(
      `[data-shelf="${collapsed.id}"] .shelf-toggle`
    ) as HTMLButtonElement | null
    expect(toggle).toBeInstanceOf(HTMLButtonElement)
    toggle?.click()
    flushSync()

    expect(
      dialog?.querySelector(`button.glyph[aria-label="${CSS.escape(label)}"]`)
    ).toBeInstanceOf(HTMLButtonElement)
  })

  it('picks a glyph value and a modifier keysym name', () => {
    const { onPick } = mountPicker('en')
    const dialog = catalog()
    const glyph = dialog?.querySelector('button.glyph[aria-label="a a"]')
    expect(glyph).toBeInstanceOf(HTMLButtonElement)
    ;(glyph as HTMLButtonElement).click()
    flushSync()
    expect(onPick).toHaveBeenCalledWith('a')

    const noSymbol = dialog?.querySelector('button.glyph[aria-label="NoSymbol"]')
    expect(noSymbol).toBeInstanceOf(HTMLButtonElement)
    ;(noSymbol as HTMLButtonElement).click()
    flushSync()
    expect(onPick).toHaveBeenCalledWith('NoSymbol')
  })

  it('shows 46 symbols and dingbats with the Unicode hint only while expanded', () => {
    mountPicker('en')
    const shelf = catalog()?.querySelector('[data-shelf="emoji"]')
    const toggle = shelf?.querySelector<HTMLButtonElement>('.shelf-toggle')
    if (!shelf || !toggle) throw new Error('expected a symbols and dingbats shelf')

    expect(toggle.textContent?.trim()).toBe('Symbols & dingbats')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(shelf.querySelector('[role="note"]')).toBeNull()
    expect(shelf.querySelectorAll('button.glyph')).toHaveLength(0)

    toggle.click()
    flushSync()

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(shelf.querySelector('[role="note"]')?.textContent?.trim()).toBe(
      'Host X11 symbols only (Windows .klc drops characters above U+FFFF). For modern emojis, click a key and use &uc (Unicode) where supported.'
    )
    const glyphs = Array.from(shelf.querySelectorAll('button.glyph'), button =>
      button.textContent?.trim()
    )
    expect(glyphs).toHaveLength(46)
    expect(glyphs[0]).toBe('☎')
    expect(glyphs.at(-1)).toBe('🄯')
    expect(glyphs.join('')).not.toMatch(/[\p{Co}\p{Noncharacter_Code_Point}]/u)

    toggle.click()
    flushSync()

    expect(shelf.querySelector('[role="note"]')).toBeNull()
    expect(shelf.querySelectorAll('button.glyph')).toHaveLength(0)
  })

  it('picks dead accents by keysym, not the spacing glyph', () => {
    const { onPick } = mountPicker('fr')
    const dialog = catalog()
    const dead = dialog?.querySelector(
      'button.glyph[aria-label="Dead key ^ dead_circumflex"]'
    )
    expect(dead).toBeInstanceOf(HTMLButtonElement)
    ;(dead as HTMLButtonElement).click()
    flushSync()
    expect(onPick).toHaveBeenCalledWith('dead_circumflex')
  })

  it('keeps an expanded collapsed shelf after remount', () => {
    mountPicker('en')
    const collapsed = hostSymbolShelves('en').find(shelf => !shelf.open)
    expect(collapsed).toBeDefined()
    if (!collapsed) throw new Error('expected a collapsed shelf')
    const toggle = catalog()?.querySelector(
      `[data-shelf="${collapsed.id}"] .shelf-toggle`
    ) as HTMLButtonElement
    toggle.click()
    flushSync()
    if (view) unmount(view)
    view = undefined
    flushSync()

    mountPicker('en')
    expect(
      catalog()?.querySelector(`[data-shelf="${collapsed.id}"][data-open="true"]`)
    ).toBeInstanceOf(HTMLElement)
  })
})
