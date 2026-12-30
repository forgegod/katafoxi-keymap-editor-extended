<script lang="ts">
  import { tick } from 'svelte'
  import type { PairedDisplayPreset } from '@keymap-editor/keymap-core'
  import {
    initialState, loadSimulator, locks, modifiers, renderSimulatorFrame, startSimulatorClock, transports, typingMeter
  } from '../../keebart-wasm-simulator'
  import Button from '../Common/Button.svelte'
  import PairedScreen from './PairedScreen.svelte'

  let { theme, layers, inverted, rotate180, playing, reducedMotion }: {
    theme: PairedDisplayPreset
    layers: string[]
    inverted: boolean
    rotate180: boolean
    playing: boolean
    reducedMotion: boolean
  } = $props()

  const id = $props.id()
  const groups = [
    { key: 'mods', label: 'Held modifiers', choices: modifiers },
    { key: 'locks', label: 'Locks', choices: locks }
  ] as const
  let expanded = $state(false)
  let input = $state(initialState())
  const press = typingMeter()
  let render = $state.raw<Awaited<ReturnType<typeof loadSimulator>>>()

  $effect(() => {
    render = undefined
    if (!expanded) return
    const controller = new AbortController()
    loadSimulator(theme.id, controller.signal).then(result => {
      if (!controller.signal.aborted) render = result
    })
    return () => controller.abort()
  })

  $effect(() => {
    if (!render || !playing) return
    return startSimulatorClock(theme.animationMode, reducedMotion, delta => { input.nowMs += delta })
  })

  $effect.pre(() => {
    const last = Math.max(0, layers.length - 1)
    if (input.layer > last) input.layer = last
  })

  let frames = $state.raw<ReturnType<typeof renderSimulatorFrame>>()
  $effect(() => {
    if (!render) {
      frames = undefined
      return
    }
    const pair = renderSimulatorFrame(render, {
      ...input,
      layerName: layers[input.layer] ?? 'Base',
      nowMs: theme.animationMode === 'events' ? performance.now() : input.nowMs
    })
    frames = pair
    // Release the trapped instance and stop its clock until an explicit retry.
    if (!pair) render = null
  })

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
          <h3>{theme.name}</h3>
          <div class="paired-screens">
            <PairedScreen presetId={theme.id} side="left" liveFrame={frames?.left} {inverted} {rotate180} />
            <PairedScreen presetId={theme.id} side="right" liveFrame={frames?.right} {inverted} {rotate180} />
          </div>
          {#if frames}
            <p>Last key {input.lastKey || '—'} · {input.wpm} WPM</p>
          {/if}
        </div>
        <div class="simulator-fields">
          <p role="status">
            {#if render === null}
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
              <label>Typing speed (WPM)
                <input type="range" min="0" max="255" value={input.wpm}
                  oninput={event => {
                    input.wpm = event.currentTarget.valueAsNumber
                    input.wpmHistory = [...input.wpmHistory.slice(-9), input.wpm]
                  }} />
              </label>
            </div>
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
          {/if}
        </div>
      </section>
    {/if}
  </div>
</div>
