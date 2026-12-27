<script lang="ts">
  import { tick } from 'svelte'
  import {
    availableConditionalPairs,
    conditionalLayerCoverWarning,
    conditionalLayerSentence,
    conditionalLayersMatch,
    nextConditionalLayerId
  } from '@keymap-editor/keymap-core'
  import Button from './Common/Button.svelte'
  import { editor } from '../editor.svelte.js'

  interface Props {
    /** True while the add form is open, so the legend strip stays expanded. */
    editing?: boolean
    focusAddLayer: () => void
  }

  let { editing = $bindable(false), focusAddLayer }: Props = $props()

  const addButtonId = $props.id()
  let rulesEl = $state<HTMLDivElement>()
  let draftEl = $state<HTMLDivElement>()
  let drafting = $state(false)
  let held = $state<number[]>([])
  let shown = $state<number | null>(null)
  const names = $derived(editor.hostLegendLayerNames)
  const rules = $derived(editor.draftKeymap?.conditionalLayers ?? [])
  const available = $derived(availableConditionalPairs(names.length, rules))
  const canAdd = $derived(!editor.conditionalLayersUnparsed && available.length > 0)
  const notice = $derived(editor.conditionalLayersUnparsed
    ? 'Unparsed conditional rules are preserved in the source.'
    : canAdd ? '' : 'No conditional pairs available. Add a layer to create more choices.')
  const matching = $derived(available.filter(pair => held.every(index => pair.ifLayers.includes(index))))
  const holds = $derived(new Set(matching
    .filter(pair => shown === null || pair.thenLayer === shown)
    .flatMap(pair => pair.ifLayers)))
  const targets = $derived(new Set(matching.map(pair => pair.thenLayer)))
  const selected = $derived(available.find(pair =>
    shown !== null && conditionalLayersMatch(pair, { ifLayers: held, thenLayer: shown })
  ))

  $effect(() => {
    if (editing) return
    drafting = false
  })

  async function start(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    held = []
    shown = null
    drafting = true
    editing = true
    await tick()
    draftEl?.querySelector<HTMLButtonElement>('.when-chip:not(:disabled)')?.focus()
  }

  async function closeDraft(committed = false) {
    drafting = false
    editing = false
    await tick()
    const focus = committed
      ? rulesEl?.querySelectorAll<HTMLButtonElement>('.when-remove')[rules.length - 1]
      : document.getElementById(addButtonId)
    if (focus) focus.focus()
    else focusAddLayer()
  }

  function toggleHeld(index: number) {
    if (held.includes(index)) held = held.filter(layer => layer !== index)
    else held = [...held, index].sort((a, b) => a - b)
  }

  function pickShown(index: number) {
    shown = shown === index ? null : index
  }

  function commit() {
    if (!canAdd || !selected) return
    const id = nextConditionalLayerId(held, names, rules)
    editor.updateConditionalLayers([...rules, { id, ...selected }])
    void closeDraft(true)
  }

  async function remove(index: number) {
    if (editor.conditionalLayersUnparsed) return
    editor.updateConditionalLayers(rules.filter((_, i) => i !== index))
    await tick()
    const buttons = rulesEl?.querySelectorAll<HTMLButtonElement>('.when-remove')
    const next = buttons?.[index] ?? buttons?.[index - 1] ??
      document.getElementById(addButtonId) ?? draftEl?.querySelector<HTMLButtonElement>('.when-chip:not(:disabled)')
    if (next) next.focus()
    else focusAddLayer()
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !drafting) return
    event.preventDefault()
    event.stopPropagation()
    void closeDraft()
  }
</script>

