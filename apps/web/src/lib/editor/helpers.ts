import {
  hostLanguageName,
  type LayerHoverOrigin,
  type LegendHover,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import type { HostLanguageId } from '../host-layout-store'

export function pairedImportNames(
  description: string,
  caps: HostLanguageId,
  stem: string
): { baseName: string; capsName: string } {
  const parts = description.split(/\s+\+\s+/)
  if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
    return { baseName: parts[0].trim(), capsName: parts.slice(1).join(' + ').trim() }
  }
  return {
    baseName: description.trim() || stem,
    capsName: hostLanguageName(caps)
  }
}

export function extractErrorMessages(data: unknown): string[] {
  if (
    data &&
    typeof data === 'object' &&
    Array.isArray((data as { errors?: unknown }).errors)
  ) {
    return (data as { errors: unknown[] }).errors.map(String)
  }
  return ['Save failed.']
}

const LETTER_KEYCODE = /^[A-Z]$/

/** Index of the host-legend sample key: `&kp E` on layer0, else the first letter `&kp`. */
export function hostLegendAnchorIndex(keymap: ParsedKeymap | null | undefined): number {
  const layer0 = keymap?.layers[0]
  if (!layer0 || layer0.length === 0) return 0
  const eAt = layer0.findIndex(
    node => node.value === '&kp' && String(node.params[0]?.value ?? '') === 'E'
  )
  if (eAt >= 0) return eAt
  const letterAt = layer0.findIndex(
    node =>
      node.value === '&kp' &&
      LETTER_KEYCODE.test(String(node.params[0]?.value ?? ''))
  )
  return letterAt >= 0 ? letterAt : 0
}

export function withLayerHoverOrigin(hover: LegendHover, origin: LayerHoverOrigin): LegendHover {
  return hover.kind === 'layer' || hover.kind === 'layers' ? { ...hover, origin } : hover
}

export function legendHoverTargetsLayer(hover: LegendHover | null, layer: number): boolean {
  if (hover?.kind === 'layer') return hover.layer === layer
  return hover?.kind === 'layers' && (hover.source === layer || hover.layers.includes(layer))
}

/** The same layer can highlight different surfaces depending on its origin. */
export function legendHoversEqual(
  current: LegendHover | null,
  next: LegendHover | null
): boolean {
  if (current === next) return true
  if (!current || !next) return false
  if (current.kind !== next.kind) return false
  if (current.kind === 'layer' && next.kind === 'layer') {
    return current.layer === next.layer && current.origin === next.origin
  }
  if (current.kind === 'layers' && next.kind === 'layers') {
    if (current.source !== next.source || current.origin !== next.origin) return false
    if (current.layers.length !== next.layers.length) return false
    return current.layers.every((layer, i) => layer === next.layers[i])
  }
  return true
}
