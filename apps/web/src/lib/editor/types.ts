import type { KeysymRejection, HostKeymapSnapshot, LayoutKey, ParsedKeymap, RepositoryKeymapMode, RepositoryJsonChoice, StudioRpcSelection } from '@keymap-editor/keymap-core'
import type { DemoHostLayoutSeed } from '../demo/host-seeds.js'
import type { HostLanguageId } from '../host-layout-store'
import type { FilesystemBaseline } from '../draft-storage'

export type HostSnapshotLoadError = 'unsupported_version' | 'invalid' | 'incompatible'

export type HostProfilePrompt =
  | { kind: 'save-as'; language: HostLanguageId; layoutId?: string }
  | { kind: 'copy'; language: HostLanguageId; layoutId?: string }
  | { kind: 'rename'; language: HostLanguageId; profileId?: string }
  | { kind: 'delete'; language: HostLanguageId; profileId?: string }

/** Armed host-level cell that receives glyphs from the inline symbol catalog. */
export type HostSymbolEditTarget = {
  language: HostLanguageId
  zmk: string
  level: number
}

/** Result of editing one host-layout level in KeyEditor. */
export type HostKeyLevelEditResult =
  | {
      ok: true
      keysym: string
      layoutId: string
      /** Base level is a non-character keysym — the key drops out of composition. */
      dropsFromCompose: boolean
    }
  | {
      ok: false
      reason: 'rejected' | 'unknown-key' | 'missing-layout' | 'no-target' | 'unicode-service-key'
      detail?: KeysymRejection
    }

export type SaveNotice = {
  kind: 'warning' | 'error'
  messages: string[]
  /** Optional help links for load/save warnings (e.g. Shield Wizard). */
  links?: Array<{ href: string; label: string }>
  /** Optional recovery action bar rendered inside the notice banner. */
  recovery?: 'stale-github-base'
}

export type GithubMeta = {
  repository: string
  branch: string
  headSha?: string
  keymapPath?: string
  ownershipMode?: RepositoryKeymapMode
  jsonChoice?: RepositoryJsonChoice
  jsonChoiceRequired?: boolean
}

/** Shared board payload present on every keymap-selection source. */
type KeyboardSelectionBase = {
  originalSource?: string | null
  displayConfig?: import('../display-combinations').DisplayConfigReport | null
  info?: unknown
  layoutDiscoveryInput?: import('../layout-discovery').LayoutDiscoveryInput
  layout?: LayoutKey[] | null
  /** Identity of the loaded geometry, independent of the firmware draft. */
  layoutKeyboard?: string
  keymap?: ParsedKeymap | null
  warnings?: string[]
  /** True when the user chose this load (picker action), not an automatic mount/effect. */
  userInitiated?: boolean
}

export type DemoKeyboardSelection = KeyboardSelectionBase & {
  source: 'demo'
  demo?: { id: string; name: string; variantKey?: string }
  /** Demo-only host layouts to open when the legend is still English-only. */
  demoHost?: DemoHostLayoutSeed[]
}

export type ClipboardKeyboardSelection = KeyboardSelectionBase & {
  source: 'clipboard'
  /** Pasted `.keymap` text for clipboard Copy (splice). */
  clipboardOriginalSource?: string | null
  clipboardInferredLayout?: boolean
}

export type GithubKeyboardSelection = KeyboardSelectionBase & {
  source: 'github'
  github: GithubMeta
  /**
   * Keep the live draft and Host legend when retargeting the same GitHub repo
   * (Create branch ≈ `git checkout -b`). Baseline becomes the loaded tip.
   */
  preserveSession?: boolean
  /**
   * Host snapshot from `host_keymap/snapshot.json` (GitHub). When present it
   * wins over IndexedDB for this keymap identity.
   */
  hostSnapshot?: HostKeymapSnapshot | null
  /** Repo snapshot was present but not applied (`unsupported_version` / `invalid`). */
  hostSnapshotError?: HostSnapshotLoadError
}

export type FilesystemKeyboardSelection = KeyboardSelectionBase & {
  source: 'filesystem'
  filesystem: { documentId: string; baseline: FilesystemBaseline }
}

export type LocalKeyboardSelection = KeyboardSelectionBase & {
  source: 'local'
}

export type UsbKeyboardSelection = KeyboardSelectionBase & StudioRpcSelection & {
  usb: { deviceName: string; isCurrent: () => boolean }
}

/** Keymap load/selection event stamped by its source. */
export type KeyboardSelection =
  | UsbKeyboardSelection
  | DemoKeyboardSelection
  | ClipboardKeyboardSelection
  | GithubKeyboardSelection
  | LocalKeyboardSelection
  | FilesystemKeyboardSelection

export type KeyboardSelectionSource = KeyboardSelection['source']

/**
 * Payload from a source picker before KeyboardPicker stamps `source` from the
 * live chip (GitHub/Local often omit `source`; Demo/Clipboard include it).
 */
export type KeymapPickerPayload =
  | UsbKeyboardSelection
  | DemoKeyboardSelection
  | ClipboardKeyboardSelection
  | FilesystemKeyboardSelection
  | (Omit<GithubKeyboardSelection, 'source'> & { source?: 'github' })
  | (Omit<LocalKeyboardSelection, 'source'> & { source?: 'local' })

/** Max draft snapshots kept for undo / redo. */
export const HISTORY_LIMIT = 50

/** Debounce for IndexedDB draft writes. */
export const PERSIST_DEBOUNCE_MS = 400
