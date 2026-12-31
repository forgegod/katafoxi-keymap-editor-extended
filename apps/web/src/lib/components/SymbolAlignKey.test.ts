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

  it('expands and collapses explanations beside the same three swatches in one list', () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    editor.symbolAlignOn = true
    mountKey()

    const region = target.querySelector('[aria-label="Symbol difference marks"]')!
    const list = region.querySelector('ul.samples')!
    const samples = [...list.querySelectorAll('li.sample')]
    const captions = () => samples.map(sample =>
      sample.querySelector('.mini-keycap')?.nextElementSibling?.textContent?.trim()
    )
    const compactCopy = [
      'Position · Different key or missing',
      'Basic · Punctuation differs',
      'Win AltGr · Windows pairing conflict'
    ]
    expect(samples).toHaveLength(3)
    expect(captions()).toEqual(compactCopy)
    expect(samples[0]?.querySelector('.mini-keycap.moved')?.textContent).toBe('●')
    expect(samples[1]?.querySelector('.mini-keycap.basic')).toBeTruthy()
    expect(samples[2]?.querySelector('.mini-keycap.win')?.textContent).toBe('!')
    for (const [index, label] of ['Position', 'Basic', 'Win AltGr'].entries()) {
      expect(samples[index]?.querySelector('strong')?.textContent).toBe(label)
      expect(samples[index]?.querySelector('.mini-keycap')?.getAttribute('aria-hidden')).toBe('true')
    }
    expect(region.querySelector('[title]')).toBeNull()

    const toggle = region.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBe(list)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent?.trim()).toBe('Explanations')
    expect(toggle.querySelector('svg.chevron')?.getAttribute('aria-hidden')).toBe('true')
    expect(region.querySelector('dl')).toBeNull()

    toggle.click()
    flushSync()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent?.trim()).toBe('Explanations')
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBe(list)
    expect(region.querySelectorAll('ul')).toHaveLength(1)
    expect(region.querySelector('dl')).toBeNull()
    expect(region.querySelectorAll('strong')).toHaveLength(3)
    expect(captions()).toEqual([
      'Position · A national or other non-basic symbol has no shared key, or is missing from one layout.',
      'Basic · Typewriter punctuation differs on this key. With separate Linux layouts, you may need to switch layouts to type it.',
      'Win AltGr · The paired Windows layout keeps the other language’s AltGr or AltGr+Shift symbol at this position.'
    ])

    toggle.click()
    flushSync()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent?.trim()).toBe('Explanations')
    expect(captions()).toEqual(compactCopy)
  })

  it('names the compared pair and omits Windows pairing marks for dense Latin layouts', () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'de')
    mountKey()
    expect(target.querySelector('.compared')?.textContent).toBe('EN ↔ DE')
    expect(target.querySelector('.win')).toBeNull()
    expect(editor.symbolAlignIndex?.conflictByZmk.size).toBe(0)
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

    target.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click()
    flushSync()
    expect(target.querySelectorAll('li.sample')).toHaveLength(2)
    expect(target.textContent).toContain('separate Linux layouts')
    expect(target.textContent).not.toContain('Win AltGr')
    expect(target.textContent).not.toContain('paired Windows layout')
  })
})
