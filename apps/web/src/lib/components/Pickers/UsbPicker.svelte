<script lang="ts">
  import { getContext, onDestroy, tick, untrack } from 'svelte'
  import {
    decodeStudioHid, encodeStudioHid, encodeKeyBinding, expandStudioUnicodeBinding, parseKeyBinding,
    STUDIO_MODIFIERS, studioCellOptions, studioCharacterBinding, studioKeycodeChoices, studioUnicodeAliases, studioUnicodePair, unicodeBinding as characterBinding,
    unicodeGlyph, type StudioParameterValue
  } from '@keymap-editor/keymap-core'
  import Button from '../Common/Button.svelte'
  import { USB_LIMITS, USB_PICKER, type UsbPickerBridge, UsbStudio, usbStudioAvailable, type UsbStudioStatus } from '../../usb-studio'
  import type { UsbKeyboardSelection } from '../../editor/types'
  import { editor } from '../../editor.svelte'
  import './UsbPicker.css'

  let { onSelect, onUseClipboard }: { onSelect: (event: UsbKeyboardSelection) => Promise<boolean>; onUseClipboard: () => void } = $props()
  const bridge = getContext<UsbPickerBridge | undefined>(USB_PICKER)
  const available = usbStudioAvailable()
  let status = $state<UsbStudioStatus>({ state: available ? 'disconnected' : 'unavailable' })
  let selection = $state.raw<UsbKeyboardSelection | undefined>()
  let verifiedDraft: typeof editor.draftKeymap
  const session = new UsbStudio(event => onSelect(event), (next, owner, update) => {
    status = next
    if (bridge) bridge.pending = !owner && ['connecting', 'locked', 'unlocked'].includes(next.state)
    if (owner) selection = owner
    editor.acceptUsbStudioState(next, owner, update)
    if (update && owner === editor.usbSelection) verifiedDraft = editor.draftKeymap
  }, () => editor.captureUsbLoadGuard(), owner => editor.source === 'usb' && editor.usbSelection === owner)
  let layer = $state(0)
  let position = $state(0)
  let behavior = $state<number | undefined>()
  let cells = $state<(number | undefined)[]>([0, 0])
  let layerControl = $state<HTMLSelectElement>()
  const layers = $derived(selection?.studio.layerIds ?? [])
  const behaviors = $derived.by(() => {
    // Successful readbacks may carry fresh parameter choices for this ID.
    void editor.draftKeymap
    return selection?.studio.behaviors ?? []
  })
  const details = $derived(behaviors.find(item => item.id === behavior))
  const options = $derived(studioCellOptions(details, layers, cells[0]))
  let format = $state<'numeric' | 'unicode' | 'raw'>('numeric')
  let unicodeSource = $state('')
  let normal = $state('')
  let shift = $state('')
  let unicodeBehavior = $state<number | undefined>()
  const unicodeBinding = $derived.by(() => {
    try {
      const binding = parseKeyBinding(unicodeSource)
      return binding.value === '&uc' ? binding : undefined
    } catch {
      return undefined
    }
  })
  const unicodeDetails = $derived(behaviors.find(item => item.id === unicodeBehavior))
  const aliases = $derived(unicodeDetails ? studioUnicodeAliases(unicodeDetails) : [])
  const noMetadata = $derived(format === 'unicode' ? unicodeDetails?.metadata.length === 0 :
    details?.metadata.length === 0 && cells.some(cell => cell !== 0))
  const preset = $derived(aliases.some(alias => unicodeSource === '&uc ' + alias.code) ? unicodeSource : '')
  const expanded = $derived(unicodeBinding && expandStudioUnicodeBinding(unicodeBinding))
  const writable = $derived(!status.resetRequired && status.state === 'unlocked' && !status.busy && !!selection && editor.usbSelection === selection)

  $effect(() => {
    if (!selection) return
    layer = position = 0
    unicodeBehavior = undefined
    if (bridge) bridge.unicodeId = undefined
  })
  const current = $derived(selection && editor.draftKeymap?.layers[layer]?.[position])
  function loadBinding() {
    behavior = typeof current?.value === 'number' ? current.value : undefined
    cells = current?.params.map(cell => Number(cell.value)) ?? [0, 0]
  }
  // Only a verified readback of the chosen Unicode behavior can repopulate
  // its fields. A new owner or an external snapshot resets the entire form.
  $effect(() => {
    const draft = editor.draftKeymap
    if (!selection || selection !== editor.usbSelection) return
    untrack(() => editPosition(draft === verifiedDraft && format === 'unicode' && current?.value === unicodeBehavior))
  })

  function setCharacters() {
    const binding = studioCharacterBinding(normal, shift)
    unicodeSource = binding ? encodeKeyBinding(binding) : ''
  }

  function showCharacters() {
    const pair = expanded
    normal = pair && pair.param1 <= 0x10ffff ? String.fromCodePoint(pair.param1) : ''
    shift = normal && pair?.param2 && pair.param2 <= 0x10ffff ? String.fromCodePoint(pair.param2) : ''
  }

  function editPosition(decodeUnicode = true) {
    loadBinding()
    const pair = decodeUnicode && details && studioUnicodePair(details, {
      behaviorId: details.id, param1: cells[0]!, param2: cells[1]!
    }, bridge?.unicodeId ?? unicodeBehavior)
    format = pair ? 'unicode' : 'numeric'
    unicodeSource = pair ? encodeKeyBinding(characterBinding(...pair)) : ''
    showCharacters()
  }

  if (bridge) bridge.select = async (row, key) => {
    layer = row
    position = key
    editPosition()
    await tick()
    layerControl?.focus()
    layerControl?.scrollIntoView({ block: 'center' })
  }

  function unused(values: StudioParameterValue[]) {
    return values.length > 0 && values.every(item => item.nil)
  }

  function changeCell(index: number, value: number | undefined) {
    cells[index] = value
    if (format !== 'raw' && index === 0 && unused(options[1])) cells[1] = 0
  }

  async function writeBinding() {
    if (!writable || noMetadata) return
    if (format === 'unicode') {
      const id = unicodeBehavior
      if (unicodeBinding && await session.setBinding(layer, position, unicodeBinding, id) && bridge) bridge.unicodeId = id
      return
    }
    await session.setBinding(layer, position, {
      value: behavior ?? NaN,
      params: cells.map(value => ({ value: value ?? NaN, params: [] }))
    })
  }
  function connectUsb() {
    if (status.dirty && !window.confirm('Reconnect and replace the USB snapshot? Unsaved settings are not retained in the browser and may not survive disconnect.')) return
    void session.connect()
  }
  function restoreStock() {
    if (window.confirm('Restore all stock keyboard settings with core.resetSettings? This removes saved Studio overrides and unsaved settings, not just this binding. It does not update files and cannot be undone here.')) void session.resetSettings()
  }
  onDestroy(() => {
    session.disconnect()
    if (bridge) bridge.select = undefined
  })
