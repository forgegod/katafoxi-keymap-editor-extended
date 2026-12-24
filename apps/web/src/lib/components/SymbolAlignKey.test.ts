import { addHostLanguage, toggleHostLanguage } from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editor } from '../editor.svelte.js'
import SymbolAlignKey from './SymbolAlignKey.svelte'

describe('SymbolAlignKey', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    editor.resetForTests()
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    editor.resetForTests()
  })

  function mountKey() {
    view = mount(SymbolAlignKey, { target })
    flushSync()
  }

  it('stays hidden until a second language is open and highlighting is on', () => {
    mountKey()
    expect(target.querySelector('.align-key')).toBeNull()

    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    editor.symbolAlignOn = false
    flushSync()
    expect(target.querySelector('.align-key')).toBeNull()
  })

  it('shows position, basic, and Win AltGr samples once highlighting is on', () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    editor.symbolAlignOn = true
    mountKey()

    const region = target.querySelector('[aria-label="Symbol difference marks"]')!
    const samples = [...region.querySelectorAll('.sample')]
    expect(samples).toHaveLength(3)
    expect(samples[0]?.textContent).toContain('Different key or missing')
    expect(samples[0]?.querySelector('.mini-keycap.moved')?.textContent).toBe('●')
    expect(samples[1]?.textContent).toContain('Punctuation differs')
    expect(samples[1]?.querySelector('.mini-keycap.basic')).toBeTruthy()
    expect(samples[2]?.textContent).toContain('Windows pairing conflict')
    expect(samples[2]?.querySelector('.mini-keycap.win')?.textContent).toBe('!')
    for (const [index, label] of ['Position', 'Basic', 'Win AltGr'].entries()) {
      expect(samples[index]?.querySelector('strong')?.textContent).toBe(label)
      expect(samples[index]?.querySelector('.mini-keycap')?.getAttribute('aria-hidden')).toBe('true')
    }
    expect(region.querySelector('[title]')).toBeNull()

    const toggle = region.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    const details = document.getElementById(toggle.getAttribute('aria-controls')!)!
    expect(details.hidden).toBe(true)
    expect(toggle.textContent).toBe('Full explanations')
    toggle.click()
    flushSync()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(details.hidden).toBe(false)
    expect(details.textContent).toContain('separate Linux layouts')
    expect(toggle.textContent).toBe('Hide details')
    toggle.click()
    flushSync()
    expect(details.hidden).toBe(true)
  })

  it('hides Win AltGr when the keycap pair is two national languages', () => {
    let legend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'fr')
    legend = toggleHostLanguage(legend, 'en')
    legend = toggleHostLanguage(legend, 'ru')
    editor.hostLegend = legend
    editor.symbolAlignOn = true
    mountKey()

    const samples = [...target.querySelectorAll('.sample')]
    expect(samples).toHaveLength(2)
    expect(samples[0]?.querySelector('strong')?.textContent).toBe('Position')
    expect(samples[1]?.querySelector('strong')?.textContent).toBe('Basic')
    expect(target.querySelector('.mini-keycap.win')).toBeNull()
  })
})
