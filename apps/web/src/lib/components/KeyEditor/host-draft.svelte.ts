import { hostLevels, keysymToGlyph, type HostLanguageId, type HostLegendView } from '@keymap-editor/keymap-core'
import { editor } from '../../editor.svelte'
import type { HostKeyEdit } from '../../editor/host-legend.svelte'

export function createHostDraft(view: HostLegendView, unicodeCount: () => number) {
  let edits = $state<HostKeyEdit[]>([])
  let pending = $state<{ edit: HostKeyEdit; required: string } | null>(null)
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

  function guard(edit: HostKeyEdit) {
    const { language, zmk, patch } = edit
    const required = editor.unicodeServiceRequirement({ language, zmk, level: 0 }, unicodeCount())
    if (!required || !patch[0] || patch[0] === (original(language, zmk)?.[0] ?? 'NoSymbol') ||
      keysymToGlyph(patch[0]) === required ||
      confirmed.get(keyId(edit)) === patch[0]) return false
    pending = { edit, required }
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
    const { edit } = pending
    pending = null
    if (override) {
      confirmed.set(keyId(edit), edit.patch[0])
      stage(edit)
    } else {
      // Keep restores the service key even after a previously confirmed override.
      const base = original(edit.language, edit.zmk)?.[0] ?? 'NoSymbol'
      stage({ ...edit, patch: { ...edit.patch, 0: base } })
    }
    return edit
  }

  return {
    levels, stage, resolve,
    get pending() { return pending },
    get count() { return count },
    get profileChanged() { return profileChanged },
    recheck: () => edits.some(guard),
    async apply() {
      if (pending || edits.some(guard)) return false
      if (!edits.length) return true
      if (profileChanged) return false
      const [first, ...rest] = edits
      const result = await editor.setHostKeyLevels(first.language, first.zmk, first.patch, rest)
      return result.ok
    }
  }
}

export type HostDraft = ReturnType<typeof createHostDraft>
