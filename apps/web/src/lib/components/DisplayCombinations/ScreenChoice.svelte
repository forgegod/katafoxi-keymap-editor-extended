<script lang="ts">
  import SharpMipScreen from './SharpMipScreen.svelte'

  let { name, description, side, frames, inverted, selected, cycling, checked, cycleLabel, toggle, choose,
    step, random = false, required = false, grouped = false,
    persist = false, inactiveVariant = false, disabled = false
  }: {
    name: string
    description: string
    side: 'left' | 'right'
    frames: (Uint8Array | undefined)[]
    inverted: boolean
    selected: boolean
    cycling: boolean
    checked: boolean
    cycleLabel?: string
    choose: () => void
    toggle?: (checked: boolean) => boolean
    step?: number
    random?: boolean
    required?: boolean
    grouped?: boolean
    persist?: boolean
    inactiveVariant?: boolean
    disabled?: boolean
  } = $props()
  const startLabel = $derived(random ? (persist ? 'Random Start' : 'Random Boot')
    : (persist ? '1st · Start' : '1st · Boot'))
</script>

<article class="look-item" class:excluded={inactiveVariant || cycling && !checked && !random} class:dual-choice={frames.length === 2}>
  <button type="button" class="look-card" aria-label={name} aria-pressed={selected} {disabled} onclick={choose}>
    <span class="card-head">
      {#if selected && cycling}<span class="start-badge">{startLabel}</span>
      {:else if selected}<span class="choice-selected" aria-hidden="true">✓</span>
      {:else if cycling && step}<span class="cycle-badge">↻ #{step}</span>{/if}
    </span>
    <span class="look-screens">
      {#each frames as frame, index (index)}
        {#if index}<span>or</span>{/if}
        <SharpMipScreen {side} frameBytes={frame} {inverted} compact />
      {/each}
    </span>
    <strong>{name}</strong>
    <span>{description}</span>
  </button>
  {#if cycling && !grouped}
    {#if selected}
      <span class="cycle-toggle start-badge">★ {startLabel}</span>
    {:else if toggle && !random}
      <label class="cycle-toggle">
        <input type="checkbox" aria-label={cycleLabel} {checked} disabled={required}
          onchange={event => { if (!toggle?.(event.currentTarget.checked)) event.currentTarget.checked = checked }} /> Cycle
      </label>
    {:else if random}
      <span class="cycle-toggle">{persist ? 'Random Start option' : 'Random Boot option'}</span>
    {/if}
  {/if}
</article>
