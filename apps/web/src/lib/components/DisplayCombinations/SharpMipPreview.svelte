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
    reducedMotion?: boolean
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
    reducedMotion = false,
    compact = false,
    widthPx = 68,
    heightPx = 160
  }: Props = $props()

  const previewKind = $derived(classifyDisplayPreview(preset))
  const frames = $derived(getSharpMipPresetPreviewFrames(preset))
  const catStatus = $derived(role === 'central' && preset?.mode === 'reactive_wpm' && frames.length > 0)
  const totalFrames = $derived(frames.length || 1)
  const animating = $derived(playing && totalFrames > 1 && !(compact && catStatus))
  const notice = $derived.by(() => {
    if (!preset || frames.length) return null
    return !preset.license.cleared
      ? 'Preview unavailable — artwork clearance pending'
      : 'Preview unavailable'
  })
  const intervalMs = $derived.by(() => {
    // Sample all four poses at the firmware's fast typing cadence.
    if (catStatus) return 150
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
    if (reducedMotion || (compact && catStatus)) frameIndex = 0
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

  const CENTRAL_BT_PROFILES = [
    { num: 1, cx: 13, cy: 81, selected: true },
    { num: 2, cx: 55, cy: 81, selected: false },
    { num: 3, cx: 34, cy: 102, selected: false },
    { num: 4, cx: 13, cy: 123, selected: false },
    { num: 5, cx: 55, cy: 123, selected: false }
  ] as const
  // Matches boards/shields/sharp_mip/widgets/status.c (points[i].x = 2 + i * 7, y = 60 - v * 36 / range).
  const CENTRAL_WPM_POINTS = '2,60 9,60 16,60 23,60 30,60 37,42 44,56 51,31 58,24 65,60'
  const BONGO_WPM_POINTS = '2,66 6,66 10,66 14,66 18,66 22,63 26,65 30,60 34,59 38,66'
  const BONGO_WPM_BY_POSE: Record<string, number> = {
    bongo_cat_idle: 0,
    bongo_cat_left: 30,
    bongo_cat_right: 40,
    bongo_cat_fast: 60
  }
  // Approximate LV_SYMBOL_SETTINGS gear shown for an unbonded BLE profile.
  const CENTRAL_SETTINGS_GEAR_PATH =
    'M57.6 1h2.8l.5 2c.5.1 1 .3 1.4.6l1.8-1 2 2-1 1.8c.3.4.5.9.6 1.4l2 .5v2.8l-2 .5c-.1.5-.3 1-.6 1.4l1 1.8-2 2-1.8-1c-.4.3-.9.5-1.4.6l-.5 2h-2.8l-.5-2c-.5-.1-1-.3-1.4-.6l-1.8 1-2-2 1-1.8c-.3-.4-.5-.9-.6-1.4l-2-.5V8.3l2-.5c.1-.5.3-1 .6-1.4l-1-1.8 2-2 1.8 1c.4-.3.9-.5 1.4-.6l.5-2z'

  const activeFrame = $derived(frameIndex % totalFrames)
  const activeFrameMeta = $derived(frames[activeFrame])
  const wpm = $derived(catStatus && animating && activeFrameMeta ? BONGO_WPM_BY_POSE[activeFrameMeta.id] ?? 0 : 0)
  const decoded = $derived(activeFrameMeta && decodedFrame(activeFrameMeta, catStatus ? 'portrait' : orientation))
  const centralTransform = $derived(orientation === 'landscape' ? 'translate(0, 68) rotate(-90)' : undefined)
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
    if (totalFrames > 1 && !catStatus) {
      parts.push(`frame ${activeFrame + 1} of ${totalFrames}`)
    }
    if (notice) parts.push(notice)
    return parts.join(', ')
  })
</script>

{#snippet bitmap(transform: string)}
  {#if decoded}
    <g {transform}>
      <path
        data-frame-asset={activeFrameMeta.id}
        d={decoded.path}
        fill="currentColor"
        shape-rendering="crispEdges"
      />
    </g>
  {/if}
{/snippet}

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
          {#if decoded && !catStatus}
            {@render bitmap(orientation === 'portrait' ? 'translate(0, 20)' : 'translate(0, 0)')}
          {:else if notice}
            <text x={cx} y={cy - 4} font-size="9" text-anchor="middle">
              Preview
              <tspan x={cx} dy="12">unavailable</tspan>
            </text>
          {:else if role === 'central'}
            <g
              data-central-status="sharp_mip"
              transform={centralTransform}
            >
              <!-- Battery icon (util.c draw_battery) -->
              <rect x="0.5" y="2.5" width="28" height="11" fill="none" stroke="currentColor" stroke-width="1" />
              <rect x="2" y="4" width="18" height="8" fill="currentColor" />
              <rect x="30" y="5.5" width="2.5" height="5" fill="none" stroke="currentColor" stroke-width="1" />

              <!-- Output status glyph (status.c LV_SYMBOL_SETTINGS) -->
              <path d={CENTRAL_SETTINGS_GEAR_PATH} fill="currentColor" />
              <circle cx="59" cy="9.7" r="2.2" fill="var(--mip-bg)" />

              <!-- WPM curve box (status.c draw_top) -->
              {#if catStatus}
                {@render bitmap('translate(0, 18)')}
              {:else}
                <rect x="0.5" y="21.5" width="67" height="41" fill="none" stroke="currentColor" stroke-width="1" />
              {/if}
              <polyline
                data-wpm-curve="true"
                points={catStatus ? BONGO_WPM_POINTS : CENTRAL_WPM_POINTS}
                fill="none"
                stroke="currentColor"
                stroke-width="1.2"
                stroke-linejoin="round"
                stroke-linecap="round"
              />
              {#if !catStatus}
                <rect x="57" y="52" width="8.5" height="8.5" fill="var(--mip-bg)" />
              {/if}
              <text data-wpm-readout="true" x="64" y={catStatus ? 66 : 59} font-size={catStatus ? 11 : 7.5} text-anchor="end">
                {wpm}
              </text>

              <!-- Bluetooth profile selector [1-5] (status.c draw_middle) -->
              {#each CENTRAL_BT_PROFILES as profile (profile.num)}
                <g data-bt-profile={profile.num} data-selected={profile.selected ? 'true' : 'false'}>
                  <circle
                    cx={profile.cx}
                    cy={profile.cy}
                    r="11.5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                  />
                  {#if profile.selected}
                    <circle cx={profile.cx} cy={profile.cy} r="9.2" fill="currentColor" />
                  {/if}
                  <text
                    x={profile.cx}
                    y={profile.cy}
                    font-size="13"
                    text-anchor="middle"
                    dominant-baseline="central"
                    style={profile.selected ? 'fill: var(--mip-bg)' : undefined}
                  >
                    {profile.num}
                  </text>
                </g>
              {/each}

              <!-- Active layer name (status.c draw_bottom) -->
              <text
                data-layer-label="true"
                x="34"
                y="151"
                font-size="11"
                text-anchor="middle"
                dominant-baseline="central"
              >
                default
              </text>
            </g>
          {:else}
            <text x={cx} y={orientation === 'landscape' ? 16 : 24} font-size="8" text-anchor="middle">
              PERIPH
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
              BLE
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

<style>
  .mip-caption-meta {
    color: color-mix(in srgb, var(--text-muted) 65%, var(--text));
  }

  .mip-caption a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
  }
</style>
