import { createRawSnippet, flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Button, { type ButtonVariant } from './Button.svelte'

describe('Button', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount>

  beforeEach(() => {
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    unmount(view)
    target.remove()
  })

  function render(props: Parameters<typeof Button>[1] = {}) {
    view = mount(Button, { target, props })
    flushSync()
    return target.querySelector('button')!
  }

  it('defaults to an enabled outline button and renders its label', () => {
    const children = createRawSnippet(() => ({ render: () => '<span>Apply</span>' }))
    const button = render({ children, class: 'dialog-action' })

    expect(button.dataset.variant).toBe('outline')
    expect(button.type).toBe('button')
    expect(button.disabled).toBe(false)
    expect(button.classList.contains('ready')).toBe(false)
    expect(button.classList.contains('dialog-action')).toBe(true)
    expect(button.textContent).toBe('Apply')
  })

  const variants: ButtonVariant[] = ['outline', 'accent', 'accentOutline', 'publish', 'softReady', 'danger']
  it.each(variants)('preserves the styling hooks and native disabled state for %s', variant => {
    const onclick = vi.fn()
    const ready = variant === 'publish' || variant === 'softReady'
    const button = render({ variant, ready, disabled: true, onclick })

    expect(button.dataset.variant).toBe(variant)
    expect(button.classList.contains('ready')).toBe(ready)
    expect(button.matches(':disabled')).toBe(true)
    button.click()
    expect(onclick).not.toHaveBeenCalled()
  })
})
