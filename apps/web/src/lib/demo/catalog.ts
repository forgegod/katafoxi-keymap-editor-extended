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
import { loadDemoFiles } from './fixture-loaders'
import { demoHostSeeds, type DemoHostLayoutSeed } from './host-seeds.js'

export type DemoCatalogEntry = {
  id: string
  name: string
  blurb: string
  repoUrl: string
  default?: boolean
  display?: 'pending_coords'
}

export type DemoBundle = {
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

/** Load a bundled demo keyboard (layout + parsed keymap). */
export function loadDemo(id: string): Promise<DemoBundle> {
  const cached = DEMO_CACHE.get(id)
  if (cached) return cached
  const pending = loadDemoUncached(id)
  DEMO_CACHE.set(id, pending)
  pending.catch(() => {
    DEMO_CACHE.delete(id)
  })
  return pending
}

async function loadDemoUncached(id: string): Promise<DemoBundle> {
  const entry = DEMO_CATALOG.find(item => item.id === id)
  if (!entry) throw new Error(`Unknown demo: ${id}`)
  const files = await loadDemoFiles(id)

  const { keyboard, layoutName } = pickInfoLayout(files.info, {
    fallbackKeyboard: id
  })
  const raw = parseDtsKeymap(files.keymapSource, {
    keyboard,
    keymap: id,
    layout: layoutName
  })
  const bundle = loadKeyboardBundle({
    infoJson: files.info,
    keymap: parseKeymap(raw),
    fallbackKeyboard: keyboard
  })
  const slot = parseDisplaySlotsFromInfoJson(files.info, layoutName)?.[0]
  let displayBadge = null
  if (slot) {
    const driver = slot.driver === 'sharp_mip' ? 'Sharp MiP' : slot.driver
    displayBadge = `${driver} · ${slot.width_px}×${slot.height_px}`
  } else if (entry.display === 'pending_coords') {
    displayBadge = 'Display pending coords'
  }

  return {
    entry,
    displayBadge,
    info: files.info,
    layout: bundle.layout,
    keymap: bundle.keymap,
    hostSeeds: demoHostSeeds(id)
  }
}
