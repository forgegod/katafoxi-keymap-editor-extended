<script lang="ts">
  import { symbolAlignPairFromView } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import Button from './Common/Button.svelte'

  let { element = $bindable() }: { element?: HTMLElement } = $props()
  let expanded = $state(false)
  const detailsId = $props.id()
  const marksOn = $derived(editor.canAlignHostSymbols && editor.symbolAlignOn)
  const pair = $derived(symbolAlignPairFromView(editor.hostLegend))
  const showWin = $derived(editor.symbolAlignShowsWinAltGr)
</script>

{#if marksOn && pair}
  <section class="align-key" class:expanded aria-label="Symbol difference marks" bind:this={element}>
    <span class="compared">{pair.leftLanguage.toUpperCase()} ↔ {pair.rightLanguage.toUpperCase()}</span>
    <Button
      class="mark-details"
      aria-expanded={expanded}
      aria-controls={detailsId}
      onclick={() => (expanded = !expanded)}
    >
      Explanations
      <svg class="chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
    </Button>
    <ul class="samples" id={detailsId}>
      <li class="sample">
        <span class="mini-keycap moved" aria-hidden="true"><span>●</span></span>
        <span>
          <strong>Position</strong> · {expanded
            ? 'A national or other non-basic symbol has no shared key, or is missing from one layout.'
            : 'Different key or missing'}
        </span>
      </li>
      <li class="sample">
        <span class="mini-keycap basic" aria-hidden="true"></span>
        <span>
          <strong>Basic</strong> · {expanded
            ? 'Typewriter punctuation differs on this key. With separate Linux layouts, you may need to switch layouts to type it.'
            : 'Punctuation differs'}
        </span>
      </li>
      {#if showWin}
        <li class="sample">
          <span class="mini-keycap win" aria-hidden="true"><span>!</span></span>
          <span>
            <strong>Win AltGr</strong> · {expanded
              ? 'The paired Windows layout keeps the other language’s AltGr or AltGr+Shift symbol at this position.'
              : 'Windows pairing conflict'}
          </span>
        </li>
      {/if}
    </ul>
  </section>
{/if}

<style>
  .align-key {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    flex: none;
    align-self: center;
    align-items: start;
    gap: 4px 10px;
    width: min(100%, var(--chrome-width, 100%));
    text-align: left;
    margin-inline: auto;
    margin-bottom: 6px;
    color: var(--text-muted);
    font-size: var(--font-xs);
    line-height: 1.35;
  }

  .compared {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    color: var(--text);
    font-weight: 700;
    white-space: nowrap;
  }

  @media (max-width: 40rem) {
    .align-key {
      position: sticky;
      left: 8px;
      align-self: flex-start;
      margin-inline: 0;
      width: min(100%, calc(100vw - 32px));
      grid-template-columns: auto 1fr;
    }

    .align-key:not(.expanded) .samples { display: none; }
    .align-key .samples { grid-column: 1 / -1; }
  }

  .samples {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .expanded .samples {
    flex-flow: column nowrap;
  }

  .sample {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  strong {
    color: var(--text);
    font-weight: 700;
  }

  .mini-keycap {
    position: relative;
    flex: none;
    align-self: start;
    box-sizing: border-box;
    width: 28px;
    height: 28px;
    border-radius: 5px;
    background-color: var(--key-face);
    font-weight: 700;
  }

  .mini-keycap span {
    position: absolute;
    top: 0;
    right: 3px;
  }

  .moved {
    color: var(--mark-diff);
    border-bottom: 2.5px dashed currentColor;
  }

  .basic {
    border-bottom: 3px solid var(--mark-basic);
    background-image: var(--mark-basic-hatch);
  }

  .win {
    color: var(--mark-altgr);
    border: 2px solid currentColor;
  }

  .align-key :global(.mark-details) {
    flex: none;
    justify-self: start;
    min-width: 24px;
    min-height: 28px;
    height: auto;
    border-color: var(--text-muted);
    font-size: var(--font-xs);
  }

  .chevron {
    flex: none;
  }

  :global(.mark-details[aria-expanded='true']) .chevron {
    transform: rotate(180deg);
  }

  @media (prefers-reduced-motion: no-preference) {
    .chevron {
      transition: transform 150ms ease;
    }
  }
</style>
