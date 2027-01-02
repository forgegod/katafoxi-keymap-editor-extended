/**
 * Shared editor document state (Svelte 5 runes).
 * Baseline (last load / successful publish+reload) vs draft (live edits).
 *
 * Domain logic lives in sibling modules; this file holds reactive state and
 * a thin façade that exposes the public `editor` singleton.
 */

import {
  buildHostKeymapSnapshot,
  diffKeymaps,
  encodeHostKeymapSnapshot,
  getBehaviorCatalog,
  getKeycodeCatalog,
  getSharpMipDisplayCatalog,
  planBoardPatch, validateBoardPatch, type BoardPatch,
  planUnderglowPatch,
  type UnderglowPatch,
  resetHostLayoutRegistry,
  standardHostLegendView,
  standardLayerView,
  symbolAlign,
  type HostLegendView,
  type LayerView,
  type LegendHover,
  type LayoutKey,
  type ParsedKeymap,
  type SymbolAlign,
  type ZmkHoldTap
} from '@keymap-editor/keymap-core'
import { SvelteSet } from 'svelte/reactivity'
import {
  deriveDisplayStateFromReport,
  resolveActiveDisplayPreviews,
  type DisplayConfigReport,
  type StagedDisplayConfig
} from '../display-combinations'
import type { Definitions } from '../context'
import type { FilesystemRecovery, StoredDraft } from '../draft-storage'
import * as filesystemDocument from './filesystem-document'
import type { StoredHostAssembly, UserHostLayout } from '../host-layout-store'
import { assignEditorApi, GETTER_NAMES, type BoundMixin } from './assign-api'
import { hostLegendAnchorIndex, legendHoversEqual } from './helpers'
import * as demoHost from './demo-host'
import * as documentApi from './document.svelte'
import * as hostEditUi from './host-edit-ui.svelte'
import * as hostLegendApi from './host-legend.svelte'
import * as hostRepo from './host-repo'
import * as persistDraft from './persist-draft'
import * as publishBridge from './publish-bridge'
import * as selectKeyboardApi from './select-keyboard'
import type { LayerOperationSnapshot } from './layer-operation-state'
import type {
  GithubMeta,
  HostProfilePrompt,
  HostSnapshotLoadError,
  KeyboardSelectionSource,
  SaveNotice,
} from './types'

export interface EditorState
  extends BoundMixin<typeof documentApi>,
    BoundMixin<typeof persistDraft>,
    BoundMixin<typeof filesystemDocument>,
    BoundMixin<typeof selectKeyboardApi>,
    BoundMixin<typeof publishBridge>,
    BoundMixin<typeof hostLegendApi>,
    BoundMixin<typeof hostRepo>,
    BoundMixin<typeof hostEditUi>,
    BoundMixin<typeof demoHost> {}

export type {
  ClipboardKeyboardSelection,
  DemoKeyboardSelection,
  GithubKeyboardSelection,
  GithubMeta,
  HostKeyLevelEditResult,
  HostProfilePrompt,
  HostSymbolEditTarget,
  KeyboardSelection,
  KeyboardSelectionSource,
  KeymapPickerPayload,
  LocalKeyboardSelection,
  SaveNotice,
} from './types'
export { hostLegendAnchorIndex } from './helpers'

export class EditorState {
  definitions = $state<Definitions | null>(null)
  source = $state<KeyboardSelectionSource | null>(null)
  usbSelection = $state.raw<import('./types').UsbKeyboardSelection | null>(null)
  usbStatus = $state<import('../usb-studio').UsbStudioStatus | null>(null)
  githubMeta = $state<GithubMeta | null>(null)
  hasStaleGithubBaseline = $state(false)
  displayConfig = $state.raw<DisplayConfigReport | null>(null)
  stagedBoard = $state.raw<BoardPatch | null>(null)
  stagedUnderglow = $state.raw<UnderglowPatch | null>(null)
  stagedDisplayConfig = $state.raw<StagedDisplayConfig | null>(null)
  private displayState = $derived(deriveDisplayStateFromReport(this.displayConfig, getSharpMipDisplayCatalog()))
  declaredDisplay = $derived(this.displayState.declared)
  displayUnavailableReason = $derived(this.source === 'github' && !this.displayConfig
    ? this.hasStaleGithubBaseline
      ? 'Display capabilities are unavailable for this older GitHub revision. Reload the latest version to check display capabilities.'
      : 'The display capability report is unavailable for this revision.'
    : this.displayState.unavailableReason)
  displaySlots = $derived(this.displayState.slots)
  displayConfLines = $derived(this.displayState.currentKconfigLines)
  displayPreviews = $derived(
    this.displaySlots?.length
      ? resolveActiveDisplayPreviews(
          getSharpMipDisplayCatalog(),
          this.displayConfLines,
          this.stagedDisplayConfig
        )
      : null
  )

