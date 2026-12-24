<script lang="ts">
  import { editor } from '../editor.svelte.js'
  import Button from './Common/Button.svelte'

  let { element = $bindable() }: { element?: HTMLElement } = $props()
  let expanded = $state(false)
  const detailsId = $props.id()
  const marksOn = $derived(editor.canAlignHostSymbols && editor.symbolAlignOn)
  const showWin = $derived(editor.symbolAlignShowsWinAltGr)
</script>

{#if marksOn}
  <section class="align-key" aria-label="Symbol difference marks" bind:this={element}>
    <ul class="samples">
      <li class="sample">
        <span class="mini-keycap moved" aria-hidden="true"><span>●</span></span>
        <span><strong>Position</strong> · Different key or missing</span>
      </li>
      <li class="sample">
        <span class="mini-keycap basic" aria-hidden="true"></span>
        <span><strong>Basic</strong> · Punctuation differs</span>
      </li>
      {#if showWin}
        <li class="sample">
          <span class="mini-keycap win" aria-hidden="true"><span>!</span></span>
          <span><strong>Win AltGr</strong> · Windows pairing conflict</span>
        </li>
      {/if}
    </ul>
    <Button
      class="mark-details"
      aria-expanded={expanded}
      aria-controls={detailsId}
      onclick={() => (expanded = !expanded)}
    >{expanded ? 'Hide details' : 'Full explanations'}</Button>
    <dl id={detailsId} hidden={!expanded}>
      <dt>Position</dt>
      <dd>A national or other non-basic symbol has no shared key, or is missing from one layout.</dd>
      <dt>Basic</dt>
      <dd>Typewriter punctuation differs on this key. With separate Linux layouts, you may need to switch layouts to type it.</dd>
      {#if showWin}
        <dt>Win AltGr</dt>
        <dd>The paired Windows layout keeps the other language’s AltGr or AltGr+Shift symbol at this position.</dd>
      {/if}
    </dl>
  </section>
{/if}

<style>
  .align-key {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    max-width: 100%;
    margin-top: 6px;
    color: var(--text-muted);
    font-size: var(--font-xs);
    line-height: 1.35;
  }

  .samples {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .sample {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  strong,
  dt {
    color: var(--text);
    font-weight: 700;
  }

  .mini-keycap {
    position: relative;
    flex: none;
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
    min-height: 24px;
    height: 24px;
    font-size: var(--font-xs);
  }

  dl {
    flex-basis: 100%;
    margin: 0;
  }

  dd {
    margin: 0 0 4px;
  }
</style>
