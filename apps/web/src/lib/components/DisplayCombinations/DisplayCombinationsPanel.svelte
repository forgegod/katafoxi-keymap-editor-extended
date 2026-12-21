<script lang="ts">
  import {
    DEFAULT_DISPLAY_DURATION_MS,
    DISPLAY_FILTER_TABS,
    DISPLAY_REFLASH_NOTICE,
    displayModeLabel,
    filterDisplayPresets,
    formatFlashBytes,
    getReducedMotionPreference,
    pairPresetsByRole,
    presetSupportsDuration,
    resolveDisplayMatch,
    stageDisplayCombination,
    type DeclaredDisplayState,
    type DisplayCatalog,
    type DisplayFilterTab,
    type DisplayPreset,
    type StagedDisplayConfig
  } from '../../display-combinations'
  import Button from '../Common/Button.svelte'
  import Modal from '../Common/Modal.svelte'
  import SharpMipPreview from './SharpMipPreview.svelte'
  import '../MacroPanel.css'
  import '../DefinitionDialog.css'
  import './DisplayCombinationsPanel.css'

  interface Props {
    catalog: DisplayCatalog | null
    declared: DeclaredDisplayState | null
    currentKconfigLines?: readonly string[]
    open?: boolean
    launcherLabel?: string
    initialCentralPresetId?: string | null
    initialPeripheralPresetId?: string | null
    onStage?: (staged: StagedDisplayConfig) => void
    onClose?: () => void
  }

  let {
    catalog,
    declared,
    currentKconfigLines = [],
    open: initialOpen = false,
    launcherLabel = 'Displays',
    initialCentralPresetId = null,
    initialPeripheralPresetId = null,
    onStage,
    onClose
  }: Props = $props()

  let isOpen = $state(false)
  let activeFilter = $state<DisplayFilterTab>('all')
  let centralPresetId = $state<string | null>(null)
  let peripheralPresetId = $state<string | null>(null)
  let inverted = $state(false)
  let rotate180 = $state(false)
  let durationMsText = $state(String(DEFAULT_DISPLAY_DURATION_MS))
  let playing = $state(false)
  let reducedMotion = $state(false)
  let stagedResult = $state<StagedDisplayConfig | null>(null)
  let stageError = $state('')
  let initializedForOpen = false

  $effect(() => {
    if (initialOpen && !initializedForOpen) {
      isOpen = true
    }
  })

  $effect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      reducedMotion = false
      return
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotion = media.matches
    if (media.matches) playing = false
    const onChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches
      if (event.matches) playing = false
    }
    media.addEventListener?.('change', onChange)
    return () => {
      media.removeEventListener?.('change', onChange)
    }
  })

  const match = $derived(resolveDisplayMatch(catalog, declared))
  const filteredPresets = $derived(
    match.eligible ? filterDisplayPresets(match.compatiblePresets, activeFilter) : []
  )
  const pairedFiltered = $derived(pairPresetsByRole(filteredPresets))

  const selectedCentral = $derived(
    centralPresetId
      ? match.compatiblePresets.find(preset => preset.id === centralPresetId) ?? null
      : null
  )
  const selectedPeripheral = $derived(
    peripheralPresetId
      ? match.compatiblePresets.find(preset => preset.id === peripheralPresetId) ?? null
      : null
  )

  const selectedList = $derived(
    [selectedCentral, selectedPeripheral].filter(
      (preset): preset is DisplayPreset => preset !== null
    )
  )

  const canInvert = $derived(selectedList.some(preset => preset.supportsInvert))
  const canRotate180 = $derived(
    Boolean(catalog?.capability.rotation_supported.includes(180))
  )
  const supportsDuration = $derived(
    selectedList.some(preset => presetSupportsDuration(preset))
  )
  const parsedDurationMs = $derived.by(() => {
    const trimmed = durationMsText.trim()
    if (!/^[1-9][0-9]*$/.test(trimmed)) return undefined
    const value = Number(trimmed)
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  })
  const previewDurationMs = $derived(
    parsedDurationMs ??
      selectedPeripheral?.defaultDurationMs ??
      selectedCentral?.defaultDurationMs ??
      DEFAULT_DISPLAY_DURATION_MS
  )

  const previewConfig = $derived.by((): StagedDisplayConfig | null => {
    if (!catalog || !match.eligible || selectedList.length === 0) return null
    try {
      return stageDisplayCombination(catalog, {
        centralPresetId: selectedCentral?.id ?? null,
        peripheralPresetId: selectedPeripheral?.id ?? null,
        inverted: canInvert && inverted,
        rotate180: canRotate180 && rotate180,
        durationMs: supportsDuration ? parsedDurationMs : undefined,
        previousLines: currentKconfigLines
      })
    } catch {
      return null
    }
  })

  const hasAnyReflash = $derived(
    previewConfig?.reflashRequired ?? selectedList.some(preset => preset.reflashRequired)
  )
  const durationInputInvalid = $derived(
    supportsDuration && durationMsText.trim().length > 0 && parsedDurationMs === undefined
  )
  const canStage = $derived(
    match.eligible && previewConfig !== null && !durationInputInvalid
  )

  function seedDefaults() {
    const compatible = match.compatiblePresets
    const defaultCentral =
      (initialCentralPresetId && compatible.some(p => p.id === initialCentralPresetId)
        ? initialCentralPresetId
        : compatible.find(p => p.role === 'central')?.id) ?? null
    const defaultPeripheral =
      (initialPeripheralPresetId && compatible.some(p => p.id === initialPeripheralPresetId)
        ? initialPeripheralPresetId
        : compatible.find(p => p.role === 'peripheral')?.id) ?? null

    centralPresetId = defaultCentral
    peripheralPresetId = defaultPeripheral
    rotate180 = canRotate180 && declared?.rotation_deg === 180
    inverted = false
    const presetWithDuration =
      compatible.find(p => p.id === defaultPeripheral && p.defaultDurationMs !== undefined) ??
      compatible.find(p => p.id === defaultCentral && p.defaultDurationMs !== undefined)
    durationMsText = String(presetWithDuration?.defaultDurationMs ?? DEFAULT_DISPLAY_DURATION_MS)
    const reduce = getReducedMotionPreference()
    reducedMotion = reduce
    playing = !reduce
    stagedResult = null
    stageError = ''
  }

  $effect(() => {
    if (isOpen && !initializedForOpen) {
      initializedForOpen = true
      seedDefaults()
    } else if (!isOpen) {
      initializedForOpen = false
    }
  })

  function openDialog() {
    activeFilter = 'all'
    isOpen = true
  }

  function closeDialog() {
    isOpen = false
    stagedResult = null
    stageError = ''
    onClose?.()
  }

  function selectPreset(preset: DisplayPreset) {
    if (preset.role === 'central') {
      centralPresetId = preset.id
    } else {
      peripheralPresetId = preset.id
    }
    if (preset.defaultDurationMs !== undefined) {
      durationMsText = String(preset.defaultDurationMs)
    }
    stagedResult = null
    stageError = ''
  }

  function handleStage() {
    if (!catalog || !match.eligible) return
    try {
      const staged = stageDisplayCombination(catalog, {
        centralPresetId: selectedCentral?.id ?? null,
        peripheralPresetId: selectedPeripheral?.id ?? null,
        inverted: canInvert && inverted,
        rotate180: canRotate180 && rotate180,
        durationMs: supportsDuration ? parsedDurationMs : undefined,
        previousLines: currentKconfigLines
      })
      stagedResult = staged
      stageError = ''
      onStage?.(staged)
    } catch (cause) {
      stageError = cause instanceof Error ? cause.message : String(cause)
    }
  }

  function presetAttribution(preset: DisplayPreset): string {
    const parts = [
      `Code: ${preset.license.code}`,
      `Artwork: ${preset.license.artwork}${preset.license.cleared ? '' : ' (review pending)'}`
    ]
    if (preset.sourceFork) parts.push(`Source: ${preset.sourceFork}`)
    if (preset.pinnedRef) parts.push(`Ref: ${preset.pinnedRef}`)
    return parts.join(' · ')
  }
