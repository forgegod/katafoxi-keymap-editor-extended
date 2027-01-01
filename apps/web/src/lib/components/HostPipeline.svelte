<script lang="ts">
  import { editor } from '../editor.svelte.js'
  import {
    hostLayout,
    hostLanguagesAvailable,
    type HostLanguageId,
    hostLegendColumns,
    pairedKbdId,
    unicodeHostLayoutCompatibility,
    windowsCapsPairingRecommended
  } from '@keymap-editor/keymap-core'
  import logoLinux from '../assets/logo-linux.png'
  import logoMacos from '../assets/logo-macos.svg'
  import logoWindows from '../assets/logo-windows.png'
  import ChromeStatus from './Common/ChromeStatus.svelte'
  import Button from './Common/Button.svelte'
  import MacOsInstallSheet from './MacOsInstallSheet.svelte'
  import LinuxInstallSheet from './LinuxInstallSheet.svelte'
  import WindowsInstallSheet from './WindowsInstallSheet.svelte'
  import { downloadBytes, downloadFileName, downloadText } from '../download'

  import HostLegendLanguageHead from './HostLegendLanguageHead.svelte'
  import HostAssemblyBar from './HostAssemblyBar.svelte'
  import HostProfileBar from './HostProfileBar.svelte'
  import HostBasicGaps from './HostBasicGaps.svelte'
  import PressToggle from './Common/PressToggle.svelte'

  const columns = $derived(hostLegendColumns(editor.hostLegend))
  let openProfile = $state<HostLanguageId | null>(null)
  let pickingNew = $state(false)
  let pickingFor = $state<HostLanguageId | null>(null)
  const stacked = $derived(editor.multilangViewOn)
  const canAlign = $derived(editor.canAlignHostSymbols)
  const marksOn = $derived(canAlign && editor.symbolAlignOn)
  const alignTitle = $derived(canAlign
    ? 'Highlight symbol differences between the languages on the key'
    : 'Highlight symbol differences. Draw two host languages on the key first.'
  )

  type InstallSheet = 'linux' | 'windows' | 'macos' | null

  let sheet = $state<InstallSheet>(null)
  let copyNote = $state('')
  /** Last paired-layout version written for each caps language. The next download uses +1. */
  let pairedVersion = $state<Record<string, number>>({})

  async function copyText(text: string, okMessage: string, markDelivered = false) {
    try {
      await navigator.clipboard.writeText(text)
      copyNote = okMessage
      if (markDelivered) editor.markHostDelivered()
    } catch {
      copyNote = 'Could not copy — select the text manually'
    }
  }

  const dirty = $derived(editor.isHostDirty)
  const hasDeliverable = $derived(editor.hostDeliverableLayoutIds.length > 0)
  const statusLabel = $derived(
    dirty || hasDeliverable
      ? `Custom (export for OS)${dirty ? '\nChanged' : ''}`
      : 'Ready\n(OS built-in)'
  )
  const unicodeKeys = $derived(editor.unicodeKeyCount)
  /** Service cells the base (English) column no longer types, for the keymap's `&uc` keys. */
  const unicodeMissing = $derived.by(() => {
    void editor.hostLayoutRevision
    if (unicodeKeys === 0) return []
    const base = hostLayout(editor.hostLegend.columns[0]?.layoutId ?? '')
    return base
      ? unicodeHostLayoutCompatibility(base).issues.map(issue => issue.expectedKeysym)
      : []
  })
  const unicodeTitle = $derived.by(() => {
    const keys = unicodeKeys === 1 ? '1 key uses' : `${unicodeKeys} keys use`
    return unicodeMissing.length
      ? `${keys} &uc, but the English layout no longer types unshifted ${unicodeMissing.join(', ')}. ` +
          'Those keys type the wrong character until the cells are restored.'
      : `${keys} &uc. Unshifted 0–9, a–f and u in the English layout are reserved for its ` +
          'service sequence; editing them asks first. Press &uc keys with English active.'
  })
  const exports = $derived.by(() => {
    void editor.hostLayoutRevision
    void editor.hostLegend
    return editor.listActiveHostLayoutExports()
  })
  const capsExports = $derived.by(() => {
    void editor.hostLayoutRevision
    void editor.hostLegend
    return editor.listCapsAlphabetKlcExports()
  })
  /** Dense Latin on the board — Caps pairing is not offered; explain separate files. */
  const separateLayoutsNote = $derived.by(() => {
    void editor.hostLegend
    return hostLegendColumns(editor.hostLegend).some(
      column => column.language !== 'en' && !windowsCapsPairingRecommended(column.language)
    )
  })

  function pairedVersionKey(language: string): string {
    return `klc-paired-version:${language}`
  }

  function readPairedVersion(language: string): number {
    try {
      const raw = Number(localStorage.getItem(pairedVersionKey(language)) || '0')
      if (!Number.isInteger(raw) || raw < 1) return 0
      return Math.min(raw, 99)
    } catch {
      return 0
    }
  }

  function upcomingPairedVersion(language: string): number {
    const prev = pairedVersion[language] ?? 0
    return prev >= 99 ? 1 : prev + 1
  }

  function pairedLayoutName(baseName: string, capsName: string, language: string): string {
    return pairedKbdId(baseName, capsName, upcomingPairedVersion(language))
  }

  function openSheet(next: NonNullable<InstallSheet>) {
    copyNote = ''
    if (next === 'windows') {
      const versions: Record<string, number> = {}
      for (const item of editor.listCapsAlphabetKlcExports()) {
        versions[item.capsLanguage] = readPairedVersion(item.capsLanguage)
      }
      pairedVersion = versions
    }
    sheet = next
  }

  function closeSheet() {
    sheet = null
    copyNote = ''
  }

  function downloadSection(text: string, name: string) {
    downloadText(text, downloadFileName(name, 'symbols.txt', 'host-layout'))
    editor.markHostDelivered()
  }

  function downloadKlc(layoutId: string, name: string) {
    const file = editor.exportUserHostLayoutKlc(layoutId)
    if (!file) return
    downloadBytes(file.bytes, downloadFileName(name, 'klc', 'host-layout'))
    editor.markHostDelivered()
  }

  function downloadCapsKlc(item: (typeof capsExports)[number]) {
    const version = upcomingPairedVersion(item.capsLanguage)
    try {
      localStorage.setItem(pairedVersionKey(item.capsLanguage), String(version))
    } catch {
      /* private mode: the file still carries this version */
    }
    pairedVersion = { ...pairedVersion, [item.capsLanguage]: version }
    const file = editor.exportCapsAlphabetKlc(item.capsLanguage, version)
    if (!file) return
    downloadBytes(file.bytes, downloadFileName(file.kbdId, 'klc', 'host-layout'))
    editor.markHostDelivered()
  }

  function downloadAllLinux() {
    const all = editor.exportActiveHostLayoutsXkb()
    if (!all) return
    downloadText(all.text, downloadFileName(all.name, 'symbols.txt', 'host-layout'))
    editor.markHostDelivered()
  }
