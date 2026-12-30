<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { getSharpMipDisplayCatalog, type PairedDisplayPreset } from '@keymap-editor/keymap-core'
  import {
    initialState, loadPackedSimulator, locks, modifiers, renderSimulatorFrame, startSimulatorClock, transports, typingMeter
  } from '../../keebart-wasm-simulator'
  import {
    composeRgbOverlay, nextCustomFrameDelay, renderCustomDisplayFrames, rgbEffects,
    type CustomSimulatorConfig, type RgbOverlayState
  } from '../../sharp-mip-simulator'
  import Button from '../Common/Button.svelte'
  import SharpMipScreen from './SharpMipScreen.svelte'

  type Combination = { kind: 'paired'; theme: PairedDisplayPreset }
    | ({ kind: 'custom'; name?: string; tagline?: string; description?: string } & CustomSimulatorConfig)

  let {
    combination, layers, inverted, rotate180, playing, reducedMotion,
    rgbOverlayEnabled = false, rgbOverlayTimeoutMs = 2000
  }: {
    combination: Combination
    layers: string[]
    inverted: boolean
    rotate180: boolean
    playing: boolean
    reducedMotion: boolean
    rgbOverlayEnabled?: boolean
    rgbOverlayTimeoutMs?: number
  } = $props()

  const id = $props.id()
  const groups = [
    { key: 'mods', label: 'Held modifiers', choices: modifiers },
    { key: 'locks', label: 'Locks', choices: locks }
  ] as const
  const theme = $derived(combination.kind === 'paired' ? combination.theme : null)
  const custom = $derived(combination.kind === 'custom' ? combination : null)
  const details = $derived.by(() => {
    if (combination.kind === 'paired') return combination.theme
    const config = combination
    const catalog = getSharpMipDisplayCatalog()
    const style = catalog.centralStyles?.find(style => style.id === config.centralStyle)
    const preset = catalog.presets.find(preset => preset.id === config.peripheralPreset)
    const central = (style?.label ?? config.centralStyle) + (config.bongoCat ? ' + Bongo Cat' : '')
    const peripheral = preset?.label ?? config.peripheralPreset
    return {
      name: config.name ?? 'Custom Split',
      tagline: config.tagline ?? central + ' · ' + peripheral,
      description: config.description ?? `Left shows ${central} status. Right shows the peripheral battery and split link above ${peripheral}.`
    }
  })

  let expanded = $state(true)
  let input = $state(initialState())
  const press = typingMeter()
  let render = $state.raw<Awaited<ReturnType<typeof loadPackedSimulator>>>()
  let frames = $state.raw<ReturnType<typeof renderCustomDisplayFrames>>()

  $effect.pre(() => {
    render = undefined
    frames = undefined
    input.nowMs = 0
    if (!expanded || !theme) return
    const controller = new AbortController()
    loadPackedSimulator(theme.id, controller.signal).then(result => {
      if (!controller.signal.aborted) render = result
    })
    return () => controller.abort()
  })

  const posePeriod = $derived(custom?.bongoCat && input.wpm ? (input.wpm >= 60 ? 150 : 300) : 0)

  $effect(() => {
    if (!expanded || !playing || reducedMotion) return
    const advance = (delta: number) => { input.nowMs += delta }
    if (custom) {
      const config = custom
      const pose = posePeriod
      return startSimulatorClock('always', false, advance,
        () => nextCustomFrameDelay(config, pose, untrack(() => input.nowMs)))
    }
    if (!theme || render === undefined) return
    return startSimulatorClock(render ? theme.animationMode : 'balanced', false, advance)
  })

  $effect.pre(() => {
    const last = Math.max(0, layers.length - 1)
    if (input.layer > last) input.layer = last
  })

  $effect(() => {
    if (!expanded) return
    const state = { ...input, layerName: layers[input.layer] ?? 'Base' }
    if (custom) {
      frames = renderCustomDisplayFrames({ ...custom, layers }, state)
    } else if (render) {
      if (theme?.animationMode === 'events') state.nowMs = performance.now()
      const pair = renderSimulatorFrame(render, state)
      frames = pair
      if (!pair) render = null
    } else {
      frames = undefined
    }
  })

  let rgb = $state.raw<RgbOverlayState>()
  let sample = 0
  const left = $derived(rgb && frames ? composeRgbOverlay(frames.left, rgb) : frames?.left)

  // The panel spreads playback and orientation together with the RGB props.
  // Only selection changes, collapse or disabling the overlay should dismiss it.
  const overlaySelection = $derived(expanded && rgbOverlayEnabled ? custom ?? render : null)
  const timeoutMs = $derived(
    Number.isFinite(rgbOverlayTimeoutMs) && rgbOverlayTimeoutMs > 0 ? rgbOverlayTimeoutMs : 2000
  )

  $effect.pre(() => {
    if (overlaySelection) return () => { rgb = undefined }
  })

  $effect(() => {
    if (!rgb) return
    const timer = setTimeout(() => { rgb = undefined }, timeoutMs)
    return () => clearTimeout(timer)
  })

  function testOverlay() {
    const step = sample++ % 4
    rgb = {
      on: step !== 3, effect: step as RgbOverlayState['effect'],
      hue: 30 + step * 90, saturation: 100 - step * 15, brightness: 40 + step * 20
    }
  }

  async function toggle(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    const button = event.currentTarget
    expanded = !expanded
    if (expanded) {
      await tick()
      button.scrollIntoView({ block: 'start' })
    }
  }

  function type(event: Event & { currentTarget: HTMLInputElement }) {
    if (event instanceof InputEvent && event.isComposing) return
    for (const key of event.currentTarget.value) press(key, performance.now(), input)
    event.currentTarget.value = ''
  }
