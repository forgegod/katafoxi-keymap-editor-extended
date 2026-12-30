<script lang="ts">
  import {
    BONGO_CAT_STYLE_REQUIREMENT,
    DEFAULT_INVERTED_SYMBOL,
    DEFAULT_ROTATE_180_SYMBOL,
    findIncompatibleCentralStyleForBongoCat,
    getPairedDisplayPresets,
    isDisplayPresetAvailable,
    isPairedDisplayPresetAvailable,
    parseDisplayPanelOptions,
    parsePairedDisplayPresetKconfig,
    SHARP_MIP_BONGO_CAT_PRESET_ID
  } from '@keymap-editor/keymap-core'
  import {
    DEFAULT_CENTRAL_STYLE_SELECTION,
    DEFAULT_DISPLAY_DURATION_MS,
    DISPLAY_FILTER_TABS,
    DISPLAY_REFLASH_NOTICE,
    MAX_DISPLAY_DURATION_MS,
    MIN_DISPLAY_DURATION_MS,
    buildDisplayConfExport,
    buildDisplayKconfigDiffLines,
    centralAddonAvailability,
    centralStyleAvailability,
    configuredCentralStyleDiff,
    displayModeLabel,
    filterDisplayPresets,
    formatFlashBytes,
    getReducedMotionPreference,
    pairPresetsByRole,
    presetSupportsDuration,
    previewCentralStyleConfig,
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
    type DisplayFilterTab,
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
  import CentralStatusPreview from './CentralStatusPreview.svelte'
  import LiveSimulator from './LiveSimulator.svelte'
  import PairedThemes from './PairedThemes.svelte'
  import { livePair, pairedPlaying } from './paired-preview.svelte.js'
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
    stageBlocker,
    saving = false,
    staged = null,
    onCancel,
    onStage,
    onClose
  }: Props = $props()
  const panelId = $props.id()
  const rgbOverlayNoteId = `${panelId}-rgb-overlay`
  const bongoCatNoteId = `${panelId}-bongo-cat-style`

  let isOpen = $state(false)
  let activeFilter = $state<DisplayFilterTab>('all')
  let previewOnBoard = $state(false)
  let pairedRequested = $state(false)
  let pairedPresetId = $state('')
  const wired = $derived(source === 'demo' ? editor.displayConfig?.preview : null)
  const themes = $derived(wired?.themes ?? (catalog ? getPairedDisplayPresets(catalog) : []))
  const selectedPair = $derived(pairedRequested ? themes.find(theme => theme.id === pairedPresetId) : undefined)
  const pairedMode = $derived(Boolean(selectedPair))
  const pairAvailable = $derived(selectedPair && isPairedDisplayPresetAvailable(selectedPair))
  let centralStyleSelection = $state(DEFAULT_CENTRAL_STYLE_SELECTION)
  let centralPresetId = $state<string | null>(null)
  let peripheralPresetId = $state<string | null>(null)
  let inverted = $state(false)
  let rotate180 = $state(false)
  let durationMsText = $state(String(DEFAULT_DISPLAY_DURATION_MS))
  let mixPlaying = $state(false)
  const playing = $derived(pairedMode ? $pairedPlaying : mixPlaying)

  function togglePlayback() {
    if (pairedMode) $pairedPlaying = !$pairedPlaying
    else mixPlaying = !mixPlaying
  }

  let reducedMotion = $state(false)
  let stagedResult = $state<StagedDisplayConfig | null>(null)
  let stageError = $state('')
  let copyFeedback = $state<{ snippet: string; error: boolean } | null>(null)
  let copyRequest = 0
  let initializedForOpen = false
  let mixInitialized = false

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
    if (media.matches) mixPlaying = false
    const onChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches
      if (event.matches) mixPlaying = false
    }
    media.addEventListener?.('change', onChange)
    return () => {
      media.removeEventListener?.('change', onChange)
    }
  })

  const { declared, sandbox } = $derived(resolveDisplayDialogDeclaration(isOpen && !wired ? source : null, wired ? null : declaredDisplay))
  const match = $derived(resolveDisplayMatch(catalog, declared))
  const centralStyle = $derived(
    declared?.roles?.length && !declared.roles.includes('central')
      ? undefined
      : resolveCentralStyle(catalog, centralStyleSelection)
  )
  const filteredPresets = $derived(
    match.eligible ? filterDisplayPresets(match.compatiblePresets, activeFilter) : []
  )
  const pairedFiltered = $derived(pairPresetsByRole(filteredPresets))
  const bongoCatConflict = $derived(
    catalog && match.compatiblePresets.some(preset => preset.id === SHARP_MIP_BONGO_CAT_PRESET_ID)
      ? findIncompatibleCentralStyleForBongoCat(catalog, currentKconfigLines)
      : null
  )
  const blockedCentralSelection = $derived(bongoCatConflict !== null && centralPresetId === SHARP_MIP_BONGO_CAT_PRESET_ID)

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

  const canInvertPresets = $derived(pairedMode || selectedList.some(preset => preset.supportsInvert))
  const canInvertEffective = $derived(
    canInvertPresets || Boolean(centralStyleSelection.explicit && centralStyle?.supportsInvert)
  )
  const canInvert = $derived(canInvertPresets || Boolean(centralStyle?.supportsInvert &&
    (centralStyleSelection.explicit || selectedList.length === 0)))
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
    !pairedMode && selectedList.some(preset => presetSupportsDuration(preset))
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

  const baseKconfigState = $derived(readDisplayKconfigState(catalog, currentKconfigLines))
  const seededKconfigState = $derived(
    stagedResult ? readDisplayKconfigState(catalog, stagedResult.lines, baseKconfigState) : baseKconfigState
  )
  const effectiveDefaultRotate180 = $derived(
    canRotate180 && (baseKconfigState.rotateVal ?? (declared?.rotation_deg === 180))
  )

  let touchedInverted = $state(false)
  const invertedSymbol = $derived(catalog?.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL)
  const invertedChange = $derived(
    touchedInverted || seededKconfigState.invertedVal !== undefined ? inverted : undefined
  )
  const rotationChange = $derived(
    canRotate180 && (baseKconfigState.rotateVal !== undefined || rotate180 !== effectiveDefaultRotate180)
      ? rotate180
      : undefined
  )

  $effect(() => {
    if (!isOpen || (!match.eligible && !wired)) return
    livePair.set(selectedPair ? { pairedPresetId: selectedPair.id, inverted, rotate180 } : null)
  })
  $effect(() => {
    if (isOpen) return () => livePair.set(undefined)
  })

  const previewConfig = $derived.by((): StagedDisplayConfig | null => {
    if (!catalog || !match.eligible) return null
    try {
      if (pairedMode) {
        if (!pairAvailable) return null
        return stageDisplayCombination(catalog, {
          pairedPresetId, inverted, rotate180, previousLines: currentKconfigLines
        })
      }
      if (blockedCentralSelection || (selectedList.length === 0 && !centralStyleSelection.explicit)) return null
      return stageDisplayCombination(catalog, {
        centralPresetId: selectedCentral?.id ?? null,
        peripheralPresetId: selectedPeripheral?.id ?? null,
        centralStyle: centralStyleSelection.explicit ? centralStyleSelection : undefined,
        inverted: canInvertEffective ? invertedChange : undefined,
        rotate180: rotationChange,
        durationMs: supportsDuration ? parsedDurationMs : undefined,
        previousLines: currentKconfigLines
      })
    } catch {
      return null
    }
  })

  const centralPreview = $derived.by(() => {
    if (pairedMode || !catalog || !match.eligible || !centralStyle || !centralStyleSelection.explicit) return null
    try {
      return {
        config: previewCentralStyleConfig(catalog, centralStyleSelection, currentKconfigLines, {
          inverted: previewConfig?.options.inverted === undefined ? invertedChange : undefined,
          rotate180: previewConfig?.options.rotate180 === undefined ? rotationChange : undefined
        }),
        error: ''
      }
    } catch (cause) {
      return { config: null, error: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  const previewedCentralStyle = $derived(pairedMode || selectedCentral ? undefined : centralStyle)
  const configuredCentralDiff = $derived(
    catalog && match.eligible && previewedCentralStyle && !centralStyleSelection.explicit
      ? configuredCentralStyleDiff(catalog, previewedCentralStyle, currentKconfigLines, baseKconfigState.active)
      : []
  )
  const centralControlsDiff = $derived.by(() => {
    if (!catalog || !match.eligible || !previewedCentralStyle || previewConfig || centralStyleSelection.explicit) {
      return []
    }
    const lines: string[] = []
    if (previewedCentralStyle.supportsInvert && invertedChange !== undefined) {
      lines.push(`${invertedSymbol}=${invertedChange ? 'y' : 'n'}`)
    }
    if (previewedCentralStyle.supportsRotate180 && rotationChange !== undefined) {
      const symbol = catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL
      lines.push(`${symbol}=${rotationChange ? 'y' : 'n'}`)
    }
    return buildDisplayKconfigDiffLines(currentKconfigLines, lines, { removableSymbols: new Set() })
  })
  const diffLines = $derived([
    ...(previewConfig?.diffLines ?? []),
    ...(!previewConfig?.centralStyle ? (centralPreview?.config?.diffLines ?? []) : []),
    ...configuredCentralDiff,
    ...centralControlsDiff
  ])
  const hasAnyReflash = $derived(
    centralPreview?.config?.reflashRequired ||
      (previewConfig?.reflashRequired ?? (!pairedMode && selectedList.some(preset => preset.reflashRequired)))
  )
  const durationInputInvalid = $derived(
    supportsDuration && durationMsText.trim().length > 0 && parsedDurationMs === undefined
  )
  const canStage = $derived(
    !wired && !sandbox && !previewOnly && !stageBlocker && !saving && match.eligible && previewConfig !== null && !durationInputInvalid
  )
  const confExport = $derived(
    wired ? null : pairedMode ? buildDisplayConfExport(diffLines, { paired: selectedPair?.name }) :
    blockedCentralSelection || durationInputInvalid || centralPreview?.error ? null : buildDisplayConfExport(diffLines, {
      peripheral: selectedPeripheral?.label,
      central: selectedCentral?.label ??
        (centralPreview?.config || configuredCentralDiff.length || centralControlsDiff.length
          ? previewedCentralStyle?.label
          : undefined)
    })
  )

  const unstagedChanges = $derived.by(() => {
    if (!stagedResult) return false
    if (durationInputInvalid || !previewConfig) return true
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
    const configuredPair = staged ? staged.pairedPresetId
      : catalog && parsePairedDisplayPresetKconfig(catalog, currentKconfigLines)?.pairedPresetId
    pairedRequested = themes.some(theme => theme.id === configuredPair)
    pairedPresetId = validPairId(configuredPair)
    touchedInverted = false
    rotate180 = canRotate180 && (seededKconfigState.rotateVal ?? effectiveDefaultRotate180)
    inverted = seededKconfigState.invertedVal ?? false
    reducedMotion = getReducedMotionPreference()
    mixPlaying = !reducedMotion
    stageError = ''

    // The panel is keyed by source and report. Reopening a staged pair in
    // this session must leave the independent controls as the user left them.
    if (staged?.pairedPresetId && mixInitialized) return
    mixInitialized = true
    const effectiveLines = staged ? [...currentKconfigLines, ...staged.lines] : currentKconfigLines
    centralStyleSelection = seedCentralStyleSelection(
      catalog,
      seededKconfigState.active,
      effectiveLines,
      staged?.centralStyle ?? null
    )
    const compatible = match.compatiblePresets.filter(isDisplayPresetAvailable)
    function initial(role: 'central' | 'peripheral', id: string | null) {
      const presets = compatible.filter(p => p.role === role)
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

    centralPresetId = defaultCentral
    peripheralPresetId = defaultPeripheral
    const presetWithDuration =
      compatible.find(p => p.id === defaultPeripheral && p.defaultDurationMs !== undefined) ??
      compatible.find(p => p.id === defaultCentral && p.defaultDurationMs !== undefined)
    durationMsText = String(
      seededKconfigState.durationVal ??
        presetWithDuration?.defaultDurationMs ??
        (staged ? '' : DEFAULT_DISPLAY_DURATION_MS)
    )
  }

  $effect(() => {
    if (isOpen && !initializedForOpen && wired) {
      initializedForOpen = true
      pairedRequested = true
      pairedPresetId = validPairId(null)
    } else if (isOpen && !initializedForOpen && match.eligible) {
      initializedForOpen = true
      seedDefaults()
    } else if (!isOpen) {
      initializedForOpen = false
    }
  })

  function validPairId(id: string | null | undefined) {
    return themes.find(theme => theme.id === id)?.id ?? themes[0]?.id ?? ''
  }

  function clearCopyFeedback() {
    copyRequest++
    copyFeedback = null
  }

  function selectMode(paired: boolean) {
    if (paired) pairedPresetId = validPairId(pairedPresetId)
    pairedRequested = paired
    stageError = ''
    clearCopyFeedback()
  }

  function selectPair(id: string) {
    pairedPresetId = id
    stageError = ''
    clearCopyFeedback()
  }

  function openDialog() {
    previewOnBoard = false
    activeFilter = 'all'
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
    if (!isDisplayPresetAvailable(preset) || (preset.id === SHARP_MIP_BONGO_CAT_PRESET_ID && bongoCatConflict)) return
    if (preset.role === 'central') {
      centralStyleSelection = DEFAULT_CENTRAL_STYLE_SELECTION
      centralPresetId = preset.id
    } else {
      peripheralPresetId = preset.id
    }
    if (preset.defaultDurationMs !== undefined && presetSupportsDuration(preset)) {
      durationMsText = String(preset.defaultDurationMs)
    }
    stageError = ''
  }

  function chooseCentralStyle(styleId: string) {
    if (!catalog) return
    const next = selectCentralStyle(catalog, centralStyleSelection, styleId)
    if (next === centralStyleSelection) return
    centralStyleSelection = next
    centralPresetId = null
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

  function presetAttribution(preset: DisplayPreset): string {
    const parts = [
      `Code: ${preset.license.code}`,
      `Artwork: ${preset.license.artwork}${preset.license.cleared ? '' : ' (review pending)'}`
    ]
    if (preset.license.attribution) parts.push(`Attribution: ${preset.license.attribution}`)
    if (preset.license.noticePath) parts.push(`Notice: ${preset.license.noticePath}`)
    if (preset.externalWestModule) {
      parts.push(`External module: ${preset.externalWestModule.name} (shield ${preset.externalWestModule.shield}, ${preset.externalWestModule.vendoredBytes} B vendored)`)
    }
    if (preset.sourceFork) parts.push(`Source: ${preset.sourceFork}`)
    if (preset.pinnedRef) parts.push(`Ref: ${preset.pinnedRef}`)
    return parts.join(' · ')
  }
</script>

{#snippet previewOptions()}
  <div class="display-controls" role="group" aria-label="Preview controls">
    <Button
      variant="outline"
      aria-label={playing ? 'Pause preview' : 'Play preview'}
      onclick={togglePlayback}
    >
      {playing ? 'Pause' : 'Play'}
    </Button>
    <Button
      variant="outline"
      aria-pressed={canInvert ? inverted : false}
      disabled={!canInvert}
      onclick={() => { inverted = !inverted; touchedInverted = true }}
    >
      {#if pairedMode && inverted}<span aria-hidden="true">✓</span>{/if} Dark background
    </Button>
    <Button
      variant="outline"
      aria-label="Rotate 180°"
      aria-pressed={canRotate180 ? rotate180 : false}
      disabled={!canRotate180}
      onclick={() => { rotate180 = !rotate180 }}
    >
      {#if pairedMode && rotate180}<span aria-hidden="true">✓</span>{/if} 180°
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

  {#if catalog && !wired}
    {@const rgb = parseDisplayPanelOptions(catalog, previewConfig?.lines ?? stagedResult?.lines ?? currentKconfigLines)}
    {@const timeout = catalog.centralAddons?.find(addon => addon.id === 'rgb_control_overlay')?.subOptions.find(o => o.id === 'timeout_ms')}
    {@const common = {
      layers: editor.hostLegendLayerNames, inverted, rotate180: visualPreviewRotation === 180, playing, reducedMotion,
      rgbOverlayEnabled: centralStyleSelection.rgbControlOverlay ??
        (centralStyleSelection.addonIds.includes('rgb_control_overlay') || rgb.rgbControlOverlay),
      rgbOverlayTimeoutMs: Number((timeout && centralStyleSelection.optionValues[timeout.kconfigSymbol]) ?? rgb.rgbControlOverlayTimeoutMs ?? 2000)
    }}
    {#if selectedPair && pairAvailable}
      <LiveSimulator {...common} combination={{ kind: 'paired', theme: selectedPair }} />
    {:else if !selectedPair && centralStyle && hasCustomSimulatorStyle(centralStyle.id)
        && selectedPeripheral && isDisplayPresetAvailable(selectedPeripheral)}
      {@const options = [...centralStyle.options, ...(catalog.centralAddons ?? []).flatMap(addon => addon.subOptions)]}
      {@const combination = {
        kind: 'custom' as const, centralStyle: centralStyle.id, centralAddons: centralStyleSelection.addonIds,
        centralOptions: Object.fromEntries(options.map(o => [o.id, centralStyleSelection.optionValues[o.kconfigSymbol] ?? o.default])),
        bongoCat: selectedCentral?.id === SHARP_MIP_BONGO_CAT_PRESET_ID,
        peripheralPreset: selectedPeripheral.id, durationMs: previewDurationMs
      }}
      <LiveSimulator {...common} {combination} />
    {/if}
  {/if}

  {#if selectedPair && !previewConfig}
    <p class="display-warnings" role="status">
      {selectedPair.name} is preview only.
      {#if !selectedPair.implemented}
        Firmware support is pending. Copy, export and staging are unavailable.
      {:else if !pairAvailable}
        License clearance is pending.
      {:else}
        The current configuration cannot be safely replaced.
      {/if}
    </p>
  {:else}
    <div class="display-diff-box" aria-label="Staged Kconfig diff section">
      <div class="display-diff-header">
        <h3>{selectedPair ? selectedPair.name + ' · ' : ''}{sandbox || previewOnly || !previewConfig ? 'Kconfig preview' : 'Staged Kconfig diff'}</h3>
        {#if hasAnyReflash}
          <span class="display-chip is-warn">Reflash required</span>
        {/if}
      </div>
      <pre class="display-diff-pre" aria-label="Staged Kconfig diff">{#if diffLines.length}{#each diffLines as line}<span
              class="display-diff-line"
              class:is-add={line.kind === 'add'}
              class:is-remove={line.kind === 'remove'}
            >{line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}{line.text}</span>{/each}{:else}Select a style, add-on, or preset to preview Kconfig changes.{/if}</pre>
      {#if centralPreview?.error}
        <p role="alert">{centralPreview.error}</p>
      {:else if centralPreview?.config && (sandbox || previewOnly)}
        <p class="display-reflash-notice">Apply central style and add-on changes directly in the firmware <code>.conf</code> file.</p>
      {/if}
      {#if canInvert && !canInvertEffective}
        <p class="display-reflash-notice">Apply central screen polarity changes directly in the firmware <code>.conf</code> file using <code>{invertedChange === undefined ? invertedSymbol : `${invertedSymbol}=${invertedChange ? 'y' : 'n'}`}</code>.</p>
      {/if}
      <p class="display-reflash-notice">{sandbox || previewOnly
        ? 'Preview only. Staging requires a GitHub keymap with a matching .conf file.'
        : DISPLAY_REFLASH_NOTICE}</p>
    </div>
  {/if}
{/snippet}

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

<Button
  variant="outline"
  class="display-launcher"
  aria-haspopup="dialog"
  aria-expanded={isOpen && !previewOnBoard}
  onclick={openDialog}
>
  {previewOnBoard ? 'Return to themes' : launcherLabel}{staged ? ' · Staged' : ''}
</Button>

{#if previewOnBoard}
  <Button variant="outline" aria-label={playing ? 'Pause preview' : 'Play preview'} onclick={togglePlayback}>
    {playing ? 'Pause' : 'Play'}
  </Button>
{:else if isOpen}
  <Modal ariaLabelledby="display-combinations-title" onBackdrop={closeDialog} size="wide">
    <section class="macro-panel definition-dialog display-combinations-panel">
      <div class="display-header">
        <h2 id="display-combinations-title">Display combinations</h2>
        <div class="display-header-meta">
          {#if wired}
            <span class="display-chip">OLED 64×128 · Wired preview</span>
          {:else if declared}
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

      <div class="display-gallery" class:paired-gallery={pairedMode}>
        {#if sandbox && !pairedMode}
          <p class="display-warnings">This preview sandbox shows displays only in the dialog because the layout has no verified x_displays coordinates.</p>
        {/if}

        {#if previewOnly && declared?.driver === 'sharp_mip' && source !== 'github'}
          <div class="definition-group firmware-starter">
            <a class="display-addon-link" href={KEEBART_ZMK_CONFIG_FORK_URL} target="_blank" rel="noopener noreferrer">
              Fork {KEEBART_ZMK_CONFIG_REPO} ↗
            </a>
            <p>{KEEBART_FORK_GUIDANCE}</p>
          </div>
        {/if}

        {#if wired}
          <p id={panelId + '-wired'}>Wired OLED boards use QMK. Copy, export and GitHub staging require ZMK Sharp MiP Kconfig.</p>
          <div class="display-mode">
            <strong>Paired Community Themes</strong>
            <Button aria-label={playing ? 'Pause preview' : 'Play preview'} onclick={togglePlayback}>
              {playing ? 'Pause' : 'Play'}
            </Button>
          </div>
          <PairedThemes oled {themes} selectedId={pairedPresetId}
            inverted={false} rotate180={false} onSelect={selectPair} />
        {:else if !match.eligible}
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

          {#if themes.length}
            <div class="display-mode" role="group" aria-label="Display mode">
              <strong>Display mode</strong>
              <Button variant="outline" aria-pressed={!pairedMode} onclick={() => selectMode(false)}>
                {#if !pairedMode}<span aria-hidden="true">✓</span>{/if} Mix &amp; Match
              </Button>
              <Button variant="outline" aria-pressed={pairedMode} onclick={() => selectMode(true)}>
                {#if pairedMode}<span aria-hidden="true">✓</span>{/if} Paired Community Themes
              </Button>
            </div>
          {/if}

          {#if selectedPair}
            <p>One Keebart theme controls both halves. Switch back to Mix &amp; Match to restore
              your LVGL central style, add-ons and peripheral artwork.
              {#if sandbox}This layout has no display coordinates, so previews appear here only.{/if}</p>
            {@render previewOptions()}
            <PairedThemes {themes} selectedId={selectedPair.id}
              {inverted} rotate180={visualPreviewRotation === 180}
              onSelect={selectPair} />
          {:else}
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
              {#if catalog && centralStyle}
                {@const currentCatalog = catalog}
                <section class="display-central-picker" aria-labelledby="central-status-title">
                  <h3 id="central-status-title">Central status screen</h3>
                  <div class="display-central-styles" role="group" aria-label="Central status style">
                    {#each currentCatalog.centralStyles ?? [] as style (style.id)}
                      {@const status = centralStyleAvailability(style)}
                      {@const selected = centralStyle.id === style.id && !selectedCentral}
                      <button
                        type="button"
                        class="display-central-style"
                        aria-pressed={selected}
                        disabled={status !== 'Available'}
                        onclick={() => chooseCentralStyle(style.id)}
                      >
                        <span class="display-preset-title">{style.label}</span>
                        <span class="display-preset-badges">
                          <span class="display-chip" class:is-ok={status === 'Available'} class:is-warn={status !== 'Available'}>
                            {status}
                          </span>
                          {#if selected}
                            <span class="display-chip is-accent" aria-hidden="true">✓ Selected</span>
                          {/if}
                        </span>
                      </button>
                    {/each}
                  </div>
                  {#if centralStyle.usesWpm}
                    <p class="display-preset-meta">WPM tracking uses extra RAM and can increase battery use.</p>
                  {/if}
                  {#each centralStyle.options as option (option.id)}
                    {@render centralOption(option)}
                  {/each}
                  <fieldset class="display-central-addons">
                    <legend class="display-role-heading">Add-ons</legend>
                    <p class="display-preset-meta">
                      Modifiers, HID locks, and RGB Control Overlay work over standard USB/BLE HID — no PC software required. Only Raw HID host telemetry requires a USB connection and desktop companion app (BLE does not carry telemetry).
                    </p>
                    {#each currentCatalog.centralAddons ?? [] as addon (addon.id)}
                      {@const status = centralAddonAvailability(centralStyle, addon)}
                      {@const enabled = status === 'Available' && centralStyleSelection.addonIds.includes(addon.id)}
                      {@const descriptionId = addon.description ? `display-addon-desc-${addon.id}` : undefined}
                      {@const companionNoticeId = addon.companionApp ? `display-addon-companion-${addon.id}` : undefined}
                      {@const overlayNoteId = addon.id === 'rgb_control_overlay' ? rgbOverlayNoteId : undefined}
                      <label class="display-central-addon">
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={status !== 'Available'}
                          aria-describedby={[descriptionId, companionNoticeId, overlayNoteId].filter(Boolean).join(' ') || undefined}
                          onchange={() => {
                            centralStyleSelection = toggleCentralAddon(currentCatalog, centralStyleSelection, addon.id)
                            centralPresetId = null
                          }}
                        />
                        {addon.id === 'hid_indicators' ? 'HID locks' : addon.id === 'raw_hid_telemetry' ? 'Raw HID host telemetry' : addon.label}
                        <span class="display-chip" class:is-ok={status === 'Available'} class:is-warn={status !== 'Available'}>
                          {status}
                        </span>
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
                      {#if overlayNoteId}
                        <p id={overlayNoteId} class="display-preset-meta">
                          Requires <code>CONFIG_ZMK_RGB_UNDERGLOW</code>. Wakes only on direct <code>&amp;rgb_ug</code>
                          effect-cycle (<code>EFF</code>/<code>EFR</code>) and hue, saturation, or brightness step
                          (<code>HUI</code>/<code>HUD</code>/<code>SAI</code>/<code>SAD</code>/<code>BRI</code>/<code>BRD</code>) bindings. Ignores
                          <code>RGB_TOG</code>, <code>RGB_ON</code>, <code>RGB_OFF</code>, <code>RGB_SPI</code>,
                          <code>RGB_SPD</code>, <code>RGB_COLOR_HSB</code>, auto-off, combos, hold-taps, macros, and ZMK Studio.
                          Hides after the configured timeout.
                        </p>
                      {/if}
                      {#if enabled}
                        {#each addon.subOptions as option (option.id)}
                          {@render centralOption(option)}
                        {/each}
                      {/if}
                    {/each}
                  </fieldset>
                  {#if currentCatalog.centralStyles?.some(style => style.id === 'compact')}
                    <p class="display-preset-meta">Compact reuses Modifiers and HID locks in its reserved slot.</p>
                  {/if}
                </section>
              {/if}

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
                      {@const blocked = preset.id === SHARP_MIP_BONGO_CAT_PRESET_ID && bongoCatConflict !== null}
                      <button
                        type="button"
                        class="display-preset-card"
                        aria-pressed={centralPresetId === preset.id}
                        disabled={blocked || !isDisplayPresetAvailable(preset)}
                        aria-describedby={blocked ? bongoCatNoteId : undefined}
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
                  {#if bongoCatConflict}
                    <p class="display-preset-meta" id={bongoCatNoteId}>
                      {bongoCatConflict.label} is active. {BONGO_CAT_STYLE_REQUIREMENT}
                    </p>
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
                {#if previewedCentralStyle}
                  {#key previewedCentralStyle.id}
                    <CentralStatusPreview style={previewedCentralStyle} rotationDeg={visualPreviewRotation} {inverted} {playing} />
                  {/key}
                {:else}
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
                    {reducedMotion}
                  />
                {/if}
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

              {@render previewOptions()}
            </div>
          </div>
          {/if}
        {/if}
      </div>

      <div class="display-footer">
        {#if stageBlocker || stageError || unstagedChanges || stagedResult}
          <div class="display-stage-feedback">
            {#if stageBlocker || stageError}
              <p role="alert">{stageBlocker || stageError}</p>
            {/if}
            {#if unstagedChanges}
              <p role="status">{selectedPair && !previewConfig
                ? 'Your previous display configuration is still staged.'
                : 'Unstaged changes. Stage again to update the display config.'}</p>
            {:else if stagedResult}
              <div role="status" aria-label="Display config staged">
                <p>Display config staged ({stagedResult.lines.length} Kconfig entries). {stagedResult.notice}</p>
              </div>
            {/if}
          </div>
        {/if}
        <div class="display-header-meta">
          {#if stagedResult && !unstagedChanges}
            <span class="display-chip is-ok">Staged</span>
          {/if}
          {#if copyFeedback && copyFeedback.snippet === confExport}
            {#if copyFeedback.error}
              <p role="alert">Could not copy the .conf snippet. Use Export .conf to download it.</p>
            {:else}
              <p role="status">Copied .conf snippet.</p>
            {/if}
          {/if}
        </div>
        <div class="display-footer-actions">
          {#if selectedPair && (wired || declared?.source === 'x_displays')}
            <Button variant="outline" onclick={() => { previewOnBoard = true }}>Preview on keyboard</Button>
          {/if}
          {#if wired}
            <Button disabled aria-describedby={panelId + '-wired'}>Export .conf</Button>
            <Button disabled aria-describedby={panelId + '-wired'}>Copy .conf</Button>
          {:else if confExport}
            <Button variant="outline" onclick={exportConf}>Export .conf</Button>
            <Button variant="outline" onclick={copyConf}>Copy .conf</Button>
          {/if}
          <Button variant="outline" onclick={cancelDialog}>Cancel</Button>
          {#if stagedResult && !unstagedChanges}
            <Button variant="outline" onclick={closeDialog}>Done</Button>
          {/if}
          <Button variant="accent" disabled={!canStage} aria-describedby={wired ? panelId + '-wired' : undefined} onclick={handleStage}>
            Stage display config
          </Button>
        </div>
      </div>
    </section>
  </Modal>
{/if}
