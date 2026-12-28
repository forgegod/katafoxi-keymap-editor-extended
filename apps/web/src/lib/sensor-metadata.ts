import type { ParsedKeymap } from '@keymap-editor/keymap-core'

export type SensorMetadata = Readonly<{
  sensorIndex: number
  label: string
  side: 'left' | 'right' | 'neutral'
  rotary: boolean
}>

export function sensorSlotCount(keymap: ParsedKeymap | null | undefined): number {
  return (keymap?.sensorBindings ?? []).reduce((count, row) => Math.max(count, row.length), 0)
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

export function declaredSensorCount(info?: unknown): number {
  const { sensors, discovery } = record(info)
  if (Array.isArray(sensors) && sensors.length) return sensors.length
  const labels = record(discovery).sensorLabels
  return Array.isArray(labels) ? labels.length : 0
}

/** Firmware positions take precedence over a possibly mismatched layout declaration. */
export function sensorMetadataForKeymap(keymap: ParsedKeymap | null, info?: unknown) {
  return deriveSensorMetadata(sensorSlotCount(keymap) || declaredSensorCount(info), info)
}

function nonemptyText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

const sideOrder = { left: 0, neutral: 1, right: 2 }

/** Match metadata to firmware slots before sorting for display. */
export function deriveSensorMetadata(
  count: number,
  info?: unknown
): readonly SensorMetadata[] {
  const geometry = record(info)
  const sensors = geometry.sensors
  // Layout discovery exports its metadata under `discovery` in layout JSON.
  const labels = record(geometry.discovery).sensorLabels
  const slots = Array.isArray(sensors) && sensors.length === count ? sensors : []
  const discovered = Array.isArray(labels) && labels.length === count ? labels : []

  const metadata = Array.from({ length: count }, (_, sensorIndex): SensorMetadata => {
    const raw = slots[sensorIndex]
    const sensor = record(raw)
    const names = [raw, sensor.label, sensor.name, sensor.identifier, sensor.ref, discovered[sensorIndex]]
      .map(nonemptyText)
    const tokens = [...names, nonemptyText(sensor.side)].join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    const left = tokens.includes('left')
    const right = tokens.includes('right')
    const compatible = Array.isArray(sensor.compatible) ? sensor.compatible : [sensor.compatible]
    return Object.freeze({
      sensorIndex,
      label: names.find(Boolean) || `Encoder ${sensorIndex + 1}`,
      side: left === right ? 'neutral' : left ? 'left' : 'right',
      rotary: compatible.some(value => nonemptyText(value) === 'alps,ec11')
    })
  })

  return Object.freeze(metadata.sort((a, b) => sideOrder[a.side] - sideOrder[b.side]))
}
