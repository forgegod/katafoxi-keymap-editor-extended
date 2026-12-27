import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addHostLanguage,
  assignHostLanguageLayout,
  hostLayout,
  hostLayoutToKeylayout,
  parseKeyBinding,
  parseKeylayout,
  primarySystemLayoutId,
  standardHostLegendView
} from '@keymap-editor/keymap-core'
import logoMacos from '../assets/logo-macos.svg'
import { editor } from '../editor.svelte.js'
import { clearHostLayoutStore } from '../host-layout-store'
import HostPipeline from './HostPipeline.svelte'

describe('HostPipeline', () => {
  let target: HTMLDivElement
  let modalRoot: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(async () => {
    editor.resetForTests()
    await clearHostLayoutStore()
    await editor.restoreHostProfiles()
    target = document.createElement('div')
    document.body.appendChild(target)
    modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    document.body.appendChild(modalRoot)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    modalRoot.remove()
    target.remove()
    editor.resetForTests()
    vi.restoreAllMocks()
  })

  function mountPipeline() {
    view = mount(HostPipeline, { target })
    flushSync()
  }

  function click(selector: string) {
    target.querySelector<HTMLButtonElement>(selector)!.click()
    flushSync()
  }

  it('controls column levels, Differences and Stack directly in Host', async () => {
    mountPipeline()
    const stack = '[aria-label="Stack languages"]'
    const differences = '[aria-label="Highlight symbol differences"]'
    expect(target.querySelector(differences)).toHaveProperty('disabled', true)
    expect(target.querySelector(stack)).toBeNull()
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    await editor.selectLanguageProfile('de', 'system-macos-de')
    flushSync()
    expect([...target.querySelectorAll('.lang-flag')].map(el => el.textContent?.trim())).toEqual(['EN', 'DE'])
    expect([...target.querySelectorAll('.col-toggle')].map(el => el.textContent)).toEqual(['R⌥', '⇧R⌥', '⌥', '⇧⌥'])
    click('[aria-label="Show German Option"]')
    expect(editor.hostLegend.columns[1].altGr).toBe(false)
    expect(editor.hostLegend.columns[0].altGr).toBe(true)
    expect(target.querySelector(stack)).toBeNull()
    click(differences)
    expect(editor.symbolAlignOn).toBe(false)
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'ru'))
    flushSync()
    click(stack)
    expect(editor.multilangViewOn).toBe(true)
    expect(target.querySelectorAll('.eye:disabled')).toHaveLength(3)
  })

  it('suggests a tag only on save and never changes a legacy untagged pair on load', async () => {
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    mountPipeline()
    click('.pairs-trigger')
    const tag = () => target.querySelector<HTMLSelectElement>('.tag select')!
    expect(tag().value).toBe('')
    expect(target.querySelector('.use-builtins')?.textContent?.trim()).toBe('Use macOS built-in layouts (EN, DE)')
    click('.use-builtins')
    expect(tag().value).toBe('macos')
    expect(editor.hostLegend.osTag).toBeUndefined()
    expect(target.querySelector('.use-builtins')).toBeNull()
    click('.remember')
    await vi.waitFor(() => expect(editor.hostAssemblies[0].osTag).toBe('macos'))
    expect(editor.hostLegend.osTag).toBe('macos')
    const legacy = { id: 'legacy', view: editor.hostAssemblies[0].view }
    editor.hostAssemblies = [legacy]
    await editor.showHostAssembly(legacy.id)
    expect(editor.hostLegend.osTag).toBeUndefined()
    expect(editor.hostAssemblies[0].osTag).toBeUndefined()
    expect(tag().value).toBe('')
  })

  it('leaves custom profiles intact and does not suggest macOS for mixed columns', async () => {
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    const custom = editor.activeProfileId('en')
    mountPipeline()
    click('.pairs-trigger')
    expect(target.querySelector('.use-builtins')?.textContent).toContain('(DE)')
    click('.use-builtins')
    expect(editor.activeProfileId('en')).toBe(custom)
    expect(editor.activeProfileId('de')).toBe('system-macos-de')
    expect(target.querySelector('.tag select')).toHaveProperty('value', '')
    expect(editor.hostLegend.osTag).toBeUndefined()
  })

  it('keeps focus in Pairs after saving and forgetting the focused pair', async () => {
    mountPipeline()
    click('.pairs-trigger')
    const save = target.querySelector<HTMLButtonElement>('.remember')!
    save.focus()
    click('.remember')
    expect(save.disabled).toBe(true)
    await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.show[aria-pressed="true"]')))
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    save.focus()
    click('.remember')
    await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelectorAll('.show')[1]))
    const forget = target.querySelectorAll<HTMLButtonElement>('.forget')
    forget[0].focus()
    forget[0].click()
    await vi.waitFor(() => expect(document.activeElement).toBe(forget[1]))
    forget[1].click()
    await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.tag select')))
    expect(save.disabled).toBe(false)
  })

  it('supports keyboard navigation and Escape in the two Host menus', () => {
    mountPipeline()
    for (const [trigger, items] of [['.profile-trigger', '.profile-list button'], ['.add-language', '.lang-list button']]) {
      click(trigger)
      const choices = target.querySelectorAll(items)
      expect(document.activeElement).toBe(choices[0])
      choices[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
      expect(document.activeElement).toBe(choices[choices.length - 1])
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      flushSync()
      expect(document.activeElement).toBe(target.querySelector(trigger))
      expect(target.querySelector(items)).toBeNull()
    }
  })

  it('keeps OS install buttons available with only system layouts', () => {
    mountPipeline()
    const root = target.querySelector('.host-pipeline')
    expect(root?.getAttribute('data-host-dirty')).toBe('false')
    const hostStatus = root?.querySelector('.chrome-status')
    expect(rootStatus()).toBe('Ready (OS built-in)')
    expect(hostStatus?.getAttribute('aria-label')).toBe('Ready (OS built-in)')
    expect(root?.querySelector('.os-support')).toBeNull()
    const buttons = [...target.querySelectorAll('button.download')] as HTMLButtonElement[]
    expect(buttons).toHaveLength(3)
    expect(buttons.every(button => !button.disabled)).toBe(true)
    expect(buttons.map(button => button.title)).toEqual([
      'Open Linux install guide',
      'Open Windows install guide',
      'Open macOS install guide'
    ])
    expect(buttons.every(button => button.classList.contains('ready'))).toBe(false)

    buttons[0].click()
    flushSync()
    const dialog = document.querySelector('[aria-labelledby="linux-install-title"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.textContent).toMatch(/No custom host layout yet/)
    expect(dialog?.querySelectorAll('section.layout-card')).toHaveLength(0)
  })

  it('highlights OS buttons after a host key edit forks a user layout', async () => {
    mountPipeline()
    await editor.setHostKeyLevel('en', 'A', 0, 'b')
    flushSync()

    const root = target.querySelector('.host-pipeline')
    expect(root?.getAttribute('data-host-dirty')).toBe('true')
    expect(rootStatus()).toBe('Custom (export for OS) Changed')
    const buttons = [...target.querySelectorAll('button.download')] as HTMLButtonElement[]
    expect(buttons.every(button => !button.disabled)).toBe(true)
    expect(buttons.every(button => button.classList.contains('ready'))).toBe(true)
    expect(buttons.map(button => button.title)).toEqual([
      'Open Linux install guide',
      'Open Windows install guide',
      'Open macOS install guide'
    ])
    expect(editor.activeProfileId('en')).not.toBe(primarySystemLayoutId('en')!)
  })

  it('gives a dirty host layout precedence over the built-in status', () => {
    vi.spyOn(editor, 'isHostDirty', 'get').mockReturnValue(true)
    mountPipeline()
    expect(editor.hostDeliverableLayoutIds).toHaveLength(0)
    expect(rootStatus()).toBe('Custom (export for OS) Changed')
  })

  it('does not claim an OS export after loading a custom GitHub snapshot', async () => {
    const id = 'user:repo-english'
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/host-status', branch: 'main', keymapPath: 'config/a.keymap', headSha: 's' },
      layout: [{ x: 0, y: 0 }],
      keymap: { layers: [[parseKeyBinding('&kp A')]] },
      hostSnapshot: {
        version: 1,
        view: assignHostLanguageLayout(standardHostLegendView(), 'en', id),
        layouts: [{
          id,
          name: 'Repo English',
          language: 'en',
          origin: { from: 'copy', layoutId: 'system-us' },
          keys: [{ zmk: 'A', keysyms: ['Greek_OMEGA', 'A', 'NoSymbol', 'NoSymbol'], glyphs: ['Ω', 'A', '', ''] }]
        }]
      }
    })
    mountPipeline()

    expect(editor.hostDeliverableLayoutIds).toEqual([editor.activeProfileId('en')])
    expect(editor.isHostDirty).toBe(false)
    expect(rootStatus()).toBe('Custom (export for OS)')
    expect(rootStatus()).not.toContain('Exported')
  })

  it('shows an &uc badge that turns broken when an English service cell is remapped', async () => {
    mountPipeline()
    expect(target.querySelector('.unicode-badge')).toBeNull()

    editor.draftKeymap = {
      layer_names: ['default'],
      layers: [[parseKeyBinding('&uc UC_DE_AE'), parseKeyBinding('&uc 0xE4 0')]]
    }
    flushSync()
    const badge = () => target.querySelector<HTMLElement>('.unicode-badge')
    expect(badge()?.dataset.unicodeHost).toBe('reserved')
    expect(badge()?.textContent).toContain('2')
    expect(badge()?.title).toMatch(/reserved/)

    await editor.setHostKeyLevel('en', 'N1', 0, '!')
    flushSync()
    expect(badge()?.dataset.unicodeHost).toBe('incompatible')
    expect(badge()?.title).toMatch(/no longer types unshifted 1/)
  })

  it('shows the macOS logo on the export button and in the install header', () => {
    mountPipeline()
    const button = target.querySelector<HTMLButtonElement>('[aria-label="Install host layout on macOS"]')!
    expect(button.querySelector('img.os-icon')?.getAttribute('src')).toBe(logoMacos)
    button.click()
    flushSync()
    const dialog = modalRoot.querySelector('[aria-labelledby="macos-install-title"]')!
    expect(dialog.querySelector('.dialog-head img.dialog-logo')?.getAttribute('src')).toBe(logoMacos)
  })

  it('previews direct macOS XML and discloses dead-key limitations before downloading', async () => {
    mountPipeline()
    await editor.selectLanguageProfile('en', 'system-macos-us')
    await editor.setHostKeyLevel('en', 'A', 2, 'Ω')
    flushSync()
    target.querySelector<HTMLButtonElement>('[aria-label="Install host layout on macOS"]')!.click()
    flushSync()
    const dialog = modalRoot.querySelector('[aria-labelledby="macos-install-title"]')!
    expect(dialog.textContent).toContain('~/Library/Keyboard Layouts/')
    expect(dialog.textContent).toContain('Dead keys export as literal marks only')
    expect(dialog.textContent).toContain('Download .keylayout')
    const xml = dialog.querySelector('pre')!.textContent!
    expect(parseKeylayout(xml).layout.byZmk.get('A')?.glyphs[2]).toBe('Ω')
    expect(editor.isHostDirty).toBe(true)
  })

  it('distinguishes macOS downloads for identically named language profiles', async () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'de')
    for (const language of ['en', 'de'] as const) {
      const layout = hostLayout(primarySystemLayoutId(language)!)!
      const file = hostLayoutToKeylayout(layout, { name: 'Work' })
      expect(await editor.importHostLayoutFromKeylayout(language, file, 'work.keylayout')).toBeNull()
    }
    const names: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download)
    })
    mountPipeline()
    target.querySelector<HTMLButtonElement>('[aria-label="Install host layout on macOS"]')!.click()
    flushSync()
    const buttons = modalRoot.querySelectorAll<HTMLButtonElement>('button[aria-label^="Download .keylayout"]')
    expect([...buttons].map(button => button.getAttribute('aria-label'))).toEqual([
      'Download .keylayout for English · Work', 'Download .keylayout for German · Work'
    ])
    for (const button of buttons) button.click()
    expect(names).toEqual(['EN · Work.keylayout', 'DE · Work.keylayout'])
  })

  it('opens a Linux install dialog with copy/download actions', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:host-test')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL
    })
    const click = vi.fn()
    const originalCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreate(tag)
      if (tag === 'a') {
        Object.defineProperty(el, 'click', { value: click })
      }
      return el
    })

    mountPipeline()
    await editor.setHostKeyLevel('en', 'A', 0, 'b')
    flushSync()

    const linux = target.querySelector(
      'button.download[aria-label="Install host layout on Linux"]'
    ) as HTMLButtonElement
    linux.click()
    flushSync()

    const dialog = document.querySelector('[aria-labelledby="linux-install-title"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.textContent).toMatch(/xkb_symbols/)
    const pathInput = dialog?.querySelector('input.path-input')
    expect(pathInput).toBeInstanceOf(HTMLInputElement)
    expect((pathInput as HTMLInputElement).value).toContain('/usr/share/X11/xkb/symbols/au')
    expect(dialog?.textContent).toMatch(/Australia/)
    expect(dialog?.textContent).toMatch(/sudo/)
    expect(dialog?.querySelectorAll('section.layout-card')).toHaveLength(1)

    const downloadBtn = [...(dialog?.querySelectorAll('button') ?? [])].find(
      button => button.textContent?.trim() === 'Download file'
    )
    expect(downloadBtn).toBeInstanceOf(HTMLButtonElement)
    ;(downloadBtn as HTMLButtonElement).click()
    flushSync()

    expect(createObjectURL).toHaveBeenCalled()
    expect(click).toHaveBeenCalled()
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob
    expect(await blob.text()).toContain('xkb_symbols')
    expect(editor.isHostDirty).toBe(false)
    expect(rootStatus()).toBe('Custom (export for OS)')
  })

  function rootStatus() {
    return target.querySelector('.host-pipeline .chrome-status')?.textContent?.trim().replace(/\s+/g, ' ')
  }

  it('shows a Russian layout card only when Russian host work is dirty', async () => {
    mountPipeline()
    await editor.setHostKeyLevel('en', 'A', 0, 'b')
    flushSync()

    const linux = target.querySelector(
      'button.download[aria-label="Install host layout on Linux"]'
    ) as HTMLButtonElement
    linux.click()
    flushSync()
    expect(document.querySelectorAll('section.layout-card')).toHaveLength(1)

    document.querySelector('.dialog-foot button')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    )
    flushSync()

    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'ru'))
    await editor.setHostKeyLevel('ru', 'A', 0, 'ф')
    flushSync()
    linux.click()
    flushSync()

    const cards = document.querySelectorAll('section.layout-card')
    expect(cards.length).toBe(2)
    const tips = [...cards].map(card => card.querySelector('.card-tip')?.textContent ?? '')
    expect(tips.some(tip => /legacy/.test(tip))).toBe(true)
  })

  it('opens a Windows install dialog with an MSKLC link and a .klc download', async () => {
    mountPipeline()
    await editor.setHostKeyLevel('en', 'A', 0, 'b')
    flushSync()

    const windows = target.querySelector(
      'button.download[aria-label="Install host layout on Windows"]'
    ) as HTMLButtonElement
    windows.click()
    flushSync()

    const dialog = document.querySelector('[aria-labelledby="windows-install-title"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.querySelector('a[href*="microsoft.com"]')).toBeInstanceOf(HTMLAnchorElement)
    const klc = [...(dialog?.querySelectorAll('button') ?? [])].find(
      button => button.textContent?.trim() === 'Download .klc'
    )
    expect(klc).toBeInstanceOf(HTMLButtonElement)
    expect((klc as HTMLButtonElement).disabled).toBe(false)
    expect(dialog?.querySelector('#windows-paired-title')).toBeNull()
  })

  it('does not offer Caps Lock pairing for French and explains separate layouts', async () => {
    mountPipeline()
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'fr'))
    await editor.setHostKeyLevel('en', 'A', 0, 'b')
    flushSync()

    const windows = target.querySelector(
      'button.download[aria-label="Install host layout on Windows"]'
    ) as HTMLButtonElement
    windows.click()
    flushSync()
    const dialog = document.querySelector('[aria-labelledby="windows-install-title"]')
    expect(dialog?.querySelector('#windows-paired-title')).toBeNull()
    expect(dialog?.textContent).toMatch(/Caps Lock pairing with English does not fit/)
    expect(dialog?.textContent).toMatch(/Win\+Space/)
    expect(dialog?.textContent).toMatch(/One language per file/)
    const combined = [...(dialog?.querySelectorAll('button') ?? [])].find(button =>
      button.textContent?.includes('English + French')
    )
    expect(combined).toBeUndefined()
  })

  it('explains a Caps Lock alphabet and downloads that .klc when another language is shown', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:caps-klc')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL
    })
    const click = vi.fn()
    const originalCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreate(tag)
      if (tag === 'a') {
        Object.defineProperty(el, 'click', { value: click })
      }
      return el
    })

    mountPipeline()
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'ru'))
    await editor.setHostKeyLevel('en', 'A', 0, 'b')
    flushSync()

    localStorage.removeItem('klc-paired-version:ru')
    const windows = target.querySelector(
      'button.download[aria-label="Install host layout on Windows"]'
    ) as HTMLButtonElement
    windows.click()
    flushSync()
    const dialog = document.querySelector('[aria-labelledby="windows-install-title"]')
    expect(dialog?.textContent).toMatch(/Two alphabets in one layout/)
    expect(dialog?.textContent).toMatch(/at most 8 letters and digits/)
    expect(dialog?.textContent).toMatch(/language.s\s+keyboard list/)
    expect(dialog?.textContent).toMatch(/English keyboard list/)
    expect(dialog?.textContent).toMatch(/If the previous characters are still there, reboot/)
    expect(dialog?.textContent).toMatch(/Layout name EngRus01/)
    expect(dialog?.textContent).toMatch(/GIMP/)
    expect(dialog?.textContent).toMatch(/Caps Lock switches alphabet/)
    expect(dialog?.textContent).toMatch(/AltGr and AltGr\+Shift come from the other language/)
    expect(dialog?.textContent).toMatch(/Russian, Ukrainian, or Bulgarian/)
    expect(dialog?.textContent).toMatch(/One language per file/)
    const separate = [...(dialog?.querySelectorAll('button') ?? [])].find(
      button => button.textContent?.trim() === 'Download .klc'
    )
    expect(separate).toBeInstanceOf(HTMLButtonElement)

    const combined = [...(dialog?.querySelectorAll('button') ?? [])].find(button =>
      button.textContent?.includes('English + Russian')
    )
    expect(combined).toBeInstanceOf(HTMLButtonElement)
    ;(combined as HTMLButtonElement).click()
    flushSync()

    expect(click).toHaveBeenCalled()
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect(bytes[0]).toBe(0xff)
    expect(bytes[1]).toBe(0xfe)
    const text = new TextDecoder('utf-16le').decode(bytes.subarray(2))
    expect(text).toContain('LOCALEID\t"00000409"')
    expect(text).toContain('KBD\tEngRus01\t"English + Russian"')
    expect(text).toContain('SGCap')
    expect(localStorage.getItem('klc-paired-version:ru')).toBe('1')
    expect(text).toContain('0439')
  })
})
