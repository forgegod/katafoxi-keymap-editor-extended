<script lang="ts">
  import { onMount } from 'svelte'
  import {
    decodeKlc,
    detectHostLayoutFormat,
    listXkbSections,
    type HostLanguageId
  } from '@keymap-editor/keymap-core'
  import { legendPopover } from '../actions/legend-popover'
  import { editor } from '../editor.svelte.js'
  import Button from './Common/Button.svelte'
  import './ProfileImport.css'

  interface Props {
    language: HostLanguageId
    onImported: () => void
    onBack: () => void
  }

  let { language, onImported, onBack }: Props = $props()
  const labels = { xkb: 'Linux XKB (.xkb)', klc: 'Windows (.klc)', keylayout: 'macOS (.keylayout)' }
  const generation = editor._selectGeneration
  let picker: HTMLInputElement
  let readId = 0
  let reading = $state(false)
  let saving = $state(false)
  let source = $state.raw<string | Uint8Array>('')
  let fileName = $state('paste')
  let selected = $state('')
  let error = $state('')

  // The KLC decoder handles UTF-8 and UTF-16 for preview. Keep the original
  // bytes for the platform readers, including the stricter XML decoder.
  const text = $derived(typeof source === 'string' ? source : decodeKlc(source))
  const detection = $derived(source === '' ? null : detectHostLayoutFormat(text, fileName))
  const format = $derived(detection && 'format' in detection ? detection.format : null)
  const sections = $derived(format === 'xkb' ? listXkbSections(text) : [])
  const section = $derived(sections.find(item => item.section === selected)?.section ?? sections[0]?.section)
  const missingSection = $derived(format === 'xkb' && !section)
  const canImport = $derived(format !== null && !missingSection && !reading && !saving)
  const problem = $derived.by(() => {
    if (error) return error
    if (detection && 'error' in detection) return detection.error
    if (missingSection) return 'Choose or paste a complete XKB file with a named xkb_symbols section.'
    return ''
  })

  onMount(() => {
    picker.focus({ preventScroll: true })
    return () => { readId++ }
  })

  function keyboardChanged() {
    if (generation === editor._selectGeneration) return false
    error = 'The keyboard changed. Reopen Import layout and choose the file again.'
    return true
  }

  async function chooseFile() {
    const file = picker.files?.[0]
    if (!file) return
    const id = ++readId
    reading = true
    source = ''
    selected = ''
    error = ''
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (id !== readId || keyboardChanged()) return
      fileName = file.name
      source = bytes
    } catch {
      if (id !== readId) return
      picker.value = ''
      error = 'Could not read the file. Choose another file or paste its contents.'
    } finally {
      if (id === readId) reading = false
    }
  }

  function editText(value: string) {
    readId++
    picker.value = ''
    reading = false
    fileName = 'paste'
    source = value
    error = ''
  }

  async function submit() {
    if (!canImport || keyboardChanged()) return
    saving = true
    const id = readId
    try {
      const message = format === 'xkb'
        ? await editor.importHostLayoutFromXkb(language, text, section, fileName)
        : format === 'klc'
          ? await editor.importHostLayoutFromKlc(language, source, fileName)
          : await editor.importHostLayoutFromKeylayout(language, source, fileName)
      if (id !== readId || keyboardChanged()) return
      if (message) error = `Import failed. ${message}`
      else onImported()
    } finally {
      saving = false
    }
  }

  function trapTab(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    if (event.key !== 'Tab') return
    const fields = [...event.currentTarget.querySelectorAll<HTMLElement>(
      ':is(input, textarea, select, button):not([disabled])'
    )]
    const first = fields[0]
    const last = fields[fields.length - 1]
    if (!first || !last) return
    // The dialog itself and any non-field target have index -1.
    const index = fields.findIndex(field => field === event.target)
    if (event.shiftKey ? index <= 0 : event.target === last) {
      event.preventDefault()
      const destination = event.shiftKey ? last : first
      destination.focus()
    }
  }
</script>

<div
  class="profile-import"
  role="dialog"
  aria-modal="true"
  aria-label="Import layout"
  tabindex="-1"
  use:legendPopover
  onkeydown={trapTab}
>
  <strong>Import layout</strong>
  <p class="profile-import-hint">
    Choose a file or paste Linux XKB (.xkb), Windows (.klc) or macOS (.keylayout) text.
    For extensionless XKB files, select All files.
  </p>
  <input
    type="file"
    accept=".xkb,.klc,.keylayout,text/plain,application/xml,text/xml"
    aria-label="Layout file"
    bind:this={picker}
    disabled={saving}
    onclick={event => { event.currentTarget.value = '' }}
    onchange={chooseFile}
  />
  <textarea
    aria-label="Layout text"
    placeholder="Paste layout text…"
    spellcheck="false"
    value={text}
    disabled={saving}
    oninput={event => editText(event.currentTarget.value)}
  ></textarea>
  <div role="status">
    {#if reading}
      Reading file…
    {:else if detection && 'format' in detection}
      <strong>{detection.by === 'content' ? 'Detected' : 'Filename suggests'} {labels[detection.format]}</strong>
      {#if typeof source !== 'string'} · {fileName}{/if}
      {#if format === 'klc'}
        <p class="profile-import-hint">
          One language fills this column. A paired file fills the base and Caps Lock languages.
          AltGr stays with the Caps Lock language.
        </p>
      {:else if format === 'keylayout'}
        <p class="profile-import-hint">
          Import base, Shift, Option and Shift+Option for this language.
          Dead keys, actions and terminators are unsupported.
        </p>
      {:else if sections.length === 1}
        <p class="profile-import-hint">Section {sections[0].name}</p>
      {/if}
    {/if}
  </div>
  {#if sections.length > 1}
    <select
      aria-label="XKB section"
      value={section}
      disabled={saving}
      onchange={event => {
        selected = event.currentTarget.value
        error = ''
      }}
    >
      {#each sections as item}
        <option value={item.section}>{item.name}</option>
      {/each}
    </select>
  {/if}
  {#if problem}
    <p class="profile-import-error" role="alert">{problem}</p>
  {/if}
  <div class="profile-import-actions">
    <Button variant="accent" disabled={!canImport} onclick={submit}>Import</Button>
    <Button variant="outline" onclick={onBack}>Back</Button>
  </div>
</div>
