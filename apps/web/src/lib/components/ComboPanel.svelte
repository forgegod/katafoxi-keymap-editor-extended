<script lang="ts">
  import { tick } from 'svelte'
  import {
    encodeKeyBinding,
    parseKeyBinding,
    validateMacroInvocation,
    COMBO_MAX_KEYS,
    COMBO_MIN_KEYS,
    COMBO_PRIOR_IDLE_MS_DEFAULT,
    COMBO_TIMEOUT_MS_DEFAULT,
    clampComboPriorIdleMs,
    clampComboTimeoutMs,
    comboChordOverlapPartners,
    comboDesignHint,
    comboKeysIssue,
    comboKeysMessage,
    comboOverlapMessage,
    createEmptyCombo,
    mergeHoldTapCatalog,
    isPlaceholderComboId,
    nextComboIdFromBinding,
    patchCombo,
    renameCombo,
    toggleComboLayer,
    type ZmkCombo
  } from '@keymap-editor/keymap-core'
  import { getDefinitionsContext, getSearchContext } from '../context'
  import { isEditableFocus } from '../editor-shortcuts'
  import { editor } from '../editor.svelte.js'
  import { inspectorDraft } from './draft-history.svelte'
  import { createKeyEditSession } from '../key-edit-session.svelte'
  import { captureMacroDocument, buildMacroPreview, confirmMacroPreview, type MacroDocument } from '../macro-editor'
  import Button from './Common/Button.svelte'
  import ComboLayerChips from './ComboLayerChips.svelte'
  import ComboList from './ComboList.svelte'
  import ComboTimeoutControls from './ComboTimeoutControls.svelte'
  import KeyEditorHost from './KeyEditorHost.svelte'
  import './Combo.css'

  interface Props {
    close?: () => void
    usedKeycodes?: ReadonlyMap<string, readonly number[]>
    usedRevision?: string
    usedLayerLabels?: readonly string[]
  }

  let {
    close = () => editor.tryExitComboMode(),
    usedKeycodes,
    usedRevision = '',
    usedLayerLabels = []
  }: Props = $props()

  const definitionsBox = getDefinitionsContext()
  const searchBox = getSearchContext()

  const combos = $derived(editor.draftKeymap?.combos ?? [])
  const layer0 = $derived(editor.draftKeymap?.layers?.[0])
  const layerCount = $derived(editor.draftKeymap?.layers?.length ?? 0)
  const layerNames = $derived(
    editor.draftKeymap?.layer_names ??
      Array.from({ length: layerCount }, (_, i) => `Layer ${i}`)
  )
  const active = $derived(
    combos.find(c => c.id === editor.activeComboId) ?? null
  )
  const overlapPartners = $derived(comboChordOverlapPartners(combos))
  const activeIssue = $derived(
    active ? comboKeysIssue(active.keyPositions) : null
  )
  const activeOverlapId = $derived(
    active ? (overlapPartners.get(active.id) ?? null) : null
  )
  const designHint = $derived(
    active
      ? comboDesignHint(active.keyPositions, layer0, active.binding)
      : null
  )
  const activeHint = $derived(
    editor.comboNotice ??
      comboKeysMessage(activeIssue, active?.keyPositions.length) ??
      comboOverlapMessage(activeOverlapId) ??
      designHint
  )
  const hintIsHard = $derived(activeOverlapId != null)
  const hintIsSoft = $derived(!hintIsHard && activeHint != null)
  const timeoutMs = $derived(active?.timeoutMs ?? COMBO_TIMEOUT_MS_DEFAULT)
  const timeoutIsCustom = $derived(active?.timeoutMs !== undefined)
  const priorIdleOn = $derived(active?.requirePriorIdleMs !== undefined)
  const priorIdleMs = $derived(
    active?.requirePriorIdleMs ?? COMBO_PRIOR_IDLE_MS_DEFAULT
  )
  const layersAreGlobal = $derived(
    !active?.layers || active.layers.length === 0
  )
  const selectedLayers = $derived(new Set(active?.layers ?? []))

  // Same shape as search.sources (`code` / `mod` / `layer`) so hydrateTree can
  // resolve LC(TAB) nests. Hold-tap chips stay merged into behaviours.
  const sources = $derived.by(() => {
    const defs = definitionsBox.current
    const searchSources = searchBox.current?.sources ?? {}
    const behaviours = defs
      ? mergeHoldTapCatalog(
          defs.behaviours,
          editor.draftKeymap?.holdTaps ?? editor.baselineKeymap?.holdTaps
        ).byCode
      : {}
    return {
      ...searchSources,
      behaviours: behaviours as Record<string, unknown>
    }
  })

  const session = createKeyEditSession({
    sources: () => sources as Record<string, Record<string, unknown>>,
    search: () => searchBox.current,
    bindings: () => (active ? [active.binding] : [{ value: '&none', params: [] }]),
    layerIndex: () => 0,
    keyIndex: () => -1,
    onUpdate: (_keyIndex, _layerIndex, binding) => {
      if (!active) return
      const patch: Partial<ZmkCombo> = { binding }
      if (isPlaceholderComboId(active.id)) {
        patch.id = nextComboIdFromBinding(
          binding,
          combos.filter(c => c.id !== active.id)
        )
      }
      patchActive(patch)
      if (patch.id) editor.activeComboId = patch.id
    }
  })

  let idField = $state<HTMLInputElement>()
  let bindingButton = $state<HTMLButtonElement>()
  let dictionaryButton: HTMLButtonElement | null = null
  let reviewActions = $state<HTMLDivElement>()
  let named = $state<string | null>(null)
  let choosing = $state(false)
  let failure = $state('')
  let documentAtOpen: MacroDocument | null = null
  let namedTrigger = $state<HTMLButtonElement>()
  const canChooseNamed = $derived((editor.source === 'demo' || editor.source === 'clipboard' && !!editor.clipboardOriginalSource) &&
    (editor.draftKeymap?.macros?.some(item => item.editable) ||
      editor.draftKeymap?.behaviorDefinitions?.some(item => item.editable && item.cellProperty === '#binding-cells')))
  const guard = () => named !== null || session.editing || Object.keys(session.draftByRow).length ? 'combo binding' : null
  function chooseNamed() {
    if (!active) return
    try {
      documentAtOpen = captureMacroDocument(editor, guard, 'Combo')
      named = encodeKeyBinding(active.binding)
      choosing = true
      failure = ''
    } catch (cause) { failure = String(cause) }
  }
  function reviewNamed(value: string) {
    named = value
    choosing = false
    void tick().then(() => reviewActions?.querySelector<HTMLButtonElement>('[data-variant=accent]')?.focus())
  }
  function cancelNamed() {
    named = null
    choosing = false
    failure = ''
    void tick().then(() => namedTrigger?.focus())
  }
  function applyNamed() {
    if (!active || !named || !documentAtOpen) return
    try {
      const km = documentAtOpen.keymap
      const current = buildMacroPreview(documentAtOpen, km)
      const errors = validateMacroInvocation(current.definitionSource, named)
      if (errors.length) throw new Error(errors.join(' '))
      const binding = parseKeyBinding(named)
      const next = patchCombo(km.combos ?? [], active.id, { binding })
      confirmMacroPreview(editor, documentAtOpen, buildMacroPreview(documentAtOpen, { ...km, combos: next }))
      cancelNamed()
    } catch (cause) { failure = String(cause) }
  }

  const rowIds = new Map<string, string>()
  function rowId(id: string) {
    if (!rowIds.has(id)) rowIds.set(id, crypto.randomUUID())
    return rowIds.get(id)!
  }
  function retainRow(before: string, after: string) {
    if (before === after) return
    rowIds.set(after, rowId(before))
    rowIds.delete(before)
  }

  function patchActive(patch: Partial<ZmkCombo>) {
    if (!active) return
    if (patch.id) retainRow(active.id, patch.id)
    editor.updateCombos(patchCombo(combos, active.id, patch))
    editor.refreshComboNotice()
  }

  function selectCombo(id: string) {
    editor.activeComboId = id
    editor.refreshComboNotice()
  }

  function addCombo() {
    const combo = createEmptyCombo(combos)
    editor.updateCombos([...combos, combo])
    editor.activeComboId = combo.id
    editor.refreshComboNotice()
    void tick().then(() => {
      idField?.focus()
      idField?.select()
    })
  }

  function removeActive() {
    if (!active) return
    const index = combos.indexOf(active)
    rowIds.delete(active.id)
    const next = combos.filter(c => c.id !== active.id)
    editor.updateCombos(next)
    editor.activeComboId = next[Math.min(index, next.length - 1)]?.id ?? null
    void tick().then(() => document.querySelector<HTMLElement>('.combo-item.active, .combo-panel:not(:has(.combo-item)) .combo-head-actions button')?.focus())
    editor.refreshComboNotice()
  }

  function renameActive(event: Event) {
    if (!active) return
    const input = event.currentTarget as HTMLInputElement
    const result = renameCombo(combos, active.id, input.value)
    if (!result) {
      input.value = active.id
      return
    }
    retainRow(active.id, result.id)
    editor.updateCombos(result.combos)
    editor.activeComboId = result.id
    editor.refreshComboNotice()
  }

  function setTimeoutMs(ms: number) {
    patchActive({ timeoutMs: clampComboTimeoutMs(ms) })
  }

  function onTimeoutInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    setTimeoutMs(Number(input.value))
  }

  function clearTimeoutMs() {
    patchActive({ timeoutMs: undefined })
  }

  function setPriorIdleMs(ms: number) {
    patchActive({ requirePriorIdleMs: clampComboPriorIdleMs(ms) })
  }

  function onPriorIdleInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    setPriorIdleMs(Number(input.value))
  }

  function clearPriorIdleMs() {
    patchActive({ requirePriorIdleMs: undefined })
  }

  function setSlowRelease(on: boolean) {
    patchActive({ slowRelease: on || undefined })
  }

  function setAllLayers() {
    patchActive({ layers: undefined })
  }

  function toggleLayer(index: number) {
    if (!active) return
    patchActive({ layers: toggleComboLayer(active, index, layerCount) })
  }

  let initialOSLevel = $state<number>()
  export function editOS(level: number, trigger: HTMLButtonElement | null) {
    dictionaryButton = trigger
    initialOSLevel = level
    if (active) session.openRow(0)
  }

  function editBinding() {
    initialOSLevel = undefined
    if (!active) return
    session.openRow(0)
  }

  function finishBinding(apply: boolean) {
    const trigger = initialOSLevel == null ? bindingButton : dictionaryButton
    if (apply) session.confirm()
    else session.closeEditor()
    if (session.editing) return
    dictionaryButton = null
    // The dictionary is inert until the session guard has released the board.
    void tick().then(() => (trigger?.isConnected ? trigger : bindingButton)?.focus())
  }

  function openEditor(slotCodeIndex: number) {
    if (!session.editing) initialOSLevel = undefined
    session.openEditor(slotCodeIndex, 0)
  }

  /** Escape = Done: close binding editor first, blur fields, then leave combo mode. */
  inspectorDraft(guard, event => {
    if (named !== null) {
      if (choosing) cancelNamed()
      else choosing = true
      return
    }
    if (session.editing) return finishBinding(false)
    if (isEditableFocus(event.target)) {
      if (event.target instanceof HTMLElement) event.target.blur()
      return
    }
    close()
  })
