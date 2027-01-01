import {
  diffUnderglowSettings, planUnderglowPatch, readUnderglowConfig, type UnderglowPatch,
  type UnderglowReport, type UnderglowState
} from '@keymap-editor/keymap-core'

export function previewUnderglow(report?: UnderglowReport, staged?: UnderglowPatch | null) {
  const conf = report?.confLines.join('\n') ?? ''
  const inherited = report?.inheritedLines.join('\n') ?? ''
  const baseline = readUnderglowConfig(conf, inherited)
  const current = staged
    ? readUnderglowConfig(planUnderglowPatch(conf, staged, report?.rgbSlots ?? 0, inherited).content, inherited)
    : baseline
  return { conf, inherited, baseline, current }
}

export function previewUnderglowChanges(
  source: ReturnType<typeof previewUnderglow>,
  current: UnderglowState,
  rgbSlots: 0 | 4
) {
  const patch = diffUnderglowSettings(source.baseline, current)
  if (!Object.keys(patch).length) return { patch, diffLines: [], error: null }
  try {
    const { diffLines } = planUnderglowPatch(source.conf, patch, rgbSlots, source.inherited)
    return { patch, diffLines, error: null }
  } catch (error) {
    return { patch, diffLines: [], error: (error as Error).message }
  }
}
