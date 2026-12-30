import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hasEscapeOverlay } from '../escape-stack'
import FeedbackMenu from './FeedbackMenu.svelte'

describe('Feedback disclosure', () => {
  let view: ReturnType<typeof mount>
  let target: HTMLDivElement
  let trigger: HTMLButtonElement
  let panel: HTMLElement

  beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    view = mount(FeedbackMenu, { target, props: { source: 'clipboard' } })
    flushSync()
    trigger = target.querySelector('button')!
    panel = document.getElementById(trigger.getAttribute('aria-controls')!)!
  })

  afterEach(async () => {
    await unmount(view)
    target.remove()
  })

  it('toggles a list of secure links and explains what is shared', () => {
    expect(trigger.type).toBe('button')
    expect(trigger.getAttribute('aria-label')).toBe('Feedback')
    expect(trigger.title).toBe('Send feedback (bugs or feature requests)')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(panel.hidden).toBe(true)
    flushSync(() => trigger.click())
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(panel.hidden).toBe(false)
    expect(panel.textContent).toContain('Opens GitHub Issues — no keymap or private repo data is included.')
    const links = Array.from(panel.querySelectorAll('ul li a'))
    expect(links.map(link => link.textContent?.trim())).toEqual(['Report a bug ↗', 'Request a feature ↗'])
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
    flushSync(() => trigger.click())
    expect(panel.hidden).toBe(true)
    expect(hasEscapeOverlay()).toBe(false)
  })

  it('restores focus on Escape from a link and releases the Escape handler', () => {
    flushSync(() => trigger.click())
    const link = panel.querySelector('a')!
    link.focus()
    expect(document.activeElement).toBe(link)
    flushSync(() => link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    expect(hasEscapeOverlay()).toBe(false)
  })

  it('dismisses only on an outside press', () => {
    flushSync(() => trigger.click())
    flushSync(() => panel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
    expect(panel.hidden).toBe(false)
    flushSync(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
    expect(panel.hidden).toBe(true)
    expect(hasEscapeOverlay()).toBe(false)
  })
})
