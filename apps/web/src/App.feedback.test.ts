import { flushSync, mount, unmount } from 'svelte'
import { expect, it, vi } from 'vitest'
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
  } finally {
    await unmount(view)
    init.mockRestore()
    target.remove()
    editor.resetForTests()
    localStorage.clear()
    await clearHostLayoutStore()
  }
})
