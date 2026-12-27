import { catalogLayoutsForLanguage, primarySystemLayoutId } from './host-layout-catalog.js'
import { standardHostLegendView } from './host-legend-presets.js'
import {
  ADDABLE_HOST_LANGUAGE_IDS,
  hostLanguageName,
  isAddableHostLanguage,
  type HostLanguageId
} from './host-languages.js'
import type { HostColumn, HostLegendView } from './types.js'

export { standardHostLegendView }

/** Shallow clone of columns / keycap so callers can mutate safely. */
export function cloneHostLegendView(view: HostLegendView): HostLegendView {
  return {
    columns: view.columns.map(column => ({ ...column })),
    open: view.open,
    ...(view.label !== undefined ? { label: view.label } : {}),
    ...(view.osTag !== undefined ? { osTag: view.osTag } : {}),
    ...(view.keycap ? { keycap: [...view.keycap] } : {})
  }
}

/** Assembly metadata describes only the saved column configuration. */
export function cloneHostColumns(view: HostLegendView): HostLegendView {
  const copy = cloneHostLegendView(view)
  delete copy.label
  delete copy.osTag
  return copy
}

/** Languages drawn on the keycap, oldest first. At most two, and only visible columns. */
export function hostKeycapLanguages(view: HostLegendView): HostLanguageId[] {
  const columns = new Map(view.columns.map(column => [column.language, column]))
  const raw = view.keycap ?? derivedKeycap(view)
  return raw.filter(language => columns.get(language)?.visible === true).slice(-2)
}

function shownKeycap(view: HostLegendView): HostLanguageId[] {
  return hostKeycapLanguages(view)
}

/** Legacy pair: the visible base, then the open language when that column is visible. */
function derivedKeycap(view: HostLegendView): HostLanguageId[] {
  const derived: HostLanguageId[] = []
  const base = view.columns[0]
  if (base?.visible) derived.push(base.language)
  if (view.open && view.open !== base?.language) {
    const extra = view.columns.find(column => column.language === view.open)
    if (extra?.visible) derived.push(view.open)
  }
  return derived
}

/**
 * Put `language` on the keycap.
 * Two slots. When both are full and English is one of them, a national language
 * replaces the other national. Otherwise the oldest glyph set leaves.
 */
function placeOnKeycap(view: HostLegendView, language: HostLanguageId): HostLanguageId[] {
  const base = view.columns[0]?.language
  let keycap = shownKeycap(view).filter(id => id !== language)
  if (keycap.length >= 2) {
    if (base != null && keycap.includes(base) && language !== base) {
      keycap = keycap.filter(id => id === base)
    } else {
      keycap = keycap.slice(-1)
    }
  }
  keycap.push(language)
  return keycap
}

function columnOf(view: HostLegendView, language: HostLanguageId): HostColumn | undefined {
  return view.columns.find(column => column.language === language)
}

export interface HostLegendColumn {
  language: HostLanguageId
  layoutId: string
  /** Eye state of the column itself, before the base/extra rule. */
  visible: boolean
  /** Drawn on the keycap. */
  shown: boolean
  /** Include the language in the composed legend, retaining the base as a reference. */
  wide: boolean
  altGr: boolean
  altGrShift: boolean
}

/** Base column, then the other languages in view order. */
export function hostLegendColumns(view: HostLegendView): HostLegendColumn[] {
  const onKeycap = new Set(shownKeycap(view))
  return view.columns.map((column, index): HostLegendColumn => {
    const shown = onKeycap.has(column.language)
    return {
      language: column.language,
      layoutId: column.layoutId,
      visible: column.visible,
      shown,
      wide: index === 0 || shown,
      altGr: column.altGr,
      altGrShift: column.altGrShift
    }
  })
}

/** Languages that can still be added after the open columns, A–Z by English name. */
export function hostLanguagesAvailable(view: HostLegendView): HostLanguageId[] {
  const used = new Set(view.columns.map(column => column.language))
  return ADDABLE_HOST_LANGUAGE_IDS.filter(language => !used.has(language)).sort((a, b) =>
    hostLanguageName(a).localeCompare(hostLanguageName(b), 'en')
  )
}

/** Swap an extra language for another unused one. Keeps the slot order. */
export function replaceHostLanguage(
  view: HostLegendView,
  from: HostLanguageId,
  to: HostLanguageId
): HostLegendView {
  if (from === to || !isAddableHostLanguage(from) || !isAddableHostLanguage(to)) {
    return view
  }
  if (!hostLanguagesAvailable(view).includes(to)) return view
  const layoutId = primarySystemLayoutId(to)
  if (!layoutId) return view
  const next = cloneHostColumns(view)
  const slot = next.columns.find(column => column.language === from)
  if (!slot || slot === next.columns[0]) return view
  slot.language = to
  slot.layoutId = layoutId
  if (next.open === from) next.open = to
  if (next.keycap) next.keycap = next.keycap.map(id => (id === from ? to : id))
  return next
}

