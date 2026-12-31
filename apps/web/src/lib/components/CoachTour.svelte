<script lang="ts">
  import { onMount, tick } from 'svelte'
  import Button from './Common/Button.svelte'
  import { KEEBART_ZMK_CONFIG_FORK_URL } from '../keebart-repo'
  import {
    COACH_TOUR_STEPS,
    clearCoachTourDone,
    readCoachTourDone,
    writeCoachTourDone,
    type CoachTourStep
  } from '../coach-tour'

  interface Props {
    showGithub?: boolean
    expandLegend?: boolean
    /** Increment to reopen the tour from step 1 (Demo chrome “Tour”). */
    restartKey?: number
    onPasteKeymap?: () => void
    onConnectGithub?: () => void
  }

  let {
    showGithub = true,
    expandLegend = $bindable(false),
    restartKey = 0,
    onPasteKeymap,
    onConnectGithub
  }: Props = $props()

  let active = $state(!readCoachTourDone())
  let stepIndex = $state(0)
  let appliedRestartKey = $state(0)
  let hole = $state<{
    top: number
    left: number
    width: number
    height: number
  } | null>(null)
  let tip = $state<{ top: number; left: number } | null>(null)
  let wrapperEl: HTMLDivElement | undefined = $state()
  let tipEl: HTMLDivElement | undefined = $state()
  let previousFocus: HTMLElement | null = null

  const step = $derived(COACH_TOUR_STEPS[stepIndex] as CoachTourStep | undefined)
  const total = COACH_TOUR_STEPS.length
  const isLast = $derived(Boolean(step?.finish))

  function capturePreviousFocus() {
    const current = document.activeElement
    if (current instanceof HTMLElement && !wrapperEl?.contains(current)) {
      previousFocus = current
    }
  }

  function focusTourControl() {
    if (!active || !tipEl) return
    const target =
      tipEl.querySelector<HTMLElement>('.coach-next, .coach-done') ??
      tipEl.querySelector<HTMLElement>('button, a[href]') ??
      tipEl
    target.focus({ preventScroll: true })
  }

  function restartTour() {
    capturePreviousFocus()
    clearCoachTourDone()
    stepIndex = 0
    active = true
  }

  $effect(() => {
    if (restartKey === appliedRestartKey) return
    appliedRestartKey = restartKey
    if (restartKey > 0) restartTour()
  })

  function closeTour(restoreFocus: boolean) {
    active = false
    expandLegend = false
    hole = null
    tip = null
    writeCoachTourDone()
    if (restoreFocus && previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true })
    }
    previousFocus = null
  }

  function finish() {
    closeTour(true)
  }

  function skip() {
    closeTour(true)
  }

  function go(delta: number) {
    const next = stepIndex + delta
    if (next < 0) return
    if (next >= total) {
      finish()
      return
    }
    stepIndex = next
  }

  function pasteKeymap() {
    closeTour(false)
    onPasteKeymap?.()
  }

  function connectGithub() {
    closeTour(false)
    onConnectGithub?.()
  }

  function findTargets(selector: string | string[]): HTMLElement[] {
    const selectors = Array.isArray(selector) ? selector : [selector]
    const seen = new Set<HTMLElement>()
    for (const sel of selectors) {
      for (const node of document.querySelectorAll(sel)) {
        if (!(node instanceof HTMLElement) || seen.has(node)) continue
        const rect = node.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) continue
        if (!Array.isArray(selector)) return [node]
        seen.add(node)
      }
    }
    return [...seen]
  }

  function measure() {
    if (!active || !step) {
      hole = null
      tip = null
      expandLegend = false
      return
    }
    expandLegend = Boolean(step.expandLegend)
    const targets = findTargets(step.selector)
    if (targets.length === 0) {
      hole = null
      tip = null
      return
    }
    targets[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    if (targets.length > 1) {
      targets[targets.length - 1].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    }
    let minTop = Infinity
    let minLeft = Infinity
    let maxRight = -Infinity
    let maxBottom = -Infinity
    for (const target of targets) {
      const rect = target.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) continue
      minTop = Math.min(minTop, rect.top)
      minLeft = Math.min(minLeft, rect.left)
      maxRight = Math.max(maxRight, rect.right)
      maxBottom = Math.max(maxBottom, rect.bottom)
    }
    if (!Number.isFinite(minTop)) {
      hole = null
      tip = null
      return
    }
    const pad = 6
    const holeTop = Math.max(0, minTop - pad)
    const holeLeft = Math.max(0, minLeft - pad)
    const holeRight = Math.min(window.innerWidth - 4, maxRight + pad)
    const holeBottom = Math.min(window.innerHeight - 4, maxBottom + pad)
    const nextHole = {
      top: holeTop,
      left: holeLeft,
      width: Math.max(0, holeRight - holeLeft),
      height: Math.max(0, holeBottom - holeTop)
    }
    hole = nextHole

    const tipW = tipEl?.offsetWidth ?? 300
    const tipH = tipEl?.offsetHeight ?? 140
    const gap = 12
    const spaceBelow = window.innerHeight - 12 - (nextHole.top + nextHole.height + gap)
    const spaceAbove = nextHole.top - gap - 12
    let top: number
    if (spaceBelow >= tipH || spaceBelow >= spaceAbove) {
      top = Math.min(window.innerHeight - tipH - 12, nextHole.top + nextHole.height + gap)
    } else {
      top = Math.max(12, nextHole.top - tipH - gap)
    }
    top = Math.max(12, top)
    let left = nextHole.left
    if (left + tipW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - tipW - 12)
    }
    tip = { top, left }
  }

  $effect(() => {
    if (!active) return
    void stepIndex
    void expandLegend
    let cancelled = false
    const run = async () => {
      await tick()
      if (cancelled) return
      measure()
      if (!tipEl?.contains(document.activeElement)) {
        focusTourControl()
      }
      // Legend expand needs a paint before layer eyes exist in the interactive panel.
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      if (cancelled) return
      measure()
      if (!tipEl?.contains(document.activeElement)) {
        focusTourControl()
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  })

  $effect(() => {
    if (!active) return
    const onResize = () => measure()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onResize, true)
    }
  })

  function isInteractiveInCoachTip(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false
    if (!target.closest('.coach-tip')) return false
    return Boolean(
      target.closest('button, a[href], input, select, textarea, [role="button"]')
    )
  }

  $effect(() => {
    if (!active) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        skip()
        return
      }
      if (event.key === 'Tab' && tipEl) {
        const focusables = [...tipEl.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        if (focusables.length > 0) {
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === tipEl || !tipEl.contains(document.activeElement))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (document.activeElement === last || !tipEl.contains(document.activeElement))) {
            event.preventDefault()
            first.focus()
          }
        }
        return
      }
      if (event.key === 'ArrowRight') {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isLast) return
        event.preventDefault()
        go(1)
        return
      }
      if (event.key === 'ArrowLeft') {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        go(-1)
        return
      }
      // Let tip buttons (Skip / Next / CTAs) own Enter.
      if (isInteractiveInCoachTip(event.target)) return
      if (event.key === 'Enter') {
        if (isLast) return
        event.preventDefault()
        go(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Portal under #modal-root so the overlay sits above chrome and the board.
  $effect(() => {
    const root = document.getElementById('modal-root')
    if (!root || !wrapperEl) return
    root.appendChild(wrapperEl)
    return () => {
      wrapperEl?.remove()
    }
  })

  onMount(() => {
    if (active) {
      capturePreviousFocus()
      measure()
      focusTourControl()
    }
  })
</script>

{#if active && step}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={wrapperEl}
    class="coach-tour"
    role="dialog"
    aria-modal="true"
    aria-labelledby="coach-tour-title"
  >
    <!-- Blocks clicks while the hole is only a visual cutout. -->
    <div class="coach-catcher" aria-hidden="true"></div>
    {#if hole}
      <div
        class="coach-hole"
        style="top:{hole.top}px;left:{hole.left}px;width:{hole.width}px;height:{hole.height}px"
        aria-hidden="true"
      ></div>
    {:else}
      <div class="coach-shade" aria-hidden="true"></div>
    {/if}
    <div
      bind:this={tipEl}
      class="coach-tip"
      class:is-centered={!tip}
      tabindex="-1"
      style={tip ? `top:${tip.top}px;left:${tip.left}px` : undefined}
    >
      <p class="coach-step" id="coach-tour-step">
        {stepIndex + 1} / {total}
      </p>
      <h2 class="coach-title" id="coach-tour-title">{step.title}</h2>
      <p class="coach-body">{step.body}</p>
      {#if step.keebartStarter}
        <p class="coach-body coach-starter">
          {step.keebartStarter}
          <a href={KEEBART_ZMK_CONFIG_FORK_URL} target="_blank" rel="noopener noreferrer">
            Fork Keebart firmware repo ↗
          </a>
        </p>
      {/if}
      <div class="coach-actions" class:coach-actions-finish={isLast}>
        {#if isLast}
          <div class="coach-cta-row" class:single={!showGithub || !onConnectGithub}>
            <Button
              variant="accent"
              class="coach-cta"
              onclick={pasteKeymap}
              title="Paste a .keymap from the clipboard"
            >
              Paste .keymap
            </Button>
            {#if showGithub && onConnectGithub}
              <Button
                variant="outline"
                class="coach-cta"
                onclick={connectGithub}
                title="Connect a GitHub repository"
              >
                Connect GitHub
              </Button>
            {/if}
          </div>
        {:else}
          <Button variant="outline" class="coach-skip" onclick={skip}>Skip</Button>
        {/if}
        <div class="coach-nav">
          {#if stepIndex > 0}
            <Button variant="outline" class="coach-back" onclick={() => go(-1)}>
              Back
            </Button>
          {/if}
          {#if isLast}
            <Button variant="accentOutline" class="coach-done" onclick={finish}>
              Done
            </Button>
          {:else}
            <Button variant="accent" class="coach-next" onclick={() => go(1)}>
              Next
            </Button>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .coach-tour {
    position: fixed;
    inset: 0;
    z-index: var(--z-tour);
    pointer-events: none;
  }

  .coach-catcher,
  .coach-shade {
    position: absolute;
    inset: 0;
    pointer-events: auto;
  }

  .coach-shade {
    background: rgba(20, 24, 32, 0.55);
  }

  .coach-hole {
    position: absolute;
    box-sizing: border-box;
    border-radius: 8px;
    border: 2px solid var(--accent, #2a9d8f);
    box-shadow: 0 0 0 9999px rgba(20, 24, 32, 0.55);
    pointer-events: none;
  }

  .coach-tip {
    position: absolute;
    z-index: 1;
    box-sizing: border-box;
    width: min(22rem, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    overflow-y: auto;
    margin: 0;
    padding: 12px 14px;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
    pointer-events: auto;
  }

  .coach-tip.is-centered {
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
  }

  .coach-step {
    margin: 0 0 4px;
    color: var(--text-muted);
    font-size: var(--font-xs, 0.75rem);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .coach-title {
    margin: 0 0 6px;
    font-size: var(--font-md, 1rem);
    font-weight: 700;
    line-height: 1.25;
  }

  .coach-body {
    margin: 0 0 12px;
    color: var(--text);
    font-size: var(--font-sm, 0.85rem);
    line-height: 1.4;
  }

  .coach-starter {
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .coach-starter a {
    display: flex;
    align-items: center;
    min-height: 28px;
    color: var(--accent-strong);
    font-weight: 700;
    text-underline-offset: 0.15em;
  }

  .coach-starter a:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 1px;
  }

  .coach-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .coach-actions-finish {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .coach-cta-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .coach-cta-row.single {
    grid-template-columns: 1fr;
  }

  .coach-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }

  .coach-actions-finish .coach-nav {
    width: 100%;
    margin-left: 0;
    justify-content: space-between;
  }

  .coach-tour :global(.coach-skip),
  .coach-tour :global(.coach-back),
  .coach-tour :global(.coach-next),
  .coach-tour :global(.coach-done),
  .coach-tour :global(.coach-cta) {
    height: 1.8rem;
    padding: 0 10px;
    font-size: var(--font-sm, 0.85rem);
  }

  .coach-cta-row :global(.coach-cta) {
    width: 100%;
    justify-content: center;
  }
</style>
