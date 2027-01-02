<script lang="ts">
  import { encodeKeyBinding, macroDeletePreflight, macroMetadataSignatures, macroQueueWarnings, parseKeyBinding, textToUsAsciiMacro, validateMacroInvocation, type ZmkMacroDefinition } from '@keymap-editor/keymap-core'
  import { buildMacroPreview, captureMacroDocument, confirmMacroPreview, type MacroDocument, excludedCalls, sequenceRow, type SequenceRow, groupOf, queueSummary } from '../macro-editor'
  import { editor } from '../editor.svelte.js'
  import BindingSequence from './BindingSequence.svelte'
  import { draftHistory, inspectorDraft } from './draft-history.svelte'
  import { definitionFocus } from './definition-focus'
  import Button from './Common/Button.svelte'
  import './MacroPanel.css'
  import './DefinitionDialog.css'

  let { close }: { close: () => void } = $props()
  let draft = $state<ZmkMacroDefinition | null>(null)
  let captured: MacroDocument | null = null
  let preview = $state.raw<ReturnType<typeof buildMacroPreview> | null>(null)
  let error = $state('')
  let editingCode = $state<string | null>(null)
  let tapMs = $state('')
  let waitMs = $state('')
  let using = $state<ZmkMacroDefinition | null>(null)
  let layer = $state(0)
  let key = $state(0)
  let args = $state<string[]>([])
  let destination = $state('key')
  let comboId = $state('')
  let rows = $state<SequenceRow[]>([])
  let picking = $state<string | null>(null)
  const excluded = $derived(draft && editor.draftKeymap
    ? excludedCalls(editor.draftKeymap, draft.label, editingCode) : new Set<string>())
  const incomplete = $derived(rows.some(row => row.type === 'behavior' && !row.binding.trim()))
  const cyclic = $derived(rows.some(row => row.type === 'behavior' && excluded.has(row.binding.trim().split(/\s+/)[0])))
  draftHistory(
    () => draft && { draft, rows, tapMs, waitMs },
    previous => { ({ draft, rows, tapMs, waitMs } = previous); error = '' },
    () => !!picking || !!preview
  )
  const domains = $derived(macroMetadataSignatures(editor.draftKeymap?.macros, editor.draftKeymap?.layers.length ?? 0, editor.draftKeymap?.behaviorDefinitions).get(using?.code ?? '') ?? [])
  let replacement = $state('')
  let textDialog = $state(false)
  let text = $state('')
  let acknowledged = $state(false)
  let pasteError = $state('')
  const generated = $derived(textToUsAsciiMacro(text))
  const steps = $derived(rows.map(groupOf))
  const queue = $derived.by(() => {
    if (!draft) return { warnings: [], summary: '' }
    try {
      const assigned = steps.filter(step => step.kind !== 'behavior' || step.binding)
      return { warnings: macroQueueWarnings(assigned), summary: queueSummary(assigned) }
    } catch {
      return { warnings: [], summary: 'Finish the binding syntax to compute queue usage.' }
    }
  })
  const draftGuard = () => (draft || using || preview || textDialog) ? 'macro' : null
  inspectorDraft(draftGuard, () => {
    if (preview && (draft || using)) preview = null
    else if (draftGuard()) cancel()
    else close()
  })
  function pasteText(event: ClipboardEvent) {
    event.preventDefault()
    const field = event.currentTarget as HTMLTextAreaElement
    const next = text.slice(0, field.selectionStart) + (event.clipboardData?.getData('text/plain') ?? '') + text.slice(field.selectionEnd)
    const result = textToUsAsciiMacro(next)
    pasteError = result.ok ? '' : `Paste rejected: ${result.errors.join(' ')}`
    if (result.ok) text = next
  }
  function generate() {
    if (pasteError || !acknowledged || !generated.ok || !generated.changed) return
    start()
    if (!draft) return
    rows = generated.steps.map(sequenceRow)
    draft.arity = 0
    tapMs = String(generated.tapMs)
    waitMs = String(generated.waitMs)
    textDialog = false
  }
  function start(existing?: ZmkMacroDefinition) {
    try { captured = captureMacroDocument(editor, draftGuard) } catch (cause) { error = String(cause); return }
    editingCode = existing?.code ?? null
    draft = existing ? structuredClone(existing) : { code: '&new_macro', label: 'new_macro', nodeName: 'new_macro', container: 'macros', arity: 0, editable: true, diagnostics: [], steps: [{ kind: 'behavior', binding: '&kp A' }] }
    rows = draft.steps.map(sequenceRow)
    tapMs = existing?.tapMs?.toString() ?? ''
    waitMs = existing?.waitMs?.toString() ?? ''
    preview = null
    error = ''
  }
  function timing(value: string): number | undefined {
    if (value === '') return undefined
    if (!/^(0|[1-9][0-9]*)$/.test(value) || Number(value) > 0xffffffff) throw new Error('Timing must be a decimal integer from 0 to 4294967295, or blank for the firmware default.')
    return Number(value)
  }
  function prepare() {
    if (!draft || !captured || !editor.layout) return
    try {
      const definition = { ...$state.snapshot(draft), steps, code: `&${draft.label}`, nodeName: editingCode ? draft.nodeName : draft.label, tapMs: timing(tapMs), waitMs: timing(waitMs) }
      if (editingCode && definition.code !== editingCode) {
        const current = buildMacroPreview(captured, captured.keymap)
        const check = macroDeletePreflight(current.definitionSource, editingCode)
        if (!check.ok) throw new Error(`${check.error} ${check.sites.map(site => site.path).join(', ')} Check saved Studio NVS overrides separately.`)
      }
      const macros = editingCode ? captured.keymap.macros!.map(item => item.code === editingCode ? definition : item) : [...(captured.keymap.macros ?? []), definition]
      preview = buildMacroPreview(captured, { ...captured.keymap, macros })
      error = ''
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause) }
  }
  function confirm() {
    if (!preview || !captured) return
    try { confirmMacroPreview(editor, captured, preview) } catch (cause) { error = String(cause); return }
    cancel()
  }
  function cancel() {
    picking = null
    draft = null
    preview = null
    using = null
    replacement = ''
    error = ''
    textDialog = false
  }
  function remove(macro: ZmkMacroDefinition) {
    cancel()
    try {
      captured = captureMacroDocument(editor, draftGuard)
      const current = buildMacroPreview(captured, captured.keymap)
      const check = macroDeletePreflight(current.definitionSource, macro.code)
      if (!check.ok) throw new Error(`${check.error} ${check.sites.map(site => site.path).join(', ')} Check saved Studio NVS overrides separately.`)
      preview = buildMacroPreview(captured, { ...captured.keymap, macros: captured.keymap.macros!.filter(item => item.code !== macro.code) })
      replacement = `Delete ${macro.code}. No incoming references in this document. Check other files and saved Studio NVS overrides before deleting.`
    } catch (cause) { error = String(cause) }
  }
  function use(macro: ZmkMacroDefinition) {
    cancel()
    try { captured = captureMacroDocument(editor, draftGuard) } catch (cause) { error = String(cause); return }
    using = macro
    layer = 0; key = 0; args = Array.from({ length: macro.arity }, () => '')
    destination = 'key'; comboId = editor.draftKeymap?.combos?.[0]?.id ?? ''
  }
  function prepareBinding() {
    if (!captured || !using) return
    try {
      const binding = [using.code, ...args].join(' ')
      const current = buildMacroPreview(captured, captured.keymap)
      const errors = validateMacroInvocation(current.definitionSource, binding)
      if (errors.length) throw new Error(errors.join(' '))
      const before = destination === 'combo' ? captured.keymap.combos?.find(item => item.id === comboId)?.binding : captured.keymap.layers[layer]?.[key]
      if (!before) throw new Error('Choose an existing key or combo.')
      const next = destination === 'combo'
        ? { ...captured.keymap, combos: captured.keymap.combos!.map(item => item.id === comboId ? { ...item, binding: parseKeyBinding(binding) } : item) }
        : { ...captured.keymap, layers: captured.keymap.layers.map((row, l) => row.map((item, k) => l === layer && k === key ? parseKeyBinding(binding) : item)) }
      preview = buildMacroPreview(captured, next)
      replacement = `${encodeKeyBinding(before)} → ${binding}`
      error = ''
    } catch (cause) { error = String(cause) }
  }