</script>

<aside class="combo-panel" aria-label="Combos">
  <header class="combo-head" inert={named !== null}>
    <div class="combo-head-title">
      <h2 class="combo-title">Combos</h2>
      <a
        class="combo-docs"
        href="https://zmk.dev/docs/keymaps/combos"
        target="_blank"
        rel="noopener noreferrer"
        title="ZMK combo parameters reference"
      >
        ZMK docs
      </a>
    </div>
    <div class="combo-head-actions">
      <button type="button" class="combo-btn" onclick={addCombo}>New</button>
      <button
        type="button"
        class="combo-btn done"
        aria-label="Done editing combos"
        aria-keyshortcuts="Escape"
        title="Done editing combos (Esc)"
        onclick={close}
      >
        Done
        <kbd class="esc-hint">Esc</kbd>
      </button>
    </div>
  </header>

  <section inert={named !== null} class="combo-props" aria-label="Selected combo settings">
    {#if active}
      <div class="props-top">
        <label class="combo-field grow">
          <span class="field-label" title="Settings apply to this combo only">
            Combo ID
          </span>
          <input
            type="text"
            bind:this={idField}
            value={active.id}
            spellcheck="false"
            onchange={renameActive}
          />
        </label>
        <label class="slow-compact">
          <input
            type="checkbox"
            checked={!!active.slowRelease}
            onchange={event =>
              setSlowRelease((event.currentTarget as HTMLInputElement).checked)}
          />
          Slow release
        </label>
      </div>

      <p class="combo-hint">Slow release keeps the output active until all chord keys are up.</p>
      <ComboTimeoutControls
        {timeoutMs}
        {timeoutIsCustom}
        {priorIdleOn}
        {priorIdleMs}
        onTimeoutMs={setTimeoutMs}
        onTimeoutInput={onTimeoutInput}
        onClearTimeout={clearTimeoutMs}
        onPriorIdleMs={setPriorIdleMs}
        onPriorIdleInput={onPriorIdleInput}
        onClearPriorIdle={clearPriorIdleMs}
      />

      <p class="combo-hint">Def uses the firmware timeout. Off removes the prior idle requirement.</p>
      <ComboLayerChips
        {layerCount}
        {layerNames}
        {layersAreGlobal}
        {selectedLayers}
        onAllLayers={setAllLayers}
        onToggleLayer={toggleLayer}
      />

      <div class="combo-actions">
        <button type="button" class="combo-btn" bind:this={bindingButton} onclick={editBinding}>
          Binding
        </button>
        {#if canChooseNamed}
          <button type="button" class="combo-btn" bind:this={namedTrigger} onclick={chooseNamed}>Named output</button>
        {/if}
        <button type="button" class="combo-btn danger" onclick={removeActive}>
          Delete
        </button>
      </div>
      {#if activeHint}
        <p class="combo-warn" class:soft={hintIsSoft} role="status">{activeHint}</p>
      {:else}
        <p class="combo-hint">
          Click {COMBO_MIN_KEYS}–{COMBO_MAX_KEYS} keys on the board.
        </p>
      {/if}
    {:else}
      <p class="combo-empty props-empty">
        Select or New. Properties are per combo.
      </p>
    {/if}
  </section>

  {#if failure}<p role="alert">{failure}</p>{/if}
  {#if named !== null}
    <div class="definition-dialog">
      {#if choosing}
        <KeyEditorHost open onCancel={cancelNamed}
          scoped={{ label: 'combo output', bare: false, initial: named, excluded: new Set(), namedOnly: true,
            apply: reviewNamed }} />
      {:else}
        <p>New output · {named}</p>
        <div class="definition-actions" bind:this={reviewActions}>
          <Button onclick={() => choosing = true}>Back</Button>
          <Button onclick={cancelNamed}>Cancel</Button>
          <Button variant="accent" onclick={applyNamed}>Apply output</Button>
        </div>
      {/if}
    </div>
  {:else}
  <ComboList
    {combos}
    activeComboId={editor.activeComboId}
    {layer0}
    {rowId}
    onMove={next => editor.updateCombos(next)}
    onSelect={selectCombo}
  />
  {/if}
</aside>

<KeyEditorHost
  comboScoped
  firmwareOnly={initialOSLevel === undefined}
  {initialOSLevel}
  open={!!(session.editing && session.canEdit && session.activeSlot)}
  bindingLabel={session.bindingLabel}
  behaviours={session.behaviours}
  editorSlots={session.slots}
  activeCodeIndex={session.activeSlot?.codeIndex ?? 0}
  choices={session.choices}
  {usedKeycodes}
  {usedRevision}
  {usedLayerLabels}
  onSelectBehaviour={session.selectBehaviour}
  onSelectValue={session.selectValue}
  onToggleHold={session.toggleHold}
  onActivateSlot={openEditor}
  onConfirm={() => finishBinding(true)}
  onCancel={() => finishBinding(false)}
/>

<style>
  .combo-panel {
    box-sizing: border-box;
    flex: 1;
    min-width: 0;
    width: 100%;
    align-self: stretch;
    max-height: 100%;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 8px 10px;
    border: 1px solid color-mix(in srgb, var(--shade) 12%, transparent);
    border-radius: 8px;
    background: color-mix(in srgb, var(--surface) 70%, transparent);
    color: var(--text);
    font-size: var(--font-sm, 0.85rem);
  }

  .combo-head {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .combo-head-title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .combo-title {
    margin: 0;
    font-size: inherit;
    font-weight: 700;
  }

  .combo-docs {
    min-height: 24px;
    display: inline-flex;
    align-items: center;
    color: var(--text-muted);
    font-size: var(--font-xs);
    text-decoration: underline;
    text-underline-offset: 2px;
    white-space: nowrap;
  }

  .combo-docs:hover,
  .combo-docs:focus-visible {
    color: var(--accent, #3a7);
  }

  .combo-head-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .combo-props {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 7px 8px;
    border: 1px solid color-mix(in srgb, var(--shade) 12%, transparent);
    border-radius: 6px;
    background: color-mix(in srgb, var(--surface-sunken) 55%, transparent);
  }

  .props-top {
    display: flex;
    align-items: flex-end;
    gap: 6px;
  }

  .props-empty {
    margin: 0;
  }

  .combo-btn.done {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .esc-hint {
    font: inherit;
    font-size: var(--font-xs);
    font-weight: 650;
    letter-spacing: 0.02em;
    padding: 0 4px;
    border: 1px solid color-mix(in srgb, var(--border) 80%, transparent);
    border-radius: 3px;
    background: color-mix(in srgb, var(--stage-bg, #111) 35%, transparent);
    color: var(--text);
    line-height: 1.4;
  }

  .combo-btn.danger {
    color: var(--danger-ink);
  }

  .combo-hint {
    margin: 0;
    color: var(--text-muted);
    line-height: 1.3;
    font-size: var(--font-xs);
  }

  .combo-field {
    display: grid;
    gap: 2px;
    font-size: var(--font-xs);
    color: var(--text-muted);
  }

  .combo-field.grow {
    flex: 1 1 auto;
    min-width: 0;
  }

  .field-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .combo-field input {
    height: 24px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--surface-sunken);
    color: var(--text);
    font: inherit;
  }

  .slow-compact {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    margin: 0 0 1px;
    font-size: var(--font-xs);
    cursor: pointer;
    white-space: nowrap;
  }

  .combo-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .combo-warn {
    margin: 0;
    color: var(--danger-ink);
    line-height: 1.3;
    font-size: var(--font-xs);
  }

  .combo-warn.soft {
    color: var(--warn-ink);
  }
</style>