  loadDisplayConfig(report?: DisplayConfigReport | null) {
    this.displayConfig = report ?? null
    this.stagedDisplayConfig = null
    this.stagedBoard = null
    this.stagedUnderglow = null
  }

  stageBoard(patch: BoardPatch | null) {
    if (this.saving) return
    if (patch) {
      const blocker = this.firmwareEditBlocker()
      if (blocker) throw new Error(blocker)
      const report = this.displayConfig
      if (this.source !== 'github' || !report?.confPath || !report.board) {
        throw new Error('Board settings require a matching GitHub companion .conf.')
      }
      const { lines, defaults } = report.board
      if (!planBoardPatch(lines.join('\n'), patch, defaults, this.stagedUnderglow ?? undefined).diff.length) patch = null
    }
    this.stagedBoard = patch
  }

  stageUnderglow(patch: UnderglowPatch | null) {
    if (this.saving) return
    if (patch) {
      const blocker = this.firmwareEditBlocker()
      if (blocker) throw new Error(blocker)
      const report = this.displayConfig
      if (this.source !== 'github' || !report?.confPath || !report.underglow?.ledStrip) {
        throw new Error('Underglow staging requires a GitHub companion .conf and LED strip support.')
      }
      if (this.stagedBoard) validateBoardPatch(this.stagedBoard, patch)
      const { confLines, inheritedLines, rgbSlots } = report.underglow
      if (!planUnderglowPatch(confLines.join('\n'), patch, rgbSlots, inheritedLines.join('\n')).changed) {
        patch = null
      }
    }
    this.stagedUnderglow = patch
  }

  stageDisplayConfig(staged: StagedDisplayConfig | null) {
    if (this.saving) return
    const blocker = this.firmwareEditBlocker()
    if (staged && blocker) throw new Error(blocker)
    if (staged && (this.source !== 'github' || !this.declaredDisplay || !this.displayConfig?.confPath)) {
      throw new Error('Display staging requires a supported GitHub companion .conf file.')
    }
    this.stagedDisplayConfig = staged
  }

