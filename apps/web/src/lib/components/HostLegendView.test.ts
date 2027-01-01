import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editor } from '../editor.svelte.js'
import HostLegendView from './HostLegendView.svelte'

describe('HostLegendView', () => {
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

  function mountView() {
    view = mount(HostLegendView, { target })
    flushSync()
  }

  function button(label: string): HTMLButtonElement {
    const found = target.querySelector(`button[aria-label="${label}"]`)
    if (!(found instanceof HTMLButtonElement)) throw new Error(`missing ${label}`)
    return found
  }

  it('toggles the Scheme overlay independently of the workspace', () => {
    mountView()
    const modes = [...target.querySelectorAll('.view-toggle')]
    const scheme = button('Show matrix scheme')
    expect(modes.map(el => el.getAttribute('aria-label'))).toEqual([
      'Show matrix scheme'
    ])
    expect(modes[0]).toBe(scheme)
    expect(scheme.classList.contains('on')).toBe(false)
    expect(scheme.getAttribute('aria-pressed')).toBe('false')
    expect(scheme.querySelector('.view-label')?.textContent).toBe('Scheme')

    scheme.click()
    flushSync()
    expect(editor.schemeMode).toBe(true)
    expect(editor.comboMode).toBe(false)
    expect(scheme.getAttribute('aria-label')).toBe('Hide matrix scheme')
    expect(scheme.getAttribute('aria-pressed')).toBe('true')
    expect(scheme.classList.contains('on')).toBe(true)
    expect(scheme.querySelector('.view-label')?.textContent).toBe('Scheme')
  })
})
