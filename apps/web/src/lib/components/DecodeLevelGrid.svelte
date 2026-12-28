<script lang="ts">
  import { tick, untrack } from 'svelte'
  import {
    adaptHostKeyLevels, hostLanguageName, hostLayoutMeta, hostLevelDisplay,
    hostLevelLabels, hostLevels, isEmptyHostKeysym, keysymToGlyph, withEditableLegendDecodeGaps,
    type HostLanguageId, type HostLegendView, type HostLevelPatch, type LegendDecodeCard
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte'
  import type { HostDraft } from './KeyEditor/host-draft.svelte'
  import HostSymbolPicker from './HostSymbolPicker.svelte'

  let { card, zmk, view, pair = $bindable(), draft, unicodeCount, initialLevel, announce }: {
    card: LegendDecodeCard
    zmk: string
    view: HostLegendView
    pair: HostLanguageId[]
    draft: HostDraft
    unicodeCount: number
    initialLevel: number
    announce: (message: string) => void
  } = $props()

  let grid: HTMLDivElement
  let armed = $state<{ language: HostLanguageId; level: number } | null>(
    untrack(() => ({ language: pair[0], level: initialLevel }))
  )
  const columns = $derived.by(() => {
    void editor.hostLayoutRevision
    const selected = { ...view, keycap: pair, columns: view.columns.map(c => ({ ...c, visible: true })) }
    const decoded = withEditableLegendDecodeGaps(card, selected)
    return pair.map(language => {
      const id = view.columns.find(column => column.language === language)!.layoutId
      const originId = editor.hostOriginId(language, id)
      const origin = originId ? hostLevels(originId, zmk)?.keysyms : undefined
      const column = decoded.current.find(c => c.language === language)
      const osTag = column?.osTag ?? hostLayoutMeta(id)?.osTag
      const levels = draft.levels(language, zmk)
      return {
        language, code: language.toUpperCase(), name: hostLanguageName(language),
        osTag, labels: hostLevelLabels(osTag), levels,
        slots: levels.map((keysym, index) => {
          const display = hostLevelDisplay(keysym)
          const base = origin?.[index] ?? 'NoSymbol'
          return {
            keysym, base, differs: keysym !== base, dead: keysym.startsWith('dead_'),
            text: isEmptyHostKeysym(keysym) ? '—' : display.text || keysym
          }
        })
      }
    })
  })
  type Column = (typeof columns)[number]
  const target = $derived(columns.find(c => c.language === armed?.language))
  const required = $derived(armed && editor.unicodeServiceRequirement({ ...armed, zmk }, unicodeCount))
  const dropsWarning = $derived(columns.filter(c => keysymToGlyph(c.levels[0]) == null &&
    (c.slots[0].differs || (armed?.language === c.language && armed.level === 0))))
  const deadWarning = $derived(columns.some(c => c.osTag === 'macos' && c.slots.some(s => s.differs && s.dead)))

  function choose(index: number, language: HostLanguageId) {
    const next = [...pair]
    const existing = next.indexOf(language)
    if (existing >= 0) next[existing] = next[index]
    next[index] = language
    pair = next
    armed = { language, level: armed?.level ?? 0 }
  }

  function write(column: Column, patch: HostLevelPatch, message: string) {
    const language = column.language
    const level = Number(Object.keys(patch)[0])
    armed = { language, level }
    if (!draft.stage({ language, zmk, patch })) return
    announce(message)
    void tick().then(() => grid?.querySelector<HTMLButtonElement>(
      `[data-host-edit][data-language="${language}"][data-level="${level}"]`
    )?.focus())
  }

  function pick(keysym: string) {
    if (!target || !armed) return
    write(target, { [armed.level]: keysym }, `${target.name} ${target.labels[armed.level]} set to ${keysym}.`)
  }
</script>

{#snippet selector(column: Column, index: number)}
  <select aria-label={index ? 'Right language column' : 'Left language column'}
    value={column.language} onchange={event => choose(index, event.currentTarget.value as HostLanguageId)}>
    {#each view.columns as option}
      <option value={option.language}>{option.language.toUpperCase()} · {hostLayoutMeta(option.layoutId)?.name}</option>
    {/each}
  </select>
{/snippet}

{#snippet cell(column: Column, level: number)}
  {@const slot = column.slots[level]}
  {@const name = column.name + ' ' + column.labels[level]}
  {@const label = name + ' · ' + slot.keysym + (slot.differs ? ' · origin ' + slot.base : '')}
  <div class="slot-cell">
    <button type="button" class="slot" class:diff={slot.differs}
      data-host-edit data-language={column.language} data-level={level} data-keysym={slot.keysym}
      title={label} aria-label={'Edit ' + label}
      aria-pressed={armed?.language === column.language && armed.level === level}
      onclick={() => armed = { language: column.language, level }}>
      <bdi>{slot.text}</bdi>
      {#if slot.dead}<small>dead</small>{/if}
    </button>
    {#if slot.differs}
      <button type="button" class="revert" data-host-revert data-language={column.language} data-level={level}
        aria-label={`Revert ${name} to origin ${slot.base}`} title={`Restore ${slot.base}`}
        onclick={() => write(column, { [level]: slot.base }, `Restored ${name} to ${slot.base}.`)}>↺</button>
    {/if}
  </div>
{/snippet}

{#snippet adapt(from: Column, to: Column, arrow: string, level?: number)}
  {@const patch = adaptHostKeyLevels(from.levels, to.levels, level)}
  {#if Object.keys(patch).length}
    {@const label = level == null ? `Copy non-empty ${from.code} → ${to.code}`
      : `Copy ${from.code} ${from.labels[level]} ${patch[level]} to ${to.code} ${to.labels[level]}`}
    <button type="button" class="adapt" data-from={from.language} data-to={to.language} data-level={level ?? 'all'}
      aria-label={label} title={label}
      onclick={() => write(to, patch, `Copied ${Object.values(patch).join(', ')} from ${from.name} to ${to.name}.`)}>
      {level == null ? label : arrow}
    </button>
  {/if}
{/snippet}

<div class="os-layout">
  <div>
    <div class="decode-table" class:single={!columns[1]} role="group" aria-label="Host levels" bind:this={grid}>
      <strong>Level</strong>
      {@render selector(columns[0], 0)}
      {#if columns[1]}
        <strong>Adapt</strong>
        {@render selector(columns[1], 1)}
      {/if}
      {#each [0, 1, 2, 3] as level}
        <span class="level-label">
          {columns[0].labels[level]}
          {#if columns[1] && columns[0].labels[level] !== columns[1].labels[level]}
            <br />{columns[1].labels[level]}
          {/if}
        </span>
        {@render cell(columns[0], level)}
        {#if columns[1]}
          <div class="arrows">
            {@render adapt(columns[0], columns[1], '→', level)}
            {@render adapt(columns[1], columns[0], '←', level)}
          </div>
          {@render cell(columns[1], level)}
        {/if}
      {/each}
    </div>
    {#if columns[1]}
      <div class="bulk">
        {@render adapt(columns[0], columns[1], '→')}
        {@render adapt(columns[1], columns[0], '←')}
      </div>
    {:else}
      <p>Add another language in Host to adapt characters between layouts.</p>
    {/if}
    <p>Adapt copies keysyms, including dead keys. Empty levels are skipped. Amber marks changes from the OS origin.</p>
    {#each columns as column}
      {#if column.slots.some(slot => slot.differs)}
        <button type="button" onclick={() => write(column,
          Object.fromEntries(column.slots.flatMap((s, i) => s.differs ? [[i, s.base]] : [])),
          `Restored ${column.name} ${zmk} to origin.`)}>Revert {column.code} key to origin</button>
      {/if}
    {/each}
    {#if deadWarning}
      <p role="alert">macOS exports dead keys as literal accent marks.</p>
    {/if}
    {#each dropsWarning as column}
      <p role="note">{column.name} has a non-character base. This key drops out of composition.</p>
    {/each}
    {#if required && !draft.pending}
      <p role="note" data-unicode-guard="note">
        Reserved for {unicodeCount} &amp;uc {unicodeCount === 1 ? 'key' : 'keys'}. Keep unshifted “{required}” here.
        Shift and {target?.osTag === 'macos' ? 'Option' : 'AltGr'} are free.
      </p>
    {/if}
  </div>
  {#if target && armed}
    <div class="catalog-panel">
      <strong>Edit {target.name} {target.labels[armed.level]} · {zmk}</strong>
      <div class="catalog">
        <HostSymbolPicker language={target.language} onPick={pick} />
      </div>
    </div>
  {/if}
</div>

<style>
  .os-layout {
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
  }
  .decode-table {
    display: grid;
    grid-template-columns: 36px minmax(0, 1fr) 60px minmax(0, 1fr);
    gap: 6px 4px;
    align-items: center;
    text-align: center;
    font-size: var(--font-sm);
  }
  .decode-table.single { grid-template-columns: 36px minmax(0, 1fr); }
  .slot-cell, .arrows, .bulk {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }
  .bulk {
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .slot-cell .slot {
    flex: 1;
    min-height: 36px;
    overflow: hidden;
    padding: 2px;
    font: var(--font-lg)/1.2 var(--glyph-font);
  }
  .slot[aria-pressed=true] {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .slot.diff[aria-pressed=true] {
    box-shadow: inset 0 0 0 2px var(--accent-strong);
  }
  .slot.diff {
    background: var(--highlight);
    color: var(--amber-ink);
  }
  .slot small { display: block; font-size: var(--font-xs); }
  .arrows button, .revert { width: 28px; padding: 0; font-size: var(--font-icon); }
  select { width: 100%; }
  .catalog-panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-height: 340px;
    padding: 4px 0;
  }
  .catalog-panel > strong { padding-inline: 4px; }
  .catalog {
    overflow-y: auto;
    scroll-padding-top: 48px;
  }
  @media (min-width: 44rem) {
    .os-layout { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); }
  }
</style>