</script>

    <section class="macro-panel definition-dialog" use:definitionFocus={textDialog ? 'text' : preview ? 'preview' : using ? 'use' : draft ? 'form' : 'list'}>
      <h2>Macros</h2>
      {#if textDialog}
        <h3>Text to sequence</h3>
        <p>Create a new zero-parameter tap sequence, never append to an existing press/release state. The active Host language is not used.</p>
        <div class="definition-group">
        <label>Text <textarea aria-label="Macro text" bind:value={text} oninput={() => pasteError = ''} onpaste={pasteText} rows="4"></textarea></label>
        <label class="definition-check"><input type="checkbox" aria-label="Use US QWERTY / ASCII mapping" bind:checked={acknowledged} /> Use US QWERTY / ASCII mapping</label>
        <p>Printable ASCII, LF and TAB only; no Unicode fallback.</p>
        </div>
        {#if pasteError}<p role="alert">{pasteError}</p>{/if}
        {#if !generated.ok}
          <p role="alert">{generated.errors.join(' ')}</p>
        {:else if generated.changed}
          <pre aria-label="Generated sequence">{generated.steps.map(step => step.kind === 'behavior' ? step.binding : '').join('\n')}</pre>
          {#each generated.warnings as warning}<p>{warning}</p>{/each}
        {:else}<p>Enter text to preview. Empty text makes no change.</p>{/if}
        <div class="definition-actions">
          <Button disabled={!!pasteError || !acknowledged || !generated.ok || !generated.changed} onclick={generate}>Use generated sequence</Button>
          <Button onclick={cancel}>Cancel</Button>
        </div>
      {:else if preview}
        <p aria-label="Binding replacement">{replacement || 'Review the resulting source. Confirm replaces the staged definition; Cancel keeps the document unchanged.'}</p>
        {#each preview.warnings as warning}<p>{warning}</p>{/each}
        <pre aria-label="Macro source preview">{preview.code}</pre>
        <div class="definition-actions">
          {#if draft || using}<Button onclick={() => preview = null}>Back</Button>{/if}
          <Button variant="accent" onclick={confirm}>Confirm changes</Button>
          <Button onclick={cancel}>Cancel</Button>
        </div>
      {:else if using}
        <h3>Use {using.code}</h3>
        <div class="definition-group">
        <label>Destination <select aria-label="Macro destination" value={destination} onchange={event => destination = event.currentTarget.value}><option value="key">Key</option><option value="combo" disabled={!editor.draftKeymap?.combos?.length}>Existing combo</option></select></label>
        {#if destination === 'combo'}
        <label>Combo <select aria-label="Macro target combo" value={comboId} onchange={event => comboId = event.currentTarget.value}>{#each editor.draftKeymap?.combos ?? [] as combo}<option value={combo.id}>{combo.id} · {encodeKeyBinding(combo.binding)}</option>{/each}</select></label>
        {:else}
        <label>Layer <select aria-label="Macro target layer" value={layer} onchange={event => { layer = Number(event.currentTarget.value); key = 0 }}>{#each editor.draftKeymap?.layers ?? [] as _, index}<option value={index}>{index} · {editor.draftKeymap?.layer_names?.[index] ?? 'Layer'}</option>{/each}</select></label>
        <label>Key <select aria-label="Macro target key" value={key} onchange={event => key = Number(event.currentTarget.value)}>{#each editor.draftKeymap?.layers[layer] ?? [] as binding, index}<option value={index}>{index} · {encodeKeyBinding(binding)}</option>{/each}</select></label>
        {/if}
        {#each args as arg, index}<label>Argument {index + 1} · {domains[index] ?? 'unproven'} <input aria-label={`Macro argument ${index + 1}`} value={arg} oninput={event => args[index] = event.currentTarget.value} /></label>{/each}
        </div>
        <div class="definition-actions">
          <Button data-preview onclick={prepareBinding}>Preview binding</Button>
          <Button onclick={cancel}>Cancel</Button>
        </div>
      {:else if draft}
        <div class="definition-group macro-properties" inert={!!picking}>
          <label>Macro label <input aria-label="Macro label" value={draft.label} oninput={event => { if (draft) draft.label = event.currentTarget.value }} /></label>
          <label>Display name <input aria-label="Display name" value={draft.displayName ?? ''} oninput={event => { if (draft) draft.displayName = event.currentTarget.value || undefined }} /></label>
          <label>Parameter count <select aria-label="Parameter count" value={String(draft.arity)} disabled={editingCode !== null} onchange={event => { if (draft) draft.arity = Number(event.currentTarget.value) as 0 | 1 | 2 }}><option value="0">0</option><option value="1">1</option><option value="2">2</option></select></label>
          <p>Forward parameters with a parameter control and MACRO_PLACEHOLDER. Existing counts stay fixed.</p>
          <label>Tap (ms) <input aria-label="Tap (ms)" inputmode="numeric" value={tapMs} oninput={event => tapMs = event.currentTarget.value} placeholder="Default" /></label>
          <label>Wait (ms) <input aria-label="Wait (ms)" inputmode="numeric" value={waitMs} oninput={event => waitMs = event.currentTarget.value} placeholder="Default" /></label>
        </div>
        <h3>Sequence</h3>
        <p>Wait time sets the delay after subsequent events.</p>
        <p aria-label="Queue usage">{queue.summary}</p>
        <BindingSequence bind:rows bind:picking family="macro" {excluded} />
        {#if incomplete}<p>Assign or remove each empty binding before applying.</p>{/if}
        {#if cyclic}<p role="alert">This binding would create a cycle. Choose another behavior.</p>{/if}
        <div class="definition-actions">
          <Button disabled={!!picking || incomplete || cyclic} data-preview onclick={prepare}>Preview changes</Button>
          <Button disabled={!!picking} onclick={cancel}>Cancel</Button>
        </div>
      {:else}
        {#each editor.draftKeymap?.macros ?? [] as macro}<div data-definition class="macro-list-item definition-group">
          <p><code>{macro.code}</code> {macro.displayName ?? ''}</p>
          <div class="definition-actions">
            <Button aria-label={`Edit ${macro.code}`} disabled={!macro.editable} onclick={() => start(macro)}>Edit</Button>
            <Button aria-label={`Use ${macro.code}`} disabled={!macro.editable} onclick={() => use(macro)}>Use</Button>
            <Button variant="danger" aria-label={`Delete ${macro.code}`} onclick={() => remove(macro)}>Delete</Button>
          </div>
        {#if !macro.editable}<p aria-label={`Macro diagnostics ${macro.code}`}>Read-only: {macro.diagnostics.join('; ')}</p>{/if}
        </div>{/each}
        <div class="definition-actions">
          <Button data-new onclick={() => start()}>New macro</Button>
          <Button onclick={() => { text = ''; pasteError = ''; acknowledged = false; textDialog = true }}>Text to sequence</Button>
          <Button onclick={close}>Close</Button>
        </div>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
      {#if queue.warnings.length}<div aria-label="Macro warnings" role="status">{#each queue.warnings as warning}<p>{warning}</p>{/each}</div>{/if}
    </section>
