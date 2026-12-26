<script lang="ts">
  import { tick } from 'svelte'
  import {
    CONDITIONAL_LAYER_MIN_IF,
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
  }

  let { editing = $bindable(false) }: Props = $props()

  const addButtonId = $props.id()
  let rulesEl = $state<HTMLDivElement>()
  let draftEl = $state<HTMLDivElement>()
  let drafting = $state(false)
  let held = $state<number[]>([])
  let shown = $state<number | null>(null)
  let notice = $state<string | null>(null)

  const names = $derived(editor.hostLegendLayerNames)
  const rules = $derived(editor.draftKeymap?.conditionalLayers ?? [])
  const canAdd = $derived(names.length >= CONDITIONAL_LAYER_MIN_IF + 1)
  const showChoices = $derived(names.map((_, index) => index).filter(index => !held.includes(index)))
  const coverWarning = $derived(
    shown == null ? null : conditionalLayerCoverWarning({ ifLayers: held, thenLayer: shown })
  )
  const addTitle = $derived.by(() => {
    if (held.length < CONDITIONAL_LAYER_MIN_IF) return 'Hold at least two layers.'
    if (shown == null) return 'Choose the layer that appears.'
    return coverWarning ?? 'Add this rule'
  })
  const canCommit = $derived(held.length >= CONDITIONAL_LAYER_MIN_IF && shown != null)

  $effect(() => {
    if (editing) return
    drafting = false
  })

  async function start(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    held = []
    shown = null
    notice = null
    drafting = true
    editing = true
    await tick()
    draftEl?.querySelector<HTMLButtonElement>('.when-chip')?.focus()
  }

  async function closeDraft() {
    drafting = false
    notice = null
    editing = false
    await tick()
    document.getElementById(addButtonId)?.focus()
  }

  function toggleHeld(index: number) {
    notice = null
    if (held.includes(index)) held = held.filter(layer => layer !== index)
    else held = [...held, index].sort((a, b) => a - b)
    if (shown != null && held.includes(shown)) shown = null
  }

  function pickShown(index: number) {
    notice = null
    shown = shown === index ? null : index
  }

  function commit() {
    if (shown == null || held.length < CONDITIONAL_LAYER_MIN_IF) return
    const draft = { ifLayers: held, thenLayer: shown }
    if (rules.some(rule => conditionalLayersMatch(rule, draft))) {
      notice = 'That rule already exists.'
      return
    }
    const id = nextConditionalLayerId(held, names, rules)
    editor.updateConditionalLayers([
      ...rules,
      { id, ifLayers: [...held], thenLayer: shown }
    ])
    void closeDraft()
  }

  async function remove(index: number) {
    editor.updateConditionalLayers(rules.filter((_, i) => i !== index))
    await tick()
    const buttons = rulesEl?.querySelectorAll<HTMLButtonElement>('.when-remove')
    const next = buttons?.[index] ?? buttons?.[index - 1] ??
      document.getElementById(addButtonId) ?? draftEl?.querySelector<HTMLButtonElement>('.when-chip')
    next?.focus()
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
    title="Hold two or more layers, then choose the layer that appears."
    onclick={start}
  >Add conditional layer</Button>
{/if}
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
        Hold two or more layers. The one marked Show appears while they are all held.
      </p>
      <div class="when-draft" bind:this={draftEl}>
        <span class="when-kicker">Hold</span>
        {#each names as name, index (index)}
          <button
            type="button"
            class="when-chip"
            class:on={held.includes(index)}
            aria-pressed={held.includes(index)}
            aria-label={`Hold ${name}`}
            onclick={() => toggleHeld(index)}
          >
            {name}
          </button>
        {/each}
        <span class="when-kicker">→ shows</span>
        {#each names as name, index (index)}
          <button
            type="button"
            class="when-chip then"
            class:on={shown === index}
            disabled={held.includes(index)}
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
          disabled={!canCommit}
          title={addTitle}
          onclick={commit}
        >
          Add
        </button>
        <button
          type="button"
          class="when-cancel"
          onclick={closeDraft}
        >
          Cancel
        </button>
      </div>
      {#if showChoices.length === 0}
        <p class="when-note">Leave a layer out of the hold set. That layer is the one that appears.</p>
      {:else if coverWarning}
        <p class="when-note">{coverWarning}</p>
      {/if}
      {#if notice}
        <p class="when-note" role="status">{notice}</p>
      {/if}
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

  .when-note {
    margin: 0;
    max-width: 36em;
    color: var(--warn-ink);
    font-size: var(--font-xs);
  }
</style>
