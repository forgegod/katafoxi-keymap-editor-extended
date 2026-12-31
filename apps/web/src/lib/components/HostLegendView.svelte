<script lang="ts">
  import { editor } from '../editor.svelte.js'
  import PressToggle from './Common/PressToggle.svelte'

  const schemeTitle = $derived(
    editor.schemeMode ? 'Hide matrix scheme' : 'Show matrix scheme'
  )
  const comboTitle = $derived(
    editor.comboMode
      ? 'Exit combo editing'
      : 'Edit ZMK combos: pick key positions on the board'
  )
</script>

<div class="legend-view" data-tour="view-controls" role="group" aria-label="View">
  <span class="lane-label" aria-hidden="true">View</span>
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

  .legend-view :global(.view-toggle:not(.on)) {
    border-color: var(--border-strong);
  }

  .legend-view :global(.view-toggle) {
    margin: 0;
    height: var(--chrome-h);
  }
</style>