  filesystemDocumentId = $state<string | null>(null)
  filesystemRecovery = $state.raw<FilesystemRecovery | null>(null)
  _filesystemRow: StoredDraft | null = null
  filesystemVerifiedSave = $state(false)
  /** Pasted `.keymap` kept for clipboard splice / Copy. */
  clipboardOriginalSource = $state<string | null>(null)
  layoutDiscoveryInput = $state.raw<import('../layout-discovery').LayoutDiscoveryInput | null>(null)
  sensorMetadata = $state.raw<readonly import('../sensor-metadata').SensorMetadata[]>([])
  layout = $state<LayoutKey[] | null>(null)
  layoutKeyboard = $state<string>()
  /**
   * Layout as last loaded. Scheme-mode `promoteAbsentKey` mutates `layout` only;
   * Discard restores this baseline. Not part of undo/redo.
   */
  baselineLayout = $state<LayoutKey[] | null>(null)
  /** Last loaded / successfully published+reloaded keymap. */
  baselineKeymap = $state.raw<ParsedKeymap | null>(null)
  /** Live editor document; always set after load. */
  draftKeymap = $state.raw<ParsedKeymap | null>(null)
  /** ZMK draft snapshots for step undo (not host edits; not vs baseline). */
  undoStack = $state.raw<ParsedKeymap[]>([])
  /**
   * Hold-tap list staged by the key dialog. The next keymap update absorbs it
   * so Apply writes the new node and the key in one step. Cancel never sets it.
   */
  _holdTapsOnNextUpdate: ZmkHoldTap[] | null = null
  /** When true, the next keymap update sets `rgbLayerRecipe` so Save inserts the node. */
  _rgbLayerRecipeOnNextUpdate: boolean | null = null
  redoStack = $state.raw<ParsedKeymap[]>([])
  layerOperationSnapshot = $state.raw<LayerOperationSnapshot | null>(null)
  _baselineLayerIds = $state.raw<string[]>([])
  _baselineClipboardSource: string | null = null
  _layerHistory = new WeakMap<ParsedKeymap, LayerOperationSnapshot>()
  /** Mounted owners register synchronous readers, not asynchronously mirrored flags. */
  _layerDraftGuards = new Map<symbol, () => string | null>()
  saving = $state(false)
  /** View over the host profile. It does not edit the keymap. */
  _hostLegend = $state<HostLegendView>(standardHostLegendView())
  get hostLegend(): HostLegendView {
    return this._hostLegend
  }
  set hostLegend(view: HostLegendView) {
    this._hostLegend = view
    // Stack needs three columns; drop the preference when the board no longer qualifies.
    if (view.columns.length < 3) this.multilangView = false
  }
  /** Column sets remembered for this keyboard. Each one points at layouts. */
  hostAssemblies = $state<StoredHostAssembly[]>([])
  /**
   * Bumps when a user layout is registered/replaced in the core registry.
   * The registry is not reactive; board compose reads this so keycaps repaint.
   */
  hostLayoutRevision = $state(0)
  /**
   * Deliverable fingerprint (`layoutIds|revision`) captured by the last
   * Linux/Windows export via `markHostDelivered`. Host is dirty while
   * deliverable user layouts exist and the live fingerprint differs.
   */
  hostDeliveredFingerprint = $state('')
  /**
   * Session toggle. On underlines a symbol that sits on a different key and
   * outlines AltGr cells the combined Windows file cannot keep. Not stored
   * with the legend view.
   */
  symbolAlignOn = $state(true)
  /**
   * Session toggle. Stacks every host language on the key and hides other
   * firmware layers. Needs at least three host columns (`multilangViewOn`).
   * Not stored with the legend view or the layer view.
   */
  multilangView = $state(false)
  /**
   * Session toggle. Tint layer pills, keycaps, table rows, tabs and encoder rows.
   * Off by default and independent of the host legend view.
   */
  layerTonesOn = $state(false)
  /** Full matrix + layout row/col rails on the board. Session-only; not stored. */
  schemeMode = $state(false)
  /**
   * Session mode: list/edit ZMK combos and pick `key-positions` on the board.
   * Not stored with the keymap draft identity.
   */
  inspectorTab = $state<'Combos' | 'Macros' | 'Behaviors' | null>(null)
  inspectorBusy = $state(false)
  triggerPick = $state.raw<{ positions: Set<number>; toggle: (position: number) => void } | null>(null)
  get comboMode() { return this.inspectorTab === 'Combos' }
  set comboMode(on: boolean) { this.inspectorTab = on ? 'Combos' : null }
  /** Selected combo id while `comboMode` is on. */
  activeComboId = $state<string | null>(null)
  /** Short hint while editing combos (key count or a shared chord). */
  comboNotice = $state<string | null>(null)

  /** A partially parsed block must stay owned by the original firmware source. */
  conditionalLayersUnparsed = $state(false)

  /** Which firmware layers are drawn on the keycap. */
  layerView = $state<LayerView>(standardLayerView())
  userLayouts = $state<UserHostLayout[]>([])
  hostProfilePrompt = $state<HostProfilePrompt | null>(null)
  hostProfileNote = $state<string | null>(null)
  readonly _failedHostLayoutIds = new SvelteSet<string>()
  readonly _failedHostSettingsOps = new SvelteSet<string>()
  get displayedHostLayoutSaveFailed(): boolean {
    return this.hostDeliverableLayoutIds.some(id => this._failedHostLayoutIds.has(id))
  }
  legendHover = $state<LegendHover | null>(null)
  /** Board spotlight for the coach tour. */
  legendAnchorIndex = $derived(hostLegendAnchorIndex(this.draftKeymap))
  saveNotice = $state<SaveNotice | null>(null)

