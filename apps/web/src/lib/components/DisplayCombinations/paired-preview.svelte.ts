import { derived, writable } from 'svelte/store'
import type { ActiveDisplayPreviews } from '../../display-combinations'

type Pair = NonNullable<ActiveDisplayPreviews['paired']>

// The modal and keyboard are siblings. Undefined restores the staged or loaded
// preview on close, while null explicitly previews a return to Mix & Match.
export const livePair = writable<Pair | null | undefined>(undefined)

// Playback belongs to the preview session, independently of the open picker.
// A new reduced-motion request pauses playback until the user explicitly plays.
let wasReduced = false
export const pairedPlaying = writable(true, set => {
  if (typeof window === 'undefined' || !window.matchMedia) return
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  const onChange = ({ matches }: MediaQueryList | MediaQueryListEvent) => {
    if (matches && !wasReduced) set(false)
    wasReduced = matches
  }
  // Check again when a preview mounts after a period with no subscribers.
  onChange(media)
  media.addEventListener?.('change', onChange)
  return () => media.removeEventListener?.('change', onChange)
})

// All mounted canvases share one timer. Retain the frame when the last
// subscriber leaves, without keeping a timer running for hidden previews.
let elapsed = 0
export const pairedElapsed = derived(pairedPlaying, (playing, set) => {
  if (!playing) return
  const start = performance.now() - elapsed
  const timer = setInterval(() => {
    elapsed = performance.now() - start
    set(elapsed)
  }, 200)
  return () => clearInterval(timer)
}, 0)