/** Drop an extra language. The last remaining extra stays open. */
export function removeHostLanguage(
  view: HostLegendView,
  language: HostLanguageId
): HostLegendView {
  if (!isAddableHostLanguage(language)) return view
  const index = view.columns.findIndex(column => column.language === language)
  if (index <= 0) return view
  const next = cloneHostColumns(view)
  next.columns.splice(index, 1)
  if (next.keycap) next.keycap = next.keycap.filter(id => id !== language)
  if (next.open !== language) return next
  const fallback = next.columns.at(-1)
  if (!fallback || fallback === next.columns[0]) {
    next.open = null
    return next
  }
  fallback.visible = true
  next.open = fallback.language
  next.keycap = placeOnKeycap(next, fallback.language)
  return next
}

/** Open another language and draw it on the keycap. The install pair follows it. */
export function addHostLanguage(
  view: HostLegendView,
  language: HostLanguageId
): HostLegendView {
  if (!hostLanguagesAvailable(view).includes(language)) return view
  const layoutId = primarySystemLayoutId(language)
  if (!layoutId) return view
  const next = cloneHostColumns(view)
  next.columns.push({
    language,
    layoutId,
    visible: true,
    altGr: true,
    altGrShift: true
  })
  next.keycap = placeOnKeycap(next, language)
  next.open = language
  return next
}

/**
 * Eye toggles that language on the keycap. At most two languages are drawn.
 * Hiding the base keeps it as the ZMK reference. Showing a national language
 * makes it the install counterpart (`open`).
 */
export function toggleHostLanguage(
  view: HostLegendView,
  language: HostLanguageId
): HostLegendView {
  const column = columnOf(view, language)
  if (!column) return view
  const next = cloneHostColumns(view)
  const target = columnOf(next, language)!
  const base = next.columns[0]?.language
  if (shownKeycap(next).includes(language)) {
    target.visible = false
    next.keycap = shownKeycap(next).filter(id => id !== language)
    if (next.open === language) {
      const other = [...next.keycap].reverse().find(id => id !== base)
      if (other) next.open = other
    }
    return next
  }
  target.visible = true
  next.keycap = placeOnKeycap(next, language)
  if (language !== base) next.open = language
  return next
}

export function setHostColumnAlt(
  view: HostLegendView,
  language: HostLanguageId,
  field: 'altGr' | 'altGrShift',
  on: boolean
): HostLegendView {
  const column = columnOf(view, language)
  if (!column || column[field] === on) return view
  const next = cloneHostColumns(view)
  columnOf(next, language)![field] = on
  return next
}

/** Replace the layout of one language column, including a collapsed one. */
export function assignHostLanguageLayout(
  current: HostLegendView,
  language: HostLanguageId,
  layoutId: string
): HostLegendView {
  const column = columnOf(current, language)
  if (!column || column.layoutId === layoutId) return current
  const next = cloneHostColumns(current)
  columnOf(next, language)!.layoutId = layoutId
  return next
}

/** Only offer substitutions for known system profiles with a macOS equivalent. */
export function macOsBuiltinReplacements(view: HostLegendView) {
  return view.columns.flatMap(({ language, layoutId }) => {
    const builtins = catalogLayoutsForLanguage(language)
    if (!builtins.some(choice => choice.id === layoutId)) return []
    const mac = builtins.find(choice => choice.osTag === 'macos')
    return mac && mac.id !== layoutId ? [mac] : []
  })
}

/** Column choices and the languages drawn on the key. Layout tables are not compared. */
export function sameHostLegendView(left: HostLegendView, right: HostLegendView): boolean {
  if (left.label !== right.label || left.osTag !== right.osTag) return false
  if (left.open !== right.open) return false
  if (left.columns.length !== right.columns.length) return false
  for (let index = 0; index < left.columns.length; index++) {
    const a = left.columns[index]
    const b = right.columns[index]
    if (
      a.language !== b.language ||
      a.layoutId !== b.layoutId ||
      a.visible !== b.visible ||
      a.altGr !== b.altGr ||
      a.altGrShift !== b.altGrShift
    ) {
      return false
    }
  }
  const leftCap = shownKeycap(left)
  const rightCap = shownKeycap(right)
  if (leftCap.length !== rightCap.length) return false
  return leftCap.every((language, index) => language === rightCap[index])
}
