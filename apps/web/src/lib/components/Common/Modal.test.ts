import { createRawSnippet, flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Modal from './Modal.svelte'

describe('Modal', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    target = document.createElement('div')
    document.body.appendChild(target)
    modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    document.body.appendChild(modalRoot)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    modalRoot.remove()
  })

  function body(html: string) {
    return createRawSnippet(() => ({
      render: () => html
    }))
  }

  it('marks the dialog modal, moves focus in, and restores on close', async () => {
    const opener = document.createElement('button')
    opener.type = 'button'
    opener.textContent = 'Open'
    document.body.appendChild(opener)
    opener.focus()

    const onBackdrop = vi.fn()
    view = mount(Modal, {
      target,
      props: {
        onBackdrop,
        children: body('<button type="button">Inside</button>')
      }
    })
    flushSync()
    await tick()

    const dialog = modalRoot.querySelector('.modal-wrapper')
    expect(dialog?.getAttribute('role')).toBe('dialog')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement?.textContent).toBe('Inside')

    unmount(view)
    view = undefined
    flushSync()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('starts on the selected tab and skips hidden or inert controls when wrapping', () => {
    view = mount(Modal, {
      target,
      props: {
        children: body(
          '<div><button tabindex="-1">Inactive</button><button tabindex="0">Selected</button>' +
          '<div hidden><button>Hidden</button></div><div inert><button>Busy</button></div></div>'
        )
      }
    })
    flushSync()
    expect(document.activeElement?.textContent).toBe('Selected')
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    document.activeElement?.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement?.textContent).toBe('Selected')
  })

  it('closes on Escape when onBackdrop is set', async () => {
    const onBackdrop = vi.fn()
    view = mount(Modal, {
      target,
      props: {
        onBackdrop,
        children: body('<p>Hello</p>')
      }
    })
    flushSync()
    await tick()

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    expect(onBackdrop).toHaveBeenCalledTimes(1)
  })

  it('cycles Tab from the last control back to the first', async () => {
    view = mount(Modal, {
      target,
      props: {
        ariaLabel: 'Sheet',
        children: body(
          '<div><button type="button">First</button><button type="button">Last</button></div>'
        )
      }
    })
    flushSync()
    await tick()

    const dialog = modalRoot.querySelector('.modal-wrapper')
    expect(dialog?.getAttribute('aria-label')).toBe('Sheet')
    const buttons = [...modalRoot.querySelectorAll('button')]
    expect(buttons).toHaveLength(2)
    buttons[1].focus()
    expect(document.activeElement).toBe(buttons[1])

    buttons[1].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    )
    expect(document.activeElement).toBe(buttons[0])
  })

  it('ignores Escape when onBackdrop is omitted', async () => {
    view = mount(Modal, {
      target,
      props: {
        children: body('<p>Busy</p>')
      }
    })
    flushSync()
    await tick()

    expect(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    }).not.toThrow()
    expect(modalRoot.querySelector('.modal-wrapper')).not.toBeNull()
  })
})