</script>

<div class="simulation">
  <Button aria-expanded={expanded} aria-controls={id} aria-label="Live simulator"
    onclick={toggle}>
    <span aria-hidden="true">{expanded ? '−' : '+'}</span> Live simulator
  </Button>
  <div {id} hidden={!expanded}>
    {#if expanded}
      <section class="definition-group simulator-body" aria-label="Display simulator">
        <div class="simulator-preview">
          <h3>{details.name}</h3>
          <div class="paired-screens">
            <SharpMipScreen presetId={theme?.id} side="left" frameBytes={left} elapsedMs={input.nowMs} {inverted} {rotate180} />
            <SharpMipScreen presetId={theme?.id} side="right" frameBytes={frames?.right} elapsedMs={input.nowMs} {inverted} {rotate180} />
          </div>
          {#if frames}
            <p>Last key {input.lastKey || '—'} · {input.wpm} WPM</p>
          {/if}
        </div>
        <div class="simulator-fields">
          <div class="simulator-info">
            <strong>Left · Central / Right · Peripheral</strong>
            <p>{details.tagline}</p>
            <p>{details.description}</p>
          </div>
          <p role="status">
            {#if custom}
              Live layout preview · Firmware artwork and poses with simplified lettering.
              {#if custom.centralAddons?.includes('raw_hid_telemetry')} Sample host data.{/if}
            {:else if render === null}
              Live simulator unavailable. Showing recorded frames. Close and reopen the simulator to retry.
            {:else if frames}
              Preview only. Each theme shows different details.
            {:else}
              Loading live simulator…
            {/if}
          </p>
          {#if frames}
            <div class="simulator-row">
              <label>Live typing
                <input type="text" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" oninput={type}
                  onkeydown={event => {
                    if (event.key === 'Enter') event.preventDefault()
                    if (event.key === 'Enter' || event.key === 'Backspace') press(event.key, performance.now(), input)
                  }} />
              </label>
              <Button onclick={() => press(' ', performance.now(), input)}>Press Space</Button>
            </div>
            <div class="simulator-row">
              <label>Active layer
                <select bind:value={input.layer}>
                  {#each layers as name, index}
                    <option value={index}>{name}</option>
                  {:else}
                    <option value={0}>Base</option>
                  {/each}
                </select>
              </label>
              {#if rgbOverlayEnabled}
                <Button onclick={testOverlay}>Test RGB overlay</Button>
              {/if}
            </div>
            {#if rgb}
              <p role="status">RGB {rgb.on ? 'ON' : 'OFF'} · {rgbEffects[rgb.effect]} · H {rgb.hue}° · S {rgb.saturation}% · B {rgb.brightness}%</p>
            {/if}
            <details>
              <summary>More simulator inputs</summary>
              <div class="simulator-fields">
                <label>Typing speed (WPM)
                  <input type="range" min="0" max="255" value={input.wpm}
                    oninput={event => {
                      input.wpm = event.currentTarget.valueAsNumber
                      input.wpmHistory = [...input.wpmHistory.slice(-9), input.wpm]
                    }} />
                </label>
                {#each groups as group}
                  <fieldset>
                    <legend>{group.label}</legend>
                    {#each Object.entries(group.choices) as [label, bit]}
                      <label class="definition-check">
                        <input type="checkbox" checked={Boolean(input[group.key] & bit)}
                          onchange={() => { input[group.key] ^= bit }} /> {label}
                      </label>
                    {/each}
                  </fieldset>
                {/each}
                <div class="simulator-row">
                  <label>Transport
                    <select bind:value={input.transport}>
                      {#each Object.keys(transports) as name}<option>{name}</option>{/each}
                    </select>
                  </label>
                  <label>BLE profile
                    <select bind:value={input.profile} disabled={input.transport !== 'BLE'}>
                      {#each [1, 2, 3, 4, 5] as profile}<option value={profile}>{profile}</option>{/each}
                    </select>
                  </label>
                </div>
                <div class="simulator-row">
                  <label>Central battery ({input.centralBattery}%)
                    <input type="range" min="0" max="100" bind:value={input.centralBattery} />
                  </label>
                  <label class="definition-check"><input type="checkbox" bind:checked={input.centralCharging} /> Central charging</label>
                </div>
                <div class="simulator-row">
                  <label>Peripheral battery ({input.peripheralBattery}%)
                    <input type="range" min="0" max="100" bind:value={input.peripheralBattery} />
                  </label>
                  <label class="definition-check"><input type="checkbox" bind:checked={input.peripheralCharging} /> Peripheral charging</label>
                </div>
                <label class="definition-check"><input type="checkbox" bind:checked={input.peripheralConnected} /> Peripheral connected</label>
              </div>
            </details>
          {/if}
        </div>
      </section>
    {/if}
  </div>
</div>

<style>
  .simulation {
    container-type: inline-size;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .simulator-info {
    display: grid;
    gap: 4px;
    white-space: normal;
  }

  .simulation p {
    margin: 0;
  }

  summary {
    cursor: pointer;
    line-height: 32px;
    color: var(--text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  details, label, input, select {
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
  }

  @container (min-width: 270px) and (max-width: 510px) {
    .simulation .simulator-body {
      grid-template-columns: 110px minmax(0, 1fr);
      gap: 8px;
      padding: 8px;
    }

    .simulator-preview .paired-screens {
      gap: 6px;
    }

    .simulator-preview :global(.mip-bezel) {
      width: 44px;
      padding: 3px;
    }
  }
</style>
