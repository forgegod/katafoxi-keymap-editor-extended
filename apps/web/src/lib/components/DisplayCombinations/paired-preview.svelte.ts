import { untrack } from 'svelte'
import { writable } from 'svelte/store'
import type { ActiveDisplayPreviews } from '../../display-combinations'

type Pair = NonNullable<ActiveDisplayPreviews['paired']>

// The modal and keyboard are siblings. Undefined restores the staged or loaded
// preview on close, while null explicitly previews a return to Mix & Match.
export const livePair = writable<(Pair & { elapsed: number }) | null | undefined>(undefined)

export function previewClock(active: () => boolean, playing: () => boolean) {
  let elapsed = $state(0)
  $effect(() => {
    if (!active()) {
      elapsed = 0
      return
    }
    if (!playing()) return
    const start = performance.now() - untrack(() => elapsed)
    // The bundled sequences advance at multiples of 200 ms.
    const timer = setInterval(() => { elapsed = performance.now() - start }, 200)
    return () => clearInterval(timer)
  })
  return () => elapsed
}