</script>

<Button
  variant="outline"
  class="display-launcher"
  aria-label={launcherLabel}
  aria-haspopup="dialog"
  aria-expanded={isOpen}
  onclick={openDialog}
>
  {launcherLabel}
</Button>

{#if isOpen}
  <Modal ariaLabelledby="display-combinations-title" onBackdrop={closeDialog} size="wide">
    <section class="macro-panel definition-dialog display-combinations-panel">
      <div class="display-header">
        <h2 id="display-combinations-title">Display combinations</h2>
        <div class="display-header-meta">
          {#if declared}
            <span class="display-chip">
              {declared.width_px}x{declared.height_px} · {declared.driver} · {declared.orientation}
            </span>
            {#if declared.rotation_deg !== undefined}
              <span class="display-chip">{declared.rotation_deg}°</span>
            {/if}
          {:else}
            <span class="display-chip is-warn">No declared display</span>
          {/if}
        </div>
      </div>

      {#if !match.eligible}
        <div class="display-unavailable" role="alert" aria-label="Display presets unavailable">
          <p><strong>Display presets are unavailable for this layout.</strong></p>
          <ul>
            {#each match.reasons as reason}
              <li>{reason}</li>
            {/each}
          </ul>
          <p>Hardware capabilities must be declared explicitly; filenames are never used to guess display support.</p>
        </div>
      {:else}
        {#if match.warnings.length > 0}
          <div class="display-warnings" role="status" aria-label="Display compatibility warnings">
            {#each match.warnings as warning}
              <p>{warning}</p>
            {/each}
          </div>
        {/if}

        <div class="display-tabs" role="tablist" aria-label="Filter display presets">
          {#each DISPLAY_FILTER_TABS as tab}
            <button
              type="button"
              role="tab"
              class="display-tab"
              aria-selected={activeFilter === tab.id}
              onclick={() => { activeFilter = tab.id }}
            >
              {tab.label}
            </button>
          {/each}
        </div>

        <div class="display-body">
          <div class="display-presets-column">
            <div class="display-role-section" aria-label="Central presets">
              <div class="display-role-heading">Central presets</div>
              {#if pairedFiltered.central.length === 0}
                <div class="display-empty-note">No central presets match this filter.</div>
              {:else}
                <div class="display-preset-list">
                  {#each pairedFiltered.central as preset (preset.id)}
                    <button
                      type="button"
                      class="display-preset-card"
                      aria-pressed={centralPresetId === preset.id}
                      onclick={() => selectPreset(preset)}
                    >
                      <div class="display-preset-title-row">
                        <span class="display-preset-title">{preset.label}</span>
                        <div class="display-preset-badges">
                          <span class="display-chip is-accent">{displayModeLabel(preset.mode)}</span>
                          <span class="display-chip" class:is-warn={preset.flashWarning}>
                            {formatFlashBytes(preset.estimatedFlashBytes)}{preset.flashWarning ? ' · High flash' : ''}
                          </span>
                          {#if preset.reflashRequired}
                            <span class="display-chip is-warn">Reflash required</span>
                          {/if}
                        </div>
                      </div>
                      <span class="display-preset-meta">
                        {preset.frameCount} {preset.frameCount === 1 ? 'frame' : 'frames'} · LVGL {preset.requiresLvgl} · <code>{preset.kconfigSymbol}</code>
                      </span>
                      <span class="display-preset-meta">{presetAttribution(preset)}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>

            <div class="display-role-section" aria-label="Peripheral presets">
              <div class="display-role-heading">Peripheral presets</div>
              {#if pairedFiltered.peripheral.length === 0}
                <div class="display-empty-note">No peripheral presets match this filter.</div>
              {:else}
                <div class="display-preset-list">
                  {#each pairedFiltered.peripheral as preset (preset.id)}
                    <button
                      type="button"
                      class="display-preset-card"
                      aria-pressed={peripheralPresetId === preset.id}
                      onclick={() => selectPreset(preset)}
                    >
                      <div class="display-preset-title-row">
                        <span class="display-preset-title">{preset.label}</span>
                        <div class="display-preset-badges">
                          <span class="display-chip is-accent">{displayModeLabel(preset.mode)}</span>
                          <span class="display-chip" class:is-warn={preset.flashWarning}>
                            {formatFlashBytes(preset.estimatedFlashBytes)}{preset.flashWarning ? ' · High flash' : ''}
                          </span>
                          {#if preset.reflashRequired}
                            <span class="display-chip is-warn">Reflash required</span>
                          {/if}
                        </div>
                      </div>
                      <span class="display-preset-meta">
                        {preset.frameCount} {preset.frameCount === 1 ? 'frame' : 'frames'} · LVGL {preset.requiresLvgl} · <code>{preset.kconfigSymbol}</code>
                      </span>
                      <span class="display-preset-meta">{presetAttribution(preset)}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          </div>

          <div class="display-preview-column">
            <div class="display-stage-pair" aria-label="Paired display previews">
              <SharpMipPreview
                role="central"
                preset={selectedCentral}
                orientation="portrait"
                inverted={Boolean(selectedCentral?.supportsInvert && inverted)}
                rotationDeg={canRotate180 && rotate180 ? 180 : 0}
                durationMs={previewDurationMs}
                {playing}
              />
              <SharpMipPreview
                role="peripheral"
                preset={selectedPeripheral}
                orientation="portrait"
                inverted={Boolean(selectedPeripheral?.supportsInvert && inverted)}
                rotationDeg={canRotate180 && rotate180 ? 180 : 0}
                durationMs={previewDurationMs}
                {playing}
              />
            </div>

            <div class="display-controls" aria-label="Preview controls">
              <Button
                variant="outline"
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                aria-pressed={playing}
                onclick={() => { playing = !playing }}
              >
                {playing ? 'Pause' : 'Play'}
              </Button>
              <Button
                variant="outline"
                aria-label={inverted ? 'Light bg' : 'Dark bg'}
                aria-pressed={inverted}
                disabled={!canInvert}
                onclick={() => { inverted = !inverted; stagedResult = null }}
              >
                {inverted ? 'Light bg' : 'Dark bg'}
              </Button>
              <Button
                variant="outline"
                aria-label="Rotate 180°"
                aria-pressed={rotate180}
                disabled={!canRotate180}
                onclick={() => { rotate180 = !rotate180; stagedResult = null }}
              >
                180°
              </Button>
              {#if supportsDuration}
                <label class="display-duration-field">
                  Frame duration (ms)
                  <input
                    type="text"
                    inputmode="numeric"
                    aria-label="Frame duration (ms)"
                    bind:value={durationMsText}
                    oninput={() => { stagedResult = null }}
                  />
                </label>
              {/if}
            </div>

            {#if reducedMotion}
              <p class="display-reflash-notice">Reduced motion is active; previews start paused.</p>
            {/if}
            {#if durationInputInvalid}
              <p role="alert">Frame duration must be a positive integer in milliseconds.</p>
            {/if}

            <div class="display-diff-box" aria-label="Staged Kconfig diff section">
              <div class="display-diff-header">
                <h3>Staged Kconfig diff</h3>
                {#if hasAnyReflash}
                  <span class="display-chip is-warn">Reflash required</span>
                {/if}
              </div>
              <pre class="display-diff-pre" aria-label="Staged Kconfig diff">{#if previewConfig}{#each previewConfig.diffLines as line}<span
                      class="display-diff-line"
                      class:is-add={line.kind === 'add'}
                      class:is-remove={line.kind === 'remove'}
                    >{line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}{line.text}</span>
{/each}{:else}Select a preset to preview Kconfig changes.{/if}</pre>
              <p class="display-reflash-notice">{DISPLAY_REFLASH_NOTICE}</p>
            </div>
          </div>
        </div>
      {/if}

      {#if stageError}
        <p role="alert">{stageError}</p>
      {/if}
      {#if stagedResult}
        <div role="status" aria-label="Display config staged">
          <p>Display config staged ({stagedResult.lines.length} Kconfig entries). {stagedResult.notice}</p>
        </div>
      {/if}

      <div class="display-footer">
        <div class="display-header-meta">
          {#if stagedResult}
            <span class="display-chip is-ok">Staged</span>
          {/if}
        </div>
        <div class="display-footer-actions">
          <Button variant="outline" onclick={closeDialog}>Cancel</Button>
          <Button variant="accent" disabled={!canStage} onclick={handleStage}>
            Stage display config
          </Button>
        </div>
      </div>
    </section>
  </Modal>
{/if}
