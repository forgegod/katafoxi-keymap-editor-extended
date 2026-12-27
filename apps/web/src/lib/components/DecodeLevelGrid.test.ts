import { addHostLanguage, assignHostLanguageLayout, composeLegendDecode, parseKeyBinding } from '@keymap-editor/keymap-core'
import { flushSync, mount, tick, unmount } from 'svelte'
import { expect, it, vi } from 'vitest'
import { editor } from '../editor.svelte'
import { createHostDraft } from './KeyEditor/host-draft.svelte'
import DecodeLevelGrid from './DecodeLevelGrid.svelte'

it.each(['linux', 'macos'])('offers populated sources and restores focus after dead-key Adapt onto %s', async os => {
  editor.resetForTests()
  const languages = addHostLanguage(editor.hostLegend, 'de')
  const view = os === 'macos' ? assignHostLanguageLayout(languages, 'en', 'system-macos-us') : languages
  const draft = createHostDraft(view, () => 0)
  const target = document.createElement('div')
  document.body.appendChild(target)
  const announce = vi.fn()
  const component = mount(DecodeLevelGrid, { target, props: {
    view, draft, zmk: 'SEMI', pair: ['en', 'de'], initialLevel: 0, unicodeCount: 0,
    card: composeLegendDecode(parseKeyBinding('&kp SEMI'), view), announce
  } })
  try {
    flushSync()
    const arrow = '.adapt[data-level="2"]'
    expect(target.querySelectorAll(arrow)).toHaveLength(os === 'macos' ? 2 : 1)
    const copy = target.querySelector<HTMLButtonElement>(arrow + '[data-from="de"]')!
    expect(copy.getAttribute('aria-label')).toContain(os === 'macos' ? 'to EN ⌥' : 'to EN R⌥')
    copy.click()
    await tick()
    expect(draft.levels('en', 'SEMI')[2]).toBe('dead_doubleacute')
    expect(target.querySelector(arrow)).toBeNull()
    expect(target.querySelector('[role=alert]')?.textContent ?? '').toBe(
      os === 'macos' ? 'macOS exports dead keys as literal accent marks.' : ''
    )
    expect(document.activeElement).toBe(target.querySelector('[data-host-edit][data-language=en][data-level="2"]'))
    expect(announce).toHaveBeenCalledWith(expect.stringContaining('dead_doubleacute'))
    target.querySelector<HTMLButtonElement>('[data-host-revert]')!.click()
    expect(draft.count).toBe(0)
    expect(editor.userLayouts).toHaveLength(0)
  } finally {
    await unmount(component)
    target.remove()
  }
})
