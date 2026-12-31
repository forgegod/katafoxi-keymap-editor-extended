<script module lang="ts">
  import { decodeKeebartFramePixels, getKeebartPresetPreviewFrames } from '@keymap-editor/keymap-core'
  import { pairedElapsed } from './paired-preview.svelte.js'

  export { oledScreen }

  // Sample the bundled monochrome artwork onto the wired panel's pixel grid.
  function paintOled(canvas: HTMLCanvasElement, { id, side, live }: {
    id: string
    side: 'left' | 'right'
    live: boolean
  }) {
    const frames = getKeebartPresetPreviewFrames(id)
    const context = canvas.getContext('2d')
    if (!frames || !context) return
    const { width, height } = canvas
    const image = context.createImageData(width, height)
    let last = -1
    const draw = (elapsed: number) => {
      const index = Math.floor(elapsed / frames.frameDurationMs) % frames[side].length
      if (last === index) return
      last = index
      const pixels = decodeKeebartFramePixels(frames[side][index])
      for (let y = 0; y < height; y++) {
        const row = Math.floor((y + 0.5) * frames.height / height) * frames.width
        for (let x = 0; x < width; x++) {
          const ink = pixels[row + Math.floor((x + 0.5) * frames.width / width)]
          const i = (y * width + x) * 4
          image.data[i] = image.data[i + 1] = image.data[i + 2] = ink ? 255 : 0
          image.data[i + 3] = 255
        }
      }
      context.putImageData(image, 0, 0)
    }
    // Idle boards never start the shared animation timer or inherit its last frame.
    if (!live) return draw(0)
    return { destroy: pairedElapsed.subscribe(draw) }
  }
</script>

{#snippet oledScreen(id: string, side: 'left' | 'right', mode: 'gallery' | 'idle' | 'preview' = 'gallery')}
  {@const compact = mode !== 'gallery'}
  <span class="mip-preview" data-compact={compact}>
    <span class="mip-bezel" role="img" aria-hidden={!compact}
      aria-label={side === 'left' ? 'Left OLED preview' : 'Right OLED preview'}>
      {#key `${id}-${mode}`}
        <canvas width="64" height="128" data-preset={id} data-side={side}
          use:paintOled={{ id, side, live: mode === 'preview' }} aria-hidden="true"></canvas>
      {/key}
    </span>
    {#if !compact}<span>{side === 'left' ? 'Left' : 'Right'}</span>{/if}
  </span>
{/snippet}

<script lang="ts">
  import { isPairedDisplayPresetAvailable, type PairedDisplayPreset } from '@keymap-editor/keymap-core'
  import PairedScreen from './PairedScreen.svelte'
  import SharpMipScreen from './SharpMipScreen.svelte'

  let { themes, selectedId, inverted, rotate180, oled = false, stationary = false, onSelect }: {
    oled?: boolean
    stationary?: boolean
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
        aria-label={stationary ? theme.name : undefined}
        onclick={() => onSelect(theme.id)}
      >
        <span class="display-preset-title-row">
          <span class="display-preset-title">{theme.name}</span>
          {#if selected}<span><span aria-hidden="true">✓</span> Selected</span>{/if}
        </span>
        <span class="paired-screens">
          {#each sides as side}
            {#if oled}
              {@render oledScreen(theme.id, side)}
            {:else if stationary}
              {#if side === 'right'}
                <svg class="matched-link" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  stroke-width="2" width="14" height="14" aria-hidden="true">
                  <path d="M10 13.5a4 4 0 0 0 5.7 0l3.8-3.8a4 4 0 0 0-5.7-5.7L12 5.8m2 4.7a4 4 0 0 0-5.7 0l-3.8 3.8a4 4 0 0 0 5.7 5.7l1.8-1.8" />
                </svg>
              {/if}
              <SharpMipScreen presetId={theme.id} {side} elapsedMs={0} {inverted} {rotate180} compact />
            {:else}
              <PairedScreen presetId={theme.id} {side} {inverted} {rotate180} />
            {/if}
          {/each}
        </span>
        <span class="theme-tagline">{theme.tagline}</span>
        <span class="theme-description">{oled ? theme.description : theme.description.split(/(?<=\.) (?:Nebula photo|Photo):/)[0]}</span>
        <span class="display-preset-meta">
          {oled ? 'Preview only' : available ? 'Available' : theme.implemented ? 'Preview only · License pending' : 'Preview only · Firmware support pending'}
        </span>
      </button>
      <div class="display-preset-badges">
        <span class="display-chip">{animationLabels[theme.animationMode]}</span>
        <span class="display-chip">{theme.license.code}</span>
        {#if !oled && theme.displays.oled_64x128.supported}
          <span class="display-chip">OLED 64×128</span>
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

<style>
  .mip-preview[data-compact='false'] .mip-bezel {
    width: 64px;
    aspect-ratio: 1 / 2;
  }

  .mip-preview[data-compact='true'] .mip-bezel {
    display: block;
    box-sizing: border-box;
    width: 100%;
    height: 100%;
  }

  canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    image-rendering: pixelated;
  }
</style>