</script>

<section class="usb-picker" aria-label="USB keyboard">
  {#if !bridge || (editor.source !== 'usb' && !bridge.pending)}<p>{USB_LIMITS}</p>{/if}
  <p role="status">{status.state[0].toUpperCase() + status.state.slice(1)}{status.deviceName ? ` · ${status.deviceName}` : ''}</p>
  {#if status.state === 'locked'}<p>Use the Studio Unlock key or combo on your keyboard to continue.</p>{/if}
  {#if !available}<p>Web Serial requires a supported browser and a secure context. Use Clipboard instead.</p>{/if}
  <p>Each saved binding overrides the flashed keymap at that position until Restore stock. This is not a .keymap, GitHub or Clipboard save; host files are unchanged. Unsaved settings may not survive disconnect.</p>
  <div class="usb-actions">
    <Button variant="outline" disabled={!available || status.state === 'connecting' || !!status.busy} onclick={connectUsb}>Connect USB</Button>
    {#if status.state === 'connecting' || status.state === 'locked' || status.state === 'unlocked'}
      <Button variant="outline" onclick={() => session.disconnect()}>Disconnect USB</Button>
    {/if}
    <Button variant="outline" onclick={onUseClipboard}>Use Clipboard</Button>
  </div>
  {#if selection && editor.usbSelection === selection}
    <fieldset disabled={!writable}>
      <legend>One USB binding</legend>
      <p>Select a key on the board or choose its layer and position here. Fresh firmware metadata must accept both parameters.</p>
      <label>Layer<select aria-label="USB layer" bind:this={layerControl} value={layer} onchange={event => {
        layer = Number(event.currentTarget.value)
        editPosition()
      }}>
        {#each selection.studio.layerIds as id, index}<option value={index}>{editor.draftKeymap?.layer_names?.[index] || 'Layer'} (ID {id})</option>{/each}
      </select></label>
      <label>Key position<select aria-label="USB key position" value={position} onchange={event => {
        position = Number(event.currentTarget.value)
        editPosition()
      }}>
        {#each selection.layout as _, index}<option value={index}>{index}</option>{/each}
      </select></label>
      <label>Binding format<select aria-label="USB binding format" bind:value={format}>
        <option value="numeric">Firmware parameters</option>
        <option value="raw">Numeric cells</option>
        <option value="unicode">Unicode (&amp;uc)</option>
      </select></label>
      {#if format === 'unicode'}
        <strong>OS Characters · Unicode</strong>
        <label>Firmware behavior ID<select aria-label="USB Unicode firmware behavior ID" bind:value={unicodeBehavior}>
          <option value={undefined}>Select a firmware behavior ID</option>
          {#each behaviors as item}<option value={item.id}>{item.displayName} (ID {item.id})</option>{/each}
        </select></label>
        {#if aliases.length}
          <label>Character preset<select value={preset} onchange={event => {
            unicodeSource = event.currentTarget.value
            showCharacters()
          }}>
            <option value="">Custom characters</option>
            {#each aliases as alias}
              <option value={'&uc ' + alias.code}>{unicodeGlyph(alias.normal)} {alias.shift ? unicodeGlyph(alias.shift) : ''} · {alias.code}</option>
            {/each}
          </select></label>
        {/if}
        <label>Normal character<input type="text" value={normal} oninput={event => { normal = event.currentTarget.value; setCharacters() }} /></label>
        <label>Shift character (optional)<input type="text" value={shift} oninput={event => { shift = event.currentTarget.value; setCharacters() }} /></label>
        <label>Source &amp;uc binding<input aria-label="USB Unicode binding" type="text" placeholder="&uc UC_DE_AE" value={unicodeSource} oninput={event => { unicodeSource = event.currentTarget.value; showCharacters() }} /></label>
        {#if expanded && expanded.param1 <= 0x10ffff}
          <p>Normal {unicodeGlyph(expanded.param1)} · Shift {expanded.param2 ? unicodeGlyph(expanded.param2) : 'unused'}</p>
        {/if}
        <p>Enter one character per field or supply an alias, mode switch, or two code points, such as &amp;uc 0xE4 0xC4. Select the firmware ID explicitly. Names and the current key do not identify &amp;uc.</p>
        {#if !unicodeBinding}<p>Enter a source binding beginning with &amp;uc.</p>{/if}
      {:else}
        <label>Behavior<select aria-label="USB behavior" value={behavior} onchange={event => {
          behavior = Number(event.currentTarget.value)
          cells = [0, 0]
        }}>
          {#each behaviors as item}<option value={item.id}>{item.displayName} (ID {item.id})</option>{/each}
        </select></label>
        {#each options as values, index}
          {@const label = 'Parameter ' + (index + 1)}
          {@const value = cells[index]}
          {@const constants = values.filter(item => item.constant !== undefined)}
          {#if format === 'raw' || !values.length || values.some(item => item.range)}
            <label>{label}<input aria-label={label} type="number" min="0" max="4294967295" step="1" {value}
              oninput={event => changeCell(index, event.currentTarget.value === '' ? undefined : event.currentTarget.valueAsNumber)} /></label>
          {:else if unused(values)}
            <p>{label} · Unused ({value})</p>
          {/if}
          {#if format !== 'raw'}
            {#if values.some(item => item.hidUsage)}
              {@const hid = decodeStudioHid(value ?? 0)}
              {@const choices = studioKeycodeChoices(values)}
              <label>{label} keycode<select value={hid.usage} onchange={event => changeCell(index, encodeStudioHid(Number(event.currentTarget.value), hid.modifiers))}>
                {#if !choices.some(item => item.usage === hid.usage)}
                  <option value={hid.usage} disabled>{hid.usage ? hid.label : 'Choose a keycode'}</option>
                {/if}
                {#each choices as item}<option value={item.usage}>{item.code}</option>{/each}
              </select></label>
              <div class="modifiers" role="group" aria-label="{label} modifiers">
                {#each STUDIO_MODIFIERS as mod}
                  {@const active = hid.modifiers.includes(mod)}
                  <Button aria-label={mod} aria-pressed={active} disabled={!hid.usage} onclick={() =>
                    changeCell(index, encodeStudioHid(hid.usage, active ? hid.modifiers.filter(m => m !== mod) : [...hid.modifiers, mod]))}>
                    {active ? '✓ ' : ''}{mod}
                  </Button>
                {/each}
              </div>
              <p>Left or right Ctrl, Shift, Alt and GUI · {hid.label}</p>
            {/if}
            {#if values.some(item => item.layerId)}
              <label>{label} layer<select {value} onchange={event => changeCell(index, Number(event.currentTarget.value))}>
                {#if value === undefined || !layers.includes(value)}<option {value} disabled>Choose a layer</option>{/if}
                {#each layers as id, i}<option value={id}>{editor.draftKeymap?.layer_names?.[i] || 'Layer'} (ID {id})</option>{/each}
              </select></label>
            {/if}
            {#if constants.length}
              <label>{label} constant<select {value} onchange={event => changeCell(index, Number(event.currentTarget.value))}>
                {#if !constants.some(item => item.constant === value)}<option {value} disabled>Choose a constant</option>{/if}
                {#each constants as item}<option value={item.constant}>{item.name} ({item.constant})</option>{/each}
              </select></label>
            {/if}
          {/if}
        {/each}
      {/if}
      {#if noMetadata}
        <p id="usb-no-metadata">This behavior accepts only two zero cells. Unicode requires an advertised numeric parameter set.</p>
      {/if}
      <Button disabled={!writable} onclick={() => editPosition()}>Cancel edits</Button>
      <Button variant="accentOutline" aria-describedby={noMetadata ? 'usb-no-metadata' : undefined}
        disabled={!writable || noMetadata || (format === 'unicode' && !unicodeBinding)} onclick={writeBinding}>Write binding</Button>
    </fieldset>
  {/if}
  <p role="status" aria-atomic="true">{status.message ?? ''}</p>
  {#if status.resetRequired}
    <p role="alert">Missing behavior (behaviorId = 0). Save USB is blocked. Reset removes all saved overrides and unsaved keyboard settings.</p>
    <Button variant="danger" disabled={status.state !== 'unlocked' || !!status.busy} onclick={restoreStock}>Reset USB settings</Button>
    <Button disabled>Save USB</Button>
  {:else if selection && editor.usbSelection === selection}
    <p>Save and discard apply to all unsaved keyboard settings. Restore stock resets all Studio settings, not only the selected position.</p>
    <div class="usb-actions">
      <Button variant="outline" disabled={!writable || !status.dirty} onclick={() => void session.saveChanges()}>Save USB</Button>
      <Button variant="danger" disabled={!writable || !status.dirty} onclick={() => {
        if (window.confirm('Discard all unsaved keyboard settings and reload saved settings? Files are unchanged.')) void session.discardChanges()
      }}>Discard keyboard changes</Button>
      <Button variant="danger" disabled={!writable} onclick={restoreStock}>Restore stock</Button>
    </div>
  {/if}
</section>

<style>
  .modifiers { display: flex; flex-wrap: wrap; gap: 4px; }
  .modifiers :global(button) { min-width: 46px; }
  .modifiers :global(button[aria-pressed='true']) { font-weight: 700; background: var(--fill-subtle); }
  .usb-picker :is(input, select), .usb-picker :global(.ui-btn) { border-color: var(--text-muted); }
  .usb-picker input::placeholder { color: var(--text-muted); opacity: 1; }
  .usb-picker :is(input, select, :global(button)):focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
</style>
