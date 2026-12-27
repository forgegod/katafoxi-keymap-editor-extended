<script lang="ts">
  import { tick } from 'svelte'
  import {
    hostLevelLabels,
    addHostLanguage,
    hostLanguageName,
    hostLanguagesAvailable,
    hostLayoutChoice,
    isAddableHostLanguage,
    removeHostLanguage,
    replaceHostLanguage,
    setHostColumnAlt,
    toggleHostLanguage,
    type HostLanguageId,
    type HostLegendColumn
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import { clickOutside } from '../actions/click-outside'
  import { pushEscapeHandler } from '../escape-stack'
  import EyeToggle from './EyeToggle.svelte'
  import PressToggle from './Common/PressToggle.svelte'
  import HostProfileMenu from './HostProfileMenu.svelte'
  import { legendMenuKeys, legendPopover } from '../actions/legend-popover'
  import LangFlag from './LangFlag.svelte'

  const levelFields = ['altGr', 'altGrShift'] as const
  const REMOVE_LANGUAGE = '__remove__'

  interface Props {
    column?: HostLegendColumn
    /** Multilang face shows every column; the eye waits until that face is off. */
    languagesStacked?: boolean
    pickingFor?: HostLanguageId | null
    pickingNew?: boolean
    openProfile?: HostLanguageId | null
  }

  let {
    column,
    languagesStacked = false,
    pickingFor = $bindable(null),
    pickingNew = $bindable(false),
    openProfile = $bindable(null)
  }: Props = $props()

  const choice = $derived(column ? hostLayoutChoice(column.layoutId) : undefined)
  const labels = $derived(hostLevelLabels(choice?.osTag))
  const modifier = $derived(choice?.osTag === 'macos' ? 'Option' : 'AltGr')
  const language = $derived(column?.language)
  const extra = $derived(language != null && isAddableHostLanguage(language))
  let trigger: HTMLButtonElement
  const languageName = $derived(choice?.languageName ?? language ?? '')
  const choosing = $derived(language != null && pickingFor === language)
  const addable = $derived(hostLanguagesAvailable(editor.hostLegend))

  $effect(() => {
    const open = column ? choosing : pickingNew
    if (!open) return
    return pushEscapeHandler(() => {
      closeLangMenu()
      trigger?.focus()
    })
  })

  function closeLangMenu() {
    if (column) pickingFor = null
    else pickingNew = false
  }

  function toggleLanguage() {
    if (!language || languagesStacked) return
    void editor.commitHostMap(toggleHostLanguage(editor.hostLegend, language))
  }

  function toggleAddLanguage() {
    if (addable.length === 0) return
    pickingNew = !pickingNew
    pickingFor = null
    openProfile = null
  }

  // Replacing a keyed column removes its trigger. Focus the new column or + Lang.
  async function focusLanguage(value?: string) {
    const lane = trigger.closest('.host-pipeline')
    await tick()
    const changed = value && lane?.querySelector<HTMLButtonElement>(`[data-language="${value}"] .lang-flag`)
    const fallback = lane?.querySelector<HTMLButtonElement>('.add-language')
    if (changed) changed.focus()
    else fallback?.focus()
  }

  function pickNewLanguage(value: string) {
    if (!isAddableHostLanguage(value)) return
    pickingNew = false
    pickingFor = null
    void editor.commitHostMap(addHostLanguage(editor.hostLegend, value))
    void focusLanguage(value)
  }

  function toggleLanguagePicker() {
    if (!column || !language || !extra) return
    pickingNew = false
    pickingFor = pickingFor === language ? null : language
    openProfile = null
  }

  function changeLanguage(value: string) {
    if (!language) return
    if (value === REMOVE_LANGUAGE) {
      pickingNew = false
      pickingFor = null
      void editor.commitHostMap(removeHostLanguage(editor.hostLegend, language))
      void focusLanguage()
      return
    }
    if (!isAddableHostLanguage(value) || value === language) {
      pickingFor = null
      return
    }
    pickingNew = false
    pickingFor = null
    void editor.commitHostMap(replaceHostLanguage(editor.hostLegend, language, value))
    void focusLanguage(value)
  }

  function toggleAlt(field: 'altGr' | 'altGrShift', on: boolean) {
    if (!language) return
    void editor.commitHostMap(setHostColumnAlt(editor.hostLegend, language, field, !on))
  }

  function hoverAlt(kind: 'altGr' | 'altGrShift') {
    if (choice?.osTag === 'macos') {
      editor.setLegendHover({ kind: kind === 'altGr' ? 'option' : 'optionShift' })
    } else {
      editor.setLegendHover({ kind })
    }
  }

  function clearHover() {
    editor.setLegendHover(null)
  }

</script>

{#snippet languageMenu()}
  <div class="lang-menu" use:clickOutside={{ enabled: column ? choosing : pickingNew, handler: closeLangMenu }}>
    <button
      bind:this={trigger}
      type="button"
      class={column ? 'lang-flag' : 'add-language'}
      aria-label={column ? `Language ${languageName}` : 'Add language'}
      title={column ? languageName : 'Add language'}
      aria-haspopup="listbox"
      aria-expanded={column ? choosing : pickingNew}
      onclick={column ? toggleLanguagePicker : toggleAddLanguage}
    >
      {#if column}
        <LangFlag language={column.language} />
        {column.language.toUpperCase()}
      {:else}
        <span class="add-mark" aria-hidden="true">+</span>
        <span class="add-label">Lang</span>
      {/if}
      <span class="caret" aria-hidden="true"></span>
    </button>
    {#if column ? choosing : pickingNew}
      <ul class="lang-list" role="listbox" aria-label="Language"
        use:legendPopover use:legendMenuKeys>
        {#if column}
          <li role="none">
            <button type="button" class="lang-item selected" role="option" aria-selected="true" disabled>
              <LangFlag language={column.language} />
              <span>{hostLanguageName(column.language)}</span>
            </button>
          </li>
        {/if}
        {#each addable as option (option)}
          <li role="none">
            <button type="button" class="lang-item" role="option" aria-selected="false"
              onclick={() => {
                trigger?.focus()
                if (column) changeLanguage(option)
                else pickNewLanguage(option)
              }}>
              <LangFlag language={option} />
              <span>{hostLanguageName(option)}</span>
            </button>
          </li>
        {/each}
        {#if column}
          <li class="lang-sep" aria-hidden="true"></li>
          <li role="none">
            <button type="button" class="lang-item danger" role="option" aria-selected="false"
              onclick={() => changeLanguage(REMOVE_LANGUAGE)}>Remove language</button>
          </li>
        {/if}
      </ul>
    {/if}
  </div>
{/snippet}

{#if column}
  <div class="lang-head" data-language={column.language} role="group" aria-label={languageName}>
    <EyeToggle
      on={languagesStacked || column.shown}
      disabled={languagesStacked}
      label={languagesStacked ? `${languageName} stays on the key while languages are stacked`
        : column.shown ? `Hide ${languageName}` : `Show ${languageName}`}
      dataTour="language-eye"
      onclick={toggleLanguage}
    />
    {#if extra}
      {@render languageMenu()}
    {:else}
      <span class="lang-flag" title={languageName}>
        <LangFlag language={column.language} /> {column.language.toUpperCase()}
      </span>
    {/if}
    <HostProfileMenu
      language={column.language}
      {languageName}
      open={openProfile === column.language}
      onToggle={() => {
        pickingFor = null
        pickingNew = false
        openProfile = openProfile === column.language ? null : column.language
      }}
      onClose={() => {
        if (openProfile === column.language) openProfile = null
      }}
    />
    {#each levelFields as kind, index}
      {@const name = index ? `${modifier}+Shift` : modifier}
      {@const pressed = column[kind]}
      <PressToggle
        class="col-toggle"
        density="pill"
        {pressed}
        aria-label={`Show ${languageName} ${name}`}
        title={name}
        onmouseenter={() => hoverAlt(kind)}
        onmouseleave={clearHover}
        onfocus={() => hoverAlt(kind)}
        onblur={clearHover}
        onclick={() => toggleAlt(kind, pressed)}
      >{labels[index + 2]}</PressToggle>
    {/each}
  </div>
{:else}
  {@render languageMenu()}
{/if}

<style>
  .lang-head {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    max-width: 100%;
    box-sizing: border-box;
    gap: 3px;
    padding: 2px 4px;
    border-radius: 7px;
    border: 1px solid var(--border-soft);
    background: var(--surface-sunken);
    color: var(--text);
    font-size: var(--font-sm);
  }

  .lang-head :global(.eye),
  .lang-head :global(.col-toggle),
  .lang-flag,
  .lang-item {
    min-height: 24px;
    min-width: 24px;
    box-sizing: border-box;
    font: inherit;
  }

  .lang-head :global(.eye) {
    justify-content: center;
    opacity: 1;
  }

  .lang-head :global(.eye:focus-visible),
  .lang-item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .lang-head :global(.col-toggle) {
    font-family: var(--glyph-font);
  }

  .lang-head :global(.col-toggle:not(.on)) {
    border-color: var(--text-muted);
    border-style: dashed;
  }

  .lang-head :global(.col-toggle.on) {
    box-shadow: inset 0 -2px var(--accent);
  }

  .lang-menu {
    position: relative;
  }

  .lang-list {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: var(--z-popover);
    min-width: 10rem;
    max-height: min(20rem, 70vh, var(--legend-popover-max-height, 70vh));
    margin: 0;
    padding: 4px 0;
    overflow: auto;
    list-style: none;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.14);
  }

  .lang-list li {
    margin: 0;
    padding: 0 4px;
  }

  .lang-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    margin: 0;
    padding: 4px 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--font-sm);
    text-align: left;
    cursor: pointer;
  }

  .lang-item.selected {
    font-weight: 600;
  }

  .lang-item:disabled {
    cursor: default;
  }

  .lang-item:hover:not(:disabled),
  .lang-item:focus-visible {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }

  .lang-item.danger {
    color: var(--danger-ink);
  }

  .lang-sep {
    height: 1px;
    margin: 4px 8px;
    padding: 0;
    background: var(--border);
  }

  .add-language {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 7px 0 5px;
    border: 1px dashed var(--accent);
    border-radius: 6px;
    background: var(--surface);
    color: var(--accent);
    font: inherit;
    font-size: var(--font-xs);
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
  }

  .add-language:hover,
  .add-language[aria-expanded='true'] {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }

  .add-language:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .add-language:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .add-mark {
    font-size: var(--font-icon);
    line-height: 1;
  }

  .add-label {
    letter-spacing: 0.02em;
  }

  .add-language .caret {
    width: 0;
    height: 0;
    border-left: 3px solid transparent;
    border-right: 3px solid transparent;
    border-top: 4px solid currentColor;
  }

  .add-language[aria-expanded='true'] .caret {
    transform: rotate(180deg);
  }

  .lang-flag {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-weight: 700;
  }

  button.lang-flag {
    gap: 3px;
    margin: 0;
    padding: 2px 4px 2px 3px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
  }

  button.lang-flag:hover,
  button.lang-flag[aria-expanded='true'] {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    color: var(--accent);
  }

  button.lang-flag:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  button.lang-flag .caret {
    width: 0;
    height: 0;
    border-left: 3px solid transparent;
    border-right: 3px solid transparent;
    border-top: 4px solid currentColor;
  }

  button.lang-flag[aria-expanded='true'] .caret {
    transform: rotate(180deg);
  }
</style>
