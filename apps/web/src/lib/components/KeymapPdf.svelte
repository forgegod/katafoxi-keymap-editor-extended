<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import {
    hostLanguageName, hostLanguagesAvailable, planKeymapPrint, printPapers,
    skippableLayer, type HostLanguageId, type PrintOptions, type PrintSource
  } from '@keymap-editor/keymap-core'
  import { downloadKeymapPdf } from '../download'
  import { keymapPdf, printFont, printFontBytes } from '../pdf/keymap-pdf'
  import BoardDialog from './BoardDialog.svelte'

  let { source, onclose }: { source: PrintSource, onclose: () => void } = $props()
  // Keep the captured device data and host selection stable throughout preview and download.
  const snapshot = untrack(() => source)
  const { host, keymap, studio } = snapshot
  const configured = host.columns.map(column => column.language)
  const extra = hostLanguagesAvailable(host)
  let languages = $state<HostLanguageId[]>(configured.slice(0, 3))
  let layers = $state(keymap.layers.map((_, i) => i))
  let skipEmpty = $state(true)
  let paper = $state<PrintOptions['paper']>('a4')
  let include = $state(false)
  let behaviors = $state(true)
  let combos = $state(true)
  let macros = $state(false)
  let pageIndex = $state(0)
  let zoom = $state(false)
  const plan = $derived(planKeymapPrint(snapshot, {
    paper, languages, layers, skipEmpty,
    appendix: include ? { behaviors, combos, macros } : undefined
  }, printFont))
  const index = $derived(Math.max(0, Math.min(pageIndex, plan.pages.length - 1)))
  const page = $derived(plan.pages[index])
  const zoomWidth = $derived(plan.width * Math.max(2, 14 / Math.max(1, plan.minSize)))
  const densityAdvice = $derived(paper === 'a4' || paper === 'letter'
    ? 'Try A3 or Tabloid.'
    : languages.length > 1
      ? 'Select fewer host languages for larger legends.'
      : 'Some firmware labels remain compact at this board density.')
  const tags = $derived(['FW', ...languages.map(id => id.toUpperCase())].join(' + '))

  function toggleLanguage(id: HostLanguageId) {
    languages = languages.includes(id) ? languages.filter(item => item !== id) : [...languages, id]
  }
  onMount(() => {
    const face = new FontFace('KeymapPrint', printFontBytes())
    document.fonts.add(face)
    void face.load()
    return () => { document.fonts.delete(face) }
  })
</script>

