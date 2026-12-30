import type { SharpMipPreviewFrame } from './display-combinations.js'
import { KEEBART_PREVIEW_HEIGHT, KEEBART_PREVIEW_WIDTH } from './keebart-preview-frames.js'

export const SHARP_MIP_FRAME_BYTES = KEEBART_PREVIEW_WIDTH * KEEBART_PREVIEW_HEIGHT / 8

/** Portrait, row-major, one byte per pixel (1 = ink). Artwork retains its native height. */
export function decodeSharpMipFramePixels(
  frame: SharpMipPreviewFrame | Uint8Array,
  { inverted, rotate180 }: { inverted?: boolean; rotate180?: boolean } = {}
): Uint8Array {
  const polarity = inverted ? 1 : 0
  if (frame instanceof Uint8Array) {
    if (frame.length !== SHARP_MIP_FRAME_BYTES) throw new RangeError(`Expected ${SHARP_MIP_FRAME_BYTES} packed frame bytes`)
    // mip_canvas.h packs the next row into the unused nibble of the last byte.
    const pixels = new Uint8Array(frame.length * 8)
    for (let i = 0; i < pixels.length; i++) {
      pixels[rotate180 ? pixels.length - 1 - i : i] = ((frame[i >> 3] >> (i & 7)) & 1) ^ polarity
    }
    return pixels
  }

  // LVGL indexed images have byte-aligned rows and a per-image ink palette.
  const bytes = atob(frame.dataBase64)
  const pixels = new Uint8Array(frame.width * frame.height)
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      const bit = (bytes.charCodeAt(y * frame.stride + (x >> 3)) >> (7 - (x & 7))) & 1
      const i = frame.portraitRotate === '90ccw'
        ? (frame.width - 1 - x) * frame.height + y
        : y * frame.width + x
      pixels[rotate180 ? pixels.length - 1 - i : i] = Number(bit === frame.inkBit) ^ polarity
    }
  }
  return pixels
}
