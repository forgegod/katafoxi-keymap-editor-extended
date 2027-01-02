import { onMount } from 'svelte'
import { editor } from '../editor.svelte.js'
import { hasEscapeOverlay, pushEscapeHandler, type EscapeHandler } from '../escape-stack'

/** Only a draft should own the Escape stack and suspend document shortcuts. */
export function inspectorDraft(guard: () => string | null, escape: EscapeHandler) {
  onMount(() => editor.registerLayerOperationGuard(guard))
  // Replacing a draft during Undo must not move this handler above a nested picker.
  const busy = $derived(!!guard())
  $effect(() => {
    editor.inspectorBusy = busy
    const pop = busy ? pushEscapeHandler(escape) : undefined
    return () => {
      pop?.()
      editor.inspectorBusy = false
    }
  })
  onMount(() => {
    function closeIdle(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented || hasEscapeOverlay()) return
      event.preventDefault()
      escape(event)
    }
    window.addEventListener('keydown', closeIdle)
    return () => window.removeEventListener('keydown', closeIdle)
  })
}

/** Changes within a single render form one local undo unit, including a move or swap. */
export function draftHistory<T>(read: () => T | null, restore: (state: T) => void, paused: () => boolean) {
  const stack: string[] = []
  $effect(() => {
    const value = read()
    if (value === null) {
      stack.length = 0
      return
    }
    const snapshot = JSON.stringify(value)
    if (stack.at(-1) !== snapshot) stack.push(snapshot)
    if (stack.length > 100) stack.shift()
  })

  onMount(() => {
    function undo(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z' || event.shiftKey ||
          !stack.length || paused() || document.querySelector('[role="dialog"]:not([hidden])')) return
      event.preventDefault()
      if (stack.length < 2) return
      stack.pop()
      restore(JSON.parse(stack.at(-1)!))
    }
    window.addEventListener('keydown', undo)
    return () => window.removeEventListener('keydown', undo)
  })
}
