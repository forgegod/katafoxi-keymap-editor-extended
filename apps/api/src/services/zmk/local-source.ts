import fs from 'node:fs'
import path from 'node:path'
import {
  buildKeymapCode,
  InfoValidationError,
  isPrimaryKeymapJson,
  isUserKeymapFilename,
  matchingInfoJsonFilename,
  parseDtsKeymap, hydrateDtsDefinitions, withTemplateHoldTapProtection,
  parseKeymap,
  pickInfoLayout,
  validateLayoutInfoJson,
  type BuildKeymapCodeResult,
  type LayoutKey,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { config } from '../../config.js'

const EMPTY_KEYMAP = {
  keyboard: 'unknown',
  keymap: 'unknown',
  layout: 'unknown',
  layer_names: ['default'],
  layers: [[]] as string[][]
}

function matchingInfoPath(keymapFile: string): string | null {
  const filename = matchingInfoJsonFilename(keymapFile)
  return filename ? `config/${filename}` : null
}

function missingLayoutInfo(): Error & { code: 'ENOENT' } {
  return Object.assign(new Error('Layout info.json not found'), { code: 'ENOENT' as const })
}

function readLayoutFile(filePath: string, kind: 'shared' | 'named') {
  const source = fs.readFileSync(path.join(config.ZMK_CONFIG_PATH, filePath), 'utf8')
  let info: unknown
  try {
    info = JSON.parse(source)
  } catch (error) {
    if (error instanceof SyntaxError) throw new InfoValidationError(['Layout file must contain valid JSON'], filePath)
    throw error
  }
  return validateLayoutInfoJson(info, { kind, path: filePath })
}

function readLayoutInfo(): unknown {
  try {
    return readLayoutFile('config/info.json', 'shared')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }

  const keymapFile = findKeymapFile()
  if (keymapFile) {
    const fallbackPath = matchingInfoPath(keymapFile)
    if (fallbackPath) {
      try {
        const info = readLayoutFile(fallbackPath, 'named')
        if (info !== null) return info
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
    }
  }

  throw missingLayoutInfo()
}

export function loadLayoutWithInfo() {
  const info = readLayoutInfo()
  return { layout: pickInfoLayout(info).layout, info }
}

export function loadLayout(layoutName?: string): LayoutKey[] {
  return pickInfoLayout(readLayoutInfo(), { layoutName }).layout
}

function findKeymapFile(): string | null {
  const dir = path.join(config.ZMK_CONFIG_PATH, 'config')
  if (!fs.existsSync(dir)) return null
  const files = fs.readdirSync(dir)
  return files.find(file => isUserKeymapFilename(file)) ?? null
}

function findKeymapTemplateFile(): string | null {
  const dir = path.join(config.ZMK_CONFIG_PATH, 'config')
  if (!fs.existsSync(dir)) return null
  const files = fs.readdirSync(dir)
  return (
    files.find(file => file.toLowerCase().endsWith('.keymap.template')) ?? null
  )
}

type LocalKeymap = ParsedKeymap & { originalSource?: string }

function readTemplate(): string | undefined {
  const file = findKeymapTemplateFile()
  return file ? fs.readFileSync(path.join(config.ZMK_CONFIG_PATH, 'config', file), 'utf8') : undefined
}

function loadKeymapFromDts(template?: string): LocalKeymap | null {
  const keymapFile = findKeymapFile()
  if (!keymapFile) return null
  const source = fs.readFileSync(
    path.join(config.ZMK_CONFIG_PATH, 'config', keymapFile),
    'utf8'
  )
  let keyboard = 'unknown'
  try {
    const info = readLayoutInfo() as { id?: string; name?: string }
    keyboard = info.id || info.name || keyboard
  } catch {
    /* ignore */
  }
  const raw = parseDtsKeymap(source, {
    keyboard,
    keymap: keymapFile.replace(/\.keymap$/i, ''),
    layout: 'LAYOUT'
  })
  return { ...parseKeymap(withTemplateHoldTapProtection(raw, template)), originalSource: source }
}

export function loadKeymap(): LocalKeymap {
  const template = readTemplate()
  const keymapPath = path.join(config.ZMK_CONFIG_PATH, 'config', 'keymap.json')
  if (fs.existsSync(keymapPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(keymapPath, 'utf8'))
      if (isPrimaryKeymapJson(parsed)) {
        const keymap = parseKeymap(parsed)
        try {
          const fromDts = loadKeymapFromDts(template)
          if (fromDts) {
            const hydrated = hydrateDtsDefinitions(keymap, fromDts, template)
            hydrated.holdTaps ??= []
            hydrated.sensorBindings ??= fromDts.sensorBindings ?? []
            return { ...hydrated, originalSource: fromDts.originalSource }
          }
        } catch { /* A missing or unreadable companion cannot supply source proof. */ }
        return keymap
      }
    } catch {
      /* fall through to .keymap */
    }
  }
  const fromDts = loadKeymapFromDts(template)
  if (fromDts) return fromDts
  return parseKeymap(EMPTY_KEYMAP)
}

export function saveLocalKeymap(
  keymap: ParsedKeymap
): Pick<BuildKeymapCodeResult, 'mode' | 'warnings'> {
  // The raw baseline is transport metadata and must never enter keymap.json.
  if ('originalSource' in keymap) {
    const { originalSource: _source, ...model } = keymap
    keymap = model
  }
  const keymapDir = path.join(config.ZMK_CONFIG_PATH, 'config')
  const keymapFile = findKeymapFile()
  if (!keymapFile) {
    throw new Error('No .keymap file in zmk-config/config')
  }

  const layout = loadLayout()
  const keymapPath = path.join(keymapDir, keymapFile)
  const originalSource = fs.existsSync(keymapPath)
    ? fs.readFileSync(keymapPath, 'utf8')
    : undefined

  const built = buildKeymapCode(layout, keymap, { template: readTemplate(), originalSource })

  if (!fs.existsSync(keymapDir)) fs.mkdirSync(keymapDir, { recursive: true })
  fs.writeFileSync(path.join(keymapDir, 'keymap.json'), built.json)
  fs.writeFileSync(keymapPath, built.code)

  return { mode: built.mode, warnings: built.warnings }
}
