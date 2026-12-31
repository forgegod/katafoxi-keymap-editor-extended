<script lang="ts">
  import { SHARP_MIP_BONGO_CAT_PRESET_ID, type CentralStyle, type DisplayPreset, type PairedDisplayPreset } from '@keymap-editor/keymap-core'
  import { hasCustomSimulatorStyle } from '../../sharp-mip-simulator'
  import type { CustomSimulatorConfig } from '../../sharp-mip-simulator'
  import CycleOrderStrip from './CycleOrderStrip.svelte'
  import PairedThemes from './PairedThemes.svelte'
  import ScreenChoice from './ScreenChoice.svelte'
  import { BALLOON, MOUNTAIN, RANDOM_ART, screenDescriptions, screenThumbnail } from './display-thumbnails'

  let { active, styles, cat, artwork, themes, leftId, rightId, pairId, catVariant, layers, inverted, rotate180,
    leftCycle, rightCycle, leftPersist, rightPersist, subsets, customOrder, leftOrder, rightOrder, configFor,
    onLeft, onRight, onPair, onVariant, onToggle, onMove, bindingConflicts
  }: {
    active: 'left' | 'right' | 'sets' | 'tune'
    styles: CentralStyle[]
    cat: boolean
    artwork: DisplayPreset[]
    themes: PairedDisplayPreset[]
    leftId?: string
    rightId?: string | null
    pairId?: string
    catVariant: boolean
    layers: string[]
    inverted: boolean
    rotate180: boolean
    leftCycle: boolean
    rightCycle: boolean
    leftPersist: boolean | undefined
    rightPersist: boolean | undefined
    subsets: boolean
    customOrder: boolean
    leftOrder: string[]
    rightOrder: string[]
    configFor: (styleId: string) => CustomSimulatorConfig
    onLeft: (style: string, bongo?: boolean) => void
    onRight: (preset: DisplayPreset) => void
    onPair: (id: string) => void
    onVariant: (bongo: boolean) => void
    onToggle: (side: 'left' | 'right', id: string, checked: boolean) => boolean
    onMove: (side: 'left' | 'right', id: string, delta: -1 | 1) => void
    bindingConflicts: string[]
  } = $props()

  const styleOrder = ['default', 'compact', 'strata', 'wpm_gauge', 'battery_minimal', 'bold_type']
  const visibleStyles = $derived([...styleOrder.flatMap(id => styles.filter(style => style.id === id)),
    ...styles.filter(style => !styleOrder.includes(style.id))])
  const randomRight = $derived(rightId === RANDOM_ART)
  const catUnavailable = $derived(leftCycle && !leftOrder.includes('default'))
  const leftName = (id: string) => id === 'default' && catVariant ? 'Bongo Cat' : styles.find(s => s.id === id)?.label ?? id
  const rightName = (id: string) => artwork.find(p => p.id === id)?.label.split(' (')[0] ?? id
  const isRandomMember = (id: string) => randomRight && (id === BALLOON || id === MOUNTAIN)
</script>

