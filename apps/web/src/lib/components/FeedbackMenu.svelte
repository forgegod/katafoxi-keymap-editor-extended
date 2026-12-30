<script lang="ts">
  import { clickOutside } from '../actions/click-outside'
  import { releaseLabel } from '../config'
  import type { KeyboardSelectionSource } from '../editor.svelte.js'
  import { pushEscapeHandler } from '../escape-stack'
  import { buildFeedbackIssueUrl } from '../feedback-links'
  import { isColorScheme, readColorScheme } from '../theme'

  let { source, boardId }: { source: KeyboardSelectionSource | null; boardId?: string } = $props()
  const panelId = $props.id()
  let trigger: HTMLButtonElement
  let open = $state(false)
  let width = $state(window.innerWidth)
  let height = $state(window.innerHeight)

  function issueUrl(kind: 'bug' | 'feature') {
    const scheme = document.documentElement.dataset.colorScheme
    return buildFeedbackIssueUrl(kind, {
      source, boardId, releaseLabel, width, height,
      theme: isColorScheme(scheme) ? scheme : readColorScheme()
    })
  }

  $effect(() => {
    if (!open) return
    return pushEscapeHandler(() => {
      open = false
      trigger.focus()
    })
  })
</script>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} />

<div
  class="feedback"
  use:clickOutside={{ enabled: open, handler: () => (open = false) }}
  onfocusout={event => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
      open = false
    }
  }}
>
  <button
    bind:this={trigger}
    type="button"
    aria-label="Feedback"
    title="Send feedback (bugs or feature requests)"
    aria-expanded={open}
    aria-controls={panelId}
    onclick={() => (open = !open)}
  >
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-6 4v-5a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3Z" />
      <path d="M8 9h8M8 13h5" />
    </svg>
    <span>Feedback</span>
  </button>
  <div id={panelId} class="panel" hidden={!open}>
    {#if open}
      <ul>
        <li><a href={issueUrl('bug')} target="_blank" rel="noopener noreferrer">Report a bug ↗</a></li>
        <li><a href={issueUrl('feature')} target="_blank" rel="noopener noreferrer">Request a feature ↗</a></li>
      </ul>
      <p>Opens GitHub Issues — no keymap or private repo data is included.</p>
    {/if}
  </div>
</div>

<style>
  .feedback {
    position: relative;
    display: flex;
    align-self: stretch;
    align-items: center;
    font-size: var(--font-sm);
  }

  button, .panel {
    box-sizing: border-box;
    background: var(--surface);
    border: 1px solid var(--border-soft);
  }

  button, a {
    display: flex;
    align-items: center;
    min-height: var(--chrome-h);
    padding: 0 9px;
    color: var(--accent);
    font: inherit;
    font-weight: 700;
  }

  button {
    justify-content: center;
    gap: 5px;
    border-radius: calc(var(--chrome-h) / 2);
    cursor: pointer;
  }

  button:hover, button[aria-expanded='true'] {
    border-color: var(--accent);
  }

  button:focus-visible, a:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: min(16rem, 100vw - 16px);
    padding: 6px;
    border-radius: 10px;
    box-shadow: 0 4px 16px color-mix(in srgb, var(--shade) 18%, transparent);
  }

  ul {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  a {
    text-underline-offset: 3px;
  }

  a:hover {
    color: var(--accent-strong);
  }

  p {
    margin: 4px 0 0;
    border-top: 1px solid var(--border-soft);
    padding: 8px 9px 4px;
    line-height: 1.4;
    color: var(--text);
  }

  @media (max-width: 40rem) {
    button {
      width: var(--chrome-h);
      padding: 0;
    }

    span {
      display: none;
    }
  }
</style>
