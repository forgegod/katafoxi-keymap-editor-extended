/**
 * Web re-exports of keymap clone helpers (domain lives in keymap-core).
 */
export {
  adoptHoldTaps,
  adoptSensorBindings,
  cloneLayout,
  cloneParsedKeymap,
  cloneSensorBinding
} from '@keymap-editor/keymap-core'

export const sameStoredValue = (a: unknown, b: unknown): boolean => {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]))
      : value
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

export function timingResetNotice(codes: string[]): string[] {
  return codes.length ? ['Restored the source timing for read-only hold-taps ' + codes.join(', ') +
    '. Edit their definitions in the source file to change timing.'] : []
}
