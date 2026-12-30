import { flushSync, mount, unmount } from 'svelte'
import { expect, it, vi } from 'vitest'
import { parseDtsKeymap, parseKeymap } from '@keymap-editor/keymap-core'
import App from './App.svelte'
import { defaultDemoId } from './lib/demo/catalog'
import { editor } from './lib/editor.svelte.js'
import github from './lib/github/api.svelte.js'
import { clearHostLayoutStore } from './lib/host-layout-store'

it('offers feedback in the corner with the loaded demo, current theme and private source fallback', async () => {
  editor.resetForTests()
  localStorage.clear()
  localStorage.setItem('coachTourDone', '1')
  const init = vi.spyOn(github, 'init').mockResolvedValue(undefined)
  const target = document.createElement('div')
  document.body.append(target)
  const view = mount(App, { target })
  try {
    await vi.waitFor(() => expect(editor.source).toBe('demo'))
    const corner = target.querySelector('.chrome-corner')!
    const trigger = corner.querySelector<HTMLButtonElement>('button[aria-label="Feedback"]')!
    const environment = () => {
      const link = corner.querySelector<HTMLAnchorElement>('a[href*="/issues/new"]')!
      return new URL(link.href).searchParams.get('environment')
    }
    expect(trigger).toBeTruthy()
    flushSync(() => trigger.click())
    expect(environment()).toContain(`Source: Start\nBoard: ${defaultDemoId()}\nTheme: dark`)
    flushSync(() => trigger.click())

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'private/repo', branch: 'personal-branch' }
    })
    flushSync(() => corner.querySelector<HTMLButtonElement>('.theme-toggle')!.click())
    flushSync(() => trigger.click())
    expect(environment()).toContain('Source: GitHub\nBoard: custom\nTheme: light')
    expect(environment()).not.toMatch(/private|personal-branch/)
    flushSync(() => trigger.click())

    const entryName = 'personal.keymap'
    const path = `/home/private-user/config/${entryName}`
    const source = `/* ${path} */\n/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };`
    await editor.selectKeyboard({
      source: 'filesystem',
      filesystem: {
        documentId: `fs:1:${crypto.randomUUID()}`,
        baseline: {
          route: { kind: 'directory', entryName },
          source,
          bytes: Array.from(new TextEncoder().encode(source)),
          keymap: parseKeymap(parseDtsKeymap(source, { keyboard: path, keymap: defaultDemoId() })),
          layout: [{ x: 0, y: 0, row: 0, col: 0 }]
        }
      }
    })
    flushSync(() => trigger.click())
    const links = corner.querySelectorAll<HTMLAnchorElement>('a[href*="/issues/new"]')
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(new URL(link.href).searchParams.get('environment')).toContain('Source: Filesystem\nBoard: custom')
      expect(decodeURIComponent(link.href)).not.toMatch(/private-user|personal\.keymap/)
    }
  } finally {
    await unmount(view)
    init.mockRestore()
    target.remove()
    editor.resetForTests()
    localStorage.clear()
    await clearHostLayoutStore()
  }
})
