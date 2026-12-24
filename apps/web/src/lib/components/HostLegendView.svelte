<script lang="ts">
  import { editor } from '../editor.svelte.js'
  import PressToggle from './Common/PressToggle.svelte'

  const canStack = $derived(editor.hostLegend.columns.length >= 3)
  const stacked = $derived(editor.multilangViewOn)
  const canAlign = $derived(editor.canAlignHostSymbols)
  const marksOn = $derived(canAlign && editor.symbolAlignOn)

  const stackTitle = $derived(
    canStack
      ? 'Show every host language as its own row on the key and hide other firmware layers.'
      : 'Needs 3 host languages. Two languages already share the key.'
  )
  const alignTitle = $derived(
    canAlign
      ? 'Highlight symbol differences between the languages on the key'
      : 'Highlight symbol differences. Draw two host languages on the key first.'
  )
  const schemeTitle = $derived(
    editor.schemeMode ? 'Hide matrix scheme' : 'Show matrix scheme'
  )
  const comboTitle = $derived(
    editor.comboMode
      ? 'Exit combo editing'
      : 'Edit ZMK combos: pick key positions on the board'
  )
</script>

<div class="legend-view" role="group" aria-label="View">
  <span class="lane-label" aria-hidden="true">View</span>
  <PressToggle
    class="view-toggle"
    density="bar"
    pressed={canStack && stacked}
    pale={!canStack}
    aria-label="Stack languages"
    title={stackTitle}
    disabled={!canStack}
    onclick={() => (editor.multilangView = !editor.multilangView)}
  >
    <!-- Layered sheets: matches “Stack” better than a colorful PNG at 14px. -->
    <svg class="stack-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M2.5 10.2 8 13.2l5.5-3M2.5 7.8 8 10.8l5.5-3M8 2.8 2.5 5.8 8 8.8l5.5-3Z"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
    </svg>
    <span class="view-label">Stack</span>
  </PressToggle>

  <PressToggle
    class="view-toggle"
    density="bar"
    pressed={marksOn}
    aria-label="Highlight symbol differences"
    title={alignTitle}
    disabled={!canAlign}
    onclick={() => (editor.symbolAlignOn = !editor.symbolAlignOn)}
  >
    <!-- Three-way diverge: same idea as the old fork PNG, theme-colored. -->
    <svg class="diff-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M8 14V7M8 7 3 2.5M8 7l5-4.5M3 2.5H1.5M13 2.5h1.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <span class="view-label">Differences</span>
  </PressToggle>

  <PressToggle
    class="view-toggle"
    density="bar"
    pressed={editor.layerTonesOn}
    aria-label="Layer colors"
    title="Tint each firmware layer on the key with a soft wash."
    onclick={() => (editor.layerTonesOn = !editor.layerTonesOn)}
  >
    <svg class="layer-tones-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="0" y="1" width="16" height="3" rx="0.5" opacity="0.4" />
      <rect x="0" y="5" width="16" height="3" rx="0.5" opacity="0.58" />
      <rect x="0" y="9" width="16" height="3" rx="0.5" opacity="0.76" />
      <rect x="0" y="13" width="16" height="3" rx="0.5" opacity="0.94" />
    </svg>
    <span class="view-label">Colors</span>
  </PressToggle>
  <PressToggle
    class="view-toggle"
    density="bar"
    pressed={editor.schemeMode}
    aria-label={schemeTitle}
    title={schemeTitle}
    onclick={() => {
      if (!editor.schemeMode) {
        if (editor.comboMode && !editor.tryExitComboMode()) return
        editor.schemeMode = true
      } else {
        editor.schemeMode = false
      }
    }}
  >
    <svg class="scheme-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M2 3.5h12M2 8h12M2 12.5h12M4 2v12M8 2v12M12 2v12"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
      />
    </svg>
    <span class="view-label">Scheme</span>
  </PressToggle>

  <PressToggle
    class="view-toggle"
    density="bar"
    pressed={editor.comboMode}
    aria-label={comboTitle}
    title={comboTitle}
    onclick={() => editor.toggleComboMode()}
  >
    <svg class="combo-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="5"
        height="5"
        rx="1"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
      />
      <rect
        x="9"
        y="9"
        width="5"
        height="5"
        rx="1"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
      />
      <path
        d="M7 5.5h2.5V8"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <span class="view-label">Combos</span>
  </PressToggle>
</div>

<style>
  .legend-view {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .legend-view :global(.view-toggle) {
    margin: 0;
    height: var(--chrome-h);
  }

  .layer-tones-icon {
    fill: currentColor;
  }
</style>