{#snippet languageChoice(id: HostLanguageId)}
  <label>
    <input type="checkbox" checked={languages.includes(id)} disabled={!languages.includes(id) && languages.length >= 3}
      onchange={() => toggleLanguage(id)} />
    {id.toUpperCase()} · {hostLanguageName(id)}
  </label>
{/snippet}

<BoardDialog title="Export keymap PDF" subtitle={snapshot.name + ' · ' + (studio ? 'Live Studio snapshot' : 'Current draft')} {onclose}>
  {#if studio}
    <p class="hint">{plan.snapshot}. Host legends are composed locally.</p>
  {/if}
  {#if plan.dense}
    <p class="notice" role="status">Dense print advisory · Smallest legend {plan.minSize.toFixed(1)} pt. Check the preview before printing. {densityAdvice}</p>
  {/if}
  {#if plan.missing.length}
    <p class="notice" role="status">Missing glyphs are printed as character codes · {plan.missing.join(', ')}</p>
  {/if}
  <div class="print-layout">
    <div class="options">
      <section>
        <h3>Export options</h3>
        <label>Paper size
          <select bind:value={paper}>
            {#each Object.entries(printPapers) as [id, info]}
              <option value={id}>{info.label}</option>
            {/each}
          </select>
        </label>
        1 layer per page · {plan.pitch.toFixed(1)} pt pitch
      </section>
      <fieldset>
        <legend>Host languages</legend>
        Firmware first, then up to 3 languages in selection order.
        {#each configured as id}
          {@render languageChoice(id)}
        {/each}
        {#if extra.length}
          <details>
            <summary>Other system layouts</summary>
            {#each extra as id}
              {@render languageChoice(id)}
            {/each}
          </details>
        {/if}
      </fieldset>
      <fieldset>
        <legend>Layers to export</legend>
        {#each keymap.layers as _, i}
          {@const empty = skippableLayer(keymap, i, !!studio)}
          <label>
            <input type="checkbox" disabled={empty && skipEmpty} checked={layers.includes(i) && !(empty && skipEmpty)}
              onchange={() => layers = layers.includes(i) ? layers.filter(n => n !== i) : [...layers, i]} />
            L{i} · {keymap.layer_names?.[i] || 'Layer ' + i}{empty ? ' (all &trans)' : ''}
          </label>
        {/each}
        <label><input type="checkbox" bind:checked={skipEmpty} /> Skip empty (&amp;trans) layers</label>
      </fieldset>
      {#if !studio}
        <fieldset>
          <legend>Reference tables</legend>
          <label><input type="checkbox" bind:checked={include} /> Reference Appendix</label>
          {#if include}
            <label><input type="checkbox" bind:checked={behaviors} /> Hold-Taps &amp; Mod-Morphs</label>
            <label><input type="checkbox" bind:checked={combos} /> Combos</label>
            <label><input type="checkbox" bind:checked={macros} /> Macro bodies (opt-in)</label>
          {/if}
        </fieldset>
      {/if}
    </div>
    <section class="preview">
      <h3>Print preview</h3>
      <div class="choices">
        {#each plan.pages as item, i}
          <button aria-pressed={i === index} onclick={() => pageIndex = i}>P{i+1} · {item.title}</button>
        {/each}
      </div>
      {#if page}
        <button aria-pressed={zoom} onclick={() => zoom = !zoom}>Zoom preview</button>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling for the zoomed page) -->
        <div class="paper" role="region" aria-label="Scrollable print preview" tabindex="0" class:zoom style:--zoom-width={zoomWidth + 'px'}>
          <svg viewBox={'0 0 ' + plan.width + ' ' + plan.height} role="img" aria-label={'Print preview of ' + page.title + ' · ' + tags}>
            {#each page.groups as box}
              <g transform={'translate(' + box.x + ' ' + box.y + ') rotate(' + box.angle + ')'}>
                {#if box.width}
                  <rect width={box.width} height={box.height} fill="#f7fafc" stroke="#57697a" stroke-width=".45"/>
                {/if}
                {#each box.texts as line}
                  <text x={line.x} y={line.y} font-size={line.size} fill={line.accent ? '#0a5266' : '#142131'}>{line.text}</text>
                {/each}
              </g>
            {/each}
          </svg>
        </div>
        <p>Selectable text · Embedded Unicode font · No repository writes</p>
        <details>
          <summary>Read page as text</summary>
          {#each page.groups as box}
            {#if box.keyRows}
              <p>Key #{box.keyIndex} · {box.keyRows.map(row => row.tag + ' ' + row.text).join(' · ')}</p>
            {:else}
              <p>{box.texts.map(line => line.text).join(' ')}</p>
            {/if}
          {/each}
        </details>
      {:else}
        <p>Select at least one layer{studio ? '' : ' or reference table'}.</p>
      {/if}
    </section>
  </div>
  {#snippet actions()}
    <span role="status">{tags} · {printPapers[paper].label} · {page ? 'Page ' + (index + 1) + ' of ' + plan.pages.length : 'No pages selected'}</span>
    <button class="primary" disabled={!page} onclick={() => downloadKeymapPdf(keymapPdf(plan), snapshot.name)}>Download .pdf</button>
  {/snippet}
</BoardDialog>

<style>
  .print-layout { display: grid; grid-template-columns: 280px minmax(0,1fr); align-items: start; gap: 12px; }
  .options { display: grid; gap: 10px; min-width: 0; }
  .preview { position: sticky; top: 0; background: var(--surface-sunken); }
  summary { cursor: pointer; min-height: 28px; color: var(--accent-strong); text-decoration: underline; }
  .preview > button { margin-top: 8px; }
  .paper { overflow: auto; max-height: 53dvh; margin-top: 12px; }
  .zoom svg { width: var(--zoom-width); max-height: none; }
  svg { display: block; width: 100%; max-height: 53dvh; background: white; text-rendering: geometricPrecision; font-kerning: none; font-family: KeymapPrint, sans-serif; }
  @media (max-width: 48rem) {
    .print-layout { grid-template-columns: minmax(0,1fr); }
    .preview { position: static; }
  }
</style>
