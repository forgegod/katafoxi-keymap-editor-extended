<script module lang="ts">
  import { editor } from '../editor.svelte.js'

  export function customLayoutCanBeSharedOnGitHub(): boolean {
    return editor.source === 'github' && !editor.omitHostKeymapSnapshotOnCommit
  }

  export function customLayoutCue(): string {
    const preview = customLayoutCanBeSharedOnGitHub()
      ? 'Custom OS layout can be shared in a GitHub commit (.keymap unchanged).'
      : editor.displayedHostLayoutSaveFailed
        ? 'Custom OS layout is previewed here (.keymap unchanged).'
        : 'Custom OS layout is saved in this browser only (.keymap unchanged).'
    return `${preview} Use Host → Export (Linux / Windows / macOS) and install it in your OS to type these characters.`
  }
</script>

<script lang="ts">
  import { hostLayoutChoice, hostLayoutChoiceLabel } from '@keymap-editor/keymap-core'
  import { onDestroy } from 'svelte'
  import { isUserHostLayoutId } from '../host-layout-store.js'
  import Button from './Common/Button.svelte'
  import Modal from './Common/Modal.svelte'

  let { showLayoutCue = true }: { showLayoutCue?: boolean } = $props()

  const hasCustomLayout = $derived(editor.hostLegend.columns.some(column => isUserHostLayoutId(column.layoutId)))
  const showCue = $derived(showLayoutCue && (
    editor.hostEditSession !== null ||
    (hasCustomLayout && (editor.hostProfileNote !== null || editor.displayedHostLayoutSaveFailed))
  ))
  const layoutCue = $derived(
    hasCustomLayout
      ? customLayoutCue()
      : 'Choosing a character creates a custom OS layout (.keymap unchanged).'
  )

  function layoutLabel(id: string): string {
    const user = editor.userLayouts.find(layout => layout.id === id)
    if (user) return user.name
    const choice = hostLayoutChoice(id)
    return choice ? hostLayoutChoiceLabel(choice) : ''
  }

  onDestroy(() => {
    editor.hostProfileNote = null
  })

  let name = $state('')
  let error = $state('')

  const prompt = $derived(editor.hostProfilePrompt)
  const promptLanguage = $derived(prompt?.language)
  const targetProfile = $derived.by(() => {
    if (!prompt || !promptLanguage) return undefined
    const id =
      prompt.kind === 'rename' || prompt.kind === 'delete'
        ? prompt.profileId
        : editor.activeProfileId(promptLanguage)
    return editor.userLayouts.find(profile => profile.language === promptLanguage && profile.id === id)
  })
  const activeProfileName = $derived.by(() => {
    if (!prompt || !promptLanguage) return ''
    if (prompt.kind === 'copy' && prompt.layoutId) {
      const choice = hostLayoutChoice(prompt.layoutId)
      if (choice) return hostLayoutChoiceLabel(choice)
    }
    return (
      layoutLabel(editor.activeProfileId(promptLanguage)) ||
      targetProfile?.name ||
      ''
    )
  })

  $effect(() => {
    const current = editor.hostProfilePrompt
    if (!current) return
    error = ''
    name = current.kind === 'rename' ? (targetProfile?.name ?? '') : ''
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    void editor.confirmHostProfileName(name).then(message => {
      if (message) error = message
    })
  }
</script>

{#if editor.hostProfileNote || showCue}
  <p class="profile-note" role="status">
    {#if editor.hostProfileNote}{editor.hostProfileNote}{/if}
    {#if showCue}
      <span class="layout-cue">{layoutCue}</span>
    {/if}
  </p>
{/if}

{#if editor.hostProfilePrompt}
  <Modal onBackdrop={() => editor.cancelHostProfilePrompt()}>
    <form class="profile-dialog" onsubmit={submit}>
      <h2>
        {#if editor.hostProfilePrompt.kind === 'rename'}
          Rename
        {:else if editor.hostProfilePrompt.kind === 'delete'}
          Delete profile
        {:else if editor.hostProfilePrompt.kind === 'copy'}
          Copy profile
        {:else}
          Save as
        {/if}
      </h2>
      <p>
        {#if editor.hostProfilePrompt.kind === 'rename'}
          New name for “{targetProfile?.name}”.
        {:else if editor.hostProfilePrompt.kind === 'delete'}
          Profile “{targetProfile?.name}” will be removed from this browser.
        {:else if editor.hostProfilePrompt.kind === 'copy'}
          A copy of “{activeProfileName}” will be saved under a new name.
        {:else}
          The current layout for this language will be saved as a separate profile.
        {/if}
      </p>
      {#if editor.hostProfilePrompt.kind !== 'delete'}
      <input
        bind:value={name}
        aria-label="Profile name"
        placeholder="Profile name"
        maxlength="40"
      />
      {#if error}
        <p class="profile-error" role="alert">{error}</p>
      {/if}
      {/if}
      <div class="profile-actions">
        {#if editor.hostProfilePrompt.kind === 'delete'}
          <Button variant="danger" onclick={() => editor.deleteActiveHostProfile()}>
            Delete
          </Button>
        {:else if editor.hostProfilePrompt.kind === 'copy'}
          <Button variant="accent" type="submit">Copy</Button>
        {:else}
          <Button variant="accent" type="submit">Save</Button>
        {/if}
        <Button variant="outline" onclick={() => editor.cancelHostProfilePrompt()}>Cancel</Button>
      </div>
    </form>
  </Modal>
{/if}

<style>
  .profile-note {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 6;
    width: min(280px, 70vw);
    margin: 0;
    padding: 8px 10px;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
    font-size: var(--font-md);
    line-height: 1.35;
  }

  .layout-cue {
    display: block;
    font-size: var(--font-xs);
  }

  .profile-dialog {
    width: min(360px, 86vw);
    padding: 16px 18px 14px;
    background: var(--surface);
    color: var(--text);
    border-radius: 8px;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
  }

  .profile-dialog h2 {
    margin: 0 0 8px;
    font-size: var(--font-xl);
    font-weight: 600;
  }

  .profile-dialog p {
    margin: 0 0 12px;
    font-size: var(--font-md);
    line-height: 1.4;
  }

  .profile-dialog input {
    box-sizing: border-box;
    width: 100%;
    margin: 0 0 8px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    font: inherit;
  }

  .profile-error {
    color: var(--danger-ink);
  }

  .profile-actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
</style>
