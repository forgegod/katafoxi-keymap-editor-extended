<script lang="ts">
  import type { CentralStyle } from '@keymap-editor/keymap-core'
  import { centralStylePreview } from '../../display-combinations'

  interface Props {
    style: CentralStyle
    rotationDeg: number
    inverted: boolean
    playing: boolean
  }

  let { style, rotationDeg, inverted, playing }: Props = $props()
  const preview = $derived(centralStylePreview(style, rotationDeg, inverted))
  const { widthPx, heightPx } = $derived(style.preview)
  let animatedSvg = $state<SVGSVGElement | null>(null)

  function loadAnimation(event: Event) {
    // The local SVG runs SMIL. An image element cannot pause its timeline.
    const root = (event.currentTarget as HTMLObjectElement).contentDocument?.documentElement
    if (root?.localName !== 'svg') return
    animatedSvg = root as unknown as SVGSVGElement
    if (!playing) animatedSvg.pauseAnimations()
  }

  $effect(() => {
    if (playing) animatedSvg?.unpauseAnimations()
    else animatedSvg?.pauseAnimations()
  })
</script>

<div class="mip-preview" data-role="central" data-inverted={preview.inverted}>
  <div class="mip-bezel">
    <div class="mip-screen display-central-surface">
      <svg
        class="display-central-screen"
        class:is-light={!preview.inverted}
        role="img"
        aria-label={`Central status preview, ${style.label}, ${preview.inverted ? 'dark' : 'light'} background`}
        width={widthPx}
        height={heightPx}
        viewBox={`0 0 ${widthPx} ${heightPx}`}
      >
        <g transform={preview.transform}>
          {#if style.preview.animated}
            <foreignObject width={widthPx} height={heightPx}>
              <object
                class:is-loading={!animatedSvg}
                data={preview.url}
                type="image/svg+xml"
                width={widthPx}
                height={heightPx}
                title={`${style.label} animation`}
                aria-hidden="true"
                tabindex="-1"
                onload={loadAnimation}
              ></object>
            </foreignObject>
          {:else}
            <image href={preview.url} width={widthPx} height={heightPx} />
          {/if}
        </g>
      </svg>
    </div>
  </div>
  <div class="mip-caption">
    <span class="mip-caption-role">Central</span>
    <span class="mip-caption-label">{style.label}</span>
  </div>
</div>
