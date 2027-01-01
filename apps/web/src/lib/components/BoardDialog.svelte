<script lang="ts">
  import { onMount, type Snippet } from 'svelte'
  import { pushEscapeHandler } from '../escape-stack'
  import './BoardDialog.css'

  let { title, subtitle, children, actions, onclose }: {
    title: string, subtitle: string, children: Snippet, actions: Snippet, onclose: () => void
  } = $props()
  let dialog: HTMLDialogElement
  onMount(() => {
    const opener = document.activeElement
    dialog.showModal()
    const pop = pushEscapeHandler(onclose)
    return () => {
      pop()
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  })
</script>

<dialog bind:this={dialog} class="board-dialog" aria-labelledby="board-dialog-title" oncancel={onclose}>
  <header>
    <div><h2 id="board-dialog-title">{title}</h2><span>{subtitle}</span></div>
    <button onclick={onclose}>Close</button>
  </header>
  <div class="board-scroll">{@render children()}</div>
  <footer>{@render actions()}</footer>
</dialog>
