<script lang="ts">
  import { isPairedDisplayPresetAvailable, type PairedDisplayPreset } from '@keymap-editor/keymap-core'
  import PairedScreen from './PairedScreen.svelte'

  let { themes, selectedId, elapsed, inverted, rotate180, onSelect }: {
    themes: PairedDisplayPreset[]
    selectedId: string
    elapsed: number
    inverted: boolean
    rotate180: boolean
    onSelect: (id: string) => void
  } = $props()

  const animationLabels = { events: 'Battery saver', balanced: 'Balanced', always: 'Always animated' }
  const sides = ['left', 'right'] as const
</script>

<div class="paired-themes" role="group" aria-label="Keebart themes">
  {#each themes as theme (theme.id)}
    {@const selected = selectedId === theme.id}
    {@const available = isPairedDisplayPresetAvailable(theme)}
    <article class="paired-theme" aria-label={theme.name}>
      <button
        type="button"
        class="display-preset-card"
        aria-pressed={selected}
        onclick={() => onSelect(theme.id)}
      >
        <span class="display-preset-title-row">
          <span class="display-preset-title">{theme.name}</span>
          {#if selected}<span>✓ Selected</span>{/if}
        </span>
        <div class="paired-screens">
          {#each sides as side}
            <PairedScreen presetId={theme.id} {side} {elapsed} {inverted} {rotate180} />
          {/each}
        </div>
        <span>{theme.tagline}</span>
        <span class="display-preset-meta">
          {available ? 'Available' : theme.implemented ? 'Preview only · License pending' : 'Preview only · Firmware support pending'}
        </span>
      </button>
      <div class="display-preset-badges">
        <span class="display-chip">{animationLabels[theme.animationMode]}</span>
        <span class="display-chip">{theme.license.code}</span>
        {#if theme.displays.oled_64x128.supported}
          <span class="display-chip">OLED 64×128 · Future wired support</span>
        {/if}
      </div>
      <div>
        By <a class="display-addon-link" href={theme.author.github.split('/').slice(0, 4).join('/')}
          target="_blank" rel="noopener noreferrer">{theme.author.name} on GitHub</a>
      </div>
      <details>
        <summary>{theme.license.attributions.length > 1 ? theme.license.artwork : 'MIT credits'}</summary>
        {#each theme.license.attributions as credit}
          <p>{credit}</p>
        {/each}
      </details>
    </article>
  {/each}
</div>
