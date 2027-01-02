<script module lang="ts">
  import type { HostLegendView, ParsedKeymap } from '@keymap-editor/keymap-core'
  import type { SensorMetadata } from '../../sensor-metadata'

  export const encoderDirections = [
    { short: 'CW', name: 'Clockwise' },
    { short: 'CCW', name: 'Counter-clockwise' }
  ] as const

  export interface EncoderContext extends Pick<SensorMetadata, 'label' | 'side'> {
    initialLayer: number
    initialDirection: number
    layers: BoardKey['layers']
    apply: (changes: ReadonlyMap<number, KeyBindingNode>) => void
  }

  export const boardKeyContext = Symbol('board-key')
  export interface BoardKey {
    index: number
    position: string
    initialLayer: number
    hostView?: HostLegendView
    layers: { name: string; hidden: boolean; binding: KeyBindingNode }[]
    apply: (
      changes: ReadonlyMap<number, KeyBindingNode>,
      extras: Pick<ParsedKeymap, 'holdTaps' | 'rgbLayerRecipe'>
    ) => void
  }
</script>

<script lang="ts">
  import DecodeLevelGrid from '../DecodeLevelGrid.svelte'
  import { createHostDraft } from './host-draft.svelte'
  import fuzzysort from 'fuzzysort'
  import { getContext, onMount, tick, untrack } from 'svelte'
  import { createKeyEditSession } from '../../key-edit-session.svelte'
  import { editor } from '../../editor.svelte.js'
  import { layerToneStyle } from '../../layer-tone'
  import {
    getBehaviorCatalog,
    behaviorFirmwareNote,
    behaviorPeekNote,
    holdTapTimingNote,
    hostKeycapLanguages,
    typewriterTerminalCode,
    symbolAlignPairFromView,
    stripKcPrefix,
    type HostLanguageId,
    composeLegendDecode,
    formatDecodeWord,
    withEditableLegendDecodeGaps,
    layerLegendSymbol,
    hostKeyByZmk,
    behaviorSlotParam,
    ensureHoldTapPreset,
    replaceHoldTapTiming,
    HOLD_TAP_PRESETS,
    holdTapPresetFor,
    clampHsb,
    defaultRgbLayerHsb,
    isRgbLayerRecipeCode,
    isStockHoldTap,
    parseHsbToken,
    RGB_LAYER_RECIPE,
    zmkBehaviorHelp,
    type ZmkBehaviorHelpContext,
    type HoldTapPreset,
    type HoldTapField,
    type HsbColor,
    type ZmkHoldTap,
    behaviorValueCatalog,
    catalogKeyChoices,
    buildChoiceLabeler,
    buildTaxonomyChips,
    groupChoicesByContext,
    initialTaxonomyContexts,
    nextTaxonomyContexts,
    isBehaviorHiddenFromPicker,
    sortBehaviorsByRole,
    parseKeyBinding,
    type KeyBindingNode,
    type UnicodeHostLayoutCompatibility,
    type CatalogChoice
  } from '@keymap-editor/keymap-core'
  import {
    editorBindingPreview,
    firstMissingSlot,
    isKeycodeParam,
    isSlotFilled,
    terminalKeySlot,
    visibleValueSlots,
    type EditorSlot
  } from '../../key-editor'
  import {
    canConfirmBinding,
    collectActiveHolds,
    needsTerminalKey,
    shouldShowPickKeyHint
  } from '../../key-editor-view'
  import { getSearchContext } from '../../context'
  import BehaviourRow from './BehaviourRow.svelte'
  import HoldRow from './HoldRow.svelte'
  import HoldTapFields from './HoldTapFields.svelte'
  import HsbPicker from './HsbPicker.svelte'
  import TaxonomyChips from './TaxonomyChips.svelte'
  import ValueGrid from './ValueGrid.svelte'
  import UnicodePicker from './UnicodePicker.svelte'
  import SelectChip from '../Common/SelectChip.svelte'
  import './KeyEditor.css'

  export type KeyEditorConfirmStaged = {
    holdTaps?: ZmkHoldTap[] | null
    rgbLayerRecipe?: boolean
  }

  interface Choice extends CatalogChoice {
    faIcon?: string
    /** `&rgblayer` chip: target layer index (session applies in one shot). */
    layer?: number
    hsb?: HsbColor
    unicodeBinding?: KeyBindingNode
  }

  interface Props {
    initialOSLevel?: number
    applying?: boolean
    boardKey?: BoardKey
    bindingLabel: string
    unicodeCompatibility?: UnicodeHostLayoutCompatibility
    behaviours: Choice[]
    editorSlots: EditorSlot[]
    activeCodeIndex: number
    choices: Choice[]
    usedKeycodes?: ReadonlyMap<string, readonly number[]>
    usedRevision?: string
    usedLayerLabels?: readonly string[]
    /** Hide host character editing for firmware bindings. */
    firmwareOnly?: boolean
    /** Dictionary OS editing still excludes shared timing, presets and recipes. */
    comboScoped?: boolean
    /** Sensor turns: no hold-tap presets, multiple keycode params stay editable. */
    variant?: 'key' | 'encoder'
    encoderContext?: EncoderContext
    onSelectBehaviour: (choice: Choice) => void
    onSelectValue: (choice: Choice) => void
    onSelectHsb?: (color: HsbColor, codeIndex: number) => void
    onToggleHold?: (wrapCode: string) => void
    onActivateSlot: (codeIndex: number) => void
    onConfirm: (staged?: KeyEditorConfirmStaged | null) => void
    onCancel: () => void
    holdTaps?: ZmkHoldTap[]
    helpContext?: ZmkBehaviorHelpContext
  }

  let {
    initialOSLevel,
    applying = $bindable(false),
    boardKey,
    bindingLabel: originalLabel,
    unicodeCompatibility,
    behaviours,
    editorSlots: originalEditorSlots,
    activeCodeIndex: originalActiveCodeIndex,
    choices,
    usedKeycodes,
    usedRevision = '',
    usedLayerLabels = [],
    firmwareOnly = false,
    comboScoped = false,
    variant = 'key',
    encoderContext,
    onSelectBehaviour: originalOnSelectBehaviour,
    onSelectValue: originalOnSelectValue,
    onSelectHsb: originalOnSelectHsb,
    onToggleHold: originalOnToggleHold,
    onActivateSlot: originalOnActivateSlot,
    onConfirm,
    onCancel,
    holdTaps,
    helpContext
  }: Props = $props()

  const searchBox = getSearchContext()
  const search = $derived(searchBox.current)

  const takeBoardKey = getContext<(() => BoardKey | undefined) | undefined>(boardKeyContext)
  const key = untrack(() => variant === 'encoder' ? undefined : boardKey ?? takeBoardKey?.())
  const encoder = untrack(() => variant === 'encoder' ? encoderContext : undefined)
  const layered = encoder ?? key
  const id = $props.id()
  let activeLayer = $state(layered?.initialLayer ?? 0)
  let direction = encoder?.initialDirection ?? 0
  let announcement = $state('')
  let tablist = $state<HTMLDivElement>()
  let main: HTMLDivElement

  // Keep the original trees, including opaque parameters. Only confirmed
  // drafts go through the session's normal conversion to a key binding.
  const changes = new Map<number, KeyBindingNode>()
  // Presets need their parameter schemas before their definitions exist in
  // the keymap. Preserve any user-defined schema with the same name.
  const draftSources = $derived({
    ...search?.sources,
    behaviours: {
      ...Object.fromEntries(HOLD_TAP_PRESETS.map(item => [item.code, item])),
      ...search?.sources.behaviours
    }
  })
  // Sensor arguments are directional keycodes only for two-cell behaviors.
  // Keep other imported parameters opaque, including on hidden layers.
  function encoderBehaviours(binding: KeyBindingNode): Choice[] {
    const catalog = getBehaviorCatalog().byCode
    const choices: Choice[] = [
      catalog['&inc_dec_kp'],
      { ...catalog['&trans'], name: 'Pass through to lower layers' }
    ]
    if (binding.value !== '&none' && !choices.some(item => item.code === binding.value)) {
      choices.push({
        code: binding.value, name: 'Original encoder behavior',
        params: binding.params.length === 2 ? ['code', 'code'] : []
      })
    }
    return choices
  }

  function alignDirection(session: ReturnType<typeof createKeyEditSession>) {
    // Wrapped keycodes occupy multiple tree slots, but only one visible direction.
    const slot = visibleValueSlots(session.slots)[direction]
    if (slot) session.openEditor(slot.codeIndex, 0)
  }

  const rows = layered?.layers.map(({ binding, name, hidden }, index) => {
    const sensorChoices = encoder ? encoderBehaviours(binding) : undefined
    const sensorSources = sensorChoices && Object.fromEntries(sensorChoices.map(item => [item.code, item]))
    const session = createKeyEditSession({
      sources: () => sensorSources ? { ...search?.sources, behaviours: sensorSources } : draftSources,
      search: () => search,
      bindings: () => [binding],
      layerIndex: () => 0,
      keyIndex: () => key?.index ?? -1,
      onUpdate: (_, __, next) => changes.set(index, next)
    })
    session.openRow(0)
    if (encoder && index === encoder.initialLayer) alignDirection(session)
    return { session, name, hidden, sensorChoices, baseline: session.bindingLabel }
  }) ?? []
  const session = $derived(rows[activeLayer]?.session)
  const bindingLabel = $derived(session?.bindingLabel ?? originalLabel)
  const editorSlots = $derived(session?.slots ?? originalEditorSlots)
  const activeCodeIndex = $derived(session?.activeSlot?.codeIndex ?? originalActiveCodeIndex)
  const onSelectValue = $derived(session?.selectValue ?? originalOnSelectValue)
  const onSelectHsb = $derived(session?.selectHsb ?? originalOnSelectHsb)
  const onToggleHold = $derived(session?.toggleHold ?? originalOnToggleHold)
  const onActivateSlot = $derived(session?.openEditor ?? originalOnActivateSlot)

  function sourceDefinesPreset(code: string) {
    return editor.draftKeymap?.readOnlyHoldTapCodes?.includes(code) ||
      editor.draftKeymap?.behaviorDefinitions?.some(item => item.code === code)
  }

  const timingBase = $derived.by(() => {
    if (!key) return holdTaps
    let list = [...(holdTaps ?? [])]
    for (const row of rows) {
      const code = String(row.session.slots[0]?.value)
      if (row.session.bindingLabel !== row.baseline && holdTapPresetFor(code) && !sourceDefinesPreset(code)) {
        list = ensureHoldTapPreset(list, code)
      }
    }
    return list
  })

  // HoldTapFields returns a shared definition. Replay only the fields each
  // layer changed, so reverting one layer cannot resurrect its values on another.
  type TimingEdit = {
    layer: number
    code: string
    field: HoldTapField
    value: ZmkHoldTap[HoldTapField]
  }
  let timingEdits = $state<TimingEdit[]>([])
  const sharedTiming = $derived.by(() => {
    let list = timingBase
    for (const { code, field, value } of timingEdits) {
      list = replaceHoldTapTiming(list, code, { [field]: value })
    }
    return list
  })

  // Removing an earlier edit can make a later one redundant.
  function setTimingEdits(edits: TimingEdit[]) {
    const kept: TimingEdit[] = []
    for (const edit of edits) {
      const { code, field } = edit
      const previous = kept.findLast(item => item.code === code && item.field === field)
      const value = previous ? previous.value : timingBase?.find(node => node.code === code)?.[field]
      if (edit.value !== value) kept.push(edit)
    }
    timingEdits = kept
  }

  function editTiming(list: ZmkHoldTap[]) {
    const code = behaviourCode
    const before = sharedTiming?.find(node => node.code === code)
    const after = list.find(node => node.code === code)
    let edits = timingEdits
    for (const field of timingFields) {
      const value = after?.[field]
      if (value === before?.[field]) continue
      edits = edits.filter(edit =>
        edit.layer !== activeLayer || edit.code !== code || edit.field !== field
      )
      edits.push({ layer: activeLayer, code, field, value })
    }
    setTimingEdits(edits)
  }


  let pickedBehaviour = $state<string | number | null>(null)
  let query = $state('')
  let pinnedContexts = $state<string[] | null>(null)
  let pinnedForKey = $state('')

  const used = $derived(usedKeycodes ?? new Map<string, readonly number[]>())
  const activeSlot = $derived(
    editorSlots.find(slot => slot.codeIndex === activeCodeIndex) ?? editorSlots[0]
  )
  const paramSlots = $derived.by(() => {
    const visible = visibleValueSlots(editorSlots)
    if (String(behaviourValue ?? '') !== '&as') return visible
    const keys = visible.filter(slot => isKeycodeParam(slot.param))
    const filled = keys.filter(slot => isSlotFilled(slot))
    const one = filled.at(-1) ?? keys[0]
    return one ? [one] : visible.slice(0, 1)
  })
  const keySlots = $derived(paramSlots.filter(slot => isKeycodeParam(slot.param)))
  /** Active keycode param, or the sole key when focus is on a modifier/layer chip. */
  const activeKeySlot = $derived(
    keySlots.find(slot => slot.codeIndex === activeCodeIndex) ?? keySlots[0]
  )
  const catalogSlot = $derived(activeKeySlot ?? activeSlot)
  const behaviourValue = $derived(pickedBehaviour ?? editorSlots[0]?.value)
  // The session label encodes the whole draft, including opaque/excess arguments
  // that are intentionally absent from editable slots. Only use the slot preview
  // while a locally picked behavior is waiting for the parent session to update.
  const previewLabel = $derived(
    pickedBehaviour != null && String(pickedBehaviour) !== String(editorSlots[0]?.value)
      ? editorBindingPreview(editorSlots, pickedBehaviour)
      : bindingLabel || editorBindingPreview(editorSlots)
  )
  const encoderEdit = $derived(variant === 'encoder')
  const supportsOSCharacters = $derived(!firmwareOnly && (!encoderEdit || keySlots.length === 2))
  // Hold-taps and RGB recipes replace the behavior. A turn accepts one keycode,
  // including its modifier wraps, inside the existing sensor behavior.
  const showPresets = $derived(!encoderEdit && !firmwareOnly && !comboScoped)
  /** Recipe node kept local until Apply, like hold-tap presets. */
  let stagedRgbLayerRecipe = $state(false)
  const rgbLayerEdit = $derived(!encoderEdit && isRgbLayerRecipeCode(behaviourValue))
  const unicodeEdit = $derived(!encoderEdit && behaviourValue === '&uc')
  let unicodeVersions = $state<Record<number, number>>({})
  let unicodeValid = $state<Record<number, boolean>>({})
  const unicodeReady = $derived(unicodeValid[activeLayer] ?? false)
  const layerSlot = $derived(paramSlots.find(slot => slot.param === 'layer'))
  const hsbSlot = $derived(paramSlots.find(slot => slot.param === 'hsb'))
  const hsbValue = $derived(
    parseHsbToken(hsbSlot?.value) ??
      parseHsbToken(
        previewLabel.match(
          /RGB_COLOR_HSB(?:_VAL)?\(\d+\s*,\s*\d+\s*,\s*\d+\)/
        )?.[0]
      ) ?? defaultRgbLayerHsb(Number(layerSlot?.value) || 1)
  )
  /** Per-layer swatch memory while the dialog is open. */
  let layerColors = $state<Record<number, HsbColor>>({})
  /** Recipe params live in Presets chips — not the value grid. */
  const inlineSlots = $derived(
    paramSlots.filter(
      slot =>
        !isKeycodeParam(slot.param) &&
        slot.param !== 'hsb' &&
        !(rgbLayerEdit && slot.param === 'layer')
    )
  )
  const valueCatalog = $derived(behaviorValueCatalog(behaviourValue))
  const catalogParam = $derived(encoder ? activeKeySlot?.param : behaviorSlotParam(behaviourValue, catalogSlot?.param))
  const resolvedChoices = $derived.by(() => {
    if (catalogParam === 'command') {
      if (valueCatalog.choices.length) return valueCatalog.choices as Choice[]
      const listed = behaviours.find(
        choice => String(choice.code) === String(behaviourValue ?? '')
      ) as (Choice & { commands?: Choice[] }) | undefined
      return listed?.commands ?? []
    }
    if (search && catalogParam != null && catalogParam !== 'behaviour') {
      return (search.getSearchTargets(catalogParam, String(behaviourValue ?? '')) ??
        []) as Choice[]
    }
    return isKeycodeParam(catalogParam) ? choices : []
  })
  const dimUsed = $derived(
    isKeycodeParam(catalogParam) || catalogParam === 'command'
  )
  const showHolds = $derived(
    !!activeKeySlot &&
      (!encoderEdit || behaviourValue === '&inc_dec_kp') &&
      !!onToggleHold &&
      String(behaviourValue ?? '') !== '&as'
  )
  const showValuePicker = $derived(
    !rgbLayerEdit && catalogParam != null && catalogParam !== 'behaviour'
  )
  const keycodePicker = $derived(isKeycodeParam(catalogParam))
  const displayChoices = $derived(catalogKeyChoices(resolvedChoices))
  const labelChoice = $derived(buildChoiceLabeler(displayChoices))
  const searching = $derived(query.trim().length > 0)
  const orderedBehaviours = $derived(sortBehaviorsByRole(behaviours))
  const activeBehaviour = $derived(
    orderedBehaviours.find(choice => String(choice.code) === String(behaviourValue ?? ''))
  )
  const behaviourCode = $derived(String(behaviourValue ?? ''))
  const preset = $derived(holdTapPresetFor(behaviourCode))
  const showDisplayBehaviors = $derived(editor.source !== 'usb' &&
    editor.displayConfig?.supported === true && editor.displayConfig.driver === 'sharp_mip')
  const displayBehaviors = new Set(['&sharp_mip_central_style_next', '&sharp_mip_art_next'])
  const behaviourChoices = $derived(
    orderedBehaviours.filter(
      choice =>
        (!isBehaviorHiddenFromPicker(choice.code) || showDisplayBehaviors && displayBehaviors.has(String(choice.code))) &&
        !(encoderEdit && choice.code === '&none') &&
        !holdTapPresetFor(String(choice.code)) &&
        !isRgbLayerRecipeCode(choice.code)
    ).map(choice => displayBehaviors.has(String(choice.code))
      ? { ...choice, description: behaviorFirmwareNote(choice.code) ?? choice.description } : choice)
  )
  const customHoldTap = $derived(
    (holdTaps ?? []).some(node => node.code === behaviourCode && !node.override) ||
      activeBehaviour?.holdTap === true
  )
  const timingReadOnlyReason = $derived.by(() => {
    const definition = editor.draftKeymap?.behaviorDefinitions?.find(item =>
      item.code === behaviourCode && item.compatible === 'zmk,behavior-hold-tap' && !item.editable)
    if (definition) return definition.diagnostics.join(' ') || 'Review this definition in the source file.'
    if (editor.draftKeymap?.readOnlyHoldTapCodes?.includes(behaviourCode)) {
      return 'The hold-tap definition may be symbolic, conditional, external, or missing. Check the source file or template to edit its timing.'
    }
    return undefined
  })
  const timingFields = $derived(
    preset
      ? preset.fields
      : isStockHoldTap(behaviourCode) || customHoldTap
        ? (['tappingTermMs', 'flavor'] as const)
        : ([] as const)
  )
  /** Single-binding sessions stage timing and presets until Apply. */
  let stagedHoldTaps = $state<ZmkHoldTap[] | null>(null)
  const timingList = $derived(stagedHoldTaps ?? sharedTiming)
  const autoshift = $derived(behaviourCode === '&as')

  /** A preset the keymap does not have yet stays local until Apply. */
  function stagePreset(code: string) {
    const already = sourceDefinesPreset(code) || holdTaps?.some(node => node.code === code)
    stagedHoldTaps = already ? null : ensureHoldTapPreset(holdTaps, code)
  }

  function presetTitle(item: HoldTapPreset): string {
    const docs = zmkBehaviorHelp(item.code)?.hint
    return [item.description, docs].filter(Boolean).join('\n')
  }

  function choosePresetClick(event: MouseEvent, next: HoldTapPreset) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      const url = zmkBehaviorHelp(next.code)?.url
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    choosePreset(next)
  }

  function choosePreset(next: HoldTapPreset) {
    if (behaviourCode === next.code) return
    if (!key) stagePreset(next.code)
    stagedRgbLayerRecipe = false
    // Behaviour chips store a local override. Presets must replace it, or the
    // row stays on &mt after the session draft has already moved.
    pickedBehaviour = next.code
    onSelectBehaviour({
      code: next.code,
      name: next.name,
      params: [...next.params],
      holdTap: true,
      ...next.defaults
    })
  }

  function swatchColor(layer: number): HsbColor {
    if (rgbLayerEdit && Number(layerSlot?.value) === layer) return hsbValue
    return layerColors[layer] ?? defaultRgbLayerHsb(layer)
  }

  function rememberLayerColor(layer: number, color: HsbColor) {
    const next = clampHsb(color)
    const prev = layerColors[layer]
    if (prev && prev.h === next.h && prev.s === next.s && prev.b === next.b) return
    layerColors = { ...layerColors, [layer]: next }
  }

  const rgbLayerHelp = zmkBehaviorHelp(RGB_LAYER_RECIPE.code, { recipe: 'rgb-layer' })

  function chooseRgbLayerClick(event: MouseEvent, layer: number) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      if (rgbLayerHelp) window.open(rgbLayerHelp.url, '_blank', 'noopener,noreferrer')
      return
    }
    chooseRgbLayer(layer)
  }

  function chooseRgbLayer(layer: number, color: HsbColor = swatchColor(layer)) {
    stagedHoldTaps = null
    stagedRgbLayerRecipe = true
    rememberLayerColor(layer, color)
    if (
      rgbLayerEdit &&
      Number(layerSlot?.value) === layer &&
      hsbValue.h === color.h &&
      hsbValue.s === color.s &&
      hsbValue.b === color.b
    ) {
      return
    }
    pickedBehaviour = RGB_LAYER_RECIPE.code
    onSelectBehaviour({
      code: RGB_LAYER_RECIPE.code,
      name: RGB_LAYER_RECIPE.name,
      params: [...RGB_LAYER_RECIPE.params],
      description: RGB_LAYER_RECIPE.description,
      layer,
      hsb: color
    })
  }

  function setRgbLayerColor(layer: number, color: HsbColor) {
    rememberLayerColor(layer, color)
    if (rgbLayerEdit && Number(layerSlot?.value) === layer) {
      setHsb(color)
      return
    }
    chooseRgbLayer(layer, color)
  }

  function setHsb(color: HsbColor) {
    if (!hsbSlot || !onSelectHsb) return
    if (layerSlot != null) rememberLayerColor(Number(layerSlot.value), color)
    onActivateSlot(hsbSlot.codeIndex)
    onSelectHsb(color, hsbSlot.codeIndex)
  }

  $effect(() => {
    if (!rgbLayerEdit || layerSlot == null) return
    const layer = Number(layerSlot.value)
    if (!Number.isFinite(layer)) return
    rememberLayerColor(layer, hsbValue)
  })
  const showFilter = $derived(displayChoices.length > 16)
  const catalogKey = $derived(
    `${String(behaviourValue ?? '')}:${String(catalogParam ?? '')}:${displayChoices.length}`
  )

  const filtered = $derived.by(() => {
    const q = query.trim()
    if (!q) return displayChoices
    return fuzzysort
      .go(q, displayChoices, {
        keys: ['code', 'symbol', 'description', 'name'],
        limit: 500
      })
      .map(result => result.obj)
  })

  const allGroups = $derived(groupChoicesByContext(displayChoices))
  const filteredGroups = $derived(groupChoicesByContext(filtered))
  const taxonomyChips = $derived(buildTaxonomyChips(allGroups))
  const showTaxonomy = $derived(taxonomyChips.length > 1)

  const keycodeTaxonomy = $derived(keycodePicker)

  const activeContexts = $derived.by(() => {
    if (pinnedContexts && pinnedForKey === catalogKey) return pinnedContexts
    if (!keycodeTaxonomy) return allGroups.map(group => group.context)
    return initialTaxonomyContexts(allGroups, catalogSlot?.value)
  })

  const visibleGroups = $derived.by(() => {
    if (searching || !keycodeTaxonomy) return filteredGroups
    const selected = new Set(activeContexts)
    return filteredGroups.filter(group => selected.has(group.context))
  })

  const gridGroups = $derived(supportsOSCharacters && keycodePicker
    ? visibleGroups.map(group => ({
        ...group,
        items: group.items.map(choice => hostKeyByZmk(typewriterTerminalCode(String(choice.code)))
          ? { ...choice, osMapped: true }
          : choice)
      }))
    : visibleGroups)
  const showGroupTitles = $derived(visibleGroups.length > 1)
  const activeHolds = $derived(
    collectActiveHolds(editorSlots, activeKeySlot?.codeIndex ?? activeCodeIndex)
  )
  const needsTerminal = $derived(needsTerminalKey(showHolds, activeHolds, paramSlots))
  const tabs = $derived(rows.map(({ session, baseline, name, hidden }, index) => {
    const label = session.bindingLabel
    const unicode = !encoder && session.slots[0]?.value === '&uc'
    const dirty = label !== baseline || (unicode && unicodeValid[index] === false) ||
      timingEdits.some(edit => edit.layer === index)
    const incomplete = dirty && !(unicode ? unicodeValid[index] : canConfirmBinding(session.slots))
    const transparent = label === '&trans' && index > 0
    const title = `${layerLegendSymbol(index)} ${name}`
    const ariaLabel = [
      title, label, transparent && 'passes L0', hidden && 'hidden on board',
      dirty && 'Edited', incomplete && 'incomplete'
    ].filter(Boolean).join(', ')
    return { name, title, ariaLabel, hidden, label, dirty, incomplete, transparent }
  }))
  const encoderLabel = $derived.by(() => {
    if (!encoder) return 'Encoder'
    const { label, side } = encoder
    const showSide = side !== 'neutral' && !label.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(side)
    return [label, showSide && side, tabs[activeLayer].title].filter(Boolean).join(' · ')
  })
  const dirtyCount = $derived(tabs.filter(tab => tab.dirty).length)
  const unfinished = $derived(tabs.findIndex(tab => tab.incomplete))
  const canConfirm = $derived(layered ? unfinished < 0 : unicodeEdit ? unicodeReady : canConfirmBinding(editorSlots))
  const applyReason = $derived(
    unicodeEdit && !unicodeReady ? 'Enter valid Unicode input.'
      : encoder && unfinished >= 0 ? `Choose both CW and CCW keys or revert ${tabs[unfinished].title}.`
      : unfinished >= 0 ? `Finish or revert ${tabs[unfinished].title} before applying.`
      : !canConfirm ? 'Pick a key to finish the combo.'
      : ''
  )
  const pickKeyHint = $derived(
    shouldShowPickKeyHint(catalogSlot, paramSlots, needsTerminal)
  )
  const firmwareNote = $derived(behaviorFirmwareNote(behaviourValue))

  function keyParamLabel(slot: EditorSlot | undefined, index: number): string {
    if (encoderEdit && encoderDirections[index]) return encoderDirections[index].name
    if (!slot) return 'Key'
    if (keySlots.length > 1 && slot.label === 'Key') return `Key ${index + 1}`
    return slot.label
  }

  const activeKeySlotIndex = $derived(
    activeKeySlot
      ? keySlots.findIndex(slot => slot.codeIndex === activeKeySlot.codeIndex)
      : -1
  )
  const activeKeyLabel = $derived(
    keySlots.length > 1
      ? keyParamLabel(activeKeySlot, Math.max(0, activeKeySlotIndex))
      : 'Value'
  )

  function onSelectBehaviour(choice: Choice) {
    if (!session) return originalOnSelectBehaviour(choice)
    // Only keep edits contributed by layers still using this hold-tap.
    const previous = String(session.slots[0]?.value)
    session.selectBehaviour(choice)
    if (choice.code !== previous) {
      setTimingEdits(timingEdits.filter(edit => edit.layer !== activeLayer || edit.code !== previous))
    }
  }

  function chooseBehaviour(choice: Choice) {
    if (choice.code === '&uc' && unicodeEdit) return
    // Re-selecting the sensor behavior would clear both direction arguments.
    if (encoderEdit && choice.code === behaviourValue) return
    if (encoder) {
      // A pending Unicode guard must remain reachable before removing the OS tab.
      if (draft.pending) {
        changeMode(true)
        return
      }
      if (choice.code === encoder.layers[activeLayer].binding.value) {
        session.closeEditor()
        session.openRow(0)
      } else {
        session.selectBehaviour(choice)
      }
      alignDirection(session)
      query = ''
      pinnedContexts = null
      return
    }
    stagedHoldTaps = null
    stagedRgbLayerRecipe = isRgbLayerRecipeCode(choice.code)
    pickedBehaviour = choice.code ?? null
    onSelectBehaviour(choice)
  }

  function choicesFor(param: unknown): Choice[] {
    const name = typeof param === 'string' ? param : ''
    if (name === 'command') {
      if (valueCatalog.choices.length) return valueCatalog.choices as Choice[]
      const listed = behaviours.find(
        choice => String(choice.code) === behaviourCode
      ) as (Choice & { commands?: Choice[] }) | undefined
      return listed?.commands ?? []
    }
    if (search && param != null && param !== 'behaviour') {
      return (search.getSearchTargets(param, behaviourCode) ?? []) as Choice[]
    }
    return isKeycodeParam(name) ? choices : []
  }

  /** One Presets chip per keymap layer (`&rgblayer_0` …). */
  const rgbLayerIndexes = $derived.by(() => {
    const fromSearch = catalogKeyChoices(choicesFor('layer'))
      .map(choice => Number(choice.code))
      .filter(index => Number.isFinite(index))
    if (fromSearch.length) {
      return [...new Set(fromSearch)].sort((a, b) => a - b)
    }
    const fromLabels = usedLayerLabels.length
    const fromSlot = Number(layerSlot?.value)
    const n = Math.max(
      fromLabels,
      Number.isFinite(fromSlot) ? fromSlot + 1 : 0,
      1
    )
    return Array.from({ length: n }, (_, index) => index)
  })

  /** Write a modifier or layer without hiding the key catalog. */
  function chooseInline(slot: EditorSlot, choice: Choice) {
    onActivateSlot(slot.codeIndex)
    onSelectValue(choice)
  }

  function focusKeySlot() {
    if (activeKeySlot) onActivateSlot(activeKeySlot.codeIndex)
  }

  /** The key grid always edits the active key slot, even after a modifier click. */
  function chooseKey(choice: Choice) {
    focusKeySlot()
    onSelectValue(choice)
  }
  const terminalValue = $derived(
    terminalKeySlot(editorSlots, activeKeySlot?.codeIndex ?? activeCodeIndex)?.value
  )

  const hostView = untrack(() => key?.hostView ?? editor.hostLegend)
  const initialPair = symbolAlignPairFromView(hostView)
  let pair = $state<HostLanguageId[]>(initialPair
    ? [initialPair.leftLanguage, initialPair.rightLanguage]
    : [...new Set([...hostKeycapLanguages(hostView), ...hostView.columns.map(c => c.language)])].slice(0, 2))
  const initialBinding = untrack(() => originalLabel)
  const original = $derived(rows[activeLayer]?.baseline ?? initialBinding)
  const changedBinding = $derived(bindingLabel !== original)
  const previous = $derived(key ? editor.unpublishedBefore.get(`${key.index}:${activeLayer}`) : undefined)
  const unicodeCount = $derived(editor.unicodeKeyCount + (key
    ? rows.reduce((delta, row, index) => delta + Number(row.session.slots[0]?.value === '&uc')
      - Number(key.layers[index].binding.value === '&uc'), 0)
    : Number(unicodeEdit) - Number(initialBinding.startsWith('&uc '))))
  const draft = createHostDraft(hostView, () => unicodeCount)
  let osMode = $state(untrack(() => initialOSLevel != null))
  let modes = $state<HTMLDivElement>()
  let failure = $state('')

  // Decode the terminal HID key, never command parameters or layer numbers.
  const output = $derived(activeKeySlot && terminalValue && !unicodeEdit
    ? composeLegendDecode({ value: '&kp', params: [{ value: typewriterTerminalCode(String(terminalValue)), params: [] }] }, hostView)
    : null)
  const mapping = $derived(unicodeEdit ? 'Unicode macro'
    : output?.keycode ? 'OS-mapped'
    : activeKeySlot ? terminalValue ? 'Non-character key' : 'Choose a key'
    : 'Firmware only')

  function focusTab() {
    const tab = tablist?.querySelector<HTMLElement>('[aria-selected="true"]')
    tab?.focus({ preventScroll: true })
    tab?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }

  function switchLayer(index: number, revert = false) {
    if (!revert && index === activeLayer) {
      focusTab()
      return
    }
    if (encoder && draft.pending) {
      changeMode(true)
      return
    }
    if (revert) {
      const { session } = rows[index]
      session.closeEditor()
      session.openRow(0)
      setTimingEdits(timingEdits.filter(edit => edit.layer !== index))
      unicodeVersions[index] = (unicodeVersions[index] ?? 0) + 1
      delete unicodeValid[index]
    }
    activeLayer = index
    if (encoder) {
      alignDirection(rows[index].session)
      if (!supportsOSCharacters) osMode = false
    }
    pickedBehaviour = null
    pinnedContexts = null
    query = ''
    main.scrollTop = 0
    announcement = revert ? `Reverted ${tabs[index].title}.` : `Editing ${tabs[index].title}.`
    void tick().then(focusTab)
  }

  function navigate(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const count = rows.length
    let index = activeLayer
    switch (event.key) {
      case 'ArrowLeft': index = (index + count - 1) % count; break
      case 'ArrowRight': index = (index + 1) % count; break
      case 'Home': index = 0; break
      case 'End': index = count - 1; break
      default: return
    }
    event.preventDefault()
    switchLayer(index)
  }

  const zmk = $derived(stripKcPrefix(output?.keycode))
  const previewColumns = $derived(output && zmk
    ? withEditableLegendDecodeGaps(output, hostView).current
    : [])
  const behaviorNote = $derived([
    behaviorPeekNote(behaviourCode),
    holdTapTimingNote(timingList?.find(node => node.code === behaviourCode))
  ].filter(Boolean).join(' '))

  function changeMode(os: boolean) {
    osMode = os
    main.scrollTop = 0
    void tick().then(() => modes?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
  }

  function navigateMode(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    changeMode(event.key === 'Home' ? false : event.key === 'End' ? true : !osMode)
  }

  function announce(message: string) {
    announcement = message
  }

  $effect(() => {
    if (draft.pending && osMode) main?.querySelector<HTMLButtonElement>('[data-unicode-keep]')?.focus()
  })

  function resolveGuard(override: boolean) {
    const edit = draft.resolve(override)
    if (!edit) return
    announcement = `${override ? 'Changed' : 'Kept'} English ${edit.zmk}.`
    void tick().then(() => {
      if (!main) return
      const cell = edit.zmk === zmk && main.querySelector<HTMLButtonElement>('[data-host-edit][data-language=en][data-level="0"]')
      if (cell) cell.focus()
      else modes?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus()
    })
  }

  async function handleApply() {
    if (applying) return
    if (draft.pending) {
      osMode = true
      return
    }
    if (!canConfirm) {
      if (osMode) changeMode(false)
      applyFirmware()
      return
    }
    if (draft.count) {
      if (draft.recheck()) {
        osMode = true
        return
      }
      applying = true
      failure = ''
      if (!await draft.apply().catch(() => false)) {
        applying = false
        void tick().then(() => modes?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
        failure = draft.profileChanged
          ? 'Cancel and reopen the editor. The OS profile changed while you were editing. Canceling discards your staged edits.'
          : 'Could not save OS characters. Your edits are still staged. Try Apply again or Cancel.'
        return
      }
      applying = false
    }
    const unchanged = !changedBinding && !stagedHoldTaps && !stagedRgbLayerRecipe
    if (!layered && unchanged && (encoderEdit || draft.count || initialOSLevel != null)) {
      onCancel()
      return
    }
    applyFirmware()
  }

  function applyFirmware() {
    if (layered) {
      if (unfinished >= 0) {
        const reason = applyReason
        switchLayer(unfinished)
        announcement = reason
        return
      }
      if (dirtyCount) {
        const extras: Pick<ParsedKeymap, 'holdTaps' | 'rgbLayerRecipe'> = {}
        if (key && (timingEdits.length || sharedTiming?.length !== (holdTaps?.length ?? 0))) {
          extras.holdTaps = sharedTiming
        }
        rows.forEach(({ session, baseline }) => {
          if (session.bindingLabel !== baseline) session.confirm()
        })
        if (encoder) {
          encoder.apply(changes)
        } else if (key) {
          if ([...changes.values()].some(binding => isRgbLayerRecipeCode(binding.value))) {
            extras.rgbLayerRecipe = true
          }
          key.apply(changes, extras)
        }
      }
      onCancel() // Close the original single-row session without a second write.
      return
    }
    if (canConfirm) {
      const staged: KeyEditorConfirmStaged = {}
      if (stagedHoldTaps) staged.holdTaps = stagedHoldTaps
      if (stagedRgbLayerRecipe || rgbLayerEdit) staged.rgbLayerRecipe = true
      stagedHoldTaps = null
      stagedRgbLayerRecipe = false
      onConfirm(staged)
      return
    }
    const missing = firstMissingSlot(editorSlots)
    if (!missing) return
    onActivateSlot(missing.codeIndex)
  }

  function selectTaxonomy(chipId: string) {
    pinnedForKey = catalogKey
    pinnedContexts = nextTaxonomyContexts(allGroups, chipId)
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.isComposing || event.repeat || applying) return
    if (event.key !== 'Enter') return
    if (
      event.target instanceof Element &&
      event.target.closest('.key-editor-modes, .os-characters, .key-editor-main button:not(.key-editor-ok), .key-editor-footer, a, select, input[type="color"]')
    ) return
    if (event.target instanceof HTMLInputElement && event.target.type === 'number') event.target.blur()
    if (!canConfirm && event.target instanceof HTMLButtonElement) return
    event.preventDefault()
    event.stopPropagation()
    handleApply()
  }

  // One listener for the dialog lifetime; handleKeyDown reads latest canConfirm/slots.
  onMount(() => {
    if (osMode) changeMode(true)
    else if (key || (encoder && !supportsOSCharacters)) void tick().then(focusTab)
    else if (encoderEdit) {
      // Let Modal capture the opener before moving focus to Firmware.
      void tick().then(() => {
        if (tablist?.contains(document.activeElement)) {
          modes?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus({ preventScroll: true })
        }
        main?.querySelector('.key-editor-values .active')?.scrollIntoView?.({ block: 'nearest' })
      })
    }
    const onKey = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  })
</script>

<div class="key-editor" class:encoder={encoderEdit} inert={applying} aria-busy={applying}>
  {#if key || encoderEdit}
    <header class="key-editor-context">
      <div class="key-editor-identity">
        {#if key}
          <strong>Key {key.index}</strong> {key.position}
        {:else}
          {encoderLabel}{#if encoderDirections[activeKeySlotIndex]}{' · '}<strong>{encoderDirections[activeKeySlotIndex].short}</strong>{/if}
          <code id="key-editor-binding" class="binding">{previewLabel}</code>
        {/if}
      </div>
      <div class="key-editor-output">
        <strong>{mapping}</strong>
        {#each previewColumns as column}
          <span>{column.language.toUpperCase()} <bdi>{formatDecodeWord(column, draft.levels(column.language, zmk))}</bdi></span>
        {/each}
      </div>
    </header>
  {:else}
    <header class="key-editor-preview">
      <code id="key-editor-binding" class="binding">{previewLabel}</code>
    </header>
  {/if}

  {#if layered}
    <div
      class="key-editor-tabs"
      class:many={tabs.length >= 6}
      role="tablist"
      tabindex="-1"
      aria-label={encoder ? 'Encoder layers' : 'Key layers'}
      bind:this={tablist}
      onkeydown={navigate}
    >
      {#each tabs as tab, index}
        {@const active = index === activeLayer}
        {@const symbol = layerLegendSymbol(index)}
        <button
          type="button"
          role="tab"
          id={`${id}-layer-${index}`}
          aria-controls={`${id}-panel`}
          aria-selected={active}
          aria-label={tab.ariaLabel}
          tabindex={active ? 0 : -1}
          style={editor.layerTonesOn ? layerToneStyle(index) : undefined}
          onclick={() => switchLayer(index)}
        >
          <span class="key-editor-layer-name">
            <b>{symbol}</b>
            <span>{tab.name}</span>
            {#if tab.hidden}<span aria-hidden="true" title="Hidden on board">⊘</span>{/if}
          </span>
          <code
            class:binding={active && !encoder}
            class:transparent={tab.transparent}
            id={active && !encoder ? 'key-editor-binding' : undefined}
          >{tab.label}</code>{#if tab.transparent}<i>{' (passes L0)'}</i>{/if}
          {#if tab.dirty}
            <span class="key-editor-edited">● Edited{tab.incomplete ? ' · Incomplete' : ''}</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}

  <span class="key-editor-status" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
  <div
    class="key-editor-body"
    role={layered ? 'tabpanel' : undefined}
    id={layered ? `${id}-panel` : undefined}
    aria-labelledby={layered ? `${id}-layer-${activeLayer}` : undefined}
  >
    {#if supportsOSCharacters}
      <div class="key-editor-modes" role="tablist" aria-label="Edit mode" tabindex="-1"
        bind:this={modes} onkeydown={navigateMode}>
        {#each [false, true] as os}
          {@const name = os ? 'os' : 'firmware'}
          <button type="button" role="tab" id={`${id}-${name}-tab`} aria-controls={`${id}-${name}`}
            aria-selected={osMode === os} tabindex={osMode === os ? 0 : -1}
            onclick={() => changeMode(os)}>
            {os ? `OS Characters (${pair.join(' · ').toUpperCase()})` : 'Firmware (.keymap)'}
          </button>
        {/each}
      </div>
    {/if}
    <div class="key-editor-main" class:paper={osMode} bind:this={main}>
      {#if supportsOSCharacters}
        <div class="os-characters" role="tabpanel" id={`${id}-os`} aria-labelledby={`${id}-os-tab`} hidden={!osMode}>
          {#if osMode}
            {#if previous !== undefined}<strong>{previous ? `Was ${previous}` : 'Was empty'}</strong>{/if}
            <p><code>{previewLabel}</code>
              {#if changedBinding} · <strong>binding not applied yet</strong>{/if}
              {#if output?.keycode}
                · ZMK {output.keycode} · Win {output.vk} · Linux EV_{output.evdevName}
              {/if}
            </p>
            {#if behaviorNote}<p>{behaviorNote}</p>{/if}
            {#if draft.pending}
              {@const pending = draft.pending}
              <div role="alert" data-unicode-guard="confirm">
                <p>The keymap has {unicodeCount} &amp;uc {unicodeCount === 1 ? 'key' : 'keys'}.
                  Changing unshifted “{pending.required}” on English {pending.edit.zmk} will make Unicode input type the wrong character.</p>
                <button type="button" data-unicode-keep onclick={() => resolveGuard(false)}>Keep “{pending.required}”</button>
                <button type="button" data-unicode-override onclick={() => resolveGuard(true)}>Change anyway</button>
              </div>
            {/if}
            {#if output && zmk}
              <p><strong>Affects every key that sends {zmk}.</strong> Apply saves OS edits to a custom layout.
                OS edits leave .keymap unchanged.</p>
              <div inert={!!draft.pending}>
                {#key zmk}
                  <DecodeLevelGrid card={output} {zmk} view={hostView} bind:pair {draft}
                    {unicodeCount} {announce} initialLevel={initialOSLevel ?? 0} />
                {/key}
              </div>
            {:else}
              <p>{unicodeEdit ? 'Unicode input sends a service sequence.' : 'This binding has no OS character levels.'}
                Choose an underlined <span class="key-editor-mapped">OS-mapped</span> character key on Firmware to edit its OS layout.</p>
            {/if}
          {/if}
        </div>
      {/if}
      <div class="firmware-panel" hidden={osMode} role={supportsOSCharacters ? 'tabpanel' : undefined}
        id={`${id}-firmware`} aria-labelledby={supportsOSCharacters ? `${id}-firmware-tab` : undefined}>
      <div class="key-editor-choice-block" data-behavior-choice>
        {#if encoder}
          <section class="key-editor-row">
            <p class="key-editor-section-label">Behaviour</p>
            <div class="key-editor-chips" data-behaviour-group="params" role="group" aria-label="Encoder behaviour">
              {#each rows[activeLayer].sensorChoices ?? [] as choice (choice.code)}
                <SelectChip
                  active={choice.code === behaviourValue}
                  aria-pressed={choice.code === behaviourValue}
                  title={choice.name}
                  onclick={() => chooseBehaviour(choice)}
                >{choice.code}</SelectChip>
              {/each}
            </div>
          </section>
        {:else}
          <BehaviourRow
            behaviours={behaviourChoices}
            {helpContext}
            activeCode={behaviourValue}
            onChoose={chooseBehaviour}
          />
        {/if}

        {#if key}
          <p class="key-editor-mapping" role="status">
            <strong>{behaviourCode}</strong>
            {#if unicodeEdit}
              sends a Unicode macro and requires host input setup.
            {:else if activeKeySlot}
              uses the OS layout for character keys{timingFields.length ? ' on tap' : ''}.
            {:else}
              runs in firmware without OS layout translation.
            {/if}
          </p>
        {/if}

        {#if showPresets}
          <section class="key-editor-row" data-behavior-presets>
            <p class="key-editor-section-label">Presets</p>
            <div class="key-editor-chips" role="group" aria-label="Presets and recipes">
              {#each HOLD_TAP_PRESETS as item (item.code)}
                <SelectChip
                  active={behaviourCode === item.code}
                  title={presetTitle(item)}
                  aria-label={item.name}
                  data-behavior-preset={item.code}
                  onclick={event => choosePresetClick(event, item)}
                >
                  {item.code}
                </SelectChip>
              {/each}
              <span class="key-editor-chip-sep" aria-hidden="true"></span>
              {#each rgbLayerIndexes as layer (layer)}
                <span
                  class="key-editor-rgblayer-preset"
                  data-behavior-recipe-layer={layer}
                >
                  <SelectChip
                    active={rgbLayerEdit && Number(layerSlot?.value) === layer}
                    title={[RGB_LAYER_RECIPE.description, rgbLayerHelp?.hint].filter(Boolean).join('\n')}
                    aria-label={`${RGB_LAYER_RECIPE.name} · layer ${layer}`}
                    data-behavior-recipe={RGB_LAYER_RECIPE.code}
                    data-rgblayer-layer={layer}
                    onclick={event => chooseRgbLayerClick(event, layer)}
                  >
                    {RGB_LAYER_RECIPE.code}_{layer}
                  </SelectChip>
                  <HsbPicker
                    compact
                    value={swatchColor(layer)}
                    title={RGB_LAYER_RECIPE.description}
                    aria-label={`Color for layer ${layer}`}
                    data-rgblayer-color={layer}
                    onChange={color => setRgbLayerColor(layer, color)}
                  />
                </span>
              {/each}
            </div>
          </section>
        {/if}
      </div>

      {#if showPresets && !rgbLayerEdit}
        <HoldTapFields
          {behaviourCode}
          {timingFields}
          readOnlyReason={timingReadOnlyReason}
          {timingList}
          defaults={activeBehaviour}
          {autoshift}
          onChangeHoldTaps={next => {
            if (key) editTiming(next)
            else stagedHoldTaps = next
          }}
        />
      {/if}

      {#if firmwareNote}
        <p class="key-editor-note">{firmwareNote}</p>
      {/if}

      {#if key}
        <!-- Keep a visited Unicode picker alive across tab changes, including invalid input. -->
        {#each rows as row, index}
          {#if row.session.slots[0]?.value === '&uc' && (activeLayer === index || unicodeValid[index] != null)}
            {#key unicodeVersions[index]}
              <div hidden={index !== activeLayer}>
                <UnicodePicker
                  value={parseKeyBinding(row.session.bindingLabel)}
                  compatibility={unicodeCompatibility}
                  onChange={binding => {
                    unicodeValid[index] = binding != null
                    if (binding) row.session.selectBehaviour({ code: '&uc', unicodeBinding: binding })
                  }}
                />
              </div>
            {/key}
          {/if}
        {/each}
      {:else if unicodeEdit}
        <UnicodePicker
          value={parseKeyBinding(bindingLabel)}
          compatibility={unicodeCompatibility}
          onChange={binding => {
            unicodeValid[activeLayer] = binding != null
            if (binding) onSelectBehaviour({ code: '&uc', unicodeBinding: binding })
          }}
        />
      {/if}
      {#if !unicodeEdit}
      {#each inlineSlots as slot (slot.codeIndex)}
        {@const options = catalogKeyChoices(choicesFor(slot.param))}
        {@const labelOf = buildChoiceLabeler(options)}
        <section class="key-editor-row" data-slot-values>
          <p class="key-editor-section-label">{slot.label}</p>
          <div class="key-editor-grid">
            {#if options.length === 0}
              <p class="key-editor-empty">No matching values.</p>
            {:else}
              {#each options as choice (String(choice.code ?? ''))}
                <button
                  type="button"
                  class="key-editor-choice"
                  class:active={String(choice.code) === String(slot.value ?? '')}
                  class:used={slot.param === 'command' &&
                    used.has(String(choice.code ?? '')) &&
                    String(choice.code) !== String(slot.value ?? '')}
                  title={choice.description || String(choice.code ?? '')}
                  onclick={() => chooseInline(slot, choice)}
                >
                  {labelOf(choice)}
                </button>
              {/each}
            {/if}
          </div>
        </section>
      {/each}

      {#if activeKeySlot}
        {#if keySlots.length > 1}
          <section class="key-editor-row" data-keycode-slots>
            <p class="key-editor-section-label">Keys</p>
            <div
              class="key-editor-chips"
              role="group"
              aria-label={encoderEdit ? 'Encoder directions' : 'Key parameters'}
            >
              {#each keySlots as slot, index (slot.codeIndex)}
                <SelectChip
                  active={slot.codeIndex === activeKeySlot.codeIndex}
                  data-keycode-slot={slot.codeIndex}
                  aria-pressed={slot.codeIndex === activeKeySlot.codeIndex}
                  aria-label={keyParamLabel(slot, index)}
                  title={String(slot.value ?? '')}
                  onclick={() => {
                    if (encoder) direction = index
                    onActivateSlot(slot.codeIndex)
                  }}
                >
                  {slot.value
                    ? `${keyParamLabel(slot, index)} · ${slot.value}`
                    : keyParamLabel(slot, index)}
                </SelectChip>
              {/each}
            </div>
          </section>
        {/if}

        <section class="key-editor-row">
          <p class="key-editor-section-label">{activeKeyLabel}</p>
          <div class="key-editor-chips">
            {#if showTaxonomy}
              <TaxonomyChips
                chips={taxonomyChips}
                {activeContexts}
                onChoose={selectTaxonomy}
              />
            {/if}
          </div>
        </section>

        {#if showHolds}
          <HoldRow
            {activeHolds}
            {terminalValue}
            {displayChoices}
            onSelectKey={code => chooseKey({ code })}
            onToggleHold={wrap => {
              focusKeySlot()
              onToggleHold?.(wrap)
            }}
          />
        {/if}

        {#if showFilter}
          <input
            class="key-editor-filter"
            aria-label="Filter values"
            type="search"
            placeholder="Filter values…"
            bind:value={query}
          />
        {/if}

        <ul class="key-editor-legend" aria-label="Value chip styles">
          <li>
            <span class="key-editor-legend-swatch selected" aria-hidden="true"></span>
            Selected
          </li>
          {#if supportsOSCharacters}
            <li><span class="key-editor-mapped" aria-hidden="true">A</span> OS-mapped character</li>
          {/if}
          {#if dimUsed}
            <li>
              <span class="key-editor-legend-swatch used" aria-hidden="true"></span>
              Already used elsewhere
            </li>
          {/if}
          <li>
            <span class="key-editor-legend-swatch limited" aria-hidden="true"></span>
            Limited OS support
          </li>
          <li>
            <span class="key-editor-legend-swatch alias" aria-hidden="true"></span>
            Alias / alternate name
          </li>
        </ul>

        {#key `${activeLayer}:${usedRevision}:${activeKeySlot.codeIndex}`}
          <ValueGrid
            groups={gridGroups}
            {showGroupTitles}
            {searching}
            {pickKeyHint}
            activeValue={activeKeySlot.value}
            {dimUsed}
            {used}
            {usedLayerLabels}
            {labelChoice}
            onChoose={chooseKey}
          />
        {/key}
      {:else if inlineSlots.length === 0 && showValuePicker}
        <section class="key-editor-row">
          <p class="key-editor-section-label">Value</p>
        </section>
        <div class="key-editor-values">
          {#if displayChoices.length === 0}
            <p class="key-editor-empty">No matching values.</p>
          {:else}
            <div class="key-editor-grid">
              {#each displayChoices as choice (String(choice.code ?? ''))}
                <button
                  type="button"
                  class="key-editor-choice"
                  class:active={String(choice.code) === String(activeSlot?.value ?? '')}
                  class:used={dimUsed &&
                    used.has(String(choice.code ?? '')) &&
                    String(choice.code) !== String(activeSlot?.value ?? '')}
                  title={choice.description || String(choice.code ?? '')}
                  onclick={() => onSelectValue(choice)}
                >
                  {labelChoice(choice)}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {:else if inlineSlots.length === 0}
        <p class="key-editor-empty">
          {#if encoder && (behaviourCode === '&trans' || behaviourCode === '&none')}
            {activeLayer === 0 ? 'No lower layer; rotation does nothing.' : 'Rotation passes through to lower layers.'}
          {:else if encoder}
            {@const count = encoder.layers[activeLayer].binding.params.length}
            {count} {count === 1 ? 'arg' : 'args'} · Behaviors
          {:else}
            This behaviour takes no value.
          {/if}
        </p>
      {/if}
      {/if}
      </div>
    </div>
  </div>
  {#if failure}<p class="os-failure" role="alert">{failure}</p>{/if}

  <footer class="key-editor-footer">
    {#if supportsOSCharacters || encoder}
      {@const total = layered ? dirtyCount : Number(changedBinding || !!stagedHoldTaps || stagedRgbLayerRecipe)}
      <div class="key-editor-count" role="status">
        {#if tabs.length > 1}<span>← → Switch layers</span>{/if}
        <strong>{total} {total === 1 ? 'layer' : 'layers'} · {draft.count} OS {draft.count === 1 ? 'character' : 'characters'} staged</strong>
      </div>
    {/if}
    {#if layered}
      <button
        type="button"
        class="key-editor-revert"
        disabled={!tabs[activeLayer].dirty}
        onclick={() => switchLayer(activeLayer, true)}
      ><span aria-hidden="true">↺ </span>Revert {tabs[activeLayer].title}</button>
    {/if}
    <button
      type="button"
      class="key-editor-cancel"
      aria-label="Cancel"
      aria-keyshortcuts="Escape"
      onclick={onCancel}
    >
      Cancel <span aria-hidden="true">(Esc)</span>
    </button>
    {#if applyReason}
      <span class={encoder ? 'encoder-reason' : 'key-editor-status'} id={`${id}-reason`}>{applyReason}</span>
    {/if}
    <button
      type="button"
      class="key-editor-ok"
      class:blocked={!canConfirm}
      aria-label="Apply"
      aria-labelledby={`${id}-apply`}
      aria-describedby={applyReason ? `${id}-reason` : undefined}
      aria-keyshortcuts="Enter"
      disabled={(osMode && !!draft.pending) || (unicodeEdit && !unicodeReady)}
      onclick={handleApply}
    >
      <span id={`${id}-apply`}>{tabs.length > 1 ? 'Apply all' : 'Apply'}</span>
      <span aria-hidden="true">(Enter)</span>
    </button>
  </footer>
</div>