{#if canAdd && !drafting}
  <Button
    id={addButtonId}
    class="add-when"
    variant="accentOutline"
    title="Hold two layers, then choose a higher layer."
    onclick={start}
  >Add conditional layer</Button>
{/if}
<span class="when-note" role="status">{notice}</span>
{#if rules.length > 0 || drafting}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape bubbles from the rule controls.) -->
  <div class="when-block" bind:this={rulesEl} role="group" aria-label="Conditional layers" onkeydown={onKeydown}>
    {#each rules as rule, index (rule.id)}
      {@const sentence = conditionalLayerSentence(rule, names)}
      {@const warning = conditionalLayerCoverWarning(rule)}
      <div class="when-rule" class:warn={warning != null} data-conditional-rule={rule.id}>
        <span class="when-sentence" title={warning ?? sentence}>{sentence}</span>
        <button
          type="button"
          class="when-remove"
          disabled={editor.conditionalLayersUnparsed}
          aria-label={`Remove ${sentence}`}
          title={warning ?? 'Remove this rule'}
          onclick={() => remove(index)}
        >
          ×
        </button>
      </div>
    {/each}

    {#if drafting}
      <p class="when-hint">
        Hold two layers. Choose a higher layer to show while both are held.
      </p>
      <div class="when-draft" bind:this={draftEl}>
        <span class="when-kicker">Hold</span>
        {#each names.slice(1) as name, offset (offset)}
          {@const index = offset + 1}
          <button
            type="button"
            class="when-chip"
            disabled={!holds.has(index) && !held.includes(index)}
            class:on={held.includes(index)}
            aria-pressed={held.includes(index)}
            aria-label={`Hold ${name}`}
            onclick={() => toggleHeld(index)}
          >
            {name}
          </button>
        {/each}
        <span class="when-kicker">→ shows</span>
        {#each names.slice(1) as name, offset (offset)}
          {@const index = offset + 1}
          <button
            type="button"
            class="when-chip then"
            class:on={shown === index}
            disabled={!targets.has(index)}
            aria-pressed={shown === index}
            aria-label={`Show ${name}`}
            onclick={() => pickShown(index)}
          >
            {name}
          </button>
        {/each}
        <button
          type="button"
          class="when-commit"
          disabled={!selected || !canAdd}
          title="Add this rule"
          onclick={commit}
        >
          Add
        </button>
        <button
          type="button"
          class="when-cancel"
          onclick={() => void closeDraft()}
        >
          Cancel
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .when-block {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 4px;
    max-width: 100%;
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: normal;
    font-size: var(--font-sm);
    font-weight: 400;
    color: var(--text-muted);
  }

  .when-hint {
    margin: 0;
    max-width: 36em;
    color: var(--text-muted);
    font-size: var(--font-xs);
  }

  .when-rule {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .when-draft {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    max-width: 100%;
    align-items: center;
  }

  .when-sentence {
    color: var(--text);
  }

  .when-rule.warn .when-sentence {
    color: var(--warn-ink);
  }

  .when-kicker {
    flex-basis: 100%;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .when-chip,
  .when-remove,
  .when-commit,
  .when-cancel {
    min-height: 26px;
    min-width: 26px;
    margin: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .when-chip {
    padding: 0 6px;
    border: 1px solid var(--text-muted);
    border-radius: 999px;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: center;
  }

  .when-chip:disabled {
    color: var(--text-muted);
    border-style: dashed;
    cursor: default;
  }

  .when-chip.on {
    color: var(--accent-strong);
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .when-chip.then.on {
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 18%, transparent);
  }

  .when-commit,
  .when-cancel {
    padding: 2px 6px;
    color: var(--text);
    border: 1px solid var(--text-muted);
    border-radius: 6px;
  }

  .when-commit:disabled {
    color: var(--text-muted);
    border-style: dashed;
    cursor: default;
  }

  .when-remove {
    padding: 0;
    color: var(--text-muted);
    font-size: var(--font-icon);
    line-height: 1;
  }

  .when-remove:hover {
    color: var(--danger-ink);
  }

  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .when-note:empty { position: absolute; }

  .when-note {
    margin: 0;
    max-width: min(36em, 100%);
    color: var(--text-muted);
    font-size: var(--font-xs);
  }
</style>
