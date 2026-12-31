<script lang="ts">
  import type { CentralAddon, CentralStyleOption } from '@keymap-editor/keymap-core'
  import type { CentralStyleSelection } from '../../display-combinations'
  import Button from '../Common/Button.svelte'
  import SharpMipScreen from './SharpMipScreen.svelte'
  import { drawAddonStrip, rgbThumbnail, screenThumbnail } from './display-thumbnails'

  const id = $props.id()
  let {
    active, name, rgbOption, rgb = $bindable(false), timeout = $bindable(2000), timeoutInvalid,
    underglow, paired, addons, styleOptions, styleSelection, duration = $bindable(''), durationInvalid,
    showDuration, flashWarning, onAddon, onOption, leftCycle, rightCycle, leftPersist, rightPersist,
    rightAnim, subsets, canLeft, canRight, onSwitch, onPersist, onAnimation, bindings,
    repositoryHref, companionHref, pairDescription
  }: {
    active: boolean
    name: string
    rgbOption?: CentralAddon
    rgb: boolean
    timeout: number | undefined
    timeoutInvalid: boolean
    underglow: boolean
    paired: boolean
    addons: CentralAddon[]
    styleOptions: CentralStyleOption[]
    styleSelection: CentralStyleSelection
    duration: string
    durationInvalid: boolean
    showDuration: boolean
    flashWarning?: number
    onAddon: (id: string) => void
    onOption: (option: CentralStyleOption, value: number | boolean | string) => void
    leftCycle: boolean
    rightCycle: boolean
    leftPersist?: boolean
    rightPersist?: boolean
    rightAnim: boolean
    subsets: boolean
    canLeft: boolean
    canRight: boolean
    onSwitch: (side: 'left' | 'right', on: boolean) => void
    onPersist: (side: 'left' | 'right', on: boolean) => void
    onAnimation: (on: boolean) => void
    bindings: string[]
    repositoryHref: (repository: string) => string | undefined
    companionHref: (path: string) => string | undefined
    pairDescription?: string
  } = $props()

  let keySwitching = $state<HTMLElement>()
  let dock = $state<HTMLElement>()
  let content = $state<HTMLDivElement>()
  let hasOverflow = $state(false)

  $effect(() => {
    const scrollport = dock
    const body = content
    if (!scrollport || !body || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const { overflowY } = getComputedStyle(scrollport)
      hasOverflow = (overflowY === 'auto' || overflowY === 'scroll') &&
        scrollport.clientHeight > 0 && scrollport.scrollHeight > scrollport.clientHeight
    }
    const observer = new ResizeObserver(measure)
    observer.observe(scrollport)
    observer.observe(body)
    measure()
    return () => observer.disconnect()
  })
  const addonLabels: Record<string, string> = {
    modifiers: 'Modifiers', hid_indicators: 'HID locks', raw_hid_telemetry: 'Computer info (USB)'
  }
  const addonDescriptions: Record<string, string> = {
    modifiers: 'Held Ctrl, Shift, Alt, Gui',
    hid_indicators: 'Caps, Num, Scroll, Caps Word',
    raw_hid_telemetry: 'Time, volume and layout via the desktop companion app'
  }
  const rgbDescription = 'Briefly covers your Left screen when you adjust RGB lighting.'
  const rgbDetails = $derived([
    id + '-rgb-desc', rgb && !underglow ? id + '-underglow' : '',
    rgb && paired ? id + '-matched-rgb' : '', timeoutInvalid ? id + '-timeout-error' : ''
  ].filter(Boolean).join(' '))
</script>

