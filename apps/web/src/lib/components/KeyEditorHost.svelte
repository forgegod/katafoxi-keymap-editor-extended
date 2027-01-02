<script lang="ts">
  import type { CatalogChoice, HsbColor } from '@keymap-editor/keymap-core'
  import { hostLayout, unicodeHostLayoutCompatibility } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import type { EditorSlot } from '../key-editor'
  import ScopedPicker from './ScopedPicker.svelte'
  import type { ComponentProps } from 'svelte'
  import Modal from './Common/Modal.svelte'
  import KeyEditor, { type EncoderContext, type KeyEditorConfirmStaged } from './KeyEditor/KeyEditor.svelte'

  interface Choice extends CatalogChoice {
    faIcon?: string
  }

  interface SingleBinding {
    initialOSLevel?: number
    bindingLabel: string
    behaviours: Choice[]
    editorSlots: EditorSlot[]
    activeCodeIndex: number
    choices: Choice[]
    usedKeycodes?: ReadonlyMap<string, readonly number[]>
    usedRevision?: string
    usedLayerLabels?: readonly string[]
    onSelectBehaviour: (choice: Choice) => void
    onSelectValue: (choice: Choice) => void
    onSelectHsb?: (color: HsbColor, codeIndex: number) => void
    onToggleHold?: (wrapCode: string) => void
    onActivateSlot: (codeIndex: number) => void
    /** Runs after any staged hold-tap / recipe flags are armed for the next keymap update. */
    onConfirm: () => void
  }

  type PickerOptions = Omit<ComponentProps<typeof ScopedPicker>, 'cancel'>
  type Props = {
    scoped?: PickerOptions
    firmwareOnly?: boolean
    comboScoped?: boolean
    open: boolean
    onCancel: () => void
  } & (
    | (Partial<SingleBinding> & { scoped: PickerOptions; variant?: 'key'; encoderContext?: never })
    | (SingleBinding & { variant?: 'key'; encoderContext?: never })
    | (Partial<SingleBinding> & { variant: 'encoder'; encoderContext: EncoderContext })
  )

  let {
    scoped,
    firmwareOnly = false,
    comboScoped = false,
    initialOSLevel,
    open,
    bindingLabel = '',
    behaviours = [],
    editorSlots = [],
    activeCodeIndex = 0,
    choices = [],
    usedKeycodes,
    usedRevision,
    usedLayerLabels,
    variant = 'key',
    encoderContext,
    onSelectBehaviour = () => {},
    onSelectValue = () => {},
    onSelectHsb,
    onToggleHold,
    onActivateSlot = () => {},
    onConfirm,
    onCancel
  }: Props = $props()

  let applying = $state(false)
  function dismiss() {
    if (!applying) onCancel()
  }

  const encoderEdit = $derived(variant === 'encoder')
  const unicodeCompatibility = $derived.by(() => {
    void editor.hostLayoutRevision
    return unicodeHostLayoutCompatibility(hostLayout(editor.activeProfileId('en')))
  })

  function applyStaged(staged?: KeyEditorConfirmStaged | null) {
    if (comboScoped || firmwareOnly) return onConfirm?.()
    if (staged?.holdTaps?.length) editor.armHoldTapsForNextUpdate(staged.holdTaps)
    if (staged?.rgbLayerRecipe) editor.armRgbLayerRecipeForNextUpdate(true)
    onConfirm?.()
  }
</script>

{#if open && scoped}
  <ScopedPicker {...scoped} cancel={onCancel} />
{:else if open}
  <Modal onBackdrop={dismiss} ariaLabel={encoderEdit ? 'Edit encoder' : 'Edit key'}>
    <KeyEditor
      {firmwareOnly}
      {comboScoped}
      {initialOSLevel}
      bind:applying
      {bindingLabel}
      {unicodeCompatibility}
      {behaviours}
      helpContext={editor.draftKeymap ?? editor.baselineKeymap ?? undefined}
      {editorSlots}
      {activeCodeIndex}
      {choices}
      {usedKeycodes}
      {usedRevision}
      {usedLayerLabels}
      {variant}
      {encoderContext}
      {onSelectBehaviour}
      {onSelectValue}
      {onSelectHsb}
      {onToggleHold}
      {onActivateSlot}
      onConfirm={applyStaged}
      onCancel={onCancel}
      holdTaps={
        encoderEdit
          ? undefined
          : (editor.draftKeymap?.holdTaps ?? editor.baselineKeymap?.holdTaps)
      }
    />
  </Modal>
{/if}
