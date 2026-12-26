<script lang="ts">
  import Button from './Common/Button.svelte'
  import './ProfileImport.css'

  interface Props {
    format: 'klc' | 'keylayout'
    importText?: string
    importError?: string
    importPaneEl?: HTMLDivElement | undefined
    onFile: (event: Event) => void
    onTextInput: () => void
    onSubmit: () => void
    onBack: () => void
  }

  let {
    format,
    importText = $bindable(''),
    importError = '',
    importPaneEl = $bindable(),
    onFile,
    onTextInput,
    onSubmit,
    onBack
  }: Props = $props()
</script>

<div
  class="profile-import"
  role="dialog"
  aria-modal="true"
  aria-label={format === 'klc' ? 'Import klc' : 'Import .keylayout'}
  tabindex="-1"
  bind:this={importPaneEl}
>
  <input type="file" accept=".{format}" aria-label="{format} file" onchange={onFile} />
  <p class="profile-import-hint">
    {#if format === 'keylayout'}
      Import base, Shift, Option and Shift+Option characters for this language.
      Dead keys, actions and terminators are unsupported.
    {:else}
      A one-language file fills this column. A Caps Lock alphabet also fills that language.
    {/if}
  </p>
  <textarea
    aria-label="{format} text"
    placeholder="Paste {format}…"
    bind:value={importText}
    oninput={onTextInput}
  ></textarea>
  {#if importError}
    <p class="profile-import-error" role="alert">{importError}</p>
  {/if}
  <div class="profile-import-actions">
    <Button variant="accent" onclick={onSubmit}>Import</Button>
    <Button variant="outline" onclick={onBack}>Back</Button>
  </div>
</div>
