<script lang="ts">
  import { useTextSelection } from '../../lib/hooks/useTextSelection.svelte.js'

  const text = useTextSelection()
</script>

<output data-testid="selection">{text.selection?.text ?? 'none'}</output>
