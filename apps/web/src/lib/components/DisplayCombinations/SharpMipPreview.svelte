<script module lang="ts">
  import {
    decodePreviewFramePath,
    getSharpMipPresetPreviewFrames,
    type SharpMipPreviewFrame,
    type DisplayOrientation
  } from '@keymap-editor/keymap-core'

  const paths = new Map<string, ReturnType<typeof decodePreviewFramePath>>()

  function decodedFrame(frame: SharpMipPreviewFrame, orientation: DisplayOrientation) {
    const key = `${frame.id}:${orientation}`
    let decoded = paths.get(key)
    if (!decoded) {
      decoded = decodePreviewFramePath(frame, orientation)
      paths.set(key, decoded)
    }
    return decoded
  }
</script>

<script lang="ts">
  import {
    classifyDisplayPreview,
    DEFAULT_DISPLAY_DURATION_MS,
    type DisplayPreset,
    type DisplayRole
  } from '../../display-combinations'
  import './SharpMipPreview.css'

  interface Props {
    role: DisplayRole
    preset?: DisplayPreset | null
    label?: string
    orientation?: DisplayOrientation
    inverted?: boolean
    rotationDeg?: number
    firmwareRotationDeg?: number
    hasRotationBaseline?: boolean
    durationMs?: number
    playing?: boolean
    compact?: boolean
    widthPx?: number
    heightPx?: number
  }

  let {
    role,
    preset = null,
    label,
    orientation = 'portrait',
    inverted = false,
    rotationDeg = 0,
    firmwareRotationDeg,
    hasRotationBaseline = true,
    durationMs,
    playing = false,
    compact = false,
    widthPx = 68,
    heightPx = 160
  }: Props = $props()

  const previewKind = $derived(classifyDisplayPreview(preset))
  const frames = $derived(getSharpMipPresetPreviewFrames(preset))
  const totalFrames = $derived(frames.length || 1)
  const animating = $derived(playing && totalFrames > 1)
  const notice = $derived.by(() => {
    if (!preset || frames.length) return null
    return !preset.license.cleared
      ? 'Preview unavailable — artwork clearance pending'
      : 'Preview unavailable'
  })
  const intervalMs = $derived.by(() => {
    const candidate = durationMs ?? preset?.defaultDurationMs ?? DEFAULT_DISPLAY_DURATION_MS
    if (!Number.isFinite(candidate) || candidate <= 0) return DEFAULT_DISPLAY_DURATION_MS
    const perFrame = totalFrames > 1 ? candidate / totalFrames : candidate
    return Math.max(50, Math.round(perFrame))
  })
  const displayLabel = $derived(
    label ?? preset?.label ?? (role === 'central' ? 'Central display' : 'Peripheral display')
  )
  const normalizedRotation = $derived(((rotationDeg % 360) + 360) % 360)
  const previewOrientation = $derived(normalizedRotation === 180 ? 'Flipped' : 'Upright')
  const rotationCaption = $derived.by(() => {
    if (firmwareRotationDeg !== undefined && !hasRotationBaseline) return `${firmwareRotationDeg}° fw`
    if (firmwareRotationDeg !== undefined && firmwareRotationDeg !== normalizedRotation) {
      return `${firmwareRotationDeg}° fw · ${previewOrientation}`
    }
    return normalizedRotation === 180 ? '180° · Flipped' : `${normalizedRotation}°`
  })
  const viewBox = $derived(orientation === 'landscape' ? '0 0 160 68' : '0 0 68 160')
  const cx = $derived(orientation === 'landscape' ? 80 : 34)
  const cy = $derived(orientation === 'landscape' ? 34 : 80)

  let frameIndex = $state(0)

  $effect(() => {
    void preset?.id
    frameIndex = 0
  })

  $effect(() => {
    if (!animating) return
    const timer = window.setInterval(() => {
      frameIndex = (frameIndex + 1) % totalFrames
    }, intervalMs)
    return () => {
      window.clearInterval(timer)
    }
  })

  const activeFrame = $derived(frameIndex % totalFrames)
  const activeFrameMeta = $derived(frames[activeFrame])
  const decoded = $derived(activeFrameMeta && decodedFrame(activeFrameMeta, orientation))
  const ariaLabel = $derived.by(() => {
    const parts = [
      `${role === 'central' ? 'Central' : 'Peripheral'} display preview: ${displayLabel}`,
      `${inverted ? 'dark background' : 'light background'}`,
      firmwareRotationDeg === undefined
        ? `${normalizedRotation} deg rotation`
        : `${firmwareRotationDeg} deg firmware rotation`
    ]
    if (firmwareRotationDeg !== undefined && hasRotationBaseline) {
      parts.push(`preview ${previewOrientation.toLowerCase()}`)
    }
    if (totalFrames > 1) {
      parts.push(`frame ${activeFrame + 1} of ${totalFrames}`)
    }
    if (notice) parts.push(notice)
    return parts.join(', ')
  })
