<script lang="ts">
  import { editor } from '../editor.svelte.js'
  import PressToggle from './Common/PressToggle.svelte'

  const schemeTitle = $derived(
    editor.schemeMode ? 'Hide matrix scheme' : 'Show matrix scheme'
  )
</script>

<PressToggle
  class="view-toggle"
  data-tour="scheme-tool"
  density="bar"
  disabled={editor.inspectorBusy}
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
