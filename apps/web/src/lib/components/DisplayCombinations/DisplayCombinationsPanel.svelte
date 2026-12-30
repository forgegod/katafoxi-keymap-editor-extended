<script lang="ts">
  import {
    findPairedIncompatibleDisplayBindings,
    type ParsedKeymap,
    getPairedDisplayPresets,
    getSharpMipPresetPreviewFrames,
    isDisplayPresetAvailable,
    isPairedDisplayPresetAvailable,
    parseDisplayPanelOptions,
    parsePairedDisplayPresetKconfig,
    SHARP_MIP_BONGO_CAT_PRESET_ID
  } from '@keymap-editor/keymap-core'
  import {
    DEFAULT_CENTRAL_STYLE_SELECTION,
    DEFAULT_DISPLAY_DURATION_MS,
    DISPLAY_REFLASH_NOTICE,
    MAX_DISPLAY_DURATION_MS,
    MIN_DISPLAY_DURATION_MS,
    buildDisplayConfExport,
    centralAddonAvailability,
    centralStyleAvailability,
    configuredCentralStyleDiff,
    presetSupportsDuration,
    readDisplayKconfigState,
    resolveCentralStyle,
    resolveDisplayDialogDeclaration,
    resolveDisplayMatch,
    seedCentralStyleSelection,
    selectCentralStyle,
    setCentralOption,
    stageDisplayCombination,
    toggleCentralAddon,
    type CentralStyleOption,
    type DeclaredDisplayState,
    type DisplayCatalog,
    type DisplayPreset,
    type StagedDisplayConfig
  } from '../../display-combinations'
  import { downloadFileName, downloadText } from '../../download'
  import { editor } from '../../editor.svelte.js'
  import { KEEBART_FORK_GUIDANCE, KEEBART_ZMK_CONFIG_FORK_URL, KEEBART_ZMK_CONFIG_REPO } from '../../keebart-repo'
  import type { KeyboardSelectionSource } from '../../editor/types'
  import { hasCustomSimulatorStyle } from '../../sharp-mip-simulator'
  import Button from '../Common/Button.svelte'
  import Modal from '../Common/Modal.svelte'
  import SharpMipScreen from './SharpMipScreen.svelte'
  import LiveSimulator from './LiveSimulator.svelte'
  import PairedScreen from './PairedScreen.svelte'
  import PairedThemes from './PairedThemes.svelte'
  import { customFrames, customSelection, displayPlaying, liveDisplayPreview, type DisplaySelection } from './paired-preview.svelte.js'
  import SharpMipPreview from './SharpMipPreview.svelte'
  import '../MacroPanel.css'
  import '../DefinitionDialog.css'
  import './DisplayCombinationsPanel.css'

  const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
  const RELATIVE_PATH_PATTERN = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/

  function githubRepositoryHref(repository: string): string | undefined {
    if (typeof repository !== 'string' || !GITHUB_REPO_PATTERN.test(repository) ||
      repository.split('/').some(part => part === '.' || part === '..')) return
    return `https://github.com/${repository}`
  }

  function isSafeRelativePath(path: string): boolean {
    return typeof path === 'string' && RELATIVE_PATH_PATTERN.test(path) &&
      !path.includes('..') && !path.split('/').includes('.')
  }

  function isValidBranch(branch: string): boolean {
    if (typeof branch !== 'string' || branch.length === 0 || branch === '@') return false
    if (branch.startsWith('-') || branch.endsWith('.')) return false
    if (/[~^:?*[\\]|\.\.|@\{/.test(branch)) return false
    for (let i = 0; i < branch.length; i++) {
      const code = branch.charCodeAt(i)
      if (code <= 0x20 || code === 0x7f) return false
    }
    return branch.split('/').every(part => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'))
  }

  function companionDocsHref(path: string): string | undefined {
    const { source, githubMeta } = editor
    if (source !== 'github' || !githubMeta || !isSafeRelativePath(path)) return

    const { repository, branch } = githubMeta
    const repoHref = githubRepositoryHref(repository)
    if (!repoHref || !isValidBranch(branch)) return

    const encodedBranch = branch.split('/').map(encodeURIComponent).join('/')
    return `${repoHref}/blob/${encodedBranch}/${path}`
  }

  interface Props {
    catalog: DisplayCatalog | null
    declared: DeclaredDisplayState | null
    source?: KeyboardSelectionSource | null
    exportName?: string
    currentKconfigLines?: readonly string[]
    open?: boolean
    launcherLabel?: string
    initialCentralPresetId?: string | null
    initialPeripheralPresetId?: string | null
    previewOnly?: boolean
    unavailableReason?: string
    keymap?: ParsedKeymap | null
    stageBlocker?: string | null
    saving?: boolean
    staged?: StagedDisplayConfig | null
    onCancel?: () => void
    onStage?: (staged: StagedDisplayConfig) => void
    onClose?: () => void
  }

  let {
    catalog,
    declared: declaredDisplay,
    source = null,
    exportName = '',
    currentKconfigLines = [],
    open: initialOpen = false,
    launcherLabel = 'Displays',
    initialCentralPresetId = null,
    initialPeripheralPresetId = null,
    previewOnly = false,
    unavailableReason,
    keymap,
    stageBlocker,
    saving = false,
    staged = null,
    onCancel,
    onStage,
    onClose
  }: Props = $props()
  const panelId = $props.id()

  let wide = $state(false)
  let composerOpen = $state(true)
  $effect(() => {
    const media = window.matchMedia?.('(min-width: 768px)')
    if (!media) return
    const resize = () => { wide = media.matches }
    resize()
    media.addEventListener?.('change', resize)
    return () => media.removeEventListener?.('change', resize)
  })

  let isOpen = $state(false)
  let previewOnBoard = $state(false)
  const wired = $derived(source === 'demo' ? editor.displayConfig?.preview : null)
  const themes = $derived(wired?.themes ?? (catalog ? getPairedDisplayPresets(catalog) : []))
  const { declared, sandbox } = $derived(resolveDisplayDialogDeclaration(isOpen && !wired ? source : null, wired ? null : declaredDisplay))
  const match = $derived(resolveDisplayMatch(catalog, declared))
  const available = $derived(match.compatiblePresets.filter(isDisplayPresetAvailable))
  const artwork = $derived(available.filter(p => p.role === 'peripheral'))
  const cat = $derived(available.find(p => p.id === SHARP_MIP_BONGO_CAT_PRESET_ID))
  const styles = $derived(catalog?.centralStyles?.filter(s => centralStyleAvailability(s) === 'Available') ?? [])
  const baseKconfigState = $derived(readDisplayKconfigState(catalog, currentKconfigLines))
  const configuredPair = $derived(catalog && parsePairedDisplayPresetKconfig(catalog, currentKconfigLines)?.pairedPresetId)
  const unsupported = $derived([
    ...(catalog?.centralStyles ?? []).filter(style => centralStyleAvailability(style) !== 'Available'),
    ...(catalog?.presets ?? []).filter(preset => !isDisplayPresetAvailable(preset))
  ].filter(item => baseKconfigState.active.has(item.kconfigSymbol)))
  let replaced = $state(false)
  const needsReplacement = $derived(unsupported.length > 0 && !replaced)

  // Keep the composer alive when a paired theme owns both screens.
  let pairId = $state<string | undefined>()
  let centralStyleSelection = $state(DEFAULT_CENTRAL_STYLE_SELECTION)
  let centralPresetId = $state<string | null>(null)
  let peripheralPresetId = $state<string | null>(null)
  let durationMsText = $state(String(DEFAULT_DISPLAY_DURATION_MS))
  const centralStyle = $derived(declared?.roles?.length && !declared.roles.includes('central')
    ? undefined : resolveCentralStyle(catalog, centralStyleSelection))
  const selectedCentral = $derived(available.find(p => p.id === centralPresetId))
  const selectedPeripheral = $derived(artwork.find(p => p.id === peripheralPresetId))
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
  // A central-only layout or patch still needs a sample right frame. Keep that
  // artwork out of the selected presets so it cannot enter the firmware patch.
  const previewArt = $derived(selectedPeripheral ??
    artwork.find(p => baseKconfigState.active.has(p.kconfigSymbol)) ??
    catalog?.presets.find(p => p.role === 'peripheral' && isDisplayPresetAvailable(p)))
  const custom = $derived(catalog && previewArt ? customSelection(catalog, centralStyleSelection,
    centralPresetId, previewArt.id, previewDurationMs) : null)
  const selection = $derived<DisplaySelection | null>(pairId
    ? { kind: 'paired', presetId: pairId } : custom)
  const pairedMode = $derived(selection?.kind === 'paired')
  const selectedPair = $derived(selection?.kind === 'paired'
    ? themes.find(theme => theme.id === selection.presetId) : undefined)
  const pairAvailable = $derived(selectedPair && isPairedDisplayPresetAvailable(selectedPair))
  const incompatible = $derived(pairedMode && !wired && keymap ? findPairedIncompatibleDisplayBindings(keymap) : [])
  const hasCustomPreview = $derived(custom && hasCustomSimulatorStyle(custom.centralStyle) &&
    getSharpMipPresetPreviewFrames(previewArt).length > 0)
  const simulator = $derived(selectedPair && pairAvailable
    ? { kind: 'paired' as const, theme: selectedPair }
    : !pairedMode && hasCustomPreview ? custom : null)
  const thumbnail = $derived(isOpen && custom && hasCustomPreview ? customFrames(custom, editor.hostLegendLayerNames) : null)
  const leftSummary = $derived([
    centralStyle?.label ?? 'Status', selectedCentral?.label.split(' (')[0],
    ...centralStyleSelection.addonIds.map(id => catalog?.centralAddons?.find(addon => addon.id === id)?.label)
  ].filter(Boolean).join(' + '))
  const rightSummary = $derived(selectedPeripheral?.label.split(' (')[0] ?? 'Preview only')
  const customSummary = $derived(`Left: ${leftSummary} · Right: ${rightSummary}`)

  let inverted = $state(false)
  let rotate180 = $state(false)
  let rgb = $state(false)
  let timeout = $state<number | undefined>(2000)
  const rgbOption = $derived(catalog?.centralAddons?.find(addon => addon.id === 'rgb_control_overlay'))
  const configuredOptions = $derived(catalog && parseDisplayPanelOptions(catalog, currentKconfigLines))
  const timeoutInvalid = $derived(rgb && (!timeout || !Number.isInteger(timeout) || timeout < 500 || timeout > 10000))
  const canInvert = $derived(pairedMode || Boolean(centralStyle?.supportsInvert || selectedPeripheral?.supportsInvert || selectedCentral?.supportsInvert))
  const playing = $derived($displayPlaying)
  function togglePlayback() {
    $displayPlaying = !playing
  }

  let stagedResult = $state<StagedDisplayConfig | null>(null)
  let stageError = $state('')
  let copyFeedback = $state<{ snippet: string; error: boolean } | null>(null)
  let copyRequest = 0
  let initializedForOpen = false
  let customInitialized = false

  $effect(() => {
    if (initialOpen && !initializedForOpen) {
      isOpen = true
    }
  })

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
  const supportsDuration = $derived(!pairedMode && Boolean(selectedPeripheral && presetSupportsDuration(selectedPeripheral)))
  const seededKconfigState = $derived(
    stagedResult ? readDisplayKconfigState(catalog, stagedResult.lines, baseKconfigState) : baseKconfigState
  )
  const effectiveDefaultRotate180 = $derived(
    canRotate180 && (baseKconfigState.rotateVal ?? (declared?.rotation_deg === 180))
  )

  let touchedInverted = $state(false)
  const invertedChange = $derived(
    touchedInverted || seededKconfigState.invertedVal !== undefined ? inverted : undefined
  )
  const rotationChange = $derived(
    canRotate180 && (baseKconfigState.rotateVal !== undefined || rotate180 !== effectiveDefaultRotate180)
      ? rotate180
      : undefined
  )

  $effect(() => {
    if (!isOpen || !selection || (!match.eligible && !wired) || needsReplacement ||
        (selection.kind === 'custom' && !hasCustomPreview)) return
    liveDisplayPreview.set({ ...selection, inverted, rotate180 })
    return () => liveDisplayPreview.set(undefined)
  })

  const durationInputInvalid = $derived(supportsDuration && durationMsText.trim().length > 0 && parsedDurationMs === undefined)
  const plan = $derived.by(() => {
    if (!catalog || !match.eligible || !selection || needsReplacement || timeoutInvalid ||
        (pairedMode && !pairAvailable)) return null
    const wasEnabled = configuredOptions?.rgbControlOverlay
    const shared = {
      previousLines: currentKconfigLines,
      rgbControlOverlay: rgb || wasEnabled ? rgb : undefined,
      rgbControlOverlayTimeoutMs: rgb ? timeout : undefined
    }
    try {
      if (selection.kind === 'paired') {
        return stageDisplayCombination(catalog, { ...shared, pairedPresetId: selection.presetId, inverted, rotate180 })
      }
      const noSelection = !selectedCentral && !selectedPeripheral && !centralStyleSelection.explicit
      if (noSelection && invertedChange === undefined && rotationChange === undefined &&
          rgb === Boolean(wasEnabled) && (!rgb || timeout === (configuredOptions?.rgbControlOverlayTimeoutMs ?? 2000))) return null

      // The patch builder needs a style or preset even for a shared-only edit.
      const style = noSelection && centralStyle ? { ...centralStyleSelection, explicit: true } : centralStyleSelection
      return stageDisplayCombination(catalog, {
        ...shared,
        centralPresetId: selectedCentral?.id ?? null,
        peripheralPresetId: selectedPeripheral?.id ?? null,
        centralStyle: style.explicit ? style : undefined,
        inverted: canInvert ? invertedChange : undefined,
        rotate180: rotationChange,
        durationMs: supportsDuration ? parsedDurationMs : undefined
      })
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  const previewConfig = $derived(plan && 'lines' in plan ? plan : null)
  const diffLines = $derived([
    ...(previewConfig?.diffLines ?? []),
    ...(previewConfig && !pairedMode && catalog && centralStyle && !centralStyleSelection.explicit
      ? configuredCentralStyleDiff(catalog, centralStyle, currentKconfigLines, baseKconfigState.active)
        .filter(line => !previewConfig.diffLines.some(entry => entry.text === line.text))
      : [])
  ])
  const changes = $derived(diffLines.filter(line => line.kind !== 'context').length)
  const canStage = $derived(!wired && !sandbox && !previewOnly && !stageBlocker && !saving &&
    !incompatible.length && previewConfig !== null && !durationInputInvalid)
  const confExport = $derived(!previewConfig || durationInputInvalid ? null :
    buildDisplayConfExport(diffLines, selectedPair ? { paired: selectedPair.name } : {
      peripheral: selectedPeripheral?.label,
      central: selectedCentral?.label ?? (centralStyleSelection.explicit ||
        (centralStyle && baseKconfigState.active.has(centralStyle.kconfigSymbol)) ? centralStyle?.label : undefined)
    }))

  const unstagedChanges = $derived.by(() => {
    if (!stagedResult) return false
    if (durationInputInvalid || !previewConfig) return true
    if (previewConfig.options.rgbControlOverlay !== stagedResult.options.rgbControlOverlay ||
        previewConfig.options.rgbControlOverlayTimeoutMs !== stagedResult.options.rgbControlOverlayTimeoutMs) return true
    // Compare emitted settings over the same .conf. A blank duration can emit a preset default.
    const preview = readDisplayKconfigState(catalog, previewConfig.lines, baseKconfigState)
    return previewConfig.pairedPresetId !== stagedResult.pairedPresetId ||
      previewConfig.centralPresetId !== stagedResult.centralPresetId ||
      previewConfig.peripheralPresetId !== stagedResult.peripheralPresetId ||
      JSON.stringify(previewConfig.centralStyle ?? null) !== JSON.stringify(stagedResult.centralStyle ?? null) ||
      preview.invertedVal !== seededKconfigState.invertedVal ||
      (preview.rotateVal ?? effectiveDefaultRotate180) !==
        (seededKconfigState.rotateVal ?? effectiveDefaultRotate180) ||
      preview.durationVal !== seededKconfigState.durationVal
  })

  function seedDefaults() {
    stagedResult = staged
    composerOpen = true

    const activeId = staged ? staged.pairedPresetId : configuredPair
    pairId = themes.find(theme => theme.id === activeId)?.id
    replaced = Boolean(staged)
    const effectiveLines = staged ? [...currentKconfigLines, ...staged.lines] : currentKconfigLines
    const shared = staged && catalog ? parseDisplayPanelOptions(catalog, effectiveLines) : configuredOptions
    rgb = shared?.rgbControlOverlay ?? false
    timeout = shared?.rgbControlOverlayTimeoutMs ?? 2000
    touchedInverted = false
    rotate180 = canRotate180 && (seededKconfigState.rotateVal ?? effectiveDefaultRotate180)
    inverted = seededKconfigState.invertedVal ?? false
    stageError = ''
    if (staged?.pairedPresetId && customInitialized) return
    customInitialized = true
    const seeded = seedCentralStyleSelection(catalog, seededKconfigState.active, effectiveLines, staged?.centralStyle)
    centralStyleSelection = {
      ...seeded,
      addonIds: seeded.addonIds.filter(id => id !== 'rgb_control_overlay')
    }
    function initial(role: 'central' | 'peripheral', id: string | null) {
      const presets = available.filter(p => p.role === role)
      if (staged && !staged.pairedPresetId) {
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

    centralPresetId = defaultCentral === SHARP_MIP_BONGO_CAT_PRESET_ID && seeded.styleId !== 'default'
      ? null : defaultCentral
    peripheralPresetId = defaultPeripheral
    const presetWithDuration =
      available.find(p => p.id === defaultPeripheral && p.defaultDurationMs !== undefined) ??
      available.find(p => p.id === defaultCentral && p.defaultDurationMs !== undefined)
    durationMsText = String(
      seededKconfigState.durationVal ??
        presetWithDuration?.defaultDurationMs ??
        (staged ? '' : DEFAULT_DISPLAY_DURATION_MS)
    )
  }

  $effect.pre(() => {
    if (isOpen && !initializedForOpen && wired) {
      initializedForOpen = true
      pairId = themes[0]?.id
    } else if (isOpen && !initializedForOpen && match.eligible) {
      initializedForOpen = true
      seedDefaults()
    } else if (!isOpen) {
      initializedForOpen = false
    }
  })

  function clearCopyFeedback() {
    copyRequest++
    copyFeedback = null
  }

  function selectCombination(id?: string) {
    composerOpen = !id && Boolean(pairId || needsReplacement || !composerOpen)
    pairId = id
    if (!id && centralStyle && unsupported.length) {
      centralStyleSelection = { ...centralStyleSelection, explicit: true }
    }
    replaced = true
    stageError = ''
    clearCopyFeedback()
  }

  function openDialog() {
    previewOnBoard = false
    isOpen = true
  }

  function closeDialog() {
    isOpen = false
    stagedResult = null
    stageError = ''
    clearCopyFeedback()
    onClose?.()
  }

  function cancelDialog() {
    if (!wired && !sandbox && !previewOnly) onCancel?.()
    closeDialog()
  }

  function selectPreset(preset: DisplayPreset) {
    peripheralPresetId = preset.id
    if (presetSupportsDuration(preset)) durationMsText = String(preset.defaultDurationMs ?? DEFAULT_DISPLAY_DURATION_MS)
    stageError = ''
  }

  function chooseCentralStyle(styleId: string) {
    if (!catalog) return
    const next = selectCentralStyle(catalog, centralStyleSelection, styleId)
    if (next === centralStyleSelection) return
    centralStyleSelection = next
    if (styleId !== 'default') centralPresetId = null
  }

  function handleStage() {
    if (wired || !canStage || !previewConfig) return
    try {
      onStage?.(previewConfig)
      stagedResult = previewConfig
      stageError = ''
    } catch (cause) {
      stageError = cause instanceof Error ? cause.message : String(cause)
    }
  }

  function exportConf() {
    if (!wired && confExport) downloadText(confExport, downloadFileName(exportName, 'display.conf', 'sharp_mip'))
  }

  async function copyConf() {
    const snippet = confExport
    if (wired || !snippet) return
    const request = ++copyRequest
    copyFeedback = null
    let error = false
    try {
      await navigator.clipboard.writeText(snippet)
    } catch {
      error = true
    }
    if (request === copyRequest) copyFeedback = { snippet, error }
  }

</script>

{#snippet centralOption(option: CentralStyleOption)}
  {@const value = centralStyleSelection.optionValues[option.kconfigSymbol] ?? option.default}
  <label class="display-central-option" class:is-checkbox={option.type === 'bool'}>
    {#if option.type === 'bool'}
      <input
        type="checkbox"
        checked={value === true}
        onchange={event => {
          centralStyleSelection = setCentralOption(centralStyleSelection, option, event.currentTarget.checked)
        }}
      />
      {option.label}
    {:else}
      {option.label}
      {#if option.type === 'int'}
        <input
          type="number"
          value={value}
          min={option.min}
          max={option.max}
          step={1}
          oninput={event => {
            centralStyleSelection = setCentralOption(centralStyleSelection, option, event.currentTarget.valueAsNumber)
          }}
        />
      {:else}
        <input
          type="text"
          value={value}
          oninput={event => {
            centralStyleSelection = setCentralOption(centralStyleSelection, option, event.currentTarget.value)
          }}
        />
      {/if}
    {/if}
  </label>
{/snippet}

{#snippet playback()}
  <Button aria-label={playing ? 'Pause preview' : 'Play preview'} onclick={togglePlayback}>
    {playing ? 'Pause' : 'Play'}
  </Button>
{/snippet}

{#snippet sharedControls()}
  <details class="display-options" open={wide}>
    <summary>Shared display options{#if rgb} · RGB on{/if}</summary>
    <div class="display-controls" role="group" aria-label="Preview controls">
      <Button aria-label="Dark background" aria-pressed={inverted} disabled={!canInvert} onclick={() => { inverted = !inverted; touchedInverted = true }}>
        {#if inverted}<span aria-hidden="true">✓</span>{/if} Dark background
      </Button>
      <Button aria-label="Rotate 180°" aria-pressed={rotate180} disabled={!canRotate180} onclick={() => { rotate180 = !rotate180 }}>
        {#if rotate180}<span aria-hidden="true">✓</span>{/if} 180°
      </Button>
      {#if rgbOption}
        <label class="definition-check">
          <input type="checkbox" aria-describedby={rgbOption.description ? panelId + '-rgb' : undefined} bind:checked={rgb} /> RGB Control Overlay
        </label>
        {#if rgbOption.description}<span hidden id={panelId + '-rgb'}>{rgbOption.description}</span>{/if}
        {#if rgb}
          <label class="display-timeout">Timeout (ms)
            <input type="number" min="500" max="10000" step="1" required bind:value={timeout} aria-invalid={timeoutInvalid} />
          </label>
          {#if timeoutInvalid}<p role="alert">Use a whole number from 500 to 10000 ms.</p>{/if}
        {/if}
      {/if}
    </div>
    {#if rgb && !baseKconfigState.active.has('CONFIG_ZMK_RGB_UNDERGLOW')}
      <p>RGB Control Overlay requires <code>CONFIG_ZMK_RGB_UNDERGLOW=y</code>.</p>
    {/if}
    {#if rgb && pairedMode}
      <p>Paired RGB requires the updated <code>sharp_mip</code> shield in your <code>keebart-zmk-config</code> fork.</p>
    {/if}
  </details>
{/snippet}

{#snippet composer()}
  <div class="display-composer">
    {#if catalog && centralStyle}
      {@const currentCatalog = catalog}
      {@const addons = currentCatalog.centralAddons?.filter(addon =>
        addon.id !== 'rgb_control_overlay' && centralAddonAvailability(centralStyle, addon) === 'Available') ?? []}
      <section class="display-central-picker" aria-labelledby="central-status-title">
        <h3 id="central-status-title">Left · Central style</h3>
        <div class="display-choices" role="group" aria-label="Central status style">
          {#each styles as style (style.id)}
            <button type="button" class="display-central-style" aria-pressed={centralStyle.id === style.id}
              onclick={() => chooseCentralStyle(style.id)}>
              {#if centralStyle.id === style.id}<span aria-hidden="true">✓</span>{/if}
              <span class="display-preset-title">{style.label}</span>
            </button>
          {/each}
        </div>
        {#if centralStyle.usesWpm}
          <p>WPM tracking uses extra RAM and can increase battery use.</p>
        {/if}
        {#each centralStyle.options as option (option.id)}
          {@render centralOption(option)}
        {/each}
        {#if centralStyle.id === 'default' && cat}
          <label class="definition-check">
            <input type="checkbox" checked={centralPresetId === cat.id}
              onchange={event => {
                centralPresetId = event.currentTarget.checked ? SHARP_MIP_BONGO_CAT_PRESET_ID : null
                chooseCentralStyle('default')
              }} />
            Bongo Cat
          </label>
        {/if}
        {#if addons.length}
          <fieldset class="display-central-addons">
            <legend>Add-ons</legend>
            <p>Modifiers and HID locks work over USB or BLE. Raw HID host telemetry requires USB and a desktop companion app.</p>
            {#each addons as addon (addon.id)}
              {@const enabled = centralStyleSelection.addonIds.includes(addon.id)}
              {@const descriptionId = addon.description ? `display-addon-desc-${addon.id}` : undefined}
              {@const companionNoticeId = addon.companionApp ? `display-addon-companion-${addon.id}` : undefined}
              <label class="display-central-addon definition-check">
                <input
                  type="checkbox"
                  checked={enabled}
                  aria-describedby={[descriptionId, companionNoticeId].filter(Boolean).join(' ') || undefined}
                  onchange={() => {
                    centralStyleSelection = toggleCentralAddon(currentCatalog, centralStyleSelection, addon.id)
                  }}
                />
                {addon.id === 'hid_indicators' ? 'HID locks' : addon.label}
              </label>
              {#if descriptionId}
                <p id={descriptionId} class="display-preset-meta">{addon.description}</p>
              {/if}
              {#if addon.companionApp}
                {@const appHref = githubRepositoryHref(addon.companionApp.sourceFork)}
                {@const docsHref = companionDocsHref(addon.companionApp.docsPath)}
                <p id={companionNoticeId} class="display-preset-meta">
                  Host telemetry requires
                  {#if appHref}
                    <a class="display-addon-link" href={appHref} target="_blank" rel="noopener noreferrer">{addon.companionApp.name}</a>
                  {:else}
                    {addon.companionApp.name}
                  {/if}.
                  See
                  {#if docsHref}
                    <a class="display-addon-link" href={docsHref} target="_blank" rel="noopener noreferrer"><code>{addon.companionApp.docsPath}</code></a>
                  {:else}
                    <code>{addon.companionApp.docsPath}</code>
                  {/if}
                  in the firmware repository.
                </p>
              {/if}
              {#if enabled}
                {#each addon.subOptions as option (option.id)}
                  {@render centralOption(option)}
                {/each}
              {/if}
            {/each}
          </fieldset>
        {/if}
        {#if centralStyle.id === 'compact'}
          <p>Compact reuses Modifiers and HID locks in its reserved slot.</p>
        {/if}
      </section>
    {/if}
    {#if artwork.length}
      <section class="display-art" aria-label="Peripheral presets">
        <h3>Right · Peripheral artwork</h3>
        <div class="display-choices">
          {#each artwork as preset (preset.id)}
            <button type="button" class="display-preset-card" aria-pressed={peripheralPresetId === preset.id}
              onclick={() => selectPreset(preset)}>
              {#if peripheralPresetId === preset.id}<span aria-hidden="true">✓</span>{/if}
              <span class="display-preset-title">{preset.label}</span>
            </button>
          {/each}
        </div>
        {#if supportsDuration}
          <label class="display-duration-field">Total duration (ms)
            <input type="text" aria-label="Total duration (ms)" inputmode="numeric" bind:value={durationMsText} aria-invalid={durationInputInvalid} />
          </label>
          {#if durationInputInvalid}<p role="alert">Total duration must be an integer between 300 and 600000 ms.</p>{/if}
        {/if}
        {#if selectedPeripheral?.flashWarning}<p>High flash use · {selectedPeripheral.estimatedFlashBytes} bytes</p>{/if}
        <a class="display-addon-link" href="/licenses/sharp-mip-artwork-LICENSE.txt" target="_blank" rel="noopener noreferrer">MIT notice</a>
      </section>
    {/if}
  </div>
{/snippet}

<Button variant="outline" class="display-launcher" aria-haspopup="dialog"
  aria-expanded={isOpen && !previewOnBoard} onclick={openDialog}>
  {previewOnBoard ? 'Return to themes' : launcherLabel}{staged ? ' · Staged' : ''}
</Button>

{#if previewOnBoard}
  {@render playback()}
{:else if isOpen}
  <Modal ariaLabelledby="display-combinations-title" onBackdrop={closeDialog} size="wide">
    <section class="macro-panel definition-dialog display-combinations-panel">
      <header class="display-header">
        <h2 id="display-combinations-title">Display combinations</h2>
        {#if wired}
          <span class="display-chip">OLED 64×128 · Wired preview</span>
        {:else if declared}
          <span class="display-chip display-hardware">{declared.width_px}x{declared.height_px} · {declared.driver} · {declared.orientation}</span>
          {#if (match.eligible && hasRotationBaseline) || declared.rotation_deg !== undefined}
            <span class="display-chip">{match.eligible && hasRotationBaseline ? previewRotation : declared.rotation_deg}°</span>
          {/if}
          {#if source === 'github' && !previewOnly}
            <span>Configured · {unsupported.length ? 'Unavailable' : themes.find(t => t.id === configuredPair)?.name ?? 'Custom Split'}</span>
          {/if}
          {#if stagedResult}
            <strong>Staged · {themes.find(t => t.id === stagedResult?.pairedPresetId)?.name ?? 'Custom Split'}</strong>
          {/if}
        {:else}
          <span>No declared display</span>
        {/if}
      </header>

      <div class="display-workspace" class:split={match.eligible && !wired}>
        {#if match.eligible && !wired}
          <div class="display-preview-column">
            {#if simulator}
              <LiveSimulator combination={simulator} layers={editor.hostLegendLayerNames}
                {inverted} rotate180={visualPreviewRotation === 180} {playing}
                rgbOverlayEnabled={rgb} rgbOverlayTimeoutMs={timeout} {playback} />
            {:else}
              {@render playback()}
              <div class="display-stage-pair">
                {#if selectedPair}
                  <PairedScreen presetId={selectedPair.id} side="left" {inverted} rotate180={visualPreviewRotation === 180} />
                  <PairedScreen presetId={selectedPair.id} side="right" {inverted} rotate180={visualPreviewRotation === 180} />
                {:else}
                  {#each ['central', 'peripheral'] as role}
                    <SharpMipPreview role={role === 'central' ? 'central' : 'peripheral'}
                      preset={(role === 'central' ? selectedCentral : selectedPeripheral) ?? null}
                      orientation="portrait" {inverted} rotationDeg={visualPreviewRotation}
                      firmwareRotationDeg={previewRotation} {hasRotationBaseline} durationMs={previewDurationMs} {playing} />
                  {/each}
                {/if}
              </div>
            {/if}
            {@render sharedControls()}
          </div>
        {/if}
        <div class="display-gallery">
          {#if wired}
            <p>Wired OLED boards use QMK. This gallery is preview only.</p>
            {@render playback()}
            <PairedThemes oled {themes} selectedId={pairId ?? ''} inverted={false} rotate180={false} onSelect={selectCombination} />
          {:else if !match.eligible}
            <div class="display-unavailable" role="alert" aria-label="Display presets unavailable">
              <strong>Display presets are unavailable for this layout.</strong>
              <ul>
                {#each unavailableReason ? [unavailableReason] : match.reasons as reason}
                  <li>{reason}</li>
                {/each}
              </ul>
              <p>Hardware capabilities must be declared explicitly. Filenames are never used to guess display support.</p>
            </div>
          {:else}
            {#if needsReplacement}
              <p role="alert">Unsupported/unavailable display preset in current .conf ({unsupported.map(p => p.label).join(', ')}).
                Select Custom Split or a paired theme to replace it.</p>
            {/if}
            <button type="button" class="display-preset-card custom-card"
              aria-pressed={!pairedMode && !needsReplacement} aria-expanded={!pairedMode && !needsReplacement && composerOpen}
              aria-label="Custom Split" aria-describedby={panelId + '-summary'}
              aria-controls={!pairedMode && !needsReplacement && composerOpen ? panelId + '-composer' : undefined}
              onclick={() => selectCombination()}>
              {#if thumbnail}
                <span class="paired-screens">
                  <SharpMipScreen side="left" frameBytes={thumbnail.left} {inverted} rotate180={visualPreviewRotation === 180} />
                  <SharpMipScreen side="right" frameBytes={thumbnail.right} {inverted} rotate180={visualPreviewRotation === 180} />
                </span>
              {/if}
              <span>
                <span class="display-preset-title-row">
                  <strong class="display-preset-title">Custom Split</strong>
                  {#if !pairedMode && !needsReplacement}
                    <span>✓ Selected <span aria-hidden="true">{composerOpen ? '▾' : '▸'}</span></span>
                  {/if}
                </span>
                <span id={panelId + '-summary'}>{customSummary}</span>
              </span>
            </button>
            {#if !pairedMode && !needsReplacement && composerOpen}
              <div id={panelId + '-composer'}>{@render composer()}</div>
            {/if}
            {#if themes.length}
              <h3>Paired community themes</h3>
              <PairedThemes {themes} selectedId={pairId ?? ''} {inverted}
                rotate180={visualPreviewRotation === 180} onSelect={selectCombination} />
            {/if}
            {#each match.warnings as warning}<p>{warning}</p>{/each}
            {#if sandbox}
              <p>This preview sandbox shows displays only in the dialog because the layout has no verified x_displays coordinates.</p>
            {/if}
            {#if previewOnly && declared?.driver === 'sharp_mip' && source !== 'github'}
              <div class="definition-group firmware-starter">
                <a class="display-addon-link" href={KEEBART_ZMK_CONFIG_FORK_URL} target="_blank" rel="noopener noreferrer">
                  Fork {KEEBART_ZMK_CONFIG_REPO} ↗
                </a>
                <p>{KEEBART_FORK_GUIDANCE}</p>
              </div>
            {/if}
          {/if}
        </div>
      </div>

      <footer class="display-footer">
        {#if !wired && match.eligible}
          {#if selectedPair && !pairAvailable}
            <p role="status">{selectedPair.name} is preview only. {selectedPair.implemented ? 'License clearance is pending.' : 'Firmware support is pending.'}</p>
          {:else if plan && 'error' in plan}
            <p role="alert">{plan.error}</p>
          {:else if !needsReplacement}
            <details class="display-diff-box">
              <summary>Review .conf changes ({changes}) {#if previewConfig?.reflashRequired} · Reflash required{/if}</summary>
              <p>{sandbox || previewOnly ? 'Preview only. Staging requires a GitHub keymap with a matching .conf file.' : DISPLAY_REFLASH_NOTICE}</p>
              <pre class="display-diff-pre" aria-label="Kconfig diff">{#each diffLines as line}<span
                class="display-diff-line" class:is-add={line.kind === 'add'} class:is-remove={line.kind === 'remove'}
              >{line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}{line.text}</span>{/each}</pre>
            </details>
          {/if}
          {#if incompatible.length}
            <p role="alert">Remove {incompatible.join(' and ')} from the keymap before switching to a paired theme.</p>
          {/if}
          {#if stageBlocker || stageError}<p role="alert">{stageBlocker || stageError}</p>{/if}
          {#if unstagedChanges}
            <p role="status">Unstaged changes. Stage again to update the display config.</p>
          {:else if stagedResult}
            <p role="status" aria-label="Display config staged">Display config staged for the next commit.</p>
          {/if}
          {#if copyFeedback && copyFeedback.snippet === confExport}
            {#if copyFeedback.error}
              <p role="alert">Could not copy the .conf snippet. Use Export .conf to download it.</p>
            {:else}
              <p role="status">Copied .conf snippet.</p>
            {/if}
          {/if}
        {/if}
        <div class="display-footer-actions">
          {#if wired || (match.eligible && declared?.source === 'x_displays')}
            <Button onclick={() => { previewOnBoard = true }}>Preview on keyboard</Button>
          {/if}
          {#if confExport}
            <Button onclick={exportConf}>Export .conf</Button>
            <Button onclick={copyConf}>Copy .conf</Button>
          {/if}
          <Button onclick={cancelDialog}>Cancel</Button>
          {#if stagedResult && !unstagedChanges}<Button onclick={closeDialog}>Done</Button>{/if}
          {#if !wired}<Button variant="accent" disabled={!canStage} onclick={handleStage}>Stage display config</Button>{/if}
        </div>
      </footer>
    </section>
  </Modal>
{/if}
