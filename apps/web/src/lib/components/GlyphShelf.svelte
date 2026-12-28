<script lang="ts">
  import type { HostSymbolShelf, HostSymbolShelfEntry } from '@keymap-editor/keymap-core'

  interface Props {
    shelf: HostSymbolShelf
    expanded: boolean
    disabled?: boolean
    entryLabel: (entry: HostSymbolShelfEntry) => string
    onToggle: () => void
    onPick: (entry: HostSymbolShelfEntry) => void
    onShowLoupe: (event: Event, entry: HostSymbolShelfEntry) => void
    onHideLoupe: () => void
  }

  let {
    shelf,
    expanded,
    disabled = false,
    entryLabel,
    onToggle,
    onPick,
    onShowLoupe,
    onHideLoupe
  }: Props = $props()
</script>

<section class="shelf" data-shelf={shelf.id} data-open={expanded ? 'true' : 'false'}>
  {#if shelf.open}
    <h2 class="shelf-title">{shelf.title}</h2>
  {:else}
    <button
      type="button"
      class="shelf-toggle"
      aria-expanded={expanded}
      onclick={onToggle}
    >
      {shelf.title}
    </button>
  {/if}
  {#if shelf.open || expanded}
    {#if shelf.note}
      <p class="shelf-note" role="note">{shelf.note}</p>
    {/if}
    <div class="glyph-grid" role="group" aria-label={shelf.title}>
      {#each shelf.entries as entry (`${shelf.id}-${entry.keysym}`)}
        <button
          type="button"
          class="glyph"
          class:modifier={!entry.glyph && !entry.dead}
          class:dead={entry.dead}
          class:idle={disabled}
          {disabled}
          aria-label={entryLabel(entry)}
          onmouseover={event => onShowLoupe(event, entry)}
          onmouseout={onHideLoupe}
          onfocus={event => onShowLoupe(event, entry)}
          onblur={onHideLoupe}
          onclick={() => onPick(entry)}
        >
          {entry.glyph || entry.keysym}
        </button>
      {/each}
    </div>
  {/if}
</section>

<style>
  .shelf {
    margin: 0 0 8px;
  }

  .shelf:last-child {
    margin-bottom: 0;
  }

  .shelf-title {
    margin: 0 0 4px;
    font-size: var(--font-xs);
    font-weight: 700;
    letter-spacing: 0.03em;
    color: var(--paper-ink-muted);
  }

  .shelf-toggle {
    display: block;
    width: 100%;
    margin: 0 0 4px;
    padding: 3px 6px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: color-mix(in srgb, var(--paper-shade) 6%, transparent);
    color: var(--paper-ink-strong);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }

  .shelf-toggle:hover {
    background: color-mix(in srgb, var(--paper-shade) 10%, transparent);
  }

  .shelf-note {
    margin: 0 0 4px;
    color: var(--paper-ink-muted);
    font-size: var(--font-xs);
    line-height: 1.4;
  }

  .glyph-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
  }

  .glyph {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    max-width: 100%;
    overflow: hidden;
    overflow-wrap: anywhere;
    min-height: 26px;
    margin: 0;
    padding: 2px 4px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    background: var(--surface);
    color: var(--text);
    font-family: var(--glyph-font, Inter, 'Noto Sans', sans-serif);
    font-size: 13px;
    line-height: 1.2;
    cursor: pointer;
  }

  .glyph:hover {
    background: var(--paper-deep);
  }

  .glyph.idle {
    color: var(--paper-ink-muted);
  }

  .glyph.idle:hover {
    background: var(--surface);
  }

  .glyph.modifier {
    font-size: var(--font-xs);
    color: var(--paper-ink);
  }

  .glyph.dead {
    text-decoration: underline dotted;
    text-underline-offset: 3px;
  }
</style>
