import { tick } from 'svelte'

type Stage = 'list' | 'form' | 'use' | 'text' | 'preview'

/** Remember the logical list action across unmounts, even for touch activation. */
export function definitionFocus(panel: HTMLElement, initial: Stage) {
  let stage = initial
  let origin: string | null = null
  let rowIndex = 0
  const actions = () => [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const name = (button: HTMLButtonElement) => button.getAttribute('aria-label') ?? button.textContent
  function remember(event: MouseEvent) {
    if (stage !== 'list' || !(event.target instanceof Element)) return
    const button = event.target.closest('button')
    if (!button) return
    origin = name(button)
    const row = button.closest('[data-definition]')
    if (row) rowIndex = [...panel.querySelectorAll('[data-definition]')].indexOf(row)
  }
  panel.addEventListener('click', remember, true)
  return {
    destroy() { panel.removeEventListener('click', remember, true) },
    async update(next: Stage) {
      if (stage === next) return
      const previous = stage
      stage = next
      await tick()
      if (stage !== next || !panel.isConnected) return
      if (next === 'list') {
        const buttons = actions()
        // A confirmed deletion or rename may have removed the originating action.
        const rows = panel.querySelectorAll('[data-definition]')
        const nearby = rows[Math.min(rowIndex, rows.length - 1)]
        const target = buttons.find(button => name(button) === origin)
          ?? nearby?.querySelector<HTMLButtonElement>('button:not(:disabled)')
          ?? panel.querySelector<HTMLButtonElement>('[data-new]')
        target?.focus()
      } else {
        const selector = next === 'preview' ? 'button[data-variant="accent"]'
          : previous === 'preview' ? '[data-preview]' : 'input, select, textarea'
        panel.querySelector<HTMLElement>(selector)?.focus()
      }
    }
  }
}
