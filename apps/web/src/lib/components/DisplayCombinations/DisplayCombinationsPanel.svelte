<script lang="ts">
  import { isDisplayPresetAvailable } from '@keymap-editor/keymap-core'
  import {
    DEFAULT_DISPLAY_DURATION_MS,
    DISPLAY_FILTER_TABS,
    DISPLAY_REFLASH_NOTICE,
    MAX_DISPLAY_DURATION_MS,
    MIN_DISPLAY_DURATION_MS,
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
    previewOnly?: boolean
    unavailableReason?: string
    stageBlocker?: string | null
    saving?: boolean
    staged?: StagedDisplayConfig | null
    onCancel?: () => void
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
    previewOnly = false,
    unavailableReason,
    stageBlocker,
    saving = false,
    staged = null,
    onCancel,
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
  const previewRotation = $derived(canRotate180 && rotate180 ? 180 : 0)
  // The declared firmware rotation compensates for the panel's mounting.
  const baselineRotationDeg = $derived(declared?.rotation_deg ?? 0)
  const hasRotationBaseline = $derived(baselineRotationDeg === 0 || baselineRotationDeg === 180)
  const visualPreviewRotation = $derived(
    canRotate180 && hasRotationBaseline
      ? Math.abs(previewRotation - baselineRotationDeg)
      : 0
  )
  const supportsDuration = $derived(
    selectedList.some(preset => presetSupportsDuration(preset))
  )
  const parsedDurationMs = $derived.by(() => {
    const trimmed = durationMsText.trim()
    if (!/^[1-9][0-9]*$/.test(trimmed)) return undefined
    const value = Number(trimmed)
    return Number.isSafeInteger(value) &&
      value >= MIN_DISPLAY_DURATION_MS &&
      value <= MAX_DISPLAY_DURATION_MS
      ? value
      : undefined
  })
  const previewDurationMs = $derived(
    parsedDurationMs ??
      selectedPeripheral?.defaultDurationMs ??
      selectedCentral?.defaultDurationMs ??
      DEFAULT_DISPLAY_DURATION_MS
  )
  const centralPreviewDurationMs = $derived(
    selectedCentral && presetSupportsDuration(selectedCentral) ? previewDurationMs : undefined
  )
  const peripheralPreviewDurationMs = $derived(
    selectedPeripheral && presetSupportsDuration(selectedPeripheral) ? previewDurationMs : undefined
  )

  interface KconfigState {
    invertedVal?: boolean
    rotateVal?: boolean
    durationVal?: number
    active: Set<string>
  }

  function readKconfig(lines: readonly string[], base?: KconfigState): KconfigState {
    const invSym = catalog?.kconfig.invertedSymbol ?? 'CONFIG_SHARP_MIP_WIDGET_INVERTED'
    const rotSym = catalog?.kconfig.rotate180Symbol ?? 'CONFIG_SHARP_MIP_ROTATE_180'
    const durSym = catalog?.kconfig.durationMsSymbol ?? 'CONFIG_SHARP_MIP_ART_DURATION_MS'
    let invertedVal = base?.invertedVal
    let rotateVal = base?.rotateVal
    let durationVal = base?.durationVal
    const active = new Set(base?.active)
    for (const raw of lines) {
      const trimmed = raw.trim()
      const notSet = /^#\s*(CONFIG_[A-Z0-9_]+)\s+is not set$/.exec(trimmed)
      if (notSet) {
        active.delete(notSet[1])
        if (notSet[1] === invSym) invertedVal = false
        if (notSet[1] === rotSym) rotateVal = false
        continue
      }
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq === -1) continue
      const key = trimmed.slice(0, eq).trim()
      const val = trimmed.slice(eq + 1).split('#')[0].trim()
      if (val === 'y') active.add(key)
      else active.delete(key)
      if (key === invSym) {
        if (val === 'y') invertedVal = true
        else if (val === 'n') invertedVal = false
      } else if (key === rotSym) {
        if (val === 'y') rotateVal = true
        else if (val === 'n') rotateVal = false
      } else if (key === durSym && /^[1-9][0-9]*$/.test(val)) {
        const parsed = Number(val)
        if (
          Number.isSafeInteger(parsed) &&
          parsed >= MIN_DISPLAY_DURATION_MS &&
          parsed <= MAX_DISPLAY_DURATION_MS
        ) {
          durationVal = parsed
        }
      }
    }
    return { invertedVal, rotateVal, durationVal, active }
  }

  const baseKconfigState = $derived(readKconfig(currentKconfigLines))
  const seededKconfigState = $derived(
    stagedResult ? readKconfig(stagedResult.lines, baseKconfigState) : baseKconfigState
  )
  const effectiveDefaultRotate180 = $derived(
    canRotate180 && (baseKconfigState.rotateVal ?? (declared?.rotation_deg === 180))
  )

  let touchedInverted = $state(false)

  const previewConfig = $derived.by((): StagedDisplayConfig | null => {
    if (!catalog || !match.eligible || selectedList.length === 0) return null
    try {
      return stageDisplayCombination(catalog, {
        centralPresetId: selectedCentral?.id ?? null,
        peripheralPresetId: selectedPeripheral?.id ?? null,
        inverted:
          canInvert && (touchedInverted || seededKconfigState.invertedVal !== undefined)
            ? inverted
            : undefined,
        rotate180:
          canRotate180 && (baseKconfigState.rotateVal !== undefined || rotate180 !== effectiveDefaultRotate180)
            ? rotate180
            : undefined,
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
    !previewOnly && !stageBlocker && !saving && match.eligible && previewConfig !== null && !durationInputInvalid
  )

  const unstagedChanges = $derived.by(() => {
    if (!stagedResult) return false
    if (durationInputInvalid || !previewConfig) return true
    // Compare emitted settings over the same .conf. A blank duration can emit a preset default.
    const preview = readKconfig(previewConfig.lines, baseKconfigState)
    return previewConfig.centralPresetId !== stagedResult.centralPresetId ||
      previewConfig.peripheralPresetId !== stagedResult.peripheralPresetId ||
      preview.invertedVal !== seededKconfigState.invertedVal ||
      (preview.rotateVal ?? effectiveDefaultRotate180) !==
        (seededKconfigState.rotateVal ?? effectiveDefaultRotate180) ||
      preview.durationVal !== seededKconfigState.durationVal
  })

  function seedDefaults() {
    stagedResult = staged
    const compatible = match.compatiblePresets.filter(isDisplayPresetAvailable)
    function initial(role: 'central' | 'peripheral', id: string | null) {
      const presets = compatible.filter(p => p.role === role)
      if (staged) {
        // A staged role replaces the base choice. Null means "No change".
        const stagedId = role === 'central' ? staged.centralPresetId : staged.peripheralPresetId
        return presets.find(p => p.id === stagedId)?.id ?? null
      }
      return presets.find(p => p.id === id)?.id ??
        presets.find(p => seededKconfigState.active.has(p.kconfigSymbol))?.id ??
        (role === 'peripheral' ? presets[0]?.id ?? null : null)
    }
    const defaultCentral = initial('central', initialCentralPresetId)
    const defaultPeripheral = initial('peripheral', initialPeripheralPresetId)

    centralPresetId = defaultCentral
    peripheralPresetId = defaultPeripheral
    touchedInverted = false
    rotate180 = canRotate180 && (seededKconfigState.rotateVal ?? effectiveDefaultRotate180)
    inverted = seededKconfigState.invertedVal ?? false
    const presetWithDuration =
      compatible.find(p => p.id === defaultPeripheral && p.defaultDurationMs !== undefined) ??
      compatible.find(p => p.id === defaultCentral && p.defaultDurationMs !== undefined)
    durationMsText = String(
      seededKconfigState.durationVal ??
        presetWithDuration?.defaultDurationMs ??
        (staged ? '' : DEFAULT_DISPLAY_DURATION_MS)
    )
    const reduce = getReducedMotionPreference()
    reducedMotion = reduce
    playing = !reduce
    stageError = ''
  }

  $effect(() => {
    if (isOpen && !initializedForOpen && match.eligible) {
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

  function cancelDialog() {
    onCancel?.()
    closeDialog()
  }

  function clearRole(role: 'central' | 'peripheral') {
    if (role === 'central') centralPresetId = null
    else peripheralPresetId = null
    stageError = ''
  }

  function handleTabKeydown(event: KeyboardEvent, index: number) {
    const count = DISPLAY_FILTER_TABS.length
    let next = -1
    if (event.key === 'ArrowRight') next = (index + 1) % count
    else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    if (next !== -1) {
      event.preventDefault()
      activeFilter = DISPLAY_FILTER_TABS[next]!.id
      const tabs = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      tabs?.[next]?.focus()
    }
  }

  function selectPreset(preset: DisplayPreset) {
    if (!isDisplayPresetAvailable(preset)) return
    if (preset.role === 'central') {
      centralPresetId = preset.id
    } else {
      peripheralPresetId = preset.id
    }
    if (preset.defaultDurationMs !== undefined && presetSupportsDuration(preset)) {
      durationMsText = String(preset.defaultDurationMs)
    }
    stageError = ''
  }

  function handleStage() {
    if (!canStage || !previewConfig) return
    try {
      onStage?.(previewConfig)
      stagedResult = previewConfig
      stageError = ''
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
  aria-label={staged ? launcherLabel + ' · Staged' : launcherLabel}
  aria-haspopup="dialog"
  aria-expanded={isOpen}
  onclick={openDialog}
>
  {launcherLabel}{staged ? ' · Staged' : ''}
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
            {#if match.eligible || declared.rotation_deg !== undefined}
              {@const usePreview = match.eligible && hasRotationBaseline}
              <span class="display-chip">{usePreview ? previewRotation : declared.rotation_deg}°</span>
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
            {#each unavailableReason ? [unavailableReason] : match.reasons as reason}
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
          {#each DISPLAY_FILTER_TABS as tab, tabIndex}
            <button
              type="button"
              role="tab"
              id={`display-tab-${tab.id}`}
              aria-controls="display-preset-tabpanel"
              tabindex={activeFilter === tab.id ? 0 : -1}
              class="display-tab"
              aria-selected={activeFilter === tab.id}
              onclick={() => { activeFilter = tab.id }}
              onkeydown={e => handleTabKeydown(e, tabIndex)}
            >
              {tab.label}
            </button>
          {/each}
        </div>

        <div class="display-body" id="display-preset-tabpanel" role="tabpanel" aria-labelledby={`display-tab-${activeFilter}`}>
          <div class="display-presets-column">
            <div class="display-role-section" aria-label="Central presets">
              <div class="display-role-heading">Central presets</div>
              <div class="display-preset-list">
                <button
                  type="button"
                  class="display-preset-card"
                  data-role-none="central"
                  aria-pressed={centralPresetId === null}
                  onclick={() => clearRole('central')}
                >
                  <div class="display-preset-title-row">
                    <span class="display-preset-title">No change (keep current)</span>
                  </div>
                </button>
              {#if pairedFiltered.central.length === 0}
                <div class="display-empty-note">No central presets match this filter.</div>
              {:else}
                  {#each pairedFiltered.central as preset (preset.id)}
                    <button
                      type="button"
                      class="display-preset-card"
                      aria-pressed={centralPresetId === preset.id}
                      disabled={!isDisplayPresetAvailable(preset)}
                      onclick={() => selectPreset(preset)}
                    >
                      <div class="display-preset-title-row">
                        <span class="display-preset-title">{preset.label}</span>
                        <div class="display-preset-badges">
                          <span class="display-chip is-accent">{displayModeLabel(preset.mode)}</span>
                          <span class="display-chip" class:is-warn={preset.flashWarning}>
                            {formatFlashBytes(preset.estimatedFlashBytes)}{preset.flashWarning ? ' · High flash' : ''}
                          </span>
                          {#if !isDisplayPresetAvailable(preset)}
                            <span class="display-chip is-warn">{preset.implemented === false ? 'Not implemented' : 'License pending'}</span>
                          {/if}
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
              {/if}
              </div>
            </div>

            <div class="display-role-section" aria-label="Peripheral presets">
              <div class="display-role-heading">Peripheral presets</div>
              <div class="display-preset-list">
                <button
                  type="button"
                  class="display-preset-card"
                  data-role-none="peripheral"
                  aria-pressed={peripheralPresetId === null}
                  onclick={() => clearRole('peripheral')}
                >
                  <div class="display-preset-title-row">
                    <span class="display-preset-title">No change (keep current)</span>
                  </div>
                </button>
              {#if pairedFiltered.peripheral.length === 0}
                <div class="display-empty-note">No peripheral presets match this filter.</div>
              {:else}
                  {#each pairedFiltered.peripheral as preset (preset.id)}
                    <button
                      type="button"
                      class="display-preset-card"
                      aria-pressed={peripheralPresetId === preset.id}
                      disabled={!isDisplayPresetAvailable(preset)}
                      onclick={() => selectPreset(preset)}
                    >
                      <div class="display-preset-title-row">
                        <span class="display-preset-title">{preset.label}</span>
                        <div class="display-preset-badges">
                          <span class="display-chip is-accent">{displayModeLabel(preset.mode)}</span>
                          <span class="display-chip" class:is-warn={preset.flashWarning}>
                            {formatFlashBytes(preset.estimatedFlashBytes)}{preset.flashWarning ? ' · High flash' : ''}
                          </span>
                          {#if !isDisplayPresetAvailable(preset)}
                            <span class="display-chip is-warn">{preset.implemented === false ? 'Not implemented' : 'License pending'}</span>
                          {/if}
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
              {/if}
              </div>
            </div>
          </div>

          <div class="display-preview-column">
            <div class="display-stage-pair" aria-label="Paired display previews">
              <SharpMipPreview
                role="central"
                preset={selectedCentral}
                orientation="portrait"
                inverted={Boolean(selectedCentral?.supportsInvert && inverted)}
                rotationDeg={visualPreviewRotation}
                firmwareRotationDeg={previewRotation}
                {hasRotationBaseline}
                durationMs={centralPreviewDurationMs}
                {playing}
              />
              <SharpMipPreview
                role="peripheral"
                preset={selectedPeripheral}
                orientation="portrait"
                inverted={Boolean(selectedPeripheral?.supportsInvert && inverted)}
                rotationDeg={visualPreviewRotation}
                firmwareRotationDeg={previewRotation}
                {hasRotationBaseline}
                durationMs={peripheralPreviewDurationMs}
                {playing}
              />
            </div>

            <div class="display-controls" aria-label="Preview controls">
              <Button
                variant="outline"
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                onclick={() => { playing = !playing }}
              >
                {playing ? 'Pause' : 'Play'}
              </Button>
              <Button
                variant="outline"
                aria-pressed={canInvert ? inverted : false}
                disabled={!canInvert}
                onclick={() => { inverted = !inverted; touchedInverted = true }}
              >
                Dark background
              </Button>
              <Button
                variant="outline"
                aria-label="Rotate 180°"
                aria-pressed={canRotate180 ? rotate180 : false}
                disabled={!canRotate180}
                onclick={() => { rotate180 = !rotate180 }}
              >
                180°
              </Button>
              {#if supportsDuration}
                <label class="display-duration-field">
                  Total duration (ms)
                  <input
                    type="text"
                    inputmode="numeric"
                    aria-label="Total duration (ms)"
                    bind:value={durationMsText}
                  />
                </label>
              {/if}
            </div>

            {#if reducedMotion}
              <p class="display-reflash-notice">Reduced motion is active; previews start paused.</p>
            {/if}
            {#if durationInputInvalid}
              <p role="alert">Total duration must be an integer between 300 and 600000 ms.</p>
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
                    >{line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}{line.text}</span>{/each}{:else}Select a preset to preview Kconfig changes.{/if}</pre>
              <p class="display-reflash-notice">{previewOnly
                ? 'Preview only. Staging requires a GitHub keymap with a matching .conf file.'
                : DISPLAY_REFLASH_NOTICE}</p>
            </div>
          </div>
        </div>
      {/if}

      {#if stageBlocker || stageError}
        <p role="alert">{stageBlocker || stageError}</p>
      {/if}
      {#if unstagedChanges}
        <p role="status">Unstaged changes. Stage again to update the display config.</p>
      {:else if stagedResult}
        <div role="status" aria-label="Display config staged">
          <p>Display config staged ({stagedResult.lines.length} Kconfig entries). {stagedResult.notice}</p>
        </div>
      {/if}

      <div class="display-footer">
        <div class="display-header-meta">
          {#if stagedResult && !unstagedChanges}
            <span class="display-chip is-ok">Staged</span>
          {/if}
        </div>
        <div class="display-footer-actions">
          <Button variant="outline" onclick={cancelDialog}>Cancel</Button>
          {#if stagedResult && !unstagedChanges}
            <Button variant="outline" onclick={closeDialog}>Done</Button>
          {/if}
          <Button variant="accent" disabled={!canStage} onclick={handleStage}>
            Stage display config
          </Button>
        </div>
      </div>
    </section>
  </Modal>
{/if}
