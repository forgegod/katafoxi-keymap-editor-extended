<script lang="ts">
  import {
    createReactiveLights, hasCustomSlots, LIGHT_LAYER_COUNT, lightPoints, pressLight,
    renderSpatialLight, renderStockLight, spatialLightSettings, spatialRgbCatalog,
    STOCK_EFFECTS, STOCK_SLOT_EFFECTS, type KeyBindingNode, type LayoutKey, type Rgb,
    type UnderglowPatch, type UnderglowReport, type UnderglowState
  } from '@keymap-editor/keymap-core'
  import { onMount, untrack } from 'svelte'
  import { pushEscapeHandler } from '../../escape-stack'
  import { downloadFileName, downloadText } from '../../download'
  import { previewUnderglow, previewUnderglowChanges } from '../../underglow-preview'
  import { previewBoard } from './board-preview'
  import './ColorAnimations.css'

  interface Props {
    layout: LayoutKey[]
    bindings: KeyBindingNode[][]
    keyboard?: string
    source: string | null
    confPath?: string | null
    report?: UnderglowReport
    layers: string[]
    staged: UnderglowPatch | null
    stageBlocker?: string | null
    saving: boolean
    onstage: (patch: UnderglowPatch | null) => void
    onclose: () => void
  }

  let { layout, bindings, keyboard, source, confPath, report, layers, staged, stageBlocker, saving, onstage, onclose }: Props = $props()

  interface Effect {
    key: string
    name: string
    id: number
    reactive: boolean
    stock?: number
  }

  const effectNames = [
    'Off', 'None', 'Solid color', 'Alpha / Mod', 'Vertical gradient', 'Horizontal gradient', 'Breathing',
    'Saturation band', 'Brightness band', 'Saturation pinwheel', 'Brightness pinwheel', 'Saturation spiral',
    'Brightness spiral', 'Cycle all', 'Cycle left / right', 'Cycle up / down', 'Moving chevron',
    'Radial cycle', 'Dual radial', 'Pinwheel', 'Spiral', 'Beacon', 'Rainbow beacon', 'Dual pinwheel',
    'Twinkle', 'Color twinkle', 'Hue wave', 'Hue pulse', 'Hue flow', 'Typing heatmap', 'Digital rain',
    'Reactive key', 'Reactive hue', 'Reactive wide', 'Reactive multiwide', 'Reactive cross',
    'Reactive multicross', 'Reactive nexus', 'Reactive multinexus', 'Reactive splash',
    'Reactive multisplash', 'Solid splash', 'Solid multisplash', 'Jellybean', 'Shimmer'
  ]
  const stockEffects: Effect[] = STOCK_EFFECTS.map((name, stock) => ({
    name, stock, id: STOCK_SLOT_EFFECTS[stock], key: `stock-${stock}`, reactive: false
  }))
  const spatialEffects: Effect[] = spatialRgbCatalog.effects.map(({ id, reactive }) => ({
    id, reactive, name: effectNames[id], key: `spatial-${id}`
  }))
  const effects = [...stockEffects, ...spatialEffects]
  const controls = [
    { key: 'brightness', label: 'Brightness', min: 0, max: 100, unit: '%' },
    { key: 'speed', label: 'Speed', min: 1, max: 5, unit: '' },
    { key: 'hue', label: 'Hue', min: 0, max: 359, unit: '°' },
    { key: 'saturation', label: 'Saturation', min: 0, max: 100, unit: '%' }
  ] as const
  const filters = ['All effects', 'Stock ZMK', 'Spatial', 'Reactive'] as const
  type Filter = typeof filters[number]
  const sourceNames: Record<string, string> = {
    demo: 'Demo', github: 'GitHub', filesystem: 'Filesystem', clipboard: 'Clipboard', usb: 'USB ZMK Studio', local: 'Dev local'
  }

  let dialog: HTMLDialogElement
  const loaded = $derived(previewUnderglow(report, staged))
  const initial = untrack(() => loaded.current)
  const initialSlot = initial.settings.start
  let settings = $state<UnderglowState>(initial)
  let editing = $state(initialSlot)
  let preview = $state(initial.spatial ? spatialEffects[initial.slots[initialSlot]] : stockEffects[initialSlot])
  let filter = $state<Filter>('All effects')
  let running = $state(true)
  let reduced = $state(false)
  let hidden = $state(false)
  let selected = $state<number>()
  let activeLayer = $state(0)
  let paintButton: HTMLButtonElement
  let paintColor = $state('#43b6e0')
  let palette = $state.raw<ReadonlyMap<number, Rgb>[]>([])
  let notice = $state('')
  let now = 0

  const points = $derived(lightPoints(layout, keyboard, bindings[activeLayer] ?? bindings[0]))
  const byPosition = $derived(new Map(points.map(point => [point.position, point])))
  const chosenKey = $derived(selected !== undefined && byPosition.has(selected) ? selected : points[0]?.position)
  const board = $derived(previewBoard(layout))
  const reactive = createReactiveLights()
  const thumbnailReactive = createReactiveLights()
  const thumbnails = new Map<string, { effect: Effect; context: CanvasRenderingContext2D }>()
  let hero: CanvasRenderingContext2D | null = null

  const visibleEffects = $derived(effects.filter(effect => {
    if (filter === 'Stock ZMK') return effect.stock !== undefined
    if (filter === 'Spatial') return effect.stock === undefined && !effect.reactive
    if (filter === 'Reactive') return effect.reactive
    return true
  }))
  const slotEffects = $derived(settings.slots.map((effect, index) => settings.spatial ? spatialEffects[effect] : stockEffects[index]))
  const matchesSlot = $derived(preview.key === slotEffects[editing].key)
  const canStage = $derived(source === 'github' && !!confPath && report?.ledStrip === true)
  const rgbSlots = $derived(source === 'github' ? report?.rgbSlots ?? 0 : 4)
  const review = $derived(previewUnderglowChanges(loaded, settings, rgbSlots))
  const snippet = $derived(review.diffLines.filter(line => line.startsWith('+ ')).map(line => line.slice(2)).join('\n'))

  function drawThumbnail(context: CanvasRenderingContext2D, effect: Effect) {
    const input = settings.settings
    const spatial = spatialLightSettings(effect.id, input, settings.brightnessMin, settings.brightnessMax)
    board.draw(context, position => {
      const point = byPosition.get(position)!
      return effect.stock === undefined
        ? renderSpatialLight(point, spatial, now, thumbnailReactive, { layer: 0 })
        : renderStockLight(effect.stock, point, input, now, settings.brightnessMin, settings.brightnessMax)
    })
  }

  function draw() {
    const active = byPosition
    const input = settings.settings
    const current = preview
    const motionTime = now
    const selectedPalette = palette[activeLayer]
    if (hero) {
      const spatial = spatialLightSettings(current.id, input, settings.brightnessMin, settings.brightnessMax)
      board.draw(hero, position => {
        const point = active.get(position)!
        if (selectedPalette?.has(position)) {
          return renderSpatialLight(point, spatial, motionTime, reactive, { layer: activeLayer, palette })
        }
        return current.stock === undefined
          ? renderSpatialLight(point, spatial, motionTime, reactive, { layer: activeLayer })
          : renderStockLight(current.stock, point, input, motionTime, settings.brightnessMin, settings.brightnessMax)
      }, chosenKey)
    }
    const example = points[Math.floor(points.length * .4)]
    if (example && now - (thumbnailReactive.hits.at(-1)?.at ?? -3000) >= 3000) {
      pressLight(thumbnailReactive, example, now)
    }
    for (const { effect, context } of thumbnails.values()) drawThumbnail(context, effect)
  }

  function mountHero(canvas: HTMLCanvasElement) {
    hero = canvas.getContext('2d')
    draw()
    return { destroy: () => { hero = null } }
  }

  function mountThumbnail(canvas: HTMLCanvasElement, effect: Effect) {
    const context = canvas.getContext('2d')
    if (context) {
      thumbnails.set(effect.key, { effect, context })
      drawThumbnail(context, effect)
    }
    return { destroy: () => { thumbnails.delete(effect.key) } }
  }

  $effect(() => { draw() })
  $effect(() => {
    if (!running || reduced || hidden) return
    let frame: number
    let previous: number | undefined
    function step(time: number) {
      previous ??= time
      const delta = time - previous
      if (delta >= 32) {
        now += delta
        previous = time
        draw()
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  })

  onMount(() => {
    const trigger = document.activeElement
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const syncMotion = () => { reduced = motion.matches }
    const syncVisibility = () => { hidden = document.visibilityState === 'hidden' }
    syncMotion()
    syncVisibility()
    motion.addEventListener('change', syncMotion)
    document.addEventListener('visibilitychange', syncVisibility)
    dialog.showModal()
    const escape = pushEscapeHandler(onclose)
    return () => {
      escape()
      motion.removeEventListener('change', syncMotion)
      document.removeEventListener('visibilitychange', syncVisibility)
      dialog.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  })

  function selectSlot(index: number) {
    editing = index
    preview = slotEffects[index]
  }

  function useInSlot(effect: Effect) {
    const slots = [...settings.slots] as [number, number, number, number]
    slots[editing] = effect.id
    settings = { ...settings, slots, spatial: hasCustomSlots(slots) }
    preview = settings.spatial ? spatialEffects[effect.id] : stockEffects[editing]
    notice = `Slot ${editing} now uses ${preview.name}.`
  }

  function resetSlots() {
    settings = { ...settings, slots: STOCK_SLOT_EFFECTS, spatial: false, settings: { ...settings.settings, start: 0 } }
    editing = 0
    preview = stockEffects[0]
    notice = 'Restored the four ZMK effects and startup slot.'
  }

  function update<K extends keyof UnderglowState['settings']>(key: K, value: UnderglowState['settings'][K]) {
    settings = { ...settings, settings: { ...settings.settings, [key]: value } }
  }

  function pulse(position = chosenKey) {
    if (position === undefined) return
    const point = byPosition.get(position)
    if (!point) return
    selected = position
    pressLight(reactive, point, now)
    notice = `Pulsed Key #${position}.`
    draw()
  }

  function paint() {
    if (chosenKey === undefined) return
    const color: Rgb = [
      parseInt(paintColor.slice(1, 3), 16), parseInt(paintColor.slice(3, 5), 16), parseInt(paintColor.slice(5, 7), 16)
    ]
    const next = new Map(palette[activeLayer])
    next.set(chosenKey, color)
    const layers = [...palette]
    layers[activeLayer] = next
    palette = layers
    notice = `Painted Key #${chosenKey} on layer ${activeLayer + 1}.`
  }

  function stage() {
    if (!canStage || review.error || saving || stageBlocker) return
    try {
      onstage(review.diffLines.length ? review.patch : null)
      onclose()
    } catch (error) {
      notice = (error as Error).message
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet + '\n')
      notice = 'Underglow settings copied.'
    } catch {
      notice = 'Clipboard access failed. Export .conf to download the settings.'
    }
  }
</script>

<dialog bind:this={dialog} class="color-dialog" aria-labelledby="color-title" oncancel={event => {
  event.preventDefault()
  onclose()
}}>
  <header class="color-header">
    <div>
      <h2 id="color-title">Color animations</h2>
      <div class="color-actions color-header-meta">
        <p>{sourceNames[source ?? '']}{keyboard ? ` · ${keyboard}` : ''}</p>
        <span class="color-pill">Works with ZMK Studio</span>
      </div>
    </div>
    <button type="button" class="color-button" onclick={onclose}>Close</button>
  </header>

  <div class="color-body">
    <section class="color-panel" aria-labelledby="color-slots">
      <div class="color-slot-header">
        <h3 id="color-slots">Firmware cycle slots</h3>
        <button type="button" class="color-button" onclick={resetSlots}>Reset to ZMK defaults</button>
        <div class="color-checks">
          <label><input type="checkbox" checked={settings.settings.onStart} onchange={event => update('onStart', event.currentTarget.checked)} /> On at boot</label>
          <label><input type="checkbox" checked={settings.settings.autoOffIdle} onchange={event => update('autoOffIdle', event.currentTarget.checked)} /> Auto-off idle</label>
        </div>
      </div>
      <div class="color-slots">
        {#each slotEffects as effect, index (index)}
          <div class="color-slot" class:editing={index === editing}>
            <strong>Slot {index} ({index + 1}/4)</strong>
            <span>{effect.name}</span>
            <button type="button" class="color-button" aria-pressed={settings.settings.start === index}
              aria-label={`${settings.settings.start === index ? '★ Start' : 'Set start'} Slot ${index}`}
              onclick={() => update('start', index)}>
              {settings.settings.start === index ? '★ Start' : 'Set start'}
            </button>
            <button type="button" class="color-button" aria-pressed={editing === index}
              aria-label={`${editing === index ? 'Editing · pick effect' : 'Click to swap effect'} for Slot ${index}`}
              onclick={() => selectSlot(index)}>
              {editing === index ? 'Editing · pick effect' : 'Click to swap effect'}
            </button>
          </div>
        {/each}
      </div>
      <p class="color-note">ZMK loads saved NVS RGB state after <code>*_START</code> defaults.</p>
    </section>

    <section class="color-panel color-hero" aria-labelledby="color-preview">
      <div class="color-hero-copy">
        <h3 id="color-preview">{matchesSlot ? `Slot ${editing} · ${preview.name}` : `Testing ${preview.name}`}</h3>
        {#if matchesSlot && settings.settings.start === editing}
          <span class="color-pill">★ Start slot</span>
        {/if}
        <p>Pick an effect in the gallery to preview it here.</p>
        <div class="color-actions">
          <button type="button" class="color-button color-primary" disabled={matchesSlot}
            onclick={() => useInSlot(preview)}>Apply to Slot {editing}</button>
          <button type="button" class="color-button" aria-pressed={running && !reduced} disabled={reduced}
            onclick={() => running = !running}>Animate preview</button>
        </div>
        {#if reduced}<p>Animation paused by your reduced-motion setting.</p>{/if}
      </div>

      <div class="color-sliders">
        {#each controls as control (control.key)}
          <label>
            <span>{control.label} <strong>{settings.settings[control.key]}{control.unit}</strong></span>
            {#if control.key === 'brightness'}
              <small id="color-brightness-range">{settings.brightnessMin}–{settings.brightnessMax}% range</small>
            {/if}
            <input aria-label={control.label} aria-describedby={control.key === 'brightness' ? 'color-brightness-range' : undefined}
              aria-valuetext={`${settings.settings[control.key]}${control.unit}`} type="range"
              min={control.key === 'brightness' ? settings.brightnessMin : control.min}
              max={control.key === 'brightness' ? settings.brightnessMax : control.max}
              value={settings.settings[control.key]}
              oninput={event => update(control.key, event.currentTarget.valueAsNumber)} />
          </label>
        {/each}
      </div>

      <div class="color-board">
        <!-- The adjacent key selector and Pulse button provide the same action with the keyboard. -->
        <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
        <canvas class="color-main-canvas" use:mountHero width="600" height="150" aria-hidden="true"
          onclick={event => {
            const position = board.hit(event.currentTarget, event.clientX, event.clientY)
            if (position !== undefined) pulse(position)
          }}></canvas>
        <div class="color-actions color-key-actions">
          <select aria-label="Preview key" value={chosenKey} onchange={event => selected = Number(event.currentTarget.value)}>
            {#each points as point (point.position)}
              <option value={point.position}>Key #{point.position}</option>
            {/each}
          </select>
          <button type="button" class="color-button" disabled={chosenKey === undefined} onclick={() => pulse()}>Pulse</button>
          <select aria-label="Palette layer" bind:value={activeLayer}>
            {#each layers.slice(0, LIGHT_LAYER_COUNT) as name, layer}
              <option value={layer}>{name || `Layer ${layer + 1}`}</option>
            {/each}
          </select>
          <input type="color" aria-label="Paint color" bind:value={paintColor} />
          <button type="button" class="color-button" bind:this={paintButton} disabled={chosenKey === undefined} onclick={paint}>Paint</button>
          {#if palette.some(layer => layer?.size)}
            <button type="button" class="color-button" onclick={() => { palette = []; notice = 'Cleared preview paint.'; paintButton.focus() }}>Clear paint</button>
          {/if}
        </div>
      </div>
    </section>

    <div class="color-gallery-head">
      <h3>Effect gallery <small>{visibleEffects.length} effects</small></h3>
      <div class="color-actions" role="group" aria-label="Effect filter">
        {#each filters as option}
          <button type="button" class="color-button" aria-pressed={filter === option} onclick={() => filter = option}>{option}</button>
        {/each}
      </div>
    </div>
    <div class="color-gallery">
      {#each visibleEffects as effect (effect.key)}
        <div class="color-card">
          <button type="button" class="color-card-preview" aria-pressed={preview.key === effect.key}
            aria-label={`Preview ${effect.name}`} onclick={() => preview = effect}>
            <canvas use:mountThumbnail={effect} width="190" height="56" aria-hidden="true"></canvas>
            <span>{effect.name}</span>
          </button>
          <div class="color-assignment-pills">
            {#each slotEffects as slotEffect, index (index)}
              {#if slotEffect.key === effect.key}
                <span class="color-pill">Slot {index}</span>
              {/if}
            {/each}
          </div>
          <button type="button" class="color-button color-use" aria-label={`Use in Slot ${editing}: ${effect.name}`}
            onclick={() => useInSlot(effect)}>Use in Slot {editing}</button>
        </div>
      {/each}
    </div>
  </div>

  <footer class="color-footer">
    {#if source === 'github' && !canStage}
      <p>Staging requires a companion .conf with LED strip support.</p>
    {:else if source === 'github' && rgbSlots !== 4}
      <p>Custom slots are preview only. This firmware does not advertise four spatial RGB slots.</p>
    {:else if source === 'usb'}
      <p>USB ZMK Studio supports lighting preview here. Use GitHub to stage firmware settings.</p>
    {:else if !canStage}
      <p>Connect a GitHub firmware repository to stage .conf changes.</p>
    {/if}
    {#if review.error && !(source === 'github' && rgbSlots !== 4 && hasCustomSlots(settings.slots))}
      <p class="color-error">{review.error}</p>
    {/if}
    {#if stageBlocker && canStage}<p>{stageBlocker}</p>{/if}
    <details>
      <summary>Review .conf diff{confPath ? ` · ${confPath}` : ''}</summary>
      <pre>{review.diffLines.length ? review.diffLines.join('\n') : 'No .conf changes to show.'}</pre>
    </details>
    <div class="color-footer-row">
      <div class="color-status" role="status">{notice || (staged ? 'Underglow settings staged for Publish.' : '')}</div>
      <div class="color-actions">
        <button type="button" class="color-button" disabled={!snippet} onclick={() =>
          downloadText(snippet + '\n', downloadFileName(keyboard ?? '', 'underglow.conf', 'keyboard'))}>Export .conf</button>
        <button type="button" class="color-button" disabled={!snippet} onclick={copy}>Copy .conf</button>
        <button type="button" class="color-button" onclick={onclose}>Cancel</button>
        <button type="button" class="color-button color-primary"
          disabled={!canStage || Boolean(review.error) || Boolean(stageBlocker) || saving || (!review.diffLines.length && !staged)}
          onclick={stage}>{staged && !review.diffLines.length ? 'Clear staged changes' : 'Stage .conf changes'}</button>
      </div>
    </div>
  </footer>
</dialog>
