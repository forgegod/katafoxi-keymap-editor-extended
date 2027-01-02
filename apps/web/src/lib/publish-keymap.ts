import {
  applyDisplayConfigPatch,
  assertPairedDisplayBindings,
  cloneParsedKeymap,
  encodeHostKeymapSnapshot,
  getSharpMipDisplayCatalog,
  isDisplayPresetAvailable,
  normalizeDisplayConfigPatch,
  planBoardPatch, type BoardPatch,
  planUnderglowPatch,
  type CompanionConfigPatch,
  type UnderglowPatch,
  type HostKeymapSnapshot,
  type LayoutKey,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { stagedDisplayPatch, type DisplayConfigReport, type StagedDisplayConfig } from './display-combinations'
import type { GithubMeta } from './editor.svelte.js'
import type { HostSnapshotLoadError } from './editor/types.js'
import type { KeyboardFilesResult } from './github/api.svelte.js'

const BRANCH_CHANGED_NOTICE = 'Branch changed on GitHub — reload'

export type PublishKeymapEditor = {
  saving: boolean
  readonly isDirty: boolean
  readonly isPublishDirty?: boolean
  readonly draftKeymap: unknown
  readonly stagedDisplayConfig?: StagedDisplayConfig | null
  readonly stagedBoard?: BoardPatch | null
  readonly stagedUnderglow?: UnderglowPatch | null
  displayConfig?: DisplayConfigReport | null
  readonly source: string | null
  githubMeta: GithubMeta | null
  layoutDiscoveryInput?: KeyboardFilesResult['layoutDiscoveryInput'] | null
  _baselineClipboardSource?: string | null
  layout: LayoutKey[] | null
  layoutKeyboard?: string
  beginPublish(): number
  captureLayerOperationSnapshot?(sentDraft: ParsedKeymap): boolean
  isPublishCurrent(
    token: number,
    source: string | null,
    github: GithubMeta | null
  ): boolean
  applyPublished(
    reloaded: ParsedKeymap,
    saveMeta?: unknown,
    sentDraft?: ParsedKeymap | null
  ): void
  applyReloadFailure(source: string | null): void
  applySaveFailure(data: unknown): void
  acceptHostRepoBaseline?(encoded?: string): void
  buildCurrentHostKeymapSnapshot?(): HostKeymapSnapshot | null
  retainHostSnapshotOmitWarning?(): void
  noteHostSnapshotLoad?(error: HostSnapshotLoadError): void
  _persistGithubHostCache?(): Promise<void>
}

export async function publishKeymap(
  editor: PublishKeymapEditor,
  handlers: {
    write: (sentDraft: ParsedKeymap, displayConfig?: CompanionConfigPatch) => Promise<unknown>
    reload: () => Promise<
      Pick<KeyboardFilesResult, 'keymap'> &
        { originalSource?: string } & Partial<Pick<KeyboardFilesResult, 'layoutDiscoveryInput' | 'layout' | 'headSha' | 'keymapPath' | 'ownershipMode' | 'jsonChoiceRequired' | 'displayConfig' | 'layoutKeyboard'>>
    >
  }
): Promise<boolean> {
  if (editor.source === 'usb') return false
  const publishDirty =
    typeof editor.isPublishDirty === 'boolean' ? editor.isPublishDirty : editor.isDirty
  if (editor.saving || !publishDirty || !editor.draftKeymap) return false
  editor.saving = true
  const token = editor.beginPublish()
  const sourceAtStart = editor.source
  const githubAtStart = editor.githubMeta
  const hostSnapshot = editor.buildCurrentHostKeymapSnapshot?.() ?? null
  const committedHostBaseline =
    hostSnapshot != null ? encodeHostKeymapSnapshot(hostSnapshot) : undefined
  const sentDraft = cloneParsedKeymap(editor.draftKeymap as ParsedKeymap)
  editor.captureLayerOperationSnapshot?.(sentDraft)
  try {
    const staged = editor.stagedDisplayConfig
    let patch: CompanionConfigPatch | undefined
    if (staged) {
      const report = editor.displayConfig
      if (sourceAtStart !== 'github' || !report?.supported || !report.confPath) {
        throw new Error('Cannot publish this staged display configuration.')
      }
      const catalog = getSharpMipDisplayCatalog()
      const selected = [[staged.centralPresetId, 'central'], [staged.peripheralPresetId, 'peripheral']] as const
      if (selected.some(([id, role]) => id !== null && !catalog.presets.some(preset =>
        preset.id === id && preset.role === role && isDisplayPresetAvailable(preset)
      ))) {
        throw new Error('Cannot publish an unavailable display preset.')
      }
      try {
        if (staged.pairedPresetId !== undefined) {
          if (staged.durationMs != null) throw new Error('Paired themes cannot set an artwork duration.')
          assertPairedDisplayBindings(sentDraft)
        }
        patch = normalizeDisplayConfigPatch(stagedDisplayPatch(report.confPath, staged))
        applyDisplayConfigPatch(catalog, (report.confLines ?? []).join('\n'), patch)
      } catch (error) {
        editor.applySaveFailure({ errors: [error instanceof Error ? error.message : 'Invalid display configuration.'] })
        return false
      }
    }
    const underglow = editor.stagedUnderglow
    if (underglow) {
      const report = editor.displayConfig
      if (sourceAtStart !== 'github' || !report?.confPath || !report.underglow?.ledStrip) {
        editor.applySaveFailure({ errors: ['Cannot publish underglow settings without a GitHub companion .conf and LED strip support.'] })
        return false
      }
      try {
        planUnderglowPatch(report.underglow.confLines.join('\n'), underglow,
          report.underglow.rgbSlots, report.underglow.inheritedLines.join('\n'))
      } catch (error) {
        editor.applySaveFailure({ errors: [(error as Error).message] })
        return false
      }
      patch = { confPath: report.confPath, ...patch, underglow }
    }
    const board = editor.stagedBoard
    if (board) {
      const report = editor.displayConfig
      try {
        if (sourceAtStart !== 'github' || !report?.confPath || !report.board) {
          throw new Error('Cannot publish board settings without a matching GitHub companion .conf.')
        }
        planBoardPatch(report.board.lines.join('\n'), board, report.board.defaults, underglow ?? undefined)
        patch = { confPath: report.confPath, ...patch, board }
      } catch (error) {
        editor.applySaveFailure({ errors: [(error as Error).message] })
        return false
      }
    }
    const saveMeta = patch ? await handlers.write(sentDraft, patch) : await handlers.write(sentDraft)
    try {
      const reloaded = await handlers.reload()
      if (!editor.isPublishCurrent(token, sourceAtStart, githubAtStart)) {
        return false
      }
      if (githubAtStart?.keymapPath && reloaded.keymapPath !== githubAtStart.keymapPath) throw new Error('Reloaded a different selected keymap')
      const receipt = saveMeta as { hostWritesOmitted?: boolean; hostSnapshotError?: HostSnapshotLoadError } | null
      if (receipt?.hostWritesOmitted) editor.noteHostSnapshotLoad?.(receipt.hostSnapshotError ?? 'incompatible')
      if (reloaded.layout) {
        editor.layout = reloaded.layout
        editor.layoutKeyboard = reloaded.layoutKeyboard
      }
      if (reloaded.headSha && editor.githubMeta) {
        editor.githubMeta = {
          ...editor.githubMeta,
          headSha: reloaded.headSha,
          ...(reloaded.ownershipMode ? { ownershipMode: reloaded.ownershipMode } : {}),
          ...(reloaded.jsonChoiceRequired !== undefined ? { jsonChoiceRequired: reloaded.jsonChoiceRequired } : {}),
          jsonChoice: undefined
        }
      }
      editor.displayConfig = reloaded.displayConfig ?? null
      if (sourceAtStart === 'github') editor.layoutDiscoveryInput = reloaded.layoutDiscoveryInput ?? null
      editor._baselineClipboardSource = reloaded.layoutDiscoveryInput?.code ?? reloaded.originalSource ?? null
      editor.applyPublished(reloaded.keymap, saveMeta, sentDraft)
      if (committedHostBaseline !== undefined && !receipt?.hostWritesOmitted) {
        editor.acceptHostRepoBaseline?.(committedHostBaseline)
      }
      editor.retainHostSnapshotOmitWarning?.()
      if (receipt?.hostWritesOmitted) await editor._persistGithubHostCache?.()
      return true
    } catch {
      if (!editor.isPublishCurrent(token, sourceAtStart, githubAtStart)) {
        return false
      }
      editor.applyReloadFailure(sourceAtStart)
      return false
    }
  } catch (err) {
    if (!editor.isPublishCurrent(token, sourceAtStart, githubAtStart)) {
      return false
    }
    const requestErr = err as { response?: { status?: number; data?: unknown } }
    if (requestErr.response?.status === 409) {
      editor.applySaveFailure({ errors: [BRANCH_CHANGED_NOTICE] })
    } else {
      editor.applySaveFailure(requestErr.response?.data ?? null)
    }
    return false
  } finally {
    if (editor.isPublishCurrent(token, sourceAtStart, githubAtStart)) {
      editor.saving = false
    }
  }
}
