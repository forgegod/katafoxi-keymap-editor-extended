<script lang="ts">
  import type { ComponentProps } from 'svelte'
  import SharpMipScreen from './SharpMipScreen.svelte'

  let props: ComponentProps<typeof SharpMipScreen> = $props()
</script>

<SharpMipScreen {...props} />
