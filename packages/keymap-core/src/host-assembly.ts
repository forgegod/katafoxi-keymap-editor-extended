import { cloneHostColumns, cloneHostLegendView } from './host-legend-view.js'
import type { HostLegendView } from './types.js'

/** How many remembered column sets one keyboard keeps. */
export const HOST_ASSEMBLY_LIMIT = 8
export const HOST_ASSEMBLY_LABEL_LIMIT = 32
export const HOST_OS_TAGS = ['win', 'linux', 'macos', 'any'] as const
export type HostOsTag = typeof HOST_OS_TAGS[number]

export interface HostAssemblyMetadata {
  label?: string
  osTag?: HostOsTag
}

/** Missing fields are the legacy format. Invalid metadata must fail closed on GitHub. */
export function parseHostAssemblyMetadata(raw: { label?: unknown; osTag?: unknown }): HostAssemblyMetadata | null {
  const { label, osTag } = raw
  if (label !== undefined && (typeof label !== 'string' || !label.trim() ||
      label.length > HOST_ASSEMBLY_LABEL_LIMIT || /[\x00-\x1f\x7f]/.test(label))) return null
  if (osTag !== undefined && !HOST_OS_TAGS.some(tag => tag === osTag)) return null
  return {
    ...(label !== undefined ? { label } : {}),
    ...(osTag !== undefined ? { osTag: osTag as HostOsTag } : {})
  }
}

/** Legacy browser rows have only id and view. Keep metadata on the chip
 * until the assembly becomes the live (and potentially published) view. */
export interface HostAssembly extends HostAssemblyMetadata {
  id: string
  view: HostLegendView
}

export function hostAssemblyFromView(id: string, source: HostLegendView): HostAssembly {
  return { id, ...parseHostAssemblyMetadata(source), view: cloneHostColumns(source) }
}

export function hostAssemblyView(item: HostAssembly): HostLegendView {
  return { ...item.view, ...parseHostAssemblyMetadata(item) }
}

export function cloneHostAssembly(item: HostAssembly): HostAssembly {
  return { id: item.id, ...parseHostAssemblyMetadata(item), view: cloneHostLegendView(item.view) }
}

export interface HostAssemblyColumnLabel {
  languageName: string
  layoutName: string
}

/**
 * Accessible name for a remembered legend view.
 * The chip draws a flag and the short layout name; this string qualifies a
 * repeated name with the language (`English System + Russian System`).
 * Unique layout names stay as they are (`System + typewriter`).
 */
export function hostAssemblyName(columns: readonly HostAssemblyColumnLabel[]): string {
  const labels = columns.map(column => column.layoutName.trim() || column.languageName.trim())
  const folded = labels.map(label => label.toLocaleLowerCase('en'))
  if (folded.length === new Set(folded).size) return labels.join(' + ')
  return columns
    .map(column => {
      const language = column.languageName.trim()
      const layout = column.layoutName.trim()
      if (!layout || layout.toLocaleLowerCase('en') === language.toLocaleLowerCase('en')) {
        return language || layout
      }
      return `${language} ${layout}`.trim()
    })
    .join(' + ')
}
