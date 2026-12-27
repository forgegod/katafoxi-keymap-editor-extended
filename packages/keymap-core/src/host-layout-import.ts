/**
 * Detect host layout formats and import layouts from xkb symbols files.
 * Includes resolve against vendored modules (`us`, `ru`, `latin`, …).
 * When the include names this file (`ru.xkb` + `include "ru(common)"`)
 * and the section exists here, that local section wins.
 */

import { HOST_LANGUAGES } from './host-languages.js'
import { hostLayoutFromSymbols, type HostLayout } from './host-layout.js'
import { SYSTEM_LATIN_SYMBOLS } from './system-latin-symbols.js'
import { SYSTEM_US_XKB_SYMBOLS } from './system-us-xkb-symbols.js'

type LayoutDetection =
  | { format: 'xkb' | 'klc' | 'keylayout'; by: 'content' | 'extension' }
  | { error: string }

/** Identify a candidate reader. Only that reader can validate the complete layout. */
export function detectHostLayoutFormat(text: string, fileName = ''): LayoutDetection {
  if (!text.trim()) return { error: 'Choose a non-empty layout file or paste its contents.' }

  // Ignore format names in comments, layout names and quoted descriptions.
  const source = text.replace(/<!--.*?(?:-->|$)|\/\*.*?(?:\*\/|$)|\/\/[^\r\n]*|"[^"\r\n]*"|'[^'\r\n]*'/gs, ' ')
  const xml = /<(?:keyboard|keyMapSet)\b/.test(source) ||
    (/<\?xml\b/.test(source) && /<modifierMap\b|<!DOCTYPE\s+keyboard\b/.test(source))
  const klc = /^[ \t\uFEFF]*(?:KBD|LAYOUT|SHIFTSTATE|DEADKEY)\b/m.test(source)
  const xkb = /\bxkb_symbols\b|\bkey\s*</.test(source)
  if (Number(xml) + Number(klc) + Number(xkb) > 1) {
    return { error: 'Found multiple formats. Choose a file or paste text containing only one layout format.' }
  }
  if (xml) return { format: 'keylayout', by: 'content' }
  if (klc) return { format: 'klc', by: 'content' }
  if (xkb) return { format: 'xkb', by: 'content' }

  const extension = /\.([^.]+)$/.exec(fileName)?.[1].toLowerCase()
  if (extension === 'xkb' || extension === 'klc' || extension === 'keylayout') {
    return { format: extension, by: 'extension' }
  }
  return { error: 'Unsupported layout. Choose or paste XKB symbols, a Windows .klc file or macOS .keylayout XML.' }
}

export interface HostLayoutFromXkbOptions {
  fileName: string
  /** Append-only bag for multi-group keys (cycles throw under strictIncludes). */
  warnings?: string[]
}

let vendoredXkbFilesCache: Record<string, string> | undefined

function vendoredXkbFiles(): Record<string, string> {
  if (vendoredXkbFilesCache) return vendoredXkbFilesCache
  const files: Record<string, string> = {
    latin: SYSTEM_LATIN_SYMBOLS,
    us: SYSTEM_US_XKB_SYMBOLS
  }
  for (const language of HOST_LANGUAGES) {
    if (files[language.xkbModule] == null) files[language.xkbModule] = language.symbols
  }
  vendoredXkbFilesCache = files
  return files
}

function fileIdFromName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName
  return base.replace(/\.(xkb|txt)$/i, '') || base
}

/**
 * Parse one section. Unresolvable `include` throws and names the include.
 * Known non-character modules (`level3`, `eurosign`, `nbsp`, `kpdl`) are
 * skipped with a warning instead of failing the import.
 */
export function hostLayoutFromXkb(
  text: string,
  section: string,
  options: HostLayoutFromXkbOptions
): HostLayout {
  const files = vendoredXkbFiles()
  const fileId = fileIdFromName(options.fileName)
  return hostLayoutFromSymbols(text, section, `xkb:${fileId}:${section}`, files, {
    fileId,
    strictIncludes: true,
    warnings: options.warnings
  })
}

export { parseKeylayout } from './keylayout-read.js'
