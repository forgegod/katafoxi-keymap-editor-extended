<script lang="ts">
  import { tick, onMount } from 'svelte'
  import { editor } from '../editor.svelte.js'
  import ComboPanel from './ComboPanel.svelte'
  import MacroPanel from './MacroPanel.svelte'
  import BehaviorPanel from './BehaviorPanel.svelte'

  let props: { usedKeycodes?: ReadonlyMap<string, readonly number[]>, usedRevision?: string, usedLayerLabels?: readonly string[] } = $props()
  const tabs = ['Combos', 'Macros', 'Behaviors'] as const
  let combo = $state<ReturnType<typeof ComboPanel>>()
  let tabsEl: HTMLDivElement
  export function editOS(level: number, trigger: HTMLButtonElement | null) { combo?.editOS(level, trigger) }

  function focusTab() {
    tabsEl?.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
    tabsEl?.parentElement?.scrollIntoView?.({ block: "nearest" })
  }
  onMount(focusTab)
  function select(tab: typeof tabs[number]) {
    if (editor.inspectorBusy || editor.inspectorTab === tab || !editor.tryExitComboMode()) return
    if (tab === 'Combos') editor.toggleComboMode()
    else editor.inspectorTab = tab
    void tick().then(focusTab)
  }
  function navigate(event: KeyboardEvent) {
    const index = tabs.findIndex(tab => tab === editor.inspectorTab)
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    select(tabs[(next + tabs.length) % tabs.length])
  }
  function close() {
    if (!editor.tryExitComboMode()) return
    editor.inspectorTab = null
    document.querySelector<HTMLElement>('[data-tour="inspector-tool"]')?.focus()
  }
</script>

<aside id="inspector" aria-label="Inspector">
  <div role="tablist" tabindex="-1" aria-label="Inspector categories" bind:this={tabsEl} onkeydown={navigate}>
    {#each tabs as tab}
      {@const active = editor.inspectorTab === tab}
      <button type="button" role="tab" id="tab-{tab}" aria-controls="panel-{tab}"
        aria-selected={active} disabled={!active && editor.inspectorBusy}
        tabindex={active ? 0 : -1} onclick={() => select(tab)}>{tab}</button>
    {/each}
  </div>
  {#each tabs as tab}
    <div role="tabpanel" id="panel-{tab}" aria-labelledby="tab-{tab}" hidden={editor.inspectorTab !== tab}>
      {#if editor.inspectorTab === tab}
        {#if tab === 'Combos'}
          <ComboPanel {close} bind:this={combo} {...props} />
        {:else if tab === 'Macros'}
          <MacroPanel {close} />
        {:else}
          <BehaviorPanel {close} />
        {/if}
      {/if}
    </div>
  {/each}
</aside>

<style>
  #inspector {
    --border: var(--text-muted);
    flex: 0 0 clamp(21rem, 33%, 30rem);
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    min-height: 0;
    padding: 8px;
    background: var(--surface);
    color: var(--text);
    box-sizing: border-box;
    border-radius: 10px;
  }
  [role=tablist] { display: flex; gap: 3px; }
  [role=tab] {
    flex: 1;
    min-height: 32px;
    background: var(--surface-sunken);
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--text);
    font: inherit;
    font-size: var(--font-md);
    cursor: pointer;
  }
  [role=tab][aria-selected=true] { box-shadow: inset 0 -3px var(--accent); font-weight: bold; }
  [role=tab]:disabled { color: var(--text-disabled); cursor: default; }
  [role=tabpanel]:not([hidden]) { display: flex; min-height: 0; flex: 1; }
  #inspector :global(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
  @media (max-width: 48rem) {
    #inspector { flex: 0 0 100%; }
  }
</style>
