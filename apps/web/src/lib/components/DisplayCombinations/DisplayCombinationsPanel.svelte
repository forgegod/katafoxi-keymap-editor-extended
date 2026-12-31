<script lang="ts">
  import { tick } from 'svelte'
  import {
    displayRuntimeEntries,
    readDisplayRuntimeCycle,
    findPairedIncompatibleDisplayBindings,
    isCentralAddonAvailable,
    isCentralAddonCompatible,
    type DisplayRuntimeOptions,
    type ParsedKeymap,
    getPairedDisplayPresets,
    getSharpMipPresetPreviewFrames,
    isDisplayPresetAvailable,
    isKconfigSymbolEnabled,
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
    effectiveDisplayCycle,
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
    type DisplayCycleSelection,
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
  import DisplayStage from './DisplayStage.svelte'
  import DisplayTune from './DisplayTune.svelte'
  import ScreenGallery from './ScreenGallery.svelte'
  import { BALLOON, MOUNTAIN, RANDOM_ART, URCHIN } from './display-thumbnails'
  import PairedThemes from './PairedThemes.svelte'
  import { customSelection, displayPlaying, liveBoardFrames, liveDisplayPreview, type DisplaySelection } from './paired-preview.svelte.js'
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
    catalog: bundledCatalog,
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

  let wide = $state(false)
  $effect(() => {
    const media = window.matchMedia?.('(min-width: 960px)')
    if (!media) return
    const resize = () => { wide = media.matches }
    resize()
    media.addEventListener?.('change', resize)
    return () => media.removeEventListener?.('change', resize)
  })

  let isOpen = $state(false)
  let previewOnBoard = $state(false)
  const wired = $derived(source === 'demo' ? editor.displayConfig?.preview : null)
  const { declared, sandbox } = $derived(resolveDisplayDialogDeclaration(isOpen && !wired ? source : null, wired ? null : declaredDisplay))
  const runtimeCapabilities = $derived(source === 'demo' || source === null
    ? bundledCatalog?.capability : declared)
  const subsets = $derived(runtimeCapabilities?.runtimeCycleSubsets === true)
  const customOrder = $derived(runtimeCapabilities?.runtimeCycleOrder === true)
  const catalog = $derived(bundledCatalog && {
    ...bundledCatalog,
    capability: { ...bundledCatalog.capability, runtimeCycleSubsets: subsets, runtimeCycleOrder: customOrder }
  })
  const themes = $derived(wired?.themes ?? (catalog ? getPairedDisplayPresets(catalog) : []))

  const match = $derived(resolveDisplayMatch(catalog, declared))
  const displaySize = $derived(declared?.orientation === 'portrait'
    ? [Math.min(declared.width_px, declared.height_px), Math.max(declared.width_px, declared.height_px)]
    : [declared?.width_px, declared?.height_px])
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
  let durationMsText = $state('')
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
  const allStyles = $derived(catalog ? displayRuntimeEntries(catalog, 'central').map(entry => entry.id) : [])
  const allArtwork = $derived(catalog ? displayRuntimeEntries(catalog, 'peripheral').map(entry => entry.id) : [])
  let left = $state<DisplayCycleSelection>({ ticks: [], order: [] })
  let right = $state<DisplayCycleSelection>({ ticks: [], order: [] })
  let leftCycle = $state(false)
  let rightCycle = $state(false)
  let leftPersist = $state<boolean>()
  let rightPersist = $state<boolean>()
  let rightAnim = $state<boolean>()
  let leftTouched = $state(false)
  let rightTouched = $state(false)
  let shownLeft = $state<string>()
  let shownRight = $state<string>()
  let bootSeed = $state(0)
  let cycleNotice = $state('')

  const leftStart = $derived(centralStyle?.id)
  const rightStarts = $derived(peripheralPresetId === RANDOM_ART ? [BALLOON, MOUNTAIN]
    : peripheralPresetId ? [peripheralPresetId] : [])
  const leftOrder = $derived(effectiveDisplayCycle(
    subsets ? left : { ticks: allStyles, order: customOrder ? left.order : allStyles },
    leftStart ? [leftStart] : []
  ))
  const catExcluded = $derived(leftCycle && !leftOrder.includes('default'))
  $effect(() => {
    if (catExcluded && centralPresetId === SHARP_MIP_BONGO_CAT_PRESET_ID) centralPresetId = null
  })
  const rightOrder = $derived(effectiveDisplayCycle(
    subsets ? right : { ticks: allArtwork.filter(id => id !== URCHIN || rightAnim),
      order: customOrder ? right.order : allArtwork },
    rightStarts, peripheralPresetId === RANDOM_ART
  ))
  const runtime = $derived.by(() => {
    const options: DisplayRuntimeOptions = {}
    if (leftTouched || leftCycle && allStyles.length >= 2) {
      options.centralRuntimeSwitch = leftCycle
      if (leftCycle) {
        options.centralRuntimePersist = leftPersist
        if (subsets || customOrder) options.centralRuntimeCycleIds = leftOrder
      }
    }
    if (rightTouched || rightCycle && allArtwork.length >= 2) {
      options.runtimeArtSwitch = rightCycle
      if (rightCycle) {
        options.runtimeArtPersist = rightPersist
        if (subsets || customOrder) options.runtimeArtCycleIds = rightOrder
        options.runtimeArtAnim = subsets ? rightOrder.includes(URCHIN) : rightAnim
      }
    }
    return options
  })

  function configFor(styleId: string) {
    return customSelection(catalog!, { ...centralStyleSelection, styleId },
      centralPresetId, previewArt!.id, previewDurationMs)
  }

  const custom = $derived(catalog && previewArt ? {
    ...configFor(shownLeft ?? leftStart ?? 'default'),
    peripheralPreset: shownRight ?? previewArt.id,
    bongoCat: (shownLeft ?? leftStart) === 'default' && centralPresetId === SHARP_MIP_BONGO_CAT_PRESET_ID,
    bootSeed
  } : null)
  const pairedMode = $derived(Boolean(pairId))
  const selection = $derived<DisplaySelection | null>(pairId
    ? { kind: 'paired', presetId: pairId } : custom)
  const selectedPair = $derived(themes.find(theme => theme.id === pairId))
  const pairAvailable = $derived(selectedPair && isPairedDisplayPresetAvailable(selectedPair))
  const bindings = $derived(keymap ? findPairedIncompatibleDisplayBindings(keymap) : [])
  const incompatible = $derived(pairedMode && !wired ? bindings : [])
  const hasCustomPreview = $derived(custom && hasCustomSimulatorStyle(custom.centralStyle) &&
    getSharpMipPresetPreviewFrames(previewArt).length > 0)
  const simulator = $derived(selectedPair && pairAvailable
    ? { kind: 'paired' as const, theme: selectedPair }
    : !pairedMode && hasCustomPreview ? custom : null)
  const leftName = $derived(pairId ? selectedPair?.name ?? '' : (shownLeft ?? leftStart) === 'default' && centralPresetId
    ? 'Bongo Cat' : styles.find(style => style.id === (shownLeft ?? leftStart))?.label ?? 'Status')
  const rightName = $derived(pairId ? 'Matched set' : (artwork.find(p => p.id === shownRight) ?? previewArt)?.label.split(' (')[0] ?? 'Preview only')
  const activeAddons = $derived(catalog?.centralAddons?.filter(addon =>
    addon.id !== 'rgb_control_overlay' && isCentralAddonAvailable(addon) && styles.some(style =>
      (style.id === leftStart || leftCycle && leftOrder.includes(style.id)) && isCentralAddonCompatible(style, addon))) ?? [])
  const styleOptions = $derived(styles.filter(style => style.id === leftStart || leftCycle && leftOrder.includes(style.id))
    .flatMap(style => style.options))

  type Shelf = 'left' | 'right' | 'sets' | 'tune'
  let activeShelf = $state<Shelf>('left')
  let workspace = $state<HTMLElement>()
  const shelves = $derived([
    ...(centralStyle ? [{ id: 'left' as const, label: 'Left screen', count: styles.length + Number(Boolean(cat)) }] : []),
    ...(artwork.length ? [{ id: 'right' as const, label: 'Right artwork', count: artwork.length }] : []),
    ...(themes.length ? [{ id: 'sets' as const, label: 'Matched sets', count: themes.length }] : []),
    ...(!wide ? [{ id: 'tune' as const, label: 'Tune' }] : [])
  ])

  async function navigate(shelf: Shelf) {
    if (!shelves.some(entry => entry.id === shelf)) return
    activeShelf = shelf
    await tick()
    const target = workspace?.querySelector<HTMLElement>(shelf === 'tune' ? '#tune-dock' : '#shelf-' + shelf)
    if (!target) return
    target.scrollIntoView?.({ block: wide ? 'start' : 'nearest' })
    if (shelf === 'tune') target.focus({ preventScroll: true })
  }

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
    if (previewOnBoard && !playing) liveBoardFrames.set(undefined)
    $displayPlaying = !playing
  }

  function previewKeyboard() {
    if (playing) liveBoardFrames.set(undefined)
    else if ($liveBoardFrames?.rgb) liveBoardFrames.set({ custom: $liveBoardFrames.custom })
    previewOnBoard = true
  }

  $effect(() => () => liveBoardFrames.set(undefined))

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
  const supportsDuration = $derived(!pairedMode && Boolean(
    selectedPeripheral && presetSupportsDuration(selectedPeripheral) || rightCycle && rightOrder.includes(URCHIN)))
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
      const noSelection = !selectedCentral && !selectedPeripheral && !centralStyleSelection.explicit && !leftTouched && !rightTouched
      if (noSelection && invertedChange === undefined && rotationChange === undefined &&
          rgb === Boolean(wasEnabled) && (!rgb || timeout === (configuredOptions?.rgbControlOverlayTimeoutMs ?? 2000))) return null

      // The patch builder needs a style or preset even for a shared-only edit.
      const style = {
        ...centralStyleSelection,
        explicit: centralStyleSelection.explicit || Boolean(centralStyle && (noSelection || leftTouched || leftCycle)),
        addonIds: centralStyleSelection.addonIds.filter(id => activeAddons.some(addon => addon.id === id))
      }
      return stageDisplayCombination(catalog, {
        ...shared,
        ...runtime,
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
    const runtimeKeys: (keyof DisplayRuntimeOptions)[] = [
      'centralRuntimeSwitch', 'centralRuntimePersist', 'centralRuntimeCycleIds',
      'runtimeArtSwitch', 'runtimeArtPersist', 'runtimeArtCycleIds', 'runtimeArtAnim'
    ]
    if (previewConfig.options.rgbControlOverlay !== stagedResult.options.rgbControlOverlay ||
        previewConfig.options.rgbControlOverlayTimeoutMs !== stagedResult.options.rgbControlOverlayTimeoutMs ||
        runtimeKeys.some(key => JSON.stringify(previewConfig.options[key]) !== JSON.stringify(stagedResult?.options[key]))) return true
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

    const activeId = staged ? staged.pairedPresetId : configuredPair
    pairId = themes.find(theme => theme.id === activeId)?.id
    activeShelf = pairId ? 'sets' : styles.length ? 'left' : 'right'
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

    const stagedRuntime = staged && !staged.pairedPresetId ? staged.options : undefined
    const leftSeed = readDisplayRuntimeCycle(catalog!, 'central', effectiveLines, seeded.styleId)
    const rightSeed = readDisplayRuntimeCycle(catalog!, 'peripheral', effectiveLines, defaultPeripheral ?? undefined)
    leftCycle = stagedRuntime?.centralRuntimeSwitch ?? leftSeed.enabled
    rightCycle = stagedRuntime?.runtimeArtSwitch ?? rightSeed.enabled
    leftPersist = stagedRuntime?.centralRuntimePersist ?? leftSeed.persist
    rightPersist = stagedRuntime?.runtimeArtPersist ?? rightSeed.persist
    rightAnim = stagedRuntime?.runtimeArtAnim ?? rightSeed.animation
    leftTouched = stagedRuntime?.centralRuntimeSwitch !== undefined
    rightTouched = stagedRuntime?.runtimeArtSwitch !== undefined
    const leftIds = stagedRuntime?.centralRuntimeCycleIds ?? leftSeed.ids
    const rightIds = stagedRuntime?.runtimeArtCycleIds ?? rightSeed.ids
    left = { ticks: leftIds, order: [...new Set([...leftIds, ...allStyles])] }
    right = { ticks: rightIds, order: [...new Set([...rightIds, ...allArtwork])] }
    centralPresetId = defaultCentral === SHARP_MIP_BONGO_CAT_PRESET_ID && seeded.styleId !== 'default' && !leftCycle
      ? null : defaultCentral
    peripheralPresetId = defaultPeripheral
    shownLeft = undefined
    shownRight = undefined
    bootSeed = 0
    const presetWithDuration =
      available.find(p => p.id === defaultPeripheral && p.defaultDurationMs !== undefined) ??
      available.find(p => p.id === defaultCentral && p.defaultDurationMs !== undefined) ??
      (rightCycle && rightIds.includes(URCHIN) ? artwork.find(p => p.id === URCHIN) : undefined)
    durationMsText = String(
      seededKconfigState.durationVal ??
        presetWithDuration?.defaultDurationMs ??
        (!staged && presetSupportsDuration(artwork.find(p => p.id === defaultPeripheral)) ? DEFAULT_DISPLAY_DURATION_MS : '')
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
    if (pairId !== id) {
      liveBoardFrames.set(undefined)
      shownLeft = undefined
      shownRight = undefined
    }
    pairId = id
    replaced = true
    stageError = ''
    clearCopyFeedback()
  }

  function maintainMinimum(cycle: DisplayCycleSelection, newStarts: string[], oldStarts: string[]) {
    const members = new Set([...cycle.ticks, ...newStarts])
    for (const previous of [...oldStarts, ...cycle.order]) {
      if (members.size >= 2) break
      if (!members.has(previous)) {
        cycle.ticks = [...cycle.ticks, previous]
        members.add(previous)
      }
    }
  }

  function toggleCycleMember(side: 'left' | 'right', id: string, checked: boolean) {
    const cycle = side === 'left' ? left : right
    const members = side === 'left' ? leftOrder : rightOrder
    if (!checked && members.includes(id) && members.length <= 2) {
      cycleNotice = `Keep at least 2 ${side === 'left' ? 'Left screens' : 'Right artworks'} in the key cycle.`
      return false
    }
    cycleNotice = ''
    cycle.ticks = checked ? [...new Set([...cycle.ticks, id])] : cycle.ticks.filter(entry => entry !== id)
    if (side === 'left') shownLeft = undefined
    else {
      shownRight = undefined
      if (id === URCHIN) rightAnim = checked
    }
    return true
  }

  function setCycleSwitch(side: 'left' | 'right', enabled: boolean) {
    if (side === 'left') {
      leftCycle = enabled
      leftTouched = true
      shownLeft = undefined
      if (enabled) {
        leftPersist ??= true
        maintainMinimum(left, leftStart ? [leftStart] : [], [])
      } else if (leftStart !== 'default') centralPresetId = null
    } else {
      rightCycle = enabled
      rightTouched = true
      shownRight = undefined
      if (enabled) {
        rightPersist ??= true
        if (rightAnim !== false && !right.ticks.includes(URCHIN)) right.ticks = [...right.ticks, URCHIN]
        rightAnim ??= true
        maintainMinimum(right, rightStarts, [])
        if (rightOrder.includes(URCHIN) && !durationMsText.trim()) {
          durationMsText = String(artwork.find(p => p.id === URCHIN)?.defaultDurationMs ?? DEFAULT_DISPLAY_DURATION_MS)
        }
      }
    }
  }

  function nextScreen(side: 'left' | 'right') {
    const order = side === 'left' ? leftOrder : rightOrder
    const current = side === 'left' ? shownLeft ?? leftStart
      : shownRight ?? (peripheralPresetId === RANDOM_ART ? bootSeed % 2 ? MOUNTAIN : BALLOON : peripheralPresetId)
    const next = order[(order.findIndex(id => id === current) + 1) % order.length]
    if (side === 'left') shownLeft = next
    else shownRight = next
  }

  function moveScreen(side: 'left' | 'right', id: string, delta: -1 | 1) {
    const cycle = side === 'left' ? left : right
    const previous = side === 'left' ? leftOrder : rightOrder
    const next = [...previous]
    const from = next.indexOf(id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= next.length) return
    ;[next[from], next[to]] = [next[to], next[from]]
    const active = new Set(previous)
    let index = 0
    cycle.order = cycle.order.map(entry => active.has(entry) ? next[index++] : entry)
    if (side === 'left') {
      if (next[0] !== leftStart) {
        keepDisplacedStart(cycle, previous[0])
        chooseCentralStyle(next[0], next[0] === 'default' && Boolean(centralPresetId))
      }
      shownLeft = undefined
    } else {
      const start = artwork.find(preset => preset.id === next[0])
      if (peripheralPresetId !== RANDOM_ART && start && start.id !== peripheralPresetId) {
        keepDisplacedStart(cycle, previous[0])
        selectPreset(start)
      }
      shownRight = undefined
    }
  }

  function keepDisplacedStart(cycle: DisplayCycleSelection, previous: string) {
    // A card can temporarily preview a new Start. Moving it in the strip makes it a cycle member.
    if (!cycle.ticks.includes(previous)) cycle.ticks = [...cycle.ticks, previous]
  }

  function openDialog() {
    previewOnBoard = false
    isOpen = true
  }

  function closeDialog() {
    liveBoardFrames.set(undefined)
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
    const previous = rightStarts
    selectCombination()
    peripheralPresetId = preset.id
    shownRight = undefined
    if (rightCycle) maintainMinimum(right, rightStarts, previous)
    if (presetSupportsDuration(preset) && !rightCycle) durationMsText = String(preset.defaultDurationMs ?? DEFAULT_DISPLAY_DURATION_MS)
  }

  function chooseCentralStyle(styleId: string, bongo = false) {
    if (!catalog) return
    const previous = leftStart
    selectCombination()
    const next = selectCentralStyle(catalog, centralStyleSelection, styleId)
    centralStyleSelection = leftCycle ? { ...next, addonIds: centralStyleSelection.addonIds } : next
    if (styleId === 'default') centralPresetId = bongo ? SHARP_MIP_BONGO_CAT_PRESET_ID : null
    else if (!leftCycle) centralPresetId = null
    shownLeft = undefined
    if (leftCycle) maintainMinimum(left, [styleId], previous ? [previous] : [])
  }

  function toggleAddon(id: string) {
    const { addonIds } = centralStyleSelection
    centralStyleSelection = {
      ...centralStyleSelection, explicit: true,
      addonIds: addonIds.includes(id) ? addonIds.filter(value => value !== id) : [...addonIds, id]
    }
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

{#snippet playback()}
  <Button aria-label={playing ? 'Pause preview' : 'Play preview'} onclick={togglePlayback}>
    {playing ? 'Pause' : 'Play'}
  </Button>
{/snippet}

<Button variant="outline" class="display-launcher" data-tour="displays-tool" aria-haspopup="dialog"
  aria-expanded={isOpen && !previewOnBoard} onclick={openDialog}>
  {previewOnBoard ? 'Return to displays' : launcherLabel}{staged ? ' · Staged' : ''}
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
          <span class="display-chip display-hardware">{displaySize.join('×')} · {declared.driver} · {declared.orientation}</span>
          {#if (match.eligible && hasRotationBaseline) || declared.rotation_deg !== undefined}
            <span class="display-chip">{match.eligible && hasRotationBaseline ? previewRotation : declared.rotation_deg}°</span>
          {/if}
          {#if source === 'github' && !previewOnly}
            <span>Configured · {unsupported.length ? 'Unavailable' : themes.find(t => t.id === configuredPair)?.name ?? 'Individual screens'}</span>
          {/if}
          {#if !stagedResult && match.eligible}
            <span class="display-chip showroom-selection">{pairId ? selectedPair?.name : leftName + ' + ' + rightName}</span>
          {/if}
          {#if stagedResult}
            <strong>Staged · {themes.find(t => t.id === stagedResult?.pairedPresetId)?.name ?? 'Individual screens'}</strong>
          {/if}
        {:else}
          <span>No declared display</span>
        {/if}
      </header>

      <div class="display-workspace" class:split={match.eligible && !wired} bind:this={workspace}>
        {#if wired}
          <div class="display-gallery">
            <p>Wired OLED boards use QMK. This gallery is preview only.</p>
            {@render playback()}
            <PairedThemes oled {themes} selectedId={pairId ?? ''} inverted={false} rotate180={false} onSelect={selectCombination} />
          </div>
        {:else if !match.eligible}
          <div class="display-unavailable" role="alert" aria-label="Display presets unavailable">
            <strong>Display presets are unavailable for this layout.</strong>
            <ul>{#each unavailableReason ? [unavailableReason] : match.reasons as reason}<li>{reason}</li>{/each}</ul>
            <p>Hardware capabilities must be declared explicitly. Filenames are never used to guess display support.</p>
          </div>
        {:else}
          <DisplayStage combination={simulator} layers={editor.hostLegendLayerNames} {inverted} {rotate180}
            visuallyRotated={visualPreviewRotation === 180} {playing} {canInvert} canRotate={canRotate180}
            {rgb} {timeout} {leftName} {rightName} pairedId={pairId} mobile={!wide}
            leftNext={leftCycle && leftOrder.length >= 2 && !pairedMode ? () => nextScreen('left') : undefined}
            rightNext={rightCycle && rightOrder.length >= 2 && !pairedMode ? () => nextScreen('right') : undefined}
            restart={!pairedMode && peripheralPresetId === RANDOM_ART ? () => { bootSeed++; shownRight = undefined } : undefined}
            onNavigate={navigate} onPlayback={togglePlayback} onRotate={() => { rotate180 = !rotate180 }}
            onInvert={() => { inverted = !inverted; touchedInverted = true }} />
          <DisplayTune active={activeShelf === 'tune'} name={leftName} {rgbOption} bind:rgb bind:timeout {timeoutInvalid}
            underglow={isKconfigSymbolEnabled(currentKconfigLines, 'CONFIG_ZMK_RGB_UNDERGLOW')}
            paired={pairedMode} addons={activeAddons} {styleOptions} styleSelection={centralStyleSelection}
            bind:duration={durationMsText} durationInvalid={durationInputInvalid} showDuration={supportsDuration}
            flashWarning={!pairedMode && selectedPeripheral?.flashWarning ? selectedPeripheral.estimatedFlashBytes : undefined}
            onAddon={toggleAddon} onOption={(option: CentralStyleOption, value) => {
              centralStyleSelection = setCentralOption(centralStyleSelection, option, value)
            }}
            {leftCycle} {rightCycle} {leftPersist} {rightPersist} rightAnim={rightAnim ?? false} {subsets}
            canLeft={Boolean(centralStyle) && allStyles.length >= 2} canRight={allArtwork.length >= 2} onSwitch={setCycleSwitch}
            onPersist={(side, value) => { if (side === 'left') leftPersist = value; else rightPersist = value }}
            onAnimation={value => { rightAnim = value }}
            {bindings} repositoryHref={githubRepositoryHref} companionHref={companionDocsHref}
            pairDescription={selectedPair?.description} />
          <div class="lookbook-col">
            <nav class="jump-nav" aria-label="Lookbook sections">
              {#each shelves as shelf (shelf.id)}
                <Button aria-current={activeShelf === shelf.id ? 'true' : undefined} onclick={() => navigate(shelf.id)}>
                  {shelf.label}{shelf.count === undefined ? '' : ` (${shelf.count})`}
                </Button>
              {/each}
              <span class="cycle-notice" aria-live="polite">{cycleNotice}</span>
            </nav>
            <div class="lookbook-content">
              {#if needsReplacement}
                <p role="alert">Unsupported/unavailable display preset in current .conf ({unsupported.map(p => p.label).join(', ')}).
                  Select a screen or Matched set to replace it.</p>
              {/if}
              <ScreenGallery active={activeShelf} styles={centralStyle ? styles : []} cat={Boolean(cat)} {artwork} {themes}
                leftId={leftStart} rightId={peripheralPresetId} {pairId} catVariant={Boolean(centralPresetId)}
                layers={editor.hostLegendLayerNames} {inverted} rotate180={visualPreviewRotation === 180}
                leftCycle={leftCycle && !pairedMode} rightCycle={rightCycle && !pairedMode} {leftPersist} {rightPersist}
                {subsets} {customOrder} {leftOrder} {rightOrder} {configFor} onLeft={chooseCentralStyle} onRight={selectPreset}
                onPair={selectCombination} onVariant={bongo => {
                  if (bongo && catExcluded) return
                  centralPresetId = bongo ? SHARP_MIP_BONGO_CAT_PRESET_ID : null
                  shownLeft = undefined
                }}
                onToggle={toggleCycleMember} onMove={moveScreen} bindingConflicts={bindings} />
              <div class="lookbook-notes">
                {#each match.warnings as warning}<p>{warning}</p>{/each}
                {#if sandbox}
                  <p>This preview sandbox shows displays only in the dialog because the layout has no verified x_displays coordinates.</p>
                {/if}
                {#if declared?.driver === 'sharp_mip' && source !== 'github'}
                  <div class="definition-group firmware-starter">
                    <a class="display-addon-link" href={KEEBART_ZMK_CONFIG_FORK_URL} target="_blank" rel="noopener noreferrer">
                      Fork {KEEBART_ZMK_CONFIG_REPO} ↗
                    </a>
                    <p>{KEEBART_FORK_GUIDANCE}</p>
                  </div>
                {/if}
              </div>
            </div>
          </div>
        {/if}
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
            <p role="alert">Remove {incompatible.join(' and ')} from the keymap before staging a matched set.</p>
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
            <Button class="display-board-preview" onclick={previewKeyboard}>Preview on keyboard</Button>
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
