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
    expect(target.querySelector('.demo-hardware')).toBeNull()
  } finally {
    await unmount(picker)
    localStorage.clear()
  }
})

it('previews exclusive hardware in both directions and remembers the accepted build', async () => {
  localStorage.clear()
  localStorage.setItem('selectedDemo', 'corne_choc_pro')
  const target = document.createElement('div')
  const onSelect = vi.fn()
  const picker = mount(Picker, { target, props: { onSelect } })
  const button = (label: string) => [...target.querySelectorAll<HTMLButtonElement>('.demo-hardware button')]
    .find(node => node.textContent === label)!
  const pressed = (label: string) => vi.waitFor(() => {
    flushSync()
    expect(button(label)?.getAttribute('aria-pressed')).toBe('true')
  })
  try {
    await pressed('None')
    await pressed('On')
    expect(target.textContent).toContain('share the inner slots')
    button('Left only').click()
    await pressed('Off')
    await pressed('Left only')
    expect(onSelect.mock.lastCall?.[0].userInitiated).toBeUndefined()
    expect(onSelect.mock.lastCall?.[0].demo.variantKey).toBe('default_layout:left:displays-off')
    button('On').click()
    await pressed('On')
    await pressed('None')
    button('5-col').click()
    await pressed('5-col')
    expect(onSelect.mock.lastCall?.[0].layout).toHaveLength(40)
    expect(JSON.parse(localStorage.getItem('selectedDemoVariants')!).corne_choc_pro)
      .toEqual({ layoutName: 'five_col_layout', encoders: 'none', displays: true })
  } finally {
    await unmount(picker)
    localStorage.clear()
  }
})

it('disables every option for a dirty template and omits unsupported choices', async () => {
  localStorage.clear()
  localStorage.setItem('selectedDemo', 'sofle_choc_pro')
  const target = document.createElement('div')
  const onSelect = vi.fn()
  const picker = mount(Picker, { target, props: { onSelect, isDirty: true } })
  try {
    await vi.waitFor(() => {
      flushSync()
      expect(target.textContent).toContain('Discard changes to switch hardware options')
    })
    expect(target.querySelector('[aria-label="Columns"]')).toBeNull()
    expect(target.textContent).not.toContain('share the inner slots')
    const buttons = target.querySelectorAll<HTMLButtonElement>('.demo-hardware button')
    expect(buttons).toHaveLength(5)
    buttons.forEach(button => {
      expect(button.disabled).toBe(true)
      button.click()
    })
    expect(onSelect).toHaveBeenCalledTimes(1)
  } finally {
    await unmount(picker)
    localStorage.clear()
  }
})
