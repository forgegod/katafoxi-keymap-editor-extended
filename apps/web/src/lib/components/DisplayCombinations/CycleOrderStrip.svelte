<script lang="ts">
  import { tick } from 'svelte'

  let { label, ids, nameOf, random = false, onMove }: {
    label: string
    ids: string[]
    nameOf: (id: string) => string
    random?: boolean
    onMove: (id: string, delta: -1 | 1) => void
  } = $props()

  let list: HTMLOListElement
  let announcement = $state('')

  async function move(id: string, delta: -1 | 1) {
    onMove(id, delta)
    await tick()
    const index = ids.indexOf(id)
    if (index < 0) return
    announcement = random ? `Moved ${nameOf(id)} ${delta < 0 ? 'earlier' : 'later'}.`
      : `${nameOf(id)} moved to position ${index + 1} of ${ids.length}.`
    const buttons = list.children[index]?.querySelectorAll('button')
    const preferred = delta < 0 ? 0 : 1
    const target = buttons?.[preferred]?.disabled ? buttons?.[1 - preferred] : buttons?.[preferred]
    target?.focus()
  }
</script>

<div class="press-order" role="group" aria-label={label + ' press order'}>
  <span>Press order</span>
  <ol bind:this={list} aria-label={label + ' press order'}>
    {#each ids as id, index (id)}
      <li class:cycle-first={!random && index === 0}>
        <span>{random ? '' : `${index + 1}. `}{nameOf(id)}</span>
        <button type="button" disabled={index === 0} onclick={() => move(id, -1)}
          aria-label={`Move ${nameOf(id)} earlier in ${label} cycle`}>←</button>
        <button type="button" disabled={index === ids.length - 1} onclick={() => move(id, 1)}
          aria-label={`Move ${nameOf(id)} later in ${label} cycle`}>→</button>
      </li>
    {/each}
  </ol>
  <span class="showroom-sr-only" aria-live="polite">{announcement}</span>
</div>