</script>

<div
  class="mip-preview"
  data-role={role}
  data-preview-kind={previewKind}
  data-orientation={orientation}
  data-inverted={inverted ? 'true' : 'false'}
  data-rotation={normalizedRotation}
  data-firmware-rotation={firmwareRotationDeg}
  data-frame={activeFrame}
  data-frame-count={totalFrames}
  data-preview-source={decoded ? 'extracted' : preset ? 'unavailable' : 'idle'}
  data-playing={animating ? 'true' : 'false'}
  data-compact={compact ? 'true' : 'false'}
  role={decoded && !compact ? 'group' : 'img'}
  aria-label={ariaLabel}
>
  <div class="mip-bezel">
    <div class="mip-screen">
      <div
        class="mip-screen-inner"
        class:is-rotated-90={normalizedRotation === 90}
        class:is-rotated-180={normalizedRotation === 180}
        class:is-rotated-270={normalizedRotation === 270}
      >
        <svg class="mip-svg" {viewBox} aria-hidden="true">
          {#if decoded}
            <g transform={orientation === 'portrait' ? 'translate(0, 20)' : 'translate(0, 0)'}>
              <path
                data-frame-asset={activeFrameMeta.id}
                d={decoded.path}
                fill="currentColor"
                shape-rendering="crispEdges"
              />
            </g>
          {:else if notice}
            <text x={cx} y={cy - 4} font-size="9" text-anchor="middle">
              Preview
              <tspan x={cx} dy="12">unavailable</tspan>
            </text>
          {:else}
            <text x={cx} y={orientation === 'landscape' ? 16 : 24} font-size="8" text-anchor="middle">
              {role === 'central' ? 'CENTRAL' : 'PERIPH'}
            </text>
            <line
              x1={orientation === 'landscape' ? 14 : 10}
              y1={orientation === 'landscape' ? 22 : 34}
              x2={orientation === 'landscape' ? 146 : 58}
              y2={orientation === 'landscape' ? 22 : 34}
              stroke="currentColor"
              stroke-width="1.5"
            />
            <rect x={cx - 16} y={cy - 12} width="32" height="20" rx="2" fill="none" stroke="currentColor" stroke-width="2" />
            <rect x={cx + 16} y={cy - 6} width="3" height="8" fill="currentColor" />
            <rect x={cx - 12} y={cy - 8} width="18" height="12" fill="currentColor" />
            <text x={cx} y={orientation === 'landscape' ? 56 : 118} font-size="11" text-anchor="middle">
              {role === 'central' ? 'L0' : 'BLE'}
            </text>
            <text x={cx} y={orientation === 'landscape' ? 65 : 138} font-size="7" text-anchor="middle">
              {widthPx}x{heightPx}
            </text>
          {/if}
        </svg>
      </div>
    </div>
  </div>
  {#if !compact}
    <div class="mip-caption">
      <span class="mip-caption-role">{role === 'central' ? 'Central' : 'Peripheral'}</span>
      <span class="mip-caption-label">{displayLabel}</span>
      {#if notice}<span class="mip-caption-notice">{notice}</span>{/if}
      <span class="mip-caption-meta">{rotationCaption}</span>
      <span class="mip-caption-meta">
        {inverted ? 'Dark bg' : 'Light bg'}
        {#if totalFrames > 1}· {activeFrame + 1}/{totalFrames}{/if}
      </span>
      {#if decoded}
        <a href="/licenses/sharp-mip-artwork-LICENSE.txt" target="_blank" rel="noopener noreferrer">MIT notice</a>
      {/if}
    </div>
  {/if}
</div>
