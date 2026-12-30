import { flushSync, mount, unmount } from 'svelte'
import { expect, it, vi } from 'vitest'
import Picker from './Picker.svelte'

it('shows Start display badges only on cards with display metadata', async () => {
  localStorage.clear()
  const target = document.createElement('div')
  const picker = mount(Picker, { target, props: { onSelect: vi.fn() } })
  try {
    const displayBadges = () => [...target.querySelectorAll('.demo-display-badge')].map(badge => [
      badge.closest('[role="option"]')?.querySelector('.demo-name')?.textContent,
      badge.textContent
    ])

    await vi.waitFor(() => {
      flushSync()
      expect(displayBadges()).toEqual([
        ['Corne Choc Pro', 'OLED · 64×128'],
        ['Corne Choc Pro BT', 'Sharp MiP · 160×68'],
        ['Piantor Pro BT', 'Sharp MiP · 160×68'],
        ['Sofle Choc Pro', 'OLED · 64×128'],
        ['Sofle Choc Pro BT', 'Sharp MiP · 160×68']
      ])
    })
    expect(target.querySelector('[aria-selected="true"] .demo-name')?.textContent).toBe('Corne')
    expect(target.textContent).toContain('42-key split · staggered columns')
  } finally {
    await unmount(picker)
    localStorage.clear()
  }
})
