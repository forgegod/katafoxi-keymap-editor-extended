<script lang="ts">
  import logoMacos from '../assets/logo-macos.svg'
  import { editor } from '../editor.svelte.js'
  import { downloadFileName, downloadText } from '../download'
  import Button from './Common/Button.svelte'
  import Modal from './Common/Modal.svelte'
  import type { LayoutExportItem } from './LayoutExportCard.svelte'
  import './HostInstallDialog.css'

  let { exports, onClose }: { exports: LayoutExportItem[]; onClose: () => void } = $props()

  function download(text: string, name: string) {
    downloadText(text, downloadFileName(name, 'keylayout', 'host-layout'))
    editor.markHostDelivered()
  }
</script>

<Modal onBackdrop={onClose} ariaLabelledby="macos-install-title">
  <div class="install-dialog">
    <header class="dialog-head">
      <img class="dialog-logo" src={logoMacos} alt="" width="28" height="28" />
      <div>
        <h2 id="macos-install-title">Install on macOS</h2>
        <p class="lede">
          Download one <code>.keylayout</code> per custom language and install it manually.
          The preview assumes ANSI key positions and includes the extra ISO key.
          The four levels are base, Shift, Option (⌥) and Shift+Option.
        </p>
      </div>
    </header>
    <ol class="steps">
      <li>In Finder, choose Go → Go to Folder and open <code>~/Library/Keyboard Layouts/</code>.</li>
      <li>Copy the downloaded file there. Log out and log back in.</li>
      <li>Open System Settings → Keyboard → Input Sources. Click Edit, add your layout under <strong>Others</strong> and select it from the input menu.</li>
    </ol>
    {#each exports as item (item.layoutId)}
      {@const file = editor.exportUserHostLayoutKeylayout(item.layoutId)}
      {#if file}
        <section class="layout-card">
          <h3>{item.languageName} <span class="profile-name">{item.name}</span></h3>
          {#each file.warnings as warning}
            <p class="card-tip">{warning}</p>
          {/each}
          <Button
            variant="accent"
            aria-label="Download .keylayout for {item.languageName} · {item.name}"
            onclick={() => download(file.text, file.fileStem)}
          >Download .keylayout</Button>
          <details>
            <summary>Preview XML</summary>
            <pre class="section-preview">{file.text}</pre>
          </details>
        </section>
      {/if}
    {:else}
      <p class="empty-exports" role="status">
        No custom host layout yet. Copy a profile, import a .keylayout, or open OS Characters in the key editor to edit symbols.
      </p>
    {/each}
    <div class="dialog-foot"><Button onclick={onClose}>Close</Button></div>
  </div>
</Modal>

<style>
  .install-dialog { overflow-wrap: anywhere; }
  summary { margin-top: 8px; min-height: 24px; cursor: pointer; }
</style>
