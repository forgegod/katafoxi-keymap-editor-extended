<script lang="ts">
  import {
    decodeKeebartFramePixels,
    getKeebartPresetPreviewFrames,
    KEEBART_PREVIEW_HEIGHT,
    KEEBART_PREVIEW_WIDTH
  } from '@keymap-editor/keymap-core'
  import { pairedElapsed } from './paired-preview.svelte.js'

  let { presetId, side, liveFrame, inverted = false, rotate180 = false, compact = false }: {
    presetId: string
    liveFrame?: string
    side: 'left' | 'right'
    inverted?: boolean
    rotate180?: boolean
    compact?: boolean
  } = $props()

  let canvas: HTMLCanvasElement
  const frames = $derived(getKeebartPresetPreviewFrames(presetId))
  const index = $derived(!liveFrame && frames ? Math.floor($pairedElapsed / frames.frameDurationMs) % frames.left.length : 0)
  const frame = $derived(liveFrame ?? frames?.[side][index])

  $effect(() => {
    const context = canvas.getContext('2d')
    if (!context || !frame) return
    const pixels = decodeKeebartFramePixels(frame, { inverted, rotate180 })
    const image = context.createImageData(KEEBART_PREVIEW_WIDTH, KEEBART_PREVIEW_HEIGHT)
    for (let i = 0; i < pixels.length; i++) {
      const offset = i * 4
      const value = pixels[i] ? 0 : 255
      image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = value
      image.data[offset + 3] = 255
    }
    context.putImageData(image, 0, 0)
  })
</script>

<span class="mip-preview" data-compact={compact}>
  <span class="mip-bezel" aria-hidden={!compact && !liveFrame} role="img" aria-label={side === 'left' ? 'Left display preview' : 'Right display preview'}>
    <canvas
      bind:this={canvas}
      width={KEEBART_PREVIEW_WIDTH}
      height={KEEBART_PREVIEW_HEIGHT}
      data-preset={presetId}
      data-side={side}
      data-frame={liveFrame ? 'live' : index}
      aria-hidden="true"
    ></canvas>
  </span>
  {#if !compact}<span>{side === 'left' ? 'Left' : 'Right'}</span>{/if}
</span>

<style>
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    image-rendering: pixelated;
  }
</style>
