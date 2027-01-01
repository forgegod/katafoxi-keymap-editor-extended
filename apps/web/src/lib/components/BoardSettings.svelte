<script lang="ts">
  import { untrack } from 'svelte'
  import { boardFields, boardReport, boardState, planBoardPatch, type BoardPatch } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte'
  import { downloadText, downloadFileName } from '../download'
  import BoardDialog from './BoardDialog.svelte'

  let { onclose }: { onclose: () => void } = $props()
  const path = $derived(editor.source === 'github' && editor.displayConfig?.board ? editor.displayConfig.confPath : null)
  const blocker = $derived(editor.firmwareEditBlocker())
  let general = $state(false)
  let original = $state('')
  let filename = $state(downloadFileName(editor.layoutKeyboard ?? 'board', 'conf'))
  let loading = $state(false)
  let error = $state('')
  let patch = $state<BoardPatch>(untrack(() => ({ ...editor.stagedBoard })))
  const report = $derived(path ? editor.displayConfig!.board! : boardReport(original))
  const baseline = $derived(boardState(report))
  const current = $derived(boardState(report, patch))
  const preview = $derived.by<{ diff: string[], content: string, error?: string }>(() => {
    if (!Object.keys(patch).length) return { diff: [], content: original }
    try {
      return planBoardPatch(path ? report.lines.join('\n') : original, patch, report.defaults, editor.stagedUnderglow ?? undefined)
    } catch (e) {
      return { diff: [], content: original, error: (e as Error).message }
    }
  })
  function update(symbol: string, value: string | number | boolean) {
    error = ''
    const explicitOff = symbol === 'CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE' && !baseline.blankingDeclared && value === false
    if (!explicitOff && value === baseline.values[symbol]) delete patch[symbol]
    else patch[symbol] = value
    if (symbol === 'CONFIG_ZMK_SLEEP' && !value) delete patch.CONFIG_ZMK_IDLE_SLEEP_TIMEOUT
  }
  async function load(file?: File) {
    if (!file) return
    loading = true
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
      if (!file.name.endsWith('.conf') || text.includes('\0')) throw new Error()
      original = text
      filename = file.name
      patch = {}
      error = ''
    } catch {
      error = 'Choose a UTF-8 .conf file.'
    } finally {
      loading = false
    }
  }
  function apply() {
    if (!preview.diff?.length) return
    if (!path) return downloadText(preview.content, filename)
    try {
      editor.stageBoard($state.snapshot(patch))
      onclose()
    } catch (e) {
      error = (e as Error).message
    }
  }
</script>

<BoardDialog title="Board settings" subtitle={path ? path + ' · Stage for GitHub commit' : 'Local export · ' + filename} {onclose}>
  <div class="choices">
    <button aria-pressed={!general} onclick={() => general = false}>Lighting &amp; Power</button>
    <button aria-pressed={general} onclick={() => general = true}>Keyboard, Macros &amp; Modules</button>
  </div>
  {#if !path}
    {#if editor.source === 'github'}
      <p class="notice">{editor.hasStaleGithubBaseline
        ? 'GitHub staging is unavailable because the restored draft is out of date. Reload the branch to refresh its settings.'
        : 'GitHub staging is unavailable because no matching companion .conf was loaded.'}</p>
    {/if}
    <p>Download a new configuration or load a companion to preserve its settings and unlock enabled features.</p>
    <label>Load .conf <input type="file" accept=".conf" disabled={loading} onchange={e => load(e.currentTarget.files?.[0])} /></label>
  {:else}
    <p>Staged settings are kept for this session only. Commit to publish them.</p>
  {/if}
  {#if general}
    <p class="hint">BLE names are limited to 16 UTF-8 bytes. Queue size affects macro capacity. The text converter still accepts up to 24 characters.</p>
  {:else}
    <p class="hint">USB can keep the keyboard awake. Deep sleep requires power-off support. Saved NVS settings can override startup values until reset.</p>
  {/if}
  <div class="panels">
    {#each general ? ['Keyboard, macros & combos'] : ['Power management', 'RGB underglow', 'Backlight'] as group}
      <section>
        <h3>{group} · Tier A</h3>
        {#each boardFields.filter(field => field.group === group) as field (field.symbol)}
          {@const symbol = field.symbol}
          {@const reason = current.reason(field)}
          <label class="setting">
            <span>
              {field.label}<small>{symbol}</small>
              {#if symbol === 'CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE'}
                <small>ZMK enables blanking by default on SSD1306 OLEDs. Uncheck to set it explicitly to n.</small>
              {/if}
              {#if reason}<small>{reason}</small>{/if}
            </span>
            {#if typeof field.initial === 'boolean'}
              <input type="checkbox" disabled={!!reason} checked={!!current.values[symbol]} onchange={e => update(symbol, e.currentTarget.checked)} />
            {:else if typeof field.initial === 'number'}
              <input type="number" disabled={!!reason} min={field.min} max={field.max} value={Number(current.values[symbol])}
                oninput={e => {
                  const value = e.currentTarget.valueAsNumber
                  if (Number.isFinite(value)) update(symbol, value)
                }}
                onblur={e => {
                  if (!Number.isFinite(e.currentTarget.valueAsNumber)) e.currentTarget.value = String(current.values[symbol])
                }} />
            {:else}
              <input type="text" value={current.values[symbol]} oninput={e => update(symbol, e.currentTarget.value)} />
            {/if}
          </label>
        {/each}
      </section>
    {/each}
    {#if general}
      <section>
        <h3>Optional Tier B modules</h3>
        <p>Read-only until firmware support is verified for each build target in west.yml and build.yaml.</p>
        {#each ['Leader', 'Global Key Overrides', 'Alt Repeat', 'Lighting Dim/Fade'] as name}
          <p class="hint">{name} · Unavailable</p>
        {/each}
      </section>
    {/if}
    <section>
      <h3>Review .conf changes</h3>
      <pre>{preview.diff?.join('\n') || 'No changes'}</pre>
    </section>
  </div>
  {#snippet actions()}
    <span role="status">{error || preview.error || (path && blocker) || (preview.diff?.length ? 'Review changes before applying.' : 'No changes')}</span>
    {#if path && editor.stagedBoard}
      <button disabled={editor.saving} onclick={() => { editor.stageBoard(null); onclose() }}>Clear staged settings</button>
    {/if}
    <button onclick={onclose}>Cancel</button>
    <button class="primary" disabled={loading || !preview.diff?.length || !!error || !!(path && (blocker || editor.saving))} onclick={apply}>
      {path ? 'Stage .conf changes' : 'Download .conf'}
    </button>
  {/snippet}
</BoardDialog>