{#snippet optionField(option: CentralStyleOption)}
  {@const value = styleSelection.optionValues[option.kconfigSymbol] ?? option.default}
  <label class="display-central-option" class:is-checkbox={option.type === 'bool'}>
    {#if option.type === 'bool'}
      <input type="checkbox" checked={value === true} onchange={event => onOption(option, event.currentTarget.checked)} />
      {option.label}
    {:else if option.type === 'int'}
      {option.label}
      <input type="number" {value} min={option.min} max={option.max} step="1"
        oninput={event => onOption(option, event.currentTarget.valueAsNumber)} />
    {:else}
      {option.label}
      <input type="text" {value} oninput={event => onOption(option, event.currentTarget.value)} />
    {/if}
  </label>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard-scrollable dock) -->
<section id="tune-dock" class="tune-dock" class:mobile-active={active} class:has-overflow={hasOverflow}
  aria-label="Features and tuning" tabindex="0" bind:this={dock}>
  <div class="tune-content" bind:this={content}>
    <header class="tune-heading">
      <strong>Tune · {name}</strong>
      {#if !paired && (canLeft || canRight)}
        <Button onclick={() => {
          keySwitching?.focus({ preventScroll: true })
          keySwitching?.scrollIntoView?.({ block: 'nearest' })
        }}>Key switching ↓</Button>
      {/if}
    </header>

    {#if rgbOption}
      <div class="tune-card rgb-feature-card" class:tuned={rgb}>
        <input type="checkbox" id={id + '-rgb'} bind:checked={rgb}
          aria-labelledby={id + '-rgb-title'} aria-describedby={rgbDetails} />
        <label class="tune-card-hit" for={id + '-rgb'} aria-hidden="true"></label>
        <div class="tune-body">
          <strong class="tune-card-title" id={id + '-rgb-title'}>RGB Control Overlay</strong>
          <p id={id + '-rgb-desc'}>{rgbDescription}</p>
          {#if rgb}
            <label class="rgb-timeout-inline">Timeout (ms)
              <input type="number" min="500" max="10000" step="1" required bind:value={timeout}
                aria-invalid={timeoutInvalid} aria-describedby={rgbDetails} />
            </label>
            {#if timeoutInvalid}
              <p class="showroom-warning" role="alert" id={id + '-timeout-error'}>Use a whole number from 500 to 10000 ms.</p>
            {/if}
            {#if !underglow}
              <p class="showroom-warning" id={id + '-underglow'}>RGB Control Overlay requires <code>CONFIG_ZMK_RGB_UNDERGLOW=y</code>.</p>
            {/if}
            {#if paired}
              <p class="showroom-warning" id={id + '-matched-rgb'}>RGB on Matched sets requires the updated <code>sharp_mip</code> shield.</p>
            {/if}
          {/if}
        </div>
        <div class="rgb-tune-preview">
          <SharpMipScreen side="left" frameBytes={rgbThumbnail} compact />
        </div>
      </div>
    {/if}

    {#if !paired}
      {#each addons as addon (addon.id)}
        {@const enabled = styleSelection.addonIds.includes(addon.id)}
        {@const addonId = id + '-' + addon.id}
        {@const app = addon.companionApp}
        {@const bytes = screenThumbnail({ centralAddons: [addon.id] }, []).left}
        <label class="tune-card strip-card" class:tuned={enabled}>
          <input type="checkbox" checked={enabled} aria-labelledby={addonId}
            aria-describedby={addonId + '-desc' + (app ? ' ' + addonId + '-app' : '')} onchange={() => onAddon(addon.id)} />
          <span class="tune-body">
            <strong class="tune-card-title" id={addonId}>{addonLabels[addon.id] ?? addon.label}</strong>
            <span id={addonId + '-desc'}>{addonDescriptions[addon.id] ?? addon.description ?? ''}</span>
          </span>
          <span class="mip-bezel addon-strip" aria-hidden="true">
            <canvas width="68" height={app ? 28 : 12} use:drawAddonStrip={bytes}></canvas>
          </span>
        </label>
        {#if app}
          {@const appHref = repositoryHref(app.sourceFork)}
          {@const docs = companionHref(app.docsPath)}
          <p class="addon-companion" id={addonId + '-app'}>
            Host telemetry requires
            {#if appHref}<a href={appHref} target="_blank" rel="noopener noreferrer">{app.name}</a>
            {:else}{app.name}{/if}.
            {#if docs}<a href={docs} target="_blank" rel="noopener noreferrer"><code>{app.docsPath}</code></a>
            {:else}<code>{app.docsPath}</code>{/if}
          </p>
        {/if}
        {#if enabled}
          {#each addon.subOptions as option (option.id)}{@render optionField(option)}{/each}
        {/if}
      {/each}

      {#if canLeft || canRight}
        <section class="runtime-box" aria-labelledby={id + '-runtime-title'} tabindex="-1" bind:this={keySwitching}>
          <div class="runtime-head"><strong id={id + '-runtime-title'}>Key-switchable screens</strong>
            {#if subsets}<span>Tick Cycle on cards</span>{/if}
          </div>
          {#each [
            { side: 'left', show: canLeft, enabled: leftCycle, persist: leftPersist,
              title: 'Cycle Left screens by key', code: '&sharp_mip_central_style_next' },
            { side: 'right', show: canRight, enabled: rightCycle, persist: rightPersist,
              title: 'Cycle Right artwork by key', code: '&sharp_mip_art_next' }
          ] as cycle (cycle.side)}
            {@const side = cycle.side === 'left' ? 'left' : 'right'}
            {#if cycle.show}
              <div class="runtime-item">
                <label class="check-label">
                  <input type="checkbox" checked={cycle.enabled} onchange={event => onSwitch(side, event.currentTarget.checked)} />
                  <strong>{cycle.title}</strong>
                </label>
                {#if cycle.enabled}
                  <p class="runtime-code-line"><code>{cycle.code}</code> {bindings.includes(cycle.code) ? 'Bound' : 'Assign to a key'}</p>
                  <label class="check-label">
                    <input type="checkbox" checked={cycle.persist ?? false} onchange={event => onPersist(side, event.currentTarget.checked)} />
                    Remember after reboot
                  </label>
                  {#if side === 'right' && !subsets}
                    <label class="check-label">
                      <input type="checkbox" checked={rightAnim} onchange={event => onAnimation(event.currentTarget.checked)} />
                      Include Urchin Loop
                    </label>
                  {/if}
                {:else if bindings.includes(cycle.code)}
                  <p class="showroom-warning">This keymap binds <code>{cycle.code}</code> while cycling is off.</p>
                {/if}
              </div>
            {/if}
          {/each}
        </section>
      {/if}

      {#if styleOptions.length}
        <details class="tune-options"><summary>Screen options</summary>
          {#each styleOptions as option (option.kconfigSymbol)}{@render optionField(option)}{/each}
        </details>
      {/if}
      {#if showDuration}
        <label class="display-duration-field">Total duration (ms)
          <input type="text" inputmode="numeric" bind:value={duration} aria-invalid={durationInvalid} />
        </label>
        {#if durationInvalid}<p class="showroom-warning" role="alert">Total duration must be an integer between 300 and 600000 ms.</p>{/if}
      {/if}
      {#if flashWarning}<p>High flash use · {flashWarning} bytes</p>{/if}
    {:else if pairDescription}
      <p>{pairDescription}</p>
    {/if}
  </div>
</section>
