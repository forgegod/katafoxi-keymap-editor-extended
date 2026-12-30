import dataset from '../data/display-preview-frames-keebart.json' with { type: 'json' }

export const KEEBART_PREVIEW_WIDTH = 68
export const KEEBART_PREVIEW_HEIGHT = 160

/** Left and right entries at the same index are simultaneous snapshots. */
export interface KeebartPresetPreviewFrames {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly repository: string
  readonly pinnedRef: string
  readonly path: string
  readonly animationMode: 'events' | 'balanced' | 'always'
  readonly frameDurationMs: number
  readonly left: readonly string[]
  readonly right: readonly string[]
}

const previews = dataset.presets.map((preset): KeebartPresetPreviewFrames => {
  const { animationMode } = preset
  if (animationMode !== 'events' && animationMode !== 'balanced' && animationMode !== 'always') {
    throw new Error(`Invalid preview animation mode for ${preset.id}`)
  }
  return { ...preset, animationMode, width: dataset.width, height: dataset.height }
})

export function getKeebartPresetPreviewFrames(presetId: string): KeebartPresetPreviewFrames | null {
  return previews.find(preset => preset.id === presetId) ?? null
}

export function listKeebartPreviewPresetIds(): string[] {
  return previews.map(preset => preset.id)
}

/** One byte per pixel in row-major order, with 1 for foreground ink. */
export function decodeKeebartFramePixels(
  encodedFrame: string,
  { inverted, rotate180 }: { inverted?: boolean; rotate180?: boolean } = {}
): Uint8Array {
  const packed = atob(encodedFrame)
  const size = KEEBART_PREVIEW_WIDTH * KEEBART_PREVIEW_HEIGHT
  if (packed.length !== size / 8) throw new RangeError(`Expected ${size / 8} packed frame bytes`)

  // The SDK packs low bits first, with no byte padding between 68-pixel rows.
  const pixels = new Uint8Array(size)
  for (let i = 0; i < size; i++) {
    const bit = (packed.charCodeAt(i >> 3) >> (i & 7)) & 1
    pixels[rotate180 ? size - 1 - i : i] = inverted ? 1 - bit : bit
  }
  return pixels
}
