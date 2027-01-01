import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachTour from './CoachTour.svelte'
import { COACH_TOUR_STEPS, COACH_TOUR_STORAGE_KEY } from '../coach-tour'

describe('CoachTour', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined
  let fixtures: HTMLDivElement
  const total = COACH_TOUR_STEPS.length

  function stubRect(el: Element, rect: { top: number; left: number; width: number; height: number }) {
    Object.defineProperty(el, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({})
      })
    })
  }

  beforeEach(() => {
    localStorage.clear()
    target = document.createElement('div')
    document.body.appendChild(target)
    modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    document.body.appendChild(modalRoot)

    fixtures = document.createElement('div')
    fixtures.innerHTML = `
      <div class="chrome-source"><div class="source-menu"></div></div>
      <button type="button" data-tour="macros-tool">Macros</button>
      <button type="button" data-tour="behaviors-tool">Behaviors</button>
      <button type="button" data-tour="displays-tool">Displays</button>
      <button data-tour="scheme-tool">Scheme</button>
      <button data-tour="combos-tool">Combos</button>
      <div class="chrome-host">
        <span class="lane-label">Host</span>
        <div class="lang-head"><button type="button" data-tour="language-eye">lang</button></div>
        <div class="lang-menu">+ Lang</div>
        <button type="button" class="view-toggle">Differences</button>
        <div class="pairs">Pairs</div>
        <div class="chrome-status">Ready</div>
        <div class="host-export">Export</div>
      </div>
      <div data-tour="legend-main" style="width:120px;height:40px"></div>
      <button type="button" data-tour="layer-eye">layer</button>
      <div class="board-stack">
        <div class="key" data-editable="true" data-tour="legend-key" style="width:40px;height:40px"></div>
      </div>
    `
    document.body.appendChild(fixtures)
    for (const el of fixtures.querySelectorAll('[data-tour], .source-menu, .lane-label, .lang-head, .lang-menu, .view-toggle, .pairs, .chrome-status, .host-export')) {
      stubRect(el, { top: 40, left: 20, width: 60, height: 24 })
    }
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    modalRoot.remove()
    fixtures.remove()
    localStorage.clear()
  })

  async function flushTour() {
    flushSync()
    await tick()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    flushSync()
  }

  async function open(props: Record<string, unknown> = {}) {
    view = mount(CoachTour, {
      target,
      props: {
        showGithub: true,
        expandLegend: false,
        onPasteKeymap: vi.fn(),
        onConnectGithub: vi.fn(),
        ...props
      }
    })
    await flushTour()
  }

  function dialog() {
    return document.querySelector('[role="dialog"][aria-labelledby="coach-tour-title"]')
  }

  it('starts on the first step, focuses inside the tour, and can skip', async () => {
    const opener = document.createElement('button')
    fixtures.appendChild(opener)
    opener.focus()

    await open()
    expect(dialog()?.textContent).toMatch(/Edit a key/)
    expect(dialog()?.textContent).toContain(`1 / ${total}`)
    expect(dialog()?.contains(document.activeElement)).toBe(true)

    const skip = [...document.querySelectorAll('button')].find(btn =>
      btn.textContent?.includes('Skip')
    )
    skip?.click()
    flushSync()

    expect(dialog()).toBeNull()
    expect(localStorage.getItem(COACH_TOUR_STORAGE_KEY)).toBe('1')
    expect(document.activeElement).toBe(opener)
  })

  it('walks through all steps including Host, OS overview, and main tools, plus Back/Arrow navigation', async () => {
    await open()

    for (let i = 0; i < COACH_TOUR_STEPS.length; i++) {
      const expected = COACH_TOUR_STEPS[i]
      expect(dialog()?.textContent).toContain(`${i + 1} / ${total}`)
      expect(dialog()?.textContent).toContain(expected.title)
      if (i === 0) expect(dialog()?.textContent).toContain('ZMK binding')
      if (expected.id === 'legend') expect(dialog()?.textContent).toContain('Manage layers & rules')
      if (expected.id === 'host-selections') expect(dialog()?.textContent).toContain('+ Lang')
      if (expected.id === 'os-overview') expect(dialog()?.textContent).toContain('.symbols.txt')
      if (i === COACH_TOUR_STEPS.length - 1) break
      expect(dialog()?.querySelector('a[href$="/fork"]')).toBeNull()
      const next = [...document.querySelectorAll('button')].find(btn =>
        btn.textContent?.trim() === 'Next'
      )
      next?.click()
      await flushTour()
    }

    expect(dialog()?.contains(document.activeElement)).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }))
    await flushTour()
    expect(dialog()?.textContent).toContain(`${total} / ${total}`)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await flushTour()
    expect(dialog()?.textContent).toContain(`${total - 1} / ${total}`)
    expect(dialog()?.textContent).toContain('Combos')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushTour()
    expect(dialog()?.textContent).toContain(`${total} / ${total}`)
    expect(dialog()?.textContent).toContain('Bring your own keymap')
  })

  it('highlights only the first visible match for single-selector steps and centers on missing or 0x0 targets', async () => {
    const extraEye = document.createElement('button')
    extraEye.type = 'button'
    extraEye.setAttribute('data-tour', 'layer-eye')
    extraEye.textContent = 'layer-2'
    fixtures.appendChild(extraEye)
    stubRect(fixtures.querySelector('[data-tour="layer-eye"]')!, { top: 60, left: 20, width: 24, height: 24 })
    stubRect(extraEye, { top: 60, left: 300, width: 24, height: 24 })
    stubRect(fixtures.querySelector('.chrome-host .lane-label')!, { top: 50, left: 20, width: 30, height: 24 })
    stubRect(fixtures.querySelector('.chrome-host .view-toggle')!, { top: 50, left: 180, width: 70, height: 24 })
    await open()

    for (let i = 0; i < 3; i++) {
      const next = [...document.querySelectorAll('button')].find(btn =>
        btn.textContent?.trim() === 'Next'
      )
      next?.click()
      await flushTour()
    }
    expect(dialog()?.textContent).toContain('Show or hide a layer')
    const layerHole = document.querySelector<HTMLElement>('.coach-hole')
    expect(layerHole).not.toBeNull()
    expect(parseFloat(layerHole!.style.width)).toBeLessThan(60)

    for (let i = 3; i < 5; i++) {
      const next = [...document.querySelectorAll('button')].find(btn =>
        btn.textContent?.trim() === 'Next'
      )
      next?.click()
      await flushTour()
    }

    expect(dialog()?.textContent).toContain('Host selections')
    const hole = document.querySelector<HTMLElement>('.coach-hole')
    expect(hole).not.toBeNull()
    expect(parseFloat(hole!.style.width)).toBeGreaterThanOrEqual(230)

    const behaviors = fixtures.querySelector('[data-tour="behaviors-tool"]')!
    behaviors.remove()
    for (let i = 5; i < 8; i++) {
      const next = [...document.querySelectorAll('button')].find(btn =>
        btn.textContent?.trim() === 'Next'
      )
      next?.click()
      await flushTour()
    }
    expect(dialog()?.textContent).toContain('Behaviors')
    expect(document.querySelector('.coach-hole')).toBeNull()
    expect(document.querySelector('.coach-shade')).not.toBeNull()
    expect(document.querySelector('.coach-tip')?.classList.contains('is-centered')).toBe(true)

    const displays = fixtures.querySelector('[data-tour="displays-tool"]')!
    stubRect(displays, { top: 0, left: 0, width: 0, height: 0 })
    const nextToDisplays = [...document.querySelectorAll('button')].find(btn =>
      btn.textContent?.trim() === 'Next'
    )
    nextToDisplays?.click()
    await flushTour()
    expect(dialog()?.textContent).toContain('Displays')
    expect(document.querySelector('.coach-hole')).toBeNull()
    expect(document.querySelector('.coach-shade')).not.toBeNull()
    expect(document.querySelector('.coach-tip')?.classList.contains('is-centered')).toBe(true)
  })

  it('closes on Escape, wraps Tab/Shift+Tab inside dialog, and restores focus on Tour replay', async () => {
    const tourBtn = document.createElement('button')
    tourBtn.type = 'button'
    tourBtn.textContent = 'Tour'
    fixtures.appendChild(tourBtn)

    await open({ restartKey: 0 })
    const tip = document.querySelector<HTMLElement>('.coach-tip')!
    const skipBtn = [...document.querySelectorAll('button')].find(btn => btn.textContent?.trim() === 'Skip')!
    const nextBtn = [...document.querySelectorAll('button')].find(btn => btn.textContent?.trim() === 'Next')!

    tip.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    expect(document.activeElement).toBe(nextBtn)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    expect(document.activeElement).toBe(skipBtn)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    expect(document.activeElement).toBe(nextBtn)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(dialog()).toBeNull()
    expect(localStorage.getItem(COACH_TOUR_STORAGE_KEY)).toBe('1')

    tourBtn.focus()
    if (view) unmount(view)
    view = mount(CoachTour, {
      target,
      props: {
        showGithub: true,
        expandLegend: false,
        restartKey: 1,
        onPasteKeymap: vi.fn(),
        onConnectGithub: vi.fn()
      }
    })
    await flushTour()
    expect(dialog()?.contains(document.activeElement)).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(tourBtn)
  })

  it('stays hidden after a prior finish', async () => {
    localStorage.setItem(COACH_TOUR_STORAGE_KEY, '1')
    await open()
    expect(dialog()).toBeNull()
  })

  it('finishes with Paste .keymap CTA and keeps focus inside dialog on the final step', async () => {
    const onPasteKeymap = vi.fn()
    await open({ onPasteKeymap })

    for (let i = 0; i < total - 1; i++) {
      const next = [...document.querySelectorAll('button')].find(btn =>
        btn.textContent?.trim() === 'Next'
      )
      next?.click()
      await flushTour()
    }

    expect(dialog()?.textContent).toMatch(/Bring your own keymap/)
    expect(dialog()?.contains(document.activeElement)).toBe(true)
    expect(
      [...document.querySelectorAll('button')].some(btn =>
        btn.textContent?.includes('Skip')
      )
    ).toBe(false)
    expect(dialog()?.querySelector('.coach-cta-row')).toBeTruthy()
    const fork = dialog()?.querySelector('a')
    expect(fork?.textContent?.trim()).toBe('Fork Keebart firmware repo ↗')
    expect(fork?.getAttribute('href')).toBe('https://github.com/zmkee/keebart-zmk-config/fork')
    expect(fork?.getAttribute('target')).toBe('_blank')
    expect(fork?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(dialog()?.textContent).toMatch(/enable GitHub Actions.*install the ZMKee GitHub App/)

    const paste = [...document.querySelectorAll('button')].find(btn =>
      btn.textContent?.includes('Paste .keymap')
    )
    paste?.click()
    flushSync()

    expect(onPasteKeymap).toHaveBeenCalled()
    expect(localStorage.getItem(COACH_TOUR_STORAGE_KEY)).toBe('1')
    expect(dialog()).toBeNull()
  })

  it('reopens from step 1 when restartKey increments', async () => {
    localStorage.setItem(COACH_TOUR_STORAGE_KEY, '1')
    await open({ restartKey: 0 })
    expect(dialog()).toBeNull()

    if (view) unmount(view)
    view = mount(CoachTour, {
      target,
      props: {
        showGithub: true,
        expandLegend: false,
        restartKey: 1,
        onPasteKeymap: vi.fn(),
        onConnectGithub: vi.fn()
      }
    })
    await flushTour()

    expect(dialog()?.textContent).toMatch(/Edit a key/)
    expect(localStorage.getItem(COACH_TOUR_STORAGE_KEY)).toBeNull()
  })
})