  /** Bumps on select / new publish so stale reloads are ignored. */
  _publishGeneration = 0
  /** Bumps on select so stale IDB restore prompts are ignored. */
  _selectGeneration = 0
  _transitionGeneration = 0
  /** Bumps to cancel in-flight / debounced IDB writes. */
  _persistGeneration = 0
  _persistTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Identity we already offered Restore/Discard for this session.
   * Prevents picker effect re-entry from wiping a restored draft.
   */
  _handledDraftIdentityKey: string | null = null
  /** Selected GitHub recovery consent belongs to its identity, not the live source. */
  _githubDraftRecoveryDecisions = new Map<string, boolean>()
  hasPendingFirmwareRecovery = $state(false)
  _firmwareRecoveryLoading = $state(false)
  _githubDraftRows = new Map<string, StoredDraft | null>()
  _draftWrites: Promise<void> = Promise.resolve()
  /**
   * Encoded `host_keymap/snapshot.json` last loaded from or committed to the
   * GitHub repo. Null when this session has no repo host baseline yet.
   */
  _hostRepoBaselineEncoded = $state<string | null>(null)
  _hostLocalOriginEncoded = $state<string | null>(null)
  hostRecoveryBusy = $state(false)
  _hostRepoBaselineSha: string | null = null
  _githubHostLayoutWireIds = new Map<string, string>()
  _hostCacheRevisions = new Map<string, number>()
  _pendingHostLayoutDeletes = new Map<string, Set<string>>()
  _hostCacheWrites: Promise<void> = Promise.resolve()
  _hostCacheEpoch = 0
  _loadingGithubHost: number | null = null
  /**
   * True when Commit must leave `host_keymap/snapshot.json` untouched
   * (repo snapshot is a newer schema).
   */
  _omitHostKeymapSnapshotOnCommit = $state(false)
  get omitHostKeymapSnapshotOnCommit() {
    return this._omitHostKeymapSnapshotOnCommit
  }

  _hostSnapshotLoadError: HostSnapshotLoadError | null = null

  /** Local work remains protected even when it cannot be published. */
  hasLocalHostRecovery = $derived.by(() => {
    if (this.source !== 'github') return false
    const origin = this._hostLocalOriginEncoded ?? this._hostRepoBaselineEncoded ?? encodeHostKeymapSnapshot(buildHostKeymapSnapshot(standardHostLegendView(), []))
    return this._encodeLiveHostSnapshot() !== origin
  })

  _changes = $derived.by(() => {
    if (!this.baselineKeymap || !this.draftKeymap) return []
    return diffKeymaps(this.baselineKeymap, this.draftKeymap)
  })

  /** Host half differs from the last GitHub load/commit (ADR 0005). */
  isHostRepoDirty = $derived.by(() => {
    if (this.source !== 'github') return false
    if (this._omitHostKeymapSnapshotOnCommit) return false
    const live = this._encodeLiveHostSnapshot()
    if (this._hostRepoBaselineEncoded === null) {
      return (
        live !==
        encodeHostKeymapSnapshot(buildHostKeymapSnapshot(standardHostLegendView(), []))
      )
    }
    return live !== this._hostRepoBaselineEncoded
  })

  /** Null when the toggle is off or fewer than two languages are on the key. */
  symbolAlignIndex = $derived.by((): SymbolAlign | null => {
    void this.hostLayoutRevision
    if (!this.symbolAlignOn) return null
    const pair = this._alignInputs()
    if (!pair) return null
    return symbolAlign(pair.left, pair.right, { winMerge: pair.winMerge })
  })

  /** Encoded binding before the unpublished edit, keyed by `keyIndex:layer`. */
  unpublishedBefore = $derived.by(() => {
    const map = new Map<string, string>()
    for (const change of this._changes) {
      if (change.type === 'binding') map.set(`${change.index}:${change.layer}`, change.before)
    }
    return map
  })

  setLegendHover(hover: LegendHover | null) {
    if (legendHoversEqual(this.legendHover, hover)) return
    this.legendHover = hover
  }