{#snippet leftChoice(style: CentralStyle, bongo = false)}
  {@const id = style.id}
  {@const name = bongo ? 'Bongo Cat' : style.label}
  {@const frame = hasCustomSimulatorStyle(id) ? screenThumbnail({ ...configFor(id), bongoCat: bongo }, layers).left : undefined}
  <ScreenChoice {name} description={screenDescriptions[bongo ? SHARP_MIP_BONGO_CAT_PRESET_ID : id] ?? 'Preview unavailable'}
    side="left" frames={[frame]} {inverted} cycling={leftCycle} grouped={id === 'default'} persist={leftPersist}
    inactiveVariant={id === 'default' && !pairId && (leftId === id || leftCycle) && catVariant !== bongo}
    disabled={bongo && catUnavailable}
    selected={!pairId && leftId === id && (id !== 'default' || catVariant === bongo)}
    checked={leftOrder.includes(id)} step={id === 'default' && catVariant !== bongo ? undefined : leftOrder.indexOf(id) + 1}
    cycleLabel={'Include ' + name + ' in Left key cycle'}
    toggle={subsets ? checked => onToggle('left', id, checked) : undefined}
    choose={() => onLeft(id, bongo)} />
{/snippet}

{#snippet rightChoice(preset: DisplayPreset)}
  {@const id = preset.id}
  {@const name = rightName(id)}
  {@const random = id === RANDOM_ART}
  {@const frames = (random ? [BALLOON, MOUNTAIN] : [id])
    .map(peripheralPreset => screenDescriptions[peripheralPreset] ? screenThumbnail({ peripheralPreset }, layers).right : undefined)}
  <ScreenChoice {name} description={screenDescriptions[id] ?? 'Preview unavailable'} side="right" {frames} {inverted}
    selected={!pairId && rightId === id} cycling={rightCycle} persist={rightPersist} {random}
    checked={rightOrder.includes(id)} required={isRandomMember(id)}
    step={randomRight ? undefined : rightOrder.indexOf(id) + 1}
    cycleLabel={'Include ' + name + ' in Right key cycle'}
    toggle={subsets ? checked => onToggle('right', id, checked) : undefined}
    choose={() => onRight(preset)} />
{/snippet}

{#if visibleStyles.length}
  <section id="shelf-left" class="shelf" class:mobile-active={active === 'left'} aria-labelledby="left-shelf-title" tabindex="-1">
    <div class="shelf-head">
      <h3 id="left-shelf-title">Left screen</h3>
      <p>{leftCycle
        ? `${leftOrder.length} in key cycle · ${leftPersist ? 'Remembers your last switch' : 'Starts at boot default'}`
        : 'Static previews using your keymap layers'}</p>
    </div>
    <div class="shelf-row">
      {#each visibleStyles as style (style.id)}
        {#if style.id === 'default' && cat}
          <div class="variant-group" role="group" aria-label="Keebart Mod group">
            <div class="group-head"><strong>Keebart Mod group</strong><span>One variant at a time</span></div>
            <div class="group-choices">
              {@render leftChoice(style)}
              {@render leftChoice(style, true)}
            </div>
            {#if leftCycle}
              <div class="group-cycle">
                {#if leftId === 'default'}<span class="start-badge">★ {leftPersist ? '1st · Start' : '1st · Boot'}</span>
                {:else if subsets}
                  <label class="cycle-toggle">
                    <input type="checkbox" checked={leftOrder.includes('default')}
                      aria-label="Include Keebart Mod group in Left key cycle"
                      onchange={event => {
                        if (!onToggle('left', 'default', event.currentTarget.checked)) {
                          event.currentTarget.checked = leftOrder.includes('default')
                        }
                      }} /> Cycle
                  </label>
                {/if}
                <div class="variant-toggle" role="group" aria-label="Keebart Mod variant">
                  <button type="button" aria-pressed={!catVariant} onclick={() => onVariant(false)}>Chart</button>
                  <button type="button" aria-pressed={catVariant} disabled={catUnavailable} onclick={() => onVariant(true)}>Cat</button>
                </div>
              </div>
            {/if}
          </div>
        {:else}
          {@render leftChoice(style)}
        {/if}
      {/each}
    </div>
    {#if leftCycle && customOrder}
      <CycleOrderStrip label="Left screen" ids={leftOrder} nameOf={leftName} onMove={(id, delta) => onMove('left', id, delta)} />
    {/if}
  </section>
{/if}

{#if artwork.length}
  <section id="shelf-right" class="shelf" class:mobile-active={active === 'right'} aria-labelledby="right-shelf-title" tabindex="-1">
    <div class="shelf-head">
      <h3 id="right-shelf-title">Right artwork</h3>
      <p>{rightCycle
        ? `${rightOrder.length} in key cycle · ${rightPersist ? 'Remembers your last switch' : 'Starts at boot default'}`
        : 'Pairs with any individual Left screen'}</p>
    </div>
    <div class="shelf-row">
      {#if artwork.some(preset => [RANDOM_ART, MOUNTAIN, BALLOON].includes(preset.id))}
      <div class="variant-group" role="group" aria-label="Balloon & Mountain group">
        <div class="group-head"><strong>Balloon &amp; Mountain group</strong><span>Random combo or single</span></div>
        <div class="group-choices">
          {#each artwork.filter(preset => [RANDOM_ART, MOUNTAIN, BALLOON].includes(preset.id)) as preset (preset.id)}
            {@render rightChoice(preset)}
          {/each}
        </div>
      </div>
      {/if}
      {#each artwork.filter(preset => ![RANDOM_ART, MOUNTAIN, BALLOON].includes(preset.id)) as preset (preset.id)}
        {@render rightChoice(preset)}
      {/each}
    </div>
    {#if rightCycle && customOrder}
      <CycleOrderStrip label="Right artwork" ids={rightOrder} nameOf={rightName} random={randomRight}
        onMove={(id, delta) => onMove('right', id, delta)} />
    {/if}
  </section>
{/if}

{#if themes.length}
  <section id="shelf-sets" class="shelf" class:mobile-active={active === 'sets'} aria-labelledby="sets-shelf-title" tabindex="-1">
    <div class="shelf-head">
      <h3 id="sets-shelf-title">Matched sets ({themes.length})</h3>
      <p>Change both screens together</p>
    </div>
    {#if bindingConflicts.length}
      <p class="showroom-warning">Remove {bindingConflicts.join(' and ')} from the keymap before staging a matched set.</p>
    {/if}
    <PairedThemes {themes} selectedId={pairId ?? ''} {inverted} {rotate180} stationary onSelect={onPair} />
  </section>
{/if}
