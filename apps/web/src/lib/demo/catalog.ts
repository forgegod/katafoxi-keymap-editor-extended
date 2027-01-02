import {
  loadKeyboardBundle,
  parseDisplaySlotsFromInfoJson,
  parseDtsKeymap,
  parseKeymap,
  pickInfoLayout,
  type LayoutKey,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import catalogJson from '../../../../../packages/keymap-core/fixtures/demo/catalog.json'
import {
  applyDemoHardwareOptions,
  demoHardwareControls,
  readDemoHardwareOptions,
  resolveDemoHardwareOptions,
  type DemoHardwareOptions
} from './hardware-variants'
import { loadDemoFiles } from './fixture-loaders'
import { demoHostSeeds, type DemoHostLayoutSeed } from './host-seeds.js'

export type DemoCatalogEntry = {
  id: string
  name: string
  blurb: string
  repoUrl: string
  default?: boolean
  hardware?: {
    brand: 'keebart'
    firmware: 'zmk' | 'qmk'
    layouts: ('default_layout' | 'five_col_layout')[]
    encoders: 'none' | 'optional'
    defaultEncoders: 'none' | 'left' | 'both'
    display?: { driver: 'sharp_mip' | 'oled_64x128'; optional: boolean; defaultEnabled: boolean }
    exclusive?: ('display' | 'encoder')[][]
  }
}

export type DemoBundle = {
  originalSource?: string
  info?: unknown
  entry: DemoCatalogEntry
  displayBadge: string | null
  layout: LayoutKey[]
  keymap: ParsedKeymap
  hostSeeds: DemoHostLayoutSeed[]
}

export const DEMO_CATALOG: DemoCatalogEntry[] = (
  catalogJson as { demos: DemoCatalogEntry[] }
).demos
  .slice()
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))

const DEMO_STORAGE_KEY = 'selectedDemo'
const DEMO_CACHE = new Map<string, Promise<DemoBundle>>()

export function defaultDemoId(): string {
  return DEMO_CATALOG.find(entry => entry.default)?.id ?? DEMO_CATALOG[0].id
}

export function readStoredDemoId(): string {
  try {
    const stored = localStorage.getItem(DEMO_STORAGE_KEY)
    if (stored && DEMO_CATALOG.some(entry => entry.id === stored)) return stored
  } catch {
    /* private mode / unavailable */
  }
  return defaultDemoId()
}

export function writeStoredDemoId(id: string) {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, id)
  } catch {
    /* ignore */
  }
}

/** Raw fixtures stay available for thumbnails and callers requesting a specific layout. */
export function loadDemo(id: string, request?: string | Pick<DemoHardwareOptions, 'layoutName'>): Promise<DemoBundle> {
  if (typeof request === 'string') return loadDemoUncached(id, request)
  if (request?.layoutName === 'five_col_layout') {
    return loadDemo(id).then(base => demoHardwareControls(base).columns
      ? loadDemoUncached(id, request.layoutName) : base)
  }
  const cached = DEMO_CACHE.get(id)
  if (cached) return cached
  const pending = loadDemoUncached(id)
  DEMO_CACHE.set(id, pending)
  pending.catch(() => {
    DEMO_CACHE.delete(id)
  })
  return pending
}

export async function loadDemoVariant(id: string, requested?: DemoHardwareOptions) {
  const base = await loadDemo(id)
  const controls = demoHardwareControls(base)
  const options = requested ? resolveDemoHardwareOptions(base, requested) : readDemoHardwareOptions(base)
  const { layoutName, encoders, displays } = options
  const bundle = await loadDemo(id, { layoutName })
  const variantKey = controls.columns || controls.encoders || controls.displays
    ? `${layoutName}:${encoders}:displays-${displays ? 'on' : 'off'}`
    : undefined
  return { bundle: applyDemoHardwareOptions(bundle, options), controls, options, variantKey }
}

async function loadDemoUncached(id: string, requestedLayout?: string): Promise<DemoBundle> {
  const entry = DEMO_CATALOG.find(item => item.id === id)
  if (!entry) throw new Error(`Unknown demo: ${id}`)
  const files = await loadDemoFiles(id, requestedLayout)

  const { keyboard, layoutName } = pickInfoLayout(files.info, {
    layoutName: requestedLayout,
    fallbackKeyboard: id
  })
  const raw = parseDtsKeymap(files.keymapSource, {
    keyboard,
    keymap: id,
    layout: layoutName
  })
  const bundle = loadKeyboardBundle({
    infoJson: files.info,
    layoutName,
    keymap: parseKeymap(raw),
    fallbackKeyboard: keyboard
  })
  const slot = parseDisplaySlotsFromInfoJson(files.info, layoutName)?.[0]
  const displayBadge = slot?.driver === 'sharp_mip' ? 'Sharp MiP · 160×68'
    : slot?.driver === 'oled_64x128' ? 'OLED · 64×128' : null

  return {
    entry,
    displayBadge,
    originalSource: files.keymapSource,
    info: files.info,
    layout: bundle.layout,
    keymap: bundle.keymap,
    hostSeeds: demoHostSeeds(id)
  }
}
