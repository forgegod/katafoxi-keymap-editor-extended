<script lang="ts">
  import type { ComponentProps } from 'svelte'
  import { initialState, locks, modifiers } from '../../keebart-wasm-simulator'
  import Button from '../Common/Button.svelte'
  import LiveSimulator, { type LiveStageState } from './LiveSimulator.svelte'
  import SharpMipScreen from './SharpMipScreen.svelte'
  import { liveBoardFrames } from './paired-preview.svelte.js'

  let {
    combination, layers, playing, inverted, rotate180, visuallyRotated, canInvert, canRotate,
    rgb, timeout, leftName, rightName, leftNext, rightNext, restart, onNavigate,
    onPlayback, onInvert, onRotate, mobile, pairedId
  }: {
    combination: ComponentProps<typeof LiveSimulator>['combination'] | null
    layers: string[]
    playing: boolean
    inverted: boolean
    rotate180: boolean
    visuallyRotated: boolean
    canInvert: boolean
    canRotate: boolean
    rgb: boolean
    timeout?: number
    leftName: string
    rightName: string
    leftNext?: () => void
    rightNext?: () => void
    restart?: () => void
    onNavigate: (shelf: 'left' | 'right' | 'sets') => void
    onPlayback: () => void
    onInvert: () => void
    onRotate: () => void
    mobile: boolean
    pairedId?: string
  } = $props()

  const id = $props.id()
  const switches = [
    { label: 'Ctrl', field: 'mods', bit: modifiers.Ctrl },
    { label: 'Shift', field: 'mods', bit: modifiers.Shift },
    { label: 'Alt', field: 'mods', bit: modifiers.Alt },
    { label: 'Gui', field: 'mods', bit: modifiers.GUI },
    { label: 'Caps', field: 'locks', bit: locks.Caps }
  ] as const
  const fallbackInput = $state(initialState())
  const fallback: LiveStageState = { input: fallbackInput, type() {}, pressKey() {}, testOverlay() {} }
  let inputsOpen = $state(false)
</script>

{#snippet stage(sim: LiveStageState)}
  <section class="live-stage-box" aria-label="Live display simulator">
    <div class="two-screens">
      {#each ['left', 'right'] as side (side)}
        {@const left = side === 'left'}
        <div class="stage-slot" data-side={side}>
          <button type="button" class="stage-screen-btn" aria-label={left ? 'Browse Left screen' : 'Browse Right artwork'}
            onclick={() => onNavigate(pairedId ? 'sets' : left ? 'left' : 'right')}>
            <span class="slot-role">{left ? 'Left' : 'Right'}{#if left && sim.rgb}<span class="display-chip" role="status" aria-label={sim.rgb.on ? 'RGB on' : 'RGB off'}>RGB</span>{/if}</span>
            <SharpMipScreen side={left ? 'left' : 'right'}
              presetId={pairedId} frameBytes={left ? sim.left : sim.right} elapsedMs={sim.input.nowMs}
              {inverted} rotate180={visuallyRotated} compact />
            <span class="slot-name">{left ? leftName : rightName}</span>
          </button>
          <div class="stage-slot-actions">
            {#if left && leftNext}<Button onclick={leftNext} aria-label="Next Left screen">↻ Next</Button>{/if}
            {#if left && rgb}<Button onclick={sim.testOverlay}>Test RGB</Button>{/if}
            {#if !left && restart}<Button onclick={restart}>↻ Restart</Button>{/if}
            {#if !left && rightNext}<Button onclick={rightNext} aria-label="Next Right artwork">↻ Next</Button>{/if}
          </div>
        </div>
      {/each}
    </div>
    <details class="feel-details" open={!mobile || inputsOpen} ontoggle={event => {
      if (mobile) inputsOpen = event.currentTarget.open
    }}>
      <summary>Test typing &amp; layer</summary>
      <section class="feel-bar" aria-label="Simulator inputs">
        <label>Live typing
          <input type="text" placeholder="Type here…" maxlength="64" autocomplete="off" disabled={!combination}
            autocapitalize="off" spellcheck="false" oninput={sim.type} onkeydown={event => {
              if (event.key === 'Enter') event.preventDefault()
              if (event.key === 'Enter' || event.key === 'Backspace') sim.pressKey(event.key)
            }} />
        </label>
        <div class="feel-row">
          <label>Layer
            <select bind:value={sim.input.layer}>
              {#each layers as name, index}<option value={index}>{name}</option>
              {:else}<option value={0}>Base</option>{/each}
            </select>
          </label>
          <Button onclick={() => sim.pressKey(' ')}>Space</Button>
        </div>
        <div class="feel-status">Last key {sim.input.lastKey || '—'} · {sim.input.wpm} WPM</div>
        {#if sim.status}<p role="status">{sim.status}</p>{/if}
        <details class="more-inputs">
          <summary>More inputs</summary>
          <div class="wpm-field">
            <div class="wpm-head"><label for={id + '-wpm'}>WPM</label><strong>{sim.input.wpm}</strong></div>
            <input id={id + '-wpm'} type="range" min="0" max="255" value={sim.input.wpm}
              oninput={event => {
                sim.input.wpm = event.currentTarget.valueAsNumber
                sim.input.wpmHistory = [...sim.input.wpmHistory.slice(-9), sim.input.wpm]
              }} />
          </div>
          <div class="inline-checks">
            {#each switches as control (control.label)}
              <label class="check-label">
                <input type="checkbox" checked={Boolean(sim.input[control.field] & control.bit)}
                  onchange={() => { sim.input[control.field] ^= control.bit }} />{control.label}
              </label>
            {/each}
          </div>
        </details>
      </section>
    </details>
  </section>
{/snippet}

<div class="stage-pinned">
  <div class="stage-toolbar" role="group" aria-label="Preview controls">
    <strong>Live preview</strong>
    <Button aria-label={playing ? 'Pause preview' : 'Play preview'} onclick={onPlayback}>{playing ? 'Pause' : 'Play'}</Button>
    <Button aria-pressed={inverted} disabled={!canInvert} onclick={onInvert}>Dark bg</Button>
    <Button aria-label="Rotate 180°" aria-pressed={rotate180} disabled={!canRotate} onclick={onRotate}>180°</Button>
  </div>
  {#if combination}
    <LiveSimulator {combination} {layers} {inverted} {playing} rotate180={visuallyRotated}
      rgbOverlayEnabled={rgb} rgbOverlayTimeoutMs={timeout} showroom={stage} onBoardFrames={liveBoardFrames.set} />
  {:else}
    {@render stage(fallback)}
  {/if}
</div>
