import { decodeSharpMipFramePixels, SHARP_MIP_FRAME_BYTES } from '@keymap-editor/keymap-core'
import { initialShowroomInput } from './paired-preview.svelte.js'
import { composeRgbOverlay, renderCustomDisplayFrames, type CustomSimulatorConfig } from '../../sharp-mip-simulator'

export const RANDOM_ART = 'random_boot_balloon_mountain'
export const BALLOON = 'static_balloon'
export const MOUNTAIN = 'static_mountain'
export const URCHIN = 'anim_urchin_loop'

export const screenDescriptions: Record<string, string> = {
  default: 'WPM · BT · Layer',
  central_bongo_cat: 'With typing cat',
  compact: 'Multi-layer list',
  strata: 'Stacked layer tiles',
  wpm_gauge: 'Big speed meter',
  battery_minimal: 'Large battery bar',
  bold_type: 'High-contrast cards',
  [RANDOM_ART]: 'Picks one at restart',
  [BALLOON]: 'Static scene',
  [MOUNTAIN]: 'Static scene',
  [URCHIN]: '12-frame loop'
}

export function screenThumbnail(config: Partial<CustomSimulatorConfig>, layers: readonly string[]) {
  return renderCustomDisplayFrames({
    centralStyle: 'default', peripheralPreset: BALLOON, ...config, layers
  }, {
    ...initialShowroomInput(), nowMs: 150, layerName: layers[0] ?? 'Base', mods: 3, locks: 2
  })
}

export const rgbThumbnail = composeRgbOverlay(new Uint8Array(SHARP_MIP_FRAME_BYTES), {
  on: true, effect: 0, hue: 30, saturation: 100, brightness: 40
})

export function drawAddonStrip(canvas: HTMLCanvasElement, bytes: Uint8Array) {
  function draw(frame: Uint8Array) {
    const context = canvas.getContext('2d')
    if (!context) return
    const pixels = decodeSharpMipFramePixels(frame)
    const image = context.createImageData(68, canvas.height)
    for (let i = 0; i < image.data.length / 4; i++) {
      const color = pixels[70 * 68 + i] ? 0 : 255
      image.data.set([color, color, color, 255], i * 4)
    }
    context.putImageData(image, 0, 0)
  }
  draw(bytes)
  return { update: draw }
}
