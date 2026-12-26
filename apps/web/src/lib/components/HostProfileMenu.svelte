<script lang="ts">
  import {
    hostLayoutChoice,
    hostLayoutChoiceLabel,
    hostLayoutShelves,
    listXkbSections,
    type HostLanguageId,
    type HostLayoutChoice
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import { isUserHostLayoutId } from '../host-layout-store.js'
  import { clickOutside } from '../actions/click-outside'
  import { legendPopover } from '../actions/legend-popover'
  import { pushEscapeHandler } from '../escape-stack'
  import { customLayoutCanBeSharedOnGitHub } from './HostProfileBar.svelte'
  import ProfileImportLayout from './ProfileImportLayout.svelte'
  import ProfileImportXkb from './ProfileImportXkb.svelte'
  import { downloadFileName, downloadText } from '../download'

  interface Props {
    language: HostLanguageId
    languageName: string
    open: boolean
    onToggle: () => void
    onClose: () => void
  }

  let { language, languageName, open, onToggle, onClose }: Props = $props()
  const orientationId = $props.id()
  let trigger: HTMLButtonElement

  const shelves = $derived.by(() => {
    const available = new Set(editor.profilesForLanguage(language).map(profile => profile.id))
    const shelves = hostLayoutShelves(language)
    return { ...shelves, users: shelves.users.filter(profile => !profile.id.startsWith('user:github:') || available.has(profile.id)) }
  })
  const customs = $derived(shelves.users)
  const activeId = $derived(editor.activeProfileId(language))
  const activeChoice = $derived(hostLayoutChoice(activeId))
  const customActive = $derived(isUserHostLayoutId(activeId))
  const profileKind = $derived(
    !customActive ? 'OS built-in'
      : customLayoutCanBeSharedOnGitHub()
        ? 'Custom · shareable on GitHub'
        : 'Custom · browser-local'
  )
  const fullLabel = $derived.by(() => {
    const user = editor.profilesForLanguage(language).find(profile => profile.id === activeId)
    if (user) return user.name
    return activeChoice ? hostLayoutChoiceLabel(activeChoice) : ''
  })
  const triggerLabel = $derived(
    activeChoice?.primary ? 'OS built-in'
      : activeChoice?.kind === 'system' && activeChoice.osTag === 'macos' ? 'macOS'
      : fullLabel.match(/\(([^)]+)\)\s*$/)?.[1] ?? fullLabel
  )

  type XkbSectionChoice = { section: string; name: string }

  let importKind = $state<'xkb' | 'klc' | 'keylayout' | null>(null)
  let importText = $state('')
  let importFileName = $state('paste')
  let importSections = $state<XkbSectionChoice[]>([])
  let importSection = $state('')
  let importError = $state('')
  let importPaneEl = $state<HTMLDivElement | undefined>()

  const IMPORT_FOCUSABLE =
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

  $effect(() => {
    if (open) return
    importKind = null
    importText = ''
    importFileName = 'paste'
    importSections = []
    importSection = ''
    importError = ''
  })

  $effect(() => {
    if (!open) return
    return pushEscapeHandler(() => {
      if (importKind) {
        importKind = null
        return
      }
      onClose()
      trigger?.focus({ preventScroll: true })
    })
  })

  $effect(() => {
    if (!open || importKind == null || !importPaneEl) return
    const popover = legendPopover(importPaneEl)
    const focusable = importPaneEl.querySelector(IMPORT_FOCUSABLE)
    if (focusable instanceof HTMLElement) focusable.focus({ preventScroll: true })
    else importPaneEl.focus({ preventScroll: true })
    return () => popover?.destroy()
  })

  function beginImport(kind: 'xkb' | 'klc' | 'keylayout', event: MouseEvent) {
    event.stopPropagation()
    importKind = kind
    importText = ''
    importFileName = 'paste'
    importSections = []
    importSection = ''
    importError = ''
  }

  function applyImportText(text: string, fileName: string) {
    importText = text
    importFileName = fileName
    importSections = listXkbSections(text)
    importError = ''
    if (importSections.length === 0) {
      importSection = ''
      importError = 'No xkb_symbols sections in this file'
      return
    }
    importSection = importSections[0].section
  }

  async function onImportFile(event: Event) {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    applyImportText(await file.text(), file.name)
    if (importSections.length === 1) await submitImport()
  }

  async function submitImport() {
    if (!importText.trim()) {
      importError = 'Paste xkb text or choose a file'
      return
    }
    if (importSections.length === 0) {
      applyImportText(importText, importFileName)
      if (importSections.length === 0) return
    }
    if (importSections.length > 1 && !importSection) {
      importError = 'Choose a section'
      return
    }
    const section = importSection || importSections[0]?.section
    if (!section) {
      importError = 'Choose a section'
      return
    }
    const message = await editor.importHostLayoutFromXkb(
      language,
      importText,
      section,
      importFileName
    )
    if (message) {
      importError = message
      return
    }
    importKind = null
    onClose()
  }

  async function onLayoutFile(event: Event) {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const kind = importKind
    const generation = editor._selectGeneration
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      importError = 'Could not read the selected file.'
      return
    }
    if (generation !== editor._selectGeneration || kind !== importKind || !open) return
    await submitLayout(bytes, file.name)
  }

  async function submitLayout(source: string | Uint8Array, fileName: string) {
    if (typeof source === 'string' && !source.trim()) {
      importError = `Paste ${importKind} text or choose a file`
      return
    }
    const message = importKind === 'keylayout'
      ? await editor.importHostLayoutFromKeylayout(language, source, fileName)
      : await editor.importHostLayoutFromKlc(language, source, fileName)
    if (message) {
      importError = message
      return
    }
    importKind = null
    onClose()
    trigger?.focus({ preventScroll: true })
  }

  function selectLayout(id: string) {
    void editor.selectLanguageProfile(language, id)
    onClose()
  }

  function copyLayout(choice: HostLayoutChoice, event: MouseEvent) {
    event.stopPropagation()
    onClose()
    editor.beginCopyHostProfile(language, choice.id)
  }

  function copyCustom(id: string, event: MouseEvent) {
    event.stopPropagation()
    onClose()
    editor.beginCopyHostProfile(language, id)
  }

  function renameCustom(id: string, event: MouseEvent) {
    event.stopPropagation()
    onClose()
    editor.beginRenameHostProfile(language, id)
  }

  function deleteCustom(id: string, event: MouseEvent) {
    event.stopPropagation()
    onClose()
    editor.beginDeleteHostProfile(language, id)
  }

  function exportLayout(id: string) {
    const exported = editor.exportUserHostLayoutXkb(id)
    if (!exported) return
    downloadText(exported.text, downloadFileName(exported.name, 'xkb', 'layout'))
    onClose()
  }

  function exportCustom(id: string, event: MouseEvent) {
    event.stopPropagation()
    exportLayout(id)
  }

  function exportActive(event: MouseEvent) {
    event.stopPropagation()
    if (!isUserHostLayoutId(activeId)) return
    exportLayout(activeId)
  }

