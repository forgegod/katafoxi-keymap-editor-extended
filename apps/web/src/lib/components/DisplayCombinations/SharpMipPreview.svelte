<script lang="ts">
  import {
    classifyDisplayPreview,
    DEFAULT_DISPLAY_DURATION_MS,
    type DisplayOrientation,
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
    durationMs,
    playing = false,
    compact = false,
    widthPx = 68,
    heightPx = 160
  }: Props = $props()

  const BONGO_STATES = ['IDLE', 'TAP L', 'TAP R', 'BURST'] as const
  const BONGO_WPM = ['000', '048', '072', '104'] as const

  const previewKind = $derived(classifyDisplayPreview(preset))
  const totalFrames = $derived.by(() => {
    if (previewKind === 'bongo_cat') return BONGO_STATES.length
    if (preset && preset.frameCount > 1) return preset.frameCount
    if (previewKind === 'urchin') return 4
    if (previewKind === 'slideshow') return 4
    if (previewKind === 'random_boot') return 3
    return 1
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
  const viewBox = $derived(orientation === 'landscape' ? '0 0 160 68' : '0 0 68 160')
  const cx = $derived(orientation === 'landscape' ? 80 : 34)
  const cy = $derived(orientation === 'landscape' ? 34 : 80)

  let frameIndex = $state(0)

  $effect(() => {
    void preset?.id
    void previewKind
    frameIndex = 0
  })

  $effect(() => {
    if (!playing || totalFrames <= 1) return
    const timer = window.setInterval(() => {
      frameIndex = (frameIndex + 1) % totalFrames
    }, intervalMs)
    return () => {
      window.clearInterval(timer)
    }
  })

  const activeFrame = $derived(frameIndex % Math.max(1, totalFrames))
  const waveOffset = $derived((activeFrame % 4) * 5)
  const bongoState = $derived(BONGO_STATES[activeFrame % BONGO_STATES.length])
  const bongoWpm = $derived(BONGO_WPM[activeFrame % BONGO_WPM.length])
  const ariaLabel = $derived.by(() => {
    const parts = [
      `${role === 'central' ? 'Central' : 'Peripheral'} display preview: ${displayLabel}`,
      `${inverted ? 'dark background' : 'light background'}`,
      `${normalizedRotation} deg rotation`
    ]
    if (totalFrames > 1) {
      parts.push(`frame ${activeFrame + 1} of ${totalFrames}`)
    }
    if (previewKind === 'bongo_cat') {
      parts.push(`state ${bongoState}`)
    }
    return parts.join(', ')
  })

  function urchinWavePath(yBase: number, phase: number): string {
    const start = orientation === 'landscape' ? 6 : 4
    const end = orientation === 'landscape' ? 154 : 64
    const step = (end - start) / 4
    const amp = 4
    return [
      `M ${start} ${yBase}`,
      `Q ${start + step * 0.5} ${yBase - amp + (phase % 2 === 0 ? 0 : 2)} ${start + step} ${yBase}`,
      `T ${start + step * 2} ${yBase}`,
      `T ${start + step * 3} ${yBase}`,
      `T ${start + step * 4} ${yBase}`
    ].join(' ')
  }
</script>

<div
  class="mip-preview"
  data-role={role}
  data-preview-kind={previewKind}
  data-orientation={orientation}
  data-inverted={inverted ? 'true' : 'false'}
  data-rotation={normalizedRotation}
  data-frame={activeFrame}
  data-playing={playing ? 'true' : 'false'}
  data-compact={compact ? 'true' : 'false'}
  role="img"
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
          {#if previewKind === 'urchin'}
            <text x={cx} y={orientation === 'landscape' ? 12 : 16} font-size="8" text-anchor="middle">
              {role === 'central' ? 'CENT' : 'PERI'}
            </text>
            <circle cx={cx} cy={cy - (orientation === 'landscape' ? 2 : 16)} r="10" fill="currentColor" />
            <line x1={cx - 17} y1={cy - (orientation === 'landscape' ? 2 : 16)} x2={cx + 17} y2={cy - (orientation === 'landscape' ? 2 : 16)} stroke="currentColor" stroke-width="2" />
            <line x1={cx} y1={cy - (orientation === 'landscape' ? 19 : 33)} x2={cx} y2={cy + (orientation === 'landscape' ? 15 : 1)} stroke="currentColor" stroke-width="2" />
            <line x1={cx - 12} y1={cy - (orientation === 'landscape' ? 14 : 28)} x2={cx + 12} y2={cy + (orientation === 'landscape' ? 10 : -4)} stroke="currentColor" stroke-width="1.6" />
            <line x1={cx + 12} y1={cy - (orientation === 'landscape' ? 14 : 28)} x2={cx - 12} y2={cy + (orientation === 'landscape' ? 10 : -4)} stroke="currentColor" stroke-width="1.6" />
            <path
              d={urchinWavePath(orientation === 'landscape' ? 49 : 112 + (waveOffset % 4), activeFrame)}
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            />
            <path
              d={urchinWavePath(orientation === 'landscape' ? 58 : 126 - (waveOffset % 4), activeFrame + 1)}
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              opacity="0.7"
            />
            <text x={cx} y={orientation === 'landscape' ? 65 : 148} font-size="8" text-anchor="middle">
              W{activeFrame + 1}/{totalFrames}
            </text>
          {:else if previewKind === 'slideshow'}
            <rect
              x="6"
              y="6"
              width={orientation === 'landscape' ? 148 : 56}
              height={orientation === 'landscape' ? 56 : 148}
              rx="3"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            />
            <text x={cx} y={orientation === 'landscape' ? 18 : 24} font-size="8" text-anchor="middle">
              SLIDE
            </text>
            {#if activeFrame % 3 === 0}
              <polygon
                points={`${cx - 16},${cy + 8} ${cx - 2},${cy - 14} ${cx + 12},${cy + 8}`}
                fill="currentColor"
              />
              <circle cx={cx + 13} cy={cy - 12} r="5" fill="currentColor" />
            {:else if activeFrame % 3 === 1}
              <polygon
                points={`${cx},${cy - 18} ${cx + 16},${cy} ${cx},${cy + 18} ${cx - 16},${cy}`}
                fill="none"
                stroke="currentColor"
                stroke-width="3"
              />
              <circle cx={cx} cy={cy} r="5" fill="currentColor" />
            {:else}
              <rect x={cx - 14} y={cy - 14} width="12" height="12" fill="currentColor" />
              <rect x={cx + 2} y={cy - 14} width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" />
              <rect x={cx - 14} y={cy + 2} width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" />
              <rect x={cx + 2} y={cy + 2} width="12" height="12" fill="currentColor" />
            {/if}
            <text x={cx} y={orientation === 'landscape' ? 56 : 142} font-size="10" text-anchor="middle">
              {activeFrame + 1}/{totalFrames}
            </text>
          {:else if previewKind === 'random_boot'}
            <text x={cx} y={orientation === 'landscape' ? 16 : 24} font-size="8" text-anchor="middle">
              BOOT
            </text>
            <rect
              x={cx - 18}
              y={cy - 22}
              width="36"
              height="36"
              rx="4"
              fill={activeFrame % 2 === 0 ? 'currentColor' : 'none'}
              stroke="currentColor"
              stroke-width="2"
            />
            {#if activeFrame % 2 === 0}
              <text
                x={cx}
                y={cy}
                font-size="11"
                text-anchor="middle"
                style="fill: var(--mip-bg)"
              >
                #{activeFrame + 1}
              </text>
            {:else}
              <text x={cx} y={cy} font-size="11" text-anchor="middle">
                #{activeFrame + 1}
              </text>
            {/if}
            <circle cx={cx - 12} cy={orientation === 'landscape' ? 56 : 122} r={activeFrame % 3 === 0 ? 3.5 : 2} fill="currentColor" />
            <circle cx={cx} cy={orientation === 'landscape' ? 56 : 122} r={activeFrame % 3 === 1 ? 3.5 : 2} fill="currentColor" />
            <circle cx={cx + 12} cy={orientation === 'landscape' ? 56 : 122} r={activeFrame % 3 === 2 ? 3.5 : 2} fill="currentColor" />
            <text x={cx} y={orientation === 'landscape' ? 65 : 144} font-size="8" text-anchor="middle">
              RND {activeFrame + 1}/{totalFrames}
            </text>
          {:else if previewKind === 'bongo_cat'}
            <text x={cx} y={orientation === 'landscape' ? 14 : 20} font-size="8" text-anchor="middle">
              WPM {bongoWpm}
            </text>
            <path
              d={`M ${cx - 18} ${cy - 4} L ${cx - 16} ${cy - 18} L ${cx - 7} ${cy - 11} L ${cx + 7} ${cy - 11} L ${cx + 16} ${cy - 18} L ${cx + 18} ${cy - 4} Z`}
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            />
            <circle cx={cx - 7} cy={cy - 5} r="2" fill="currentColor" />
            <circle cx={cx + 7} cy={cy - 5} r="2" fill="currentColor" />
            <line x1={cx - 24} y1={cy + 14} x2={cx + 24} y2={cy + 14} stroke="currentColor" stroke-width="2" />
            <circle
              cx={cx - 13}
              cy={activeFrame === 1 || activeFrame === 3 ? cy + 12 : cy + 4}
              r="5"
              fill="currentColor"
            />
            <circle
              cx={cx + 13}
              cy={activeFrame === 2 || activeFrame === 3 ? cy + 12 : cy + 4}
              r="5"
              fill="currentColor"
            />
            <text x={cx} y={orientation === 'landscape' ? 62 : 140} font-size="8" text-anchor="middle">
              {bongoState}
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
      <span class="mip-caption-meta">
        {normalizedRotation}° · {inverted ? 'Dark bg' : 'Light bg'}
        {#if totalFrames > 1}· {activeFrame + 1}/{totalFrames}{/if}
      </span>
    </div>
  {/if}
</div>
