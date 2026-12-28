<script module lang="ts">
  export const hostSymbolExpandedByLanguage = new Map<string, Record<string, boolean>>()
</script>

<script lang="ts">
  import {
    hostSymbolPickValue,
    hostSymbolShelves,
    isUninkedHostGlyph,
    type HostLanguageId,
    type HostSymbolShelf,
    type HostSymbolShelfEntry
  } from '@keymap-editor/keymap-core'
  import GlyphShelf from './GlyphShelf.svelte'

  let { language, onPick }: {
    language: HostLanguageId
    onPick: (keysym: string) => void
  } = $props()

  let preview = $state<HostSymbolShelfEntry | null>(null)
  let expanded = $state<Record<string, boolean>>({})
  const shelves = $derived(hostSymbolShelves(language))

  $effect(() => {
    expanded = hostSymbolExpandedByLanguage.get(language) ?? {}
    preview = null
  })

  function isExpanded(shelf: HostSymbolShelf): boolean {
    return expanded[shelf.id] ?? shelf.open
  }

  function toggleShelf(id: string) {
    const next = { ...expanded, [id]: !expanded[id] }
    expanded = next
    hostSymbolExpandedByLanguage.set(language, next)
  }

  function entryLabel(entry: HostSymbolShelfEntry): string {
    if (entry.dead) return `Dead key ${entry.glyph} ${entry.keysym}`
    return entry.glyph ? `${entry.glyph} ${entry.keysym}` : entry.keysym
  }

</script>

<section class="host-symbol-picker" aria-label="Host symbol catalog">
  <div class="picker-chrome">
    <strong>Symbols · {language.toUpperCase()}</strong>
    <button type="button" class="clear-slot" aria-label="Clear level" onclick={() => onPick('NoSymbol')}>Clear</button>
    <span aria-hidden="true">
      {#if preview}
        {#if !isUninkedHostGlyph(preview.glyph)}<bdi>{preview.glyph}</bdi>{/if}
        {preview.keysym}
      {/if}
    </span>
  </div>
  {#each shelves as shelf (shelf.id)}
    <GlyphShelf
      {shelf}
      expanded={isExpanded(shelf)}
      {entryLabel}
      onToggle={() => toggleShelf(shelf.id)}
      onPick={entry => onPick(hostSymbolPickValue(entry))}
      onShowLoupe={(_, entry) => preview = entry}
      onHideLoupe={() => preview = null}
    />
  {/each}
</section>

<style>
  /* Leave room for focus rings while the sticky surface spans the full scrollport. */
  .host-symbol-picker { padding: 0 4px 4px; }
  .picker-chrome {
    --preview-height: 40px;
    position: sticky;
    top: 0;
    z-index: 1;
    margin-inline: -4px;
    padding-inline: 4px;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--preview-height);
    background: var(--paper);
  }
  .picker-chrome span {
    display: flex;
    align-items: center;
    gap: 5px;
    max-height: var(--preview-height);
    overflow: hidden;
    font-size: var(--font-xs);
  }
  bdi {
    min-width: 1em;
    height: var(--preview-height);
    overflow: hidden;
    text-align: center;
    font: 26px/var(--preview-height) var(--glyph-font);
  }
</style>
