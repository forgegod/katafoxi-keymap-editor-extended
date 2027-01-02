<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { getKeycodeCatalog, getBehaviorCatalog, macroMetadataSignatures, macroQueueWarnings, validSequenceBinding, type ZmkMacroStep } from '@keymap-editor/keymap-core'
  import { bareChildren } from '../macro-editor'
  import { editor } from '../editor.svelte.js'
  import { pushEscapeHandler } from '../escape-stack'
  import { draftHistory } from './draft-history.svelte'
  import Button from './Common/Button.svelte'

  let { label, bare, initial, excluded, apply, cancel, preceding = [], namedOnly = false }: {
    label: string
    bare: boolean
    namedOnly?: boolean
    preceding?: ZmkMacroStep[]
    initial: string
    excluded: Set<string>
    apply: (binding: string) => void
    cancel: () => void
  } = $props()

  const keymap = $derived(editor.draftKeymap)
  const signatures = $derived(macroMetadataSignatures(keymap?.macros, keymap?.layers.length ?? 0, keymap?.behaviorDefinitions))
  // The core counts ordinary stock leaves and warns on unproven work.
  const stock = getBehaviorCatalog().list.map(item => item.code)
    .filter(binding => !macroQueueWarnings([{ kind: 'behavior', binding }]).length)
  const choices = $derived(bare ? bareChildren :
    [...new Set([...(namedOnly ? [] : stock), ...signatures.keys()])].filter(code => !excluded.has(code)))
  let value = $state(untrack(() => namedOnly && !choices.includes(initial.split(/\s+/)[0]) ? '' : initial))
  draftHistory(() => value, previous => { value = previous }, () => false)
  const code = $derived(value.trim().split(/\s+/)[0])
  const domains = $derived(signatures.get(code) ?? getBehaviorCatalog().byCode[code]?.params)
  const valid = $derived(choices.includes(code) && (bare ? value === code :
    validSequenceBinding(value.trim(), keymap?.layers.length ?? 0, signatures, preceding)))
  let panel: HTMLElement
  const listId = $props.id()
  onMount(() => {
    panel.querySelector<HTMLElement>('select')?.focus()
    return pushEscapeHandler(cancel)
  })
</script>

<section class="definition-group picker" aria-label="Edit {label}" bind:this={panel}>
  <h3>Edit {label}</h3>
  <label>{bare ? 'Child behavior' : 'Behavior'}
    <select value={code} onchange={event => value = event.currentTarget.value}>
      <option value="" disabled>Select binding…</option>
      {#each choices as choice}
        <option value={choice}>{choice}</option>
      {/each}
    </select>
  </label>
  {#if !bare}
    <label>Binding with arguments
      <input aria-label="Binding with arguments" spellcheck="false" bind:value list={listId} placeholder={namedOnly ? 'Choose a named output' : '&kp A'} />
    </label>
    <datalist id={listId}>
      {#if code === '&kp' || code === '&kt' || code === '&sk'}
        {#each getKeycodeCatalog().list as key}<option value="{code} {key.code}"></option>{/each}
      {:else if ['&mo', '&to', '&tog', '&sl'].includes(code)}
        {#each keymap?.layers ?? [] as _, index}<option value="{code} {index}"></option>{/each}
      {/if}
    </datalist>
    {#if domains?.length}<p>Arguments in order · {domains.join(', ')}</p>{/if}
    <p>Enter a complete invocation. Only the selected binding changes.</p>
  {/if}
  <div class="definition-actions">
    <Button onclick={cancel}>Cancel element</Button>
    <Button variant="accent" disabled={!valid} onclick={() => apply(value.trim())}>Apply element</Button>
  </div>
</section>

<style>
  .picker { border-color: var(--accent); background: var(--surface); }
</style>
