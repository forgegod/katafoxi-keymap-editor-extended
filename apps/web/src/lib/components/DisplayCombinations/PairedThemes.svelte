<script lang="ts">
  import { isPairedDisplayPresetAvailable, type PairedDisplayPreset } from '@keymap-editor/keymap-core'
  import PairedScreen from './PairedScreen.svelte'

  let { themes, selectedId, inverted, rotate180, onSelect }: {
    themes: PairedDisplayPreset[]
    selectedId: string
    inverted: boolean
    rotate180: boolean
    onSelect: (id: string) => void
  } = $props()

  const animationLabels = { events: 'Battery saver', balanced: 'Balanced', always: 'Always animated' }
  const sides = ['left', 'right'] as const

  function githubProfile(value: string) {
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password) return
      const owner = /^\/([A-Za-z0-9-]+)(?:\/|$)/.exec(url.pathname)?.[1]
      if (owner) return new URL('/' + owner, url.origin).href
    } catch {
      return undefined
    }
  }
</script>

<div class="paired-themes" role="group" aria-label="Keebart themes">
  {#each themes as theme (theme.id)}
    {@const profile = githubProfile(theme.author.github)}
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
          {#if selected}<span><span aria-hidden="true">✓</span> Selected</span>{/if}
        </span>
        <span class="paired-screens">
          {#each sides as side}
            <PairedScreen presetId={theme.id} {side} {inverted} {rotate180} />
          {/each}
        </span>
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
        By
        {#if profile}
          <a class="display-addon-link" href={profile} target="_blank" rel="noopener noreferrer">{theme.author.name} on GitHub</a>
        {:else}
          {theme.author.name}
        {/if}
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
