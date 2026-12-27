import { unicodeBindingCount, unicodeServiceCharacter } from '@keymap-editor/keymap-core'
import type { EditorState } from './state.svelte'
import type { HostSymbolEditTarget } from './types'

/** Draft bindings (layers, combos, sensors) that use `&uc`. */
export function unicodeKeyCount(this: EditorState): number {
  return this.draftKeymap ? unicodeBindingCount(this.draftKeymap) : 0
}

/**
 * Character the keymap's `&uc` keys need on this cell, when it applies:
 * the keymap uses `&uc`, the cell is the base (English) column's unshifted
 * level of a service key, and the cell is the one being armed.
 */
export function unicodeServiceRequirement(
  this: EditorState,
  target: HostSymbolEditTarget | null,
  count = this.unicodeKeyCount
): string | null {
  if (!target || count <= 0) return null
  if (target.language !== 'en') return null
  return unicodeServiceCharacter(target.zmk, target.level)
}