  registerLayerOperationGuard(read: () => string | null): () => void {
    const token = Symbol('layer draft')
    this._layerDraftGuards.set(token, read)
    return () => { this._layerDraftGuards.delete(token) }
  }

  layerOperationBlocker(): string | null {
    if (this.saving) return 'Wait for publication to finish.'
    if (this._holdTapsOnNextUpdate || this._rgbLayerRecipeOnNextUpdate !== null) {
      return 'Finish the staged binding definition before changing layers.'
    }
    for (const read of this._layerDraftGuards.values()) {
      const reason = read()
      if (reason) return `Close the ${reason} draft before changing layers.`
    }
    return null
  }

  initCatalogs() {
    this.definitions = {
      keycodes: getKeycodeCatalog(),
      behaviours: getBehaviorCatalog()
    }
  }

  /**
   * Drop the loaded keymap session (document, modes, host-edit UI).
   * Host layout profiles stay in the browser. Shared with `resetForTests`.
   */
  reset() {
    this._cancelPersistTimer()
    this._persistGeneration += 1
    this._selectGeneration += 1
    this._publishGeneration += 1
    this._hostRepoBaselineEncoded = null
    this._hostLocalOriginEncoded = null
    this.hostRecoveryBusy = false
    this._hostRepoBaselineSha = null
    this._githubHostLayoutWireIds.clear()
    this._omitHostKeymapSnapshotOnCommit = false
    this._hostSnapshotLoadError = null
    this._handledDraftIdentityKey = null
    this._githubDraftRecoveryDecisions.clear()
    this.hasPendingFirmwareRecovery = false
    this.hasStaleGithubBaseline = false
    this._firmwareRecoveryLoading = false
    this.legendHover = null
    this.source = null
    this.loadDisplayConfig()
    this.usbSelection = null
    this.usbStatus = null
    this.layoutDiscoveryInput = null
    this.sensorMetadata = []
    this.filesystemDocumentId = null
    this.filesystemRecovery = null
    this._filesystemRow = null
    this.filesystemVerifiedSave = false
    this.githubMeta = null
    this._dropUnavailableHostLayouts()
    this.clipboardOriginalSource = null
    this._baselineClipboardSource = null
    this.layerOperationSnapshot = null
    this._baselineLayerIds = []
    this._layerHistory = new WeakMap()
    this.layout = null
    this.layoutKeyboard = undefined
    this.baselineLayout = null
    this.baselineKeymap = null
    this.conditionalLayersUnparsed = false
    this.draftKeymap = null
    this.clearHistory()
    this.saving = false
    this.schemeMode = false
    this.triggerPick = null
    this.inspectorBusy = false
    this.comboMode = false
    this.activeComboId = null
    this.comboNotice = null
    this.saveNotice = null
  }

  /** Drop the loaded keymap after GitHub logout. Host layouts stay in the browser. */
  clearLoadedKeymap() {
    this.reset()
  }

  /** Reset singleton between vitest cases (no-op outside test/dev). */
  resetForTests() {
    if (import.meta.env.MODE !== 'test' && !import.meta.env.DEV) return
    this.reset()
    this._holdTapsOnNextUpdate = null
    this._rgbLayerRecipeOnNextUpdate = null
    this.definitions = null
    resetHostLayoutRegistry()
    this.hostLegend = standardHostLegendView()
    this.hostAssemblies = []
    this.hostLayoutRevision = 0
    this.hostDeliveredFingerprint = ''
    this.symbolAlignOn = true
    this.multilangView = false
    this.layerTonesOn = false
    this.layerView = standardLayerView()
    this.userLayouts = []
    this._failedHostLayoutIds.clear()
    this._failedHostSettingsOps.clear()
    this.hostProfilePrompt = null
    this.hostProfileNote = null
  }
}

for (const mod of [
  documentApi,
  filesystemDocument,
  persistDraft,
  selectKeyboardApi,
  publishBridge,
  hostLegendApi,
  hostRepo,
  hostEditUi,
  demoHost
]) {
  assignEditorApi(EditorState.prototype, mod as Record<string, unknown>, GETTER_NAMES)
}

export const editor = new EditorState()
