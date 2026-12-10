<script module lang="ts">
  import type { DocumentSource, PdfAssets } from '@inkbar/core'
  import type { MarkFocus } from '@inkbar/core/dom'

  export interface MarkFocusHarnessProps {
    src: DocumentSource
    assets: PdfAssets
    /** How many open suggestions the document starts with. */
    initial: number
    markFocus?: MarkFocus | undefined
  }
</script>

<script lang="ts">
  /* A viewport of the suggestions plugin's marks between two focusable buttons. */
  import { untrack } from 'svelte'

  import InkRoot from '../../lib/components/InkRoot.svelte'
  import InkViewport from '../../lib/components/InkViewport.svelte'

  import { suggestions, suggestionsPlugin } from './suggestions-plugin.js'

  let { src, assets, initial, markFocus }: MarkFocusHarnessProps = $props()

  // Built once: a later prop change is not applied, as with InkRoot's `plugins`.
  const plugins = [suggestionsPlugin({ initial: suggestions(untrack(() => initial)) })]
</script>

<button type="button" data-testid="before">Before</button>
<InkRoot {src} {assets} zoom={1} {plugins} {markFocus}>
  <div style="height: 450px; width: 600px">
    <InkViewport />
  </div>
</InkRoot>
<button type="button" data-testid="after">After</button>
