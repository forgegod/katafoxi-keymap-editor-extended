import {
  BONGO_CAT_STYLE_REQUIREMENT,
  applyDisplayConfigPatch,
  cloneParsedKeymap,
  emitCentralStyleKconfig,
  encodeHostKeymapSnapshot,
  findIncompatibleCentralStyleForBongoCat,
  getManagedCentralDisplayKconfigSymbols,
  getSharpMipDisplayCatalog,
  isCentralStyleAvailable,
  isDisplayPresetAvailable,
  isKconfigSymbolEnabled,
  SHARP_MIP_BONGO_CAT_PRESET_ID,
  SHARP_MIP_BONGO_CAT_SYMBOL,
  type DisplayConfigPatch,
  type HostKeymapSnapshot,
  type LayoutKey,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import type { DisplayConfigReport, StagedDisplayConfig } from './display-combinations'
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
  displayConfig?: DisplayConfigReport | null
  readonly source: string | null
  githubMeta: GithubMeta | null
  layout: LayoutKey[] | null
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
    write: (sentDraft: ParsedKeymap, displayConfig?: DisplayConfigPatch) => Promise<unknown>
    reload: () => Promise<
      Pick<KeyboardFilesResult, 'keymap'> &
        Partial<Pick<KeyboardFilesResult, 'layout' | 'headSha' | 'keymapPath' | 'ownershipMode' | 'jsonChoiceRequired' | 'displayConfig'>>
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
    let patch: DisplayConfigPatch | undefined
    if (staged?.pairedPresetId !== undefined) {
      const report = editor.displayConfig
      if (sourceAtStart !== 'github' || !report?.supported || !report.confPath ||
          staged.centralPresetId || staged.peripheralPresetId || staged.centralStyle ||
          staged.durationMs != null || staged.options.durationMs !== undefined) {
        throw new Error('Cannot publish this staged paired display configuration.')
      }
      patch = {
        confPath: report.confPath, pairedPresetId: staged.pairedPresetId,
        inverted: staged.options.inverted, rotate180: staged.options.rotate180
      }
      // Validate against the bundled catalog again before sending a structured patch.
      applyDisplayConfigPatch(getSharpMipDisplayCatalog(), (report.confLines ?? []).join('\n'), patch)
    } else if (staged) {
      const report = editor.displayConfig
      const { centralPresetId, peripheralPresetId, centralStyle, options } = staged
      const presetId = peripheralPresetId ?? centralPresetId
      if (sourceAtStart !== 'github' || !report?.supported || !report.confPath || (!presetId && !centralStyle)) {
        throw new Error('Cannot publish this staged display configuration.')
      }

      const catalog = getSharpMipDisplayCatalog()
      const selected = [[centralPresetId, 'central'], [peripheralPresetId, 'peripheral']] as const
      if (selected.some(([id, role]) => id !== null && !catalog.presets.some(preset =>
        preset.id === id && preset.role === role && isDisplayPresetAvailable(preset)
      ))) {
        throw new Error('Cannot publish an unavailable display preset.')
      }
      let emittedCentralLines: string[] = []
      if (centralStyle) {
        const style = catalog.centralStyles?.find(entry => entry.id === centralStyle.styleId)
        if (!style || !isCentralStyleAvailable(style)) {
          throw new Error('Cannot publish an unavailable central display style.')
        }
        const primaryPreset = presetId ? catalog.presets.find(preset => preset.id === presetId) : undefined
        emittedCentralLines = emitCentralStyleKconfig(style, {
          addonIds: centralStyle.addonIds,
          styleOptions: centralStyle.styleOptions,
          addonOptions: centralStyle.addonOptions,
          inverted: !presetId || (!primaryPreset?.supportsInvert && style.supportsInvert) ? options.inverted : undefined,
          rotate180: !presetId ? options.rotate180 : undefined
        })
      }
      const managedCentral = centralStyle ? new Set(getManagedCentralDisplayKconfigSymbols(catalog)) : null
      const baseConfLines = (report.confLines ?? []).filter(line => {
        if (!managedCentral) return true
        const match = /^\s*(CONFIG_[A-Z0-9_]+)\s*=/.exec(line)
        return !match || !managedCentral.has(match[1])
      })
      const effectiveConf = [
        ...baseConfLines,
        ...emittedCentralLines,
        ...(centralPresetId === SHARP_MIP_BONGO_CAT_PRESET_ID ? [`${SHARP_MIP_BONGO_CAT_SYMBOL}=y`] : [])
      ]
      if (isKconfigSymbolEnabled(effectiveConf, SHARP_MIP_BONGO_CAT_SYMBOL) &&
          findIncompatibleCentralStyleForBongoCat(catalog, effectiveConf)) {
        editor.applySaveFailure({ errors: [BONGO_CAT_STYLE_REQUIREMENT] })
        return false
      }

      patch = {
        confPath: report.confPath,
        ...(presetId ? { presetId } : {}),
        ...(peripheralPresetId && centralPresetId ? { centralPresetId } : {}),
        ...(centralStyle ? {
          centralStyleId: centralStyle.styleId,
          ...(centralStyle.addonIds.length > 0 ? { centralAddonIds: centralStyle.addonIds } : {}),
          ...(centralStyle.styleOptions ? { centralStyleOptions: centralStyle.styleOptions } : {}),
          ...(centralStyle.addonOptions ? { centralAddonOptions: centralStyle.addonOptions } : {})
        } : {}),
        ...options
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
