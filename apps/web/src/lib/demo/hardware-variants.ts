import { deriveSensorMetadata } from '../sensor-metadata'
import type { DemoBundle } from './catalog'

export type DemoEncoderMode = 'none' | 'left' | 'both'
export type DemoHardwareOptions = {
  layoutName?: 'default_layout' | 'five_col_layout'
  encoders?: DemoEncoderMode
  displays?: boolean
}

type DemoInfo = {
  layouts?: Record<string, unknown>
  x_layout_keymaps?: Record<string, string>
  sensors?: unknown[]
  x_displays?: unknown
}

export function demoHardwareControls({ entry, info }: DemoBundle) {
  const hardware = entry.hardware
  const data = info as DemoInfo | undefined
  const columns = !!(hardware?.layouts.includes('five_col_layout') &&
    data?.layouts?.five_col_layout && data.x_layout_keymaps?.five_col_layout)
  const encoders = hardware?.encoders === 'optional' && !!data?.sensors?.length
  const displays = !!(hardware?.display?.optional && data?.x_displays)
  const exclusive = displays && encoders && !!hardware?.exclusive?.some(group =>
    group.includes('display') && group.includes('encoder'))
  return { columns, encoders, displays, exclusive }
}

/** Resolve from the unfiltered fixture. Explicit encoder choices win a conflict. */
export function resolveDemoHardwareOptions(
  bundle: DemoBundle,
  options: DemoHardwareOptions = {}
): Required<DemoHardwareOptions> {
  const controls = demoHardwareControls(bundle)
  const hardware = bundle.entry.hardware
  const layoutName = controls.columns && options.layoutName === 'five_col_layout'
    ? 'five_col_layout' : 'default_layout'
  const encoders = controls.encoders &&
    (options.encoders === 'left' || options.encoders === 'both' || options.encoders === 'none')
    ? options.encoders : hardware?.defaultEncoders ?? 'none'
  const displays = controls.displays && typeof options.displays === 'boolean'
    ? options.displays : hardware?.display?.defaultEnabled ?? false
  return { layoutName, encoders, displays: displays && !(controls.exclusive && encoders !== 'none') }
}

/** Apply to the curated bundle for the chosen layout, never to a previous preview. */
export function applyDemoHardwareOptions(bundle: DemoBundle, options: DemoHardwareOptions): DemoBundle {
  const result = structuredClone(bundle)
  const hardware = bundle.entry.hardware
  if (!hardware || !result.info) return result

  const info = result.info as DemoInfo
  const { encoders, displays } = resolveDemoHardwareOptions(bundle, options)
  // Display discovery reads the first info layout. Expose only the active geometry.
  const layout = result.keymap.layout
  if (layout && info.layouts?.[layout]) info.layouts = { [layout]: info.layouts[layout] }
  if (hardware.display?.optional && !displays) {
    delete info.x_displays
    result.displayBadge = null
  }
  if (hardware.encoders === 'optional') {
    const sensors = info.sensors ?? []
    const selected = deriveSensorMetadata(sensors.length, info)
      .filter(({ side }) => side === 'left' ? encoders !== 'none' : side === 'right' && encoders === 'both')
    info.sensors = selected.map(({ sensorIndex }) => sensors[sensorIndex])
    if (!selected.length) delete result.keymap.sensorBindings
    else result.keymap.sensorBindings = result.keymap.sensorBindings?.map(row =>
      selected.flatMap(({ sensorIndex }) => row[sensorIndex] ?? []))
  }
  return result
}

const STORAGE_KEY = 'selectedDemoVariants'

function storedVariants(): Record<string, DemoHardwareOptions> {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    // Storage can be unavailable or contain invalid JSON.
  }
  return {}
}

export function readDemoHardwareOptions(bundle: DemoBundle) {
  const saved = storedVariants()[bundle.entry.id]
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return resolveDemoHardwareOptions(bundle)
  const resolved = resolveDemoHardwareOptions(bundle, saved)
  // Reject stale builds as a unit so partial settings cannot identify a different draft.
  for (const key of Object.keys(saved) as (keyof DemoHardwareOptions)[]) {
    if (!Object.hasOwn(resolved, key) || saved[key] !== resolved[key]) return resolveDemoHardwareOptions(bundle)
  }
  return resolved
}

export function writeDemoHardwareOptions(id: string, options: Required<DemoHardwareOptions>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...storedVariants(), [id]: options }))
  } catch {
    // Preview still works without storage.
  }
}