</script>

<div
  class="host-pipeline"
  class:dirty
  data-host-dirty={dirty ? 'true' : 'false'}
>
  <span class="lane-label">Host</span>
  {#each columns as column (column.language)}
    <HostLegendLanguageHead {column} languagesStacked={stacked} bind:pickingFor bind:pickingNew bind:openProfile />
  {/each}
  {#if hostLanguagesAvailable(editor.hostLegend).length}
    <HostLegendLanguageHead bind:pickingFor bind:pickingNew bind:openProfile />
  {/if}
  <PressToggle
    class="view-toggle"
    density="bar"
    pressed={marksOn}
    aria-label="Highlight symbol differences"
    title={alignTitle}
    disabled={!canAlign}
    onclick={() => (editor.symbolAlignOn = !editor.symbolAlignOn)}
  >
    <!-- Three-way diverge: same idea as the old fork PNG, theme-colored. -->
    <svg class="diff-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M8 14V7M8 7 3 2.5M8 7l5-4.5M3 2.5H1.5M13 2.5h1.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <span class="view-label">Differences</span>
  </PressToggle>

  {#if columns.length >= 3}
    <PressToggle
      class="view-toggle"
      density="bar"
      pressed={stacked}
      aria-label="Stack languages"
      title="Show every host language as its own row on the key and hide other firmware layers."
      onclick={() => (editor.multilangView = !editor.multilangView)}
    >
      <!-- Layered sheets: matches “Stack” better than a colorful PNG at 14px. -->
      <svg class="stack-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M2.5 10.2 8 13.2l5.5-3M2.5 7.8 8 10.8l5.5-3M8 2.8 2.5 5.8 8 8.8l5.5-3Z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.25"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
      </svg>
      <span class="view-label">Stack</span>
    </PressToggle>
  {/if}
  <HostAssemblyBar />
  <ChromeStatus dirty={dirty} label={statusLabel} title={statusLabel.replace('\n', ' ')} />
  {#if unicodeKeys > 0}
    <span
      class="unicode-badge"
      class:broken={unicodeMissing.length > 0}
      data-unicode-host={unicodeMissing.length ? 'incompatible' : 'reserved'}
      role="status"
      aria-label={unicodeTitle}
      title={unicodeTitle}
    >&uc {unicodeMissing.length ? '⚠' : '·'} {unicodeKeys}</span>
  {/if}

  <div class="host-export" role="group" aria-label="Export host layouts">
    <span class="export-label" aria-hidden="true">Export</span>
    <Button
      variant="softReady"
      class="download"
      ready={dirty}
      aria-label="Install host layout on Linux"
      title="Open Linux install guide"
      onclick={() => openSheet('linux')}
    >
      <img class="os-icon" src={logoLinux} alt="" width="16" height="16" />
      <span class="dl-label">Linux</span>
    </Button>

    <Button
      variant="softReady"
      class="download"
      ready={dirty}
      aria-label="Install host layout on Windows"
      title="Open Windows install guide"
      onclick={() => openSheet('windows')}
    >
      <img class="os-icon" src={logoWindows} alt="" width="16" height="16" />
      <span class="dl-label">Windows</span>
    </Button>
    <Button
      variant="softReady"
      class="download"
      ready={dirty}
      aria-label="Install host layout on macOS"
      title="Open macOS install guide"
      onclick={() => openSheet('macos')}
    >
      <img class="os-icon" src={logoMacos} alt="" width="16" height="16" />
      <span class="dl-label">macOS</span>
    </Button>
  </div>
  <HostBasicGaps />
  <HostProfileBar />
</div>

{#if sheet === 'linux'}
  <LinuxInstallSheet
    {exports}
    {copyNote}
    onCopyText={copyText}
    onDownloadSection={downloadSection}
    onDownloadAll={downloadAllLinux}
    onClose={closeSheet}
  />
{/if}

{#if sheet === 'windows'}
  <WindowsInstallSheet
    {exports}
    {capsExports}
    {separateLayoutsNote}
    {pairedLayoutName}
    onDownloadKlc={downloadKlc}
    onDownloadCapsKlc={downloadCapsKlc}
    onClose={closeSheet}
  />
{/if}

{#if sheet === 'macos'}
  <MacOsInstallSheet {exports} onClose={closeSheet} />
{/if}

<style>
  .host-pipeline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    min-width: 0;
    width: 100%;
    gap: 4px;
    margin: 0;
    color: var(--text-muted);
    font-size: var(--font-md);
  }

  @media (min-width: 75rem) {
    .host-pipeline :global(.pairs) {
      margin-inline-start: auto;
    }
  }

  @media (max-width: 24rem) {
    .host-pipeline :global(.lang-head) {
      gap: 2px;
      padding-inline: 2px;
    }

    .host-pipeline :global(.col-toggle) {
      padding-inline: 3px;
    }

    .host-pipeline :global(.add-language) {
      padding-inline: 3px;
    }
  }

  .host-pipeline :global(.chrome-status) {
    font-size: var(--font-xs);
    line-height: 1.15;
    white-space: pre-line;
  }

  .host-pipeline :global(.view-toggle) {
    margin: 0;
    height: var(--chrome-h);
    padding-inline: 5px;
  }

  .host-pipeline :global(.view-toggle.on) {
    box-shadow: inset 0 -2px var(--accent);
  }

  .host-pipeline :global(.view-toggle:not(.on)) {
    border-color: var(--border-strong);
    opacity: 1;
  }

  .export-label {
    display: inline-flex;
    align-items: center;
    min-height: var(--chrome-h);
    color: var(--text-muted);
    font-size: var(--font-xs);
    font-weight: 700;
  }

  .host-export {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .host-pipeline .host-export :global(.download) {
    /* Layout extras for softReady OS buttons; colors come from Button. */
    gap: 4px;
    padding: 0 4px;
    font-size: var(--font-sm);
    min-width: 24px;
    min-height: 24px;
  }

  .host-pipeline :global(.download:not(.ready):not(:hover)) {
    border-color: var(--border-strong);
  }

  .unicode-badge {
    margin-block-start: 4px;
    padding: 1px 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: var(--font-sm);
    white-space: nowrap;
    cursor: help;
  }

  .unicode-badge.broken {
    color: var(--danger-ink);
    background: var(--danger-wash);
    border-color: var(--danger-border);
  }

  .os-icon {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    border-radius: 2px;
    object-fit: contain;
  }

  /* Leave room for all three OS names on compact desktop headers. */
  @media (min-width: 75rem) and (max-width: 90rem) {
    .os-icon { display: none; }
    .host-pipeline, .host-export { gap: 3px; }
  }

  .dl-label {
    white-space: nowrap;
  }
</style>
