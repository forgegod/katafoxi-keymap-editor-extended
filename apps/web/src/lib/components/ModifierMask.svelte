<script lang="ts">
  import { parseModifierMask, ZMK_MOD_FLAGS } from '@keymap-editor/keymap-core'
  import Button from './Common/Button.svelte'

  let { name, value, allowed = 255, change }: {
    name: string
    value: string
    allowed?: number
    change: (value: string, commit: boolean) => void
  } = $props()
  const mask = $derived(parseModifierMask(value) ?? 0)
</script>

<fieldset class="definition-group">
  <legend>{name === 'mods' ? 'Trigger modifiers' : 'Keep triggered modifiers'}</legend>
  <div class="definition-actions">
    {#each Object.entries(ZMK_MOD_FLAGS) as [flag, bit]}
      <Button disabled={!(bit & allowed)} aria-pressed={!!(mask & bit)} onclick={() => change(String(mask ^ bit), true)}>
        {#if mask & bit}<span aria-hidden="true">✓</span>{/if}{flag}
      </Button>
    {/each}
  </div>
  <label>{name}
    <input aria-label={name} {value} placeholder="0–255 or MOD_LSFT | MOD_RSFT" oninput={event => change(event.currentTarget.value, false)}
      onblur={event => change(event.currentTarget.value, true)} />
  </label>
</fieldset>

<style>
  fieldset { margin: 0; }
  legend { font-weight: bold; font-size: var(--font-sm); }
  .definition-actions :global(button) { flex: 1 1 7rem; }
</style>
