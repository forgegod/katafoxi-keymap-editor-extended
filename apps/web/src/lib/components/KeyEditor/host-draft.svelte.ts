import { hostLevels, keysymToGlyph, type HostLanguageId, type HostLegendView } from '@keymap-editor/keymap-core'
import { editor } from '../../editor.svelte'
import type { HostKeyEdit } from '../../editor/host-legend.svelte'

export function createHostDraft(view: HostLegendView, unicodeCount: () => number) {
  let edits = $state<HostKeyEdit[]>([])
  let pending = $state<{ edit: HostKeyEdit; required: string; recheck: boolean } | null>(null)
  const confirmed = new Map<string, string>()
  const keyId = ({ language, zmk }: HostKeyEdit) => `${language}:${zmk}`
  const count = $derived(edits.reduce((n, edit) => n + Object.keys(edit.patch).length, 0))
  const profileChanged = $derived(edits.some(({ language }) =>
    editor.activeProfileId(language) !== view.columns.find(column => column.language === language)?.layoutId))

  function original(language: HostLanguageId, zmk: string) {
    const id = view.columns.find(column => column.language === language)?.layoutId
    return id ? hostLevels(id, zmk)?.keysyms : undefined
  }

  function levels(language: HostLanguageId, zmk: string) {
    const base = original(language, zmk)
    const patch = edits.find(edit => edit.language === language && edit.zmk === zmk)?.patch
    return [0, 1, 2, 3].map(i => patch?.[i] ?? base?.[i] ?? 'NoSymbol')
  }

  function guard(edit: HostKeyEdit, recheck = false) {
    const { language, zmk, patch } = edit
    const required = editor.unicodeServiceRequirement({ language, zmk, level: 0 }, unicodeCount())
    if (!required || !patch[0] || patch[0] === (original(language, zmk)?.[0] ?? 'NoSymbol') ||
      keysymToGlyph(patch[0]) === required ||
      confirmed.get(keyId(edit)) === patch[0]) return false
    pending = { edit, required, recheck }
    return true
  }

  function stage(edit: HostKeyEdit) {
    const { language, zmk } = edit
    const same = (item: HostKeyEdit) => item.language === language && item.zmk === zmk
    if (pending && same(pending.edit) && 0 in edit.patch) pending = null
    if (guard(edit)) return false
    const patch = { ...edits.find(same)?.patch, ...edit.patch }
    const base = original(language, zmk)
    for (const index of Object.keys(patch).map(Number)) {
      if (patch[index] === (base?.[index] ?? 'NoSymbol')) delete patch[index]
    }
    const id = keyId(edit)
    if (confirmed.get(id) !== patch[0]) confirmed.delete(id)
    edits = edits.filter(item => !same(item))
    if (Object.keys(patch).length) edits.push({ language, zmk, patch })
    return true
  }

  function resolve(override: boolean) {
    if (!pending) return
    const { edit, recheck } = pending
    pending = null
    if (override) {
      confirmed.set(keyId(edit), edit.patch[0])
      stage(edit)
    } else if (recheck) {
      // A new &uc binding was added after the OS edit. Keep the other levels.
      stage({ ...edit, patch: { 0: original(edit.language, edit.zmk)?.[0] ?? 'NoSymbol' } })
    } else {
      const { 0: _reserved, ...rest } = edit.patch
      if (Object.keys(rest).length) stage({ ...edit, patch: rest })
    }
    return edit
  }

  return {
    levels, stage, resolve,
    get pending() { return pending },
    get count() { return count },
    get profileChanged() { return profileChanged },
    recheck: () => edits.some(edit => guard(edit, true)),
    async apply() {
      if (pending || edits.some(edit => guard(edit, true))) return false
      if (!edits.length) return true
      if (profileChanged) return false
      const [first, ...rest] = edits
      const result = await editor.setHostKeyLevels(first.language, first.zmk, first.patch, rest)
      return result.ok
    }
  }
}

export type HostDraft = ReturnType<typeof createHostDraft>