</script>

<div
  class="profile-menu"
  use:clickOutside={{ enabled: open, handler: onClose }}
>
  <button
    bind:this={trigger}
    type="button"
    class="profile-trigger"
    aria-label="Profile {languageName}: {fullLabel} · {profileKind}"
    title="{fullLabel} · {profileKind}"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={onToggle}
  >
    {#if customActive}<span class="custom-dot" aria-hidden="true"></span>{/if}
    <span class="trigger-label">{triggerLabel}</span>
  </button>
  {#if open && importKind === 'xkb'}
    <ProfileImportXkb
      bind:importText
      bind:importSection
      bind:importPaneEl
      {importSections}
      {importError}
      onFile={event => void onImportFile(event)}
      onTextInput={() => {
        importError = ''
        const sections = listXkbSections(importText)
        importSections = sections
        if (sections.length > 0 && !sections.some(item => item.section === importSection)) {
          importSection = sections[0].section
        }
        if (importFileName === '') importFileName = 'paste'
      }}
      onSectionChange={section => (importSection = section)}
      onSubmit={() => void submitImport()}
      onBack={() => (importKind = null)}
    />
  {:else if open && (importKind === 'klc' || importKind === 'keylayout')}
    <ProfileImportLayout
      format={importKind}
      bind:importText
      bind:importPaneEl
      {importError}
      onFile={event => void onLayoutFile(event)}
      onTextInput={() => (importError = '')}
      onSubmit={() => void submitLayout(importText, importFileName)}
      onBack={() => (importKind = null)}
    />
  {:else if open}
    <div class="profile-popover" use:legendPopover>
      <div class="profile-orientation" id={orientationId}>
        {#if customActive}
          <p><strong>{fullLabel} — {profileKind}</strong></p>
        {/if}
        <p>Match your PC's active OS layout, or Alt+click a key to create a custom layout to export (Linux .xkb / Windows .klc / macOS .keylayout).</p>
        {#if customActive}
          <p>Open <strong>Host → Export</strong> for the Linux (.xkb), Windows (.klc) and macOS (.keylayout) install guides.</p>
        {/if}
      </div>
      <ul class="profile-list" role="menu" aria-label="Profile {languageName}" aria-describedby={orientationId}>
        {#each customs as profile (profile.id)}
          <li class="profile-row" role="none">
            <button
              type="button"
              class="profile-item"
              class:selected={profile.id === activeId}
              role="menuitem"
              aria-current={profile.id === activeId ? 'true' : undefined}
              onclick={() => selectLayout(profile.id)}
            >
              {profile.layoutName}
            </button>
            <button
              type="button"
              class="profile-icon"
              role="menuitem"
              title="Export xkb"
              aria-label="Export {profile.layoutName}"
              onclick={event => exportCustom(profile.id, event)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3v12" />
                <path d="M8 11l4 4 4-4" />
                <path d="M5 19h14" />
              </svg>
            </button>
            <button
              type="button"
              class="profile-icon"
              role="menuitem"
              title="Copy profile"
              aria-label="Copy {profile.layoutName}"
              onclick={event => copyCustom(profile.id, event)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="8" y="8" width="12" height="12" rx="1.5" />
                <path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" />
              </svg>
            </button>
            <button
              type="button"
              class="profile-icon stub"
              role="menuitem"
              title="Rename profile"
              aria-label="Rename {profile.layoutName}"
              onclick={event => renameCustom(profile.id, event)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 20h4L18 10l-4-4L4 16v4z" />
                <path d="M13 7l4 4" />
              </svg>
            </button>
            <button
              type="button"
              class="profile-icon stub danger"
              role="menuitem"
              title="Delete profile"
              aria-label="Delete {profile.layoutName}"
              onclick={event => deleteCustom(profile.id, event)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12" />
                <path d="M18 6L6 18" />
              </svg>
            </button>
          </li>
        {/each}
        {#if customs.length > 0 && (shelves.primary || shelves.systems.length > 0)}
          <li class="profile-sep" role="separator"></li>
        {/if}
        {#if shelves.primary}
          {@const primary = shelves.primary}
          <li class="profile-row" role="none">
            <button
              type="button"
              class="profile-item"
              class:selected={primary.id === activeId}
              role="menuitem"
              aria-current={primary.id === activeId ? 'true' : undefined}
              onclick={() => selectLayout(primary.id)}
            >
              {hostLayoutChoiceLabel(primary)}
            </button>
            <button
              type="button"
              class="profile-icon"
              role="menuitem"
              title="Copy profile"
              aria-label="Copy {hostLayoutChoiceLabel(primary)}"
              onclick={event => copyLayout(primary, event)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="8" y="8" width="12" height="12" rx="1.5" />
                <path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" />
              </svg>
            </button>
          </li>
        {/if}
        {#each shelves.systems as choice (choice.id)}
          <li class="profile-row" role="none">
            <button
              type="button"
              class="profile-item"
              class:selected={choice.id === activeId}
              role="menuitem"
              aria-current={choice.id === activeId ? 'true' : undefined}
              onclick={() => selectLayout(choice.id)}
            >
              {hostLayoutChoiceLabel(choice)}
            </button>
            <button
              type="button"
              class="profile-icon"
              role="menuitem"
              title="Copy profile"
              aria-label="Copy {hostLayoutChoiceLabel(choice)}"
              onclick={event => copyLayout(choice, event)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="8" y="8" width="12" height="12" rx="1.5" />
                <path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" />
              </svg>
            </button>
          </li>
        {/each}
        <li class="profile-sep" role="separator"></li>
        {#if customActive}
          <li class="profile-row" role="none">
            <button type="button" class="profile-action" role="menuitem" onclick={exportActive}>
              Export xkb
            </button>
          </li>
        {/if}
        <li class="profile-row" role="none">
          <button
            type="button"
            class="profile-action"
            role="menuitem"
            onclick={event => beginImport('xkb', event)}
          >
            Import xkb…
          </button>
        </li>
        <li class="profile-row" role="none">
          <button
            type="button"
            class="profile-action"
            role="menuitem"
            onclick={event => beginImport('klc', event)}
          >
            Import klc…
          </button>
        </li>
        <li class="profile-row" role="none">
          <button type="button" class="profile-action" role="menuitem"
            onclick={event => beginImport('keylayout', event)}>
            Import .keylayout…
          </button>
        </li>
      </ul>
    </div>
  {/if}
</div>

<style>
  .profile-menu {
    position: relative;
  }

  .profile-trigger {
    display: flex;
    align-items: center;
    gap: 4px;
    box-sizing: border-box;
    max-width: 100%;
    min-width: 24px;
    min-height: 24px;
    padding: 1px 16px 1px 5px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--surface) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath fill='%23666' d='M0 0l5 6 5-6z'/%3E%3C/svg%3E")
      no-repeat right 6px center;
    color: inherit;
    font: inherit;
    font-size: var(--font-sm);
    text-align: left;
    cursor: pointer;
  }

  .trigger-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .custom-dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }

  :global(:root[data-color-scheme='dark']) .profile-trigger {
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath fill='%23a8adb8' d='M0 0l5 6 5-6z'/%3E%3C/svg%3E");
  }

  .profile-popover {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: var(--z-popover);
    box-sizing: border-box;
    width: min(18rem, calc(100vw - 16px));
    max-height: min(48rem, 90vh, var(--legend-popover-max-height, 90vh));
    margin: 0;
    padding: 4px 0;
    overflow: auto;
    /* Leave room for fractional scroll positions and the focused row's outline. */
    scroll-padding-block: 4px;
    overscroll-behavior-y: contain;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    white-space: normal;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.14);
  }

  .profile-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .profile-orientation {
    padding: 4px 8px;
    border-bottom: 1px solid var(--border-soft);
    font-size: var(--font-xs);
    line-height: 1.35;
    color: var(--text);
  }

  .profile-orientation p {
    margin: 0 0 4px;
  }

  .profile-orientation p:last-child {
    margin-bottom: 0;
  }

  .profile-row {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 4px;
  }

  .profile-item {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 4px 8px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--font-sm);
    text-align: left;
    cursor: pointer;
  }

  .profile-item.selected {
    font-weight: 600;
  }

  .profile-item:hover,
  .profile-icon:hover {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }

  .profile-sep {
    height: 1px;
    margin: 4px 8px;
    background: var(--fill);
  }

  .profile-icon {
    width: 24px;
    height: 24px;
    padding: 0;
    margin: 0;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
  }

  .profile-icon.stub {
    background: transparent;
    color: var(--text-muted);
  }

  .profile-icon.danger {
    color: var(--danger-ink);
    border-color: currentColor;
  }

  .profile-icon svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .profile-action {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 4px 8px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--font-sm);
    text-align: left;
    cursor: pointer;
  }

  .profile-action:hover {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
</style>
