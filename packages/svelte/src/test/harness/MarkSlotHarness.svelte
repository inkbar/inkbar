<script module lang="ts">
  import type { DocumentSource, PdfAssets } from '@inkbar/core'
  import type { MarkFocus } from '@inkbar/core/dom'

  export interface MarkSlotHarnessProps {
    src: DocumentSource
    assets: PdfAssets
    /** How many open suggestions the document starts with. */
    initial: number
    customMarks?: string[] | undefined
    markFocus?: MarkFocus | undefined
    /** The probe's buttons call `preventDefault` on ArrowDown. */
    blockArrows?: boolean
    /** Leaves out the `mark` snippet. */
    noSnippet?: boolean
  }
</script>

<script lang="ts">
  /*
   * The suggestions plugin with the `mark` snippet. `s0` spans two lines; the rendered content
   * reads a value from a context the harness sets above InkRoot.
   */
  import { setContext, untrack } from 'svelte'

  import InkRoot from '../../lib/components/InkRoot.svelte'
  import InkToolbar from '../../lib/components/InkToolbar.svelte'
  import InkUndo from '../../lib/components/InkUndo.svelte'
  import InkViewport from '../../lib/components/InkViewport.svelte'

  import MarkProbe from './MarkProbe.svelte'
  import { suggestions, suggestionsPlugin } from './suggestions-plugin.js'

  let {
    src,
    assets,
    initial,
    customMarks,
    markFocus,
    blockArrows = false,
    noSnippet = false,
  }: MarkSlotHarnessProps = $props()

  setContext('app-value', 'from the app')

  // Built once: a later prop change is not applied, as with InkRoot's `plugins`. `s0`: two
  // lines with a gap between them, its rect their union.
  const plugins = [
    suggestionsPlugin({
      initial: suggestions(untrack(() => initial)).map((s, i) =>
        i === 0
          ? {
              ...s,
              rect: { x: 72, y: 560, width: 240, height: 60 },
              lines: [
                { x: 72, y: 606, width: 240, height: 14 },
                { x: 72, y: 560, width: 100, height: 14 },
              ],
            }
          : s
      ),
      reject: true,
    }),
  ]
</script>

<button type="button" data-testid="before">Before</button>
<InkRoot {src} {assets} zoom={1} {plugins} {markFocus}>
  <InkToolbar>
    <InkUndo />
  </InkToolbar>
  <div style="height: 450px; width: 600px">
    {#if noSnippet}
      <InkViewport {customMarks} />
    {:else}
      <InkViewport {customMarks}>
        {#snippet mark(m)}
          <MarkProbe mark={m} {blockArrows} />
        {/snippet}
      </InkViewport>
    {/if}
  </div>
</InkRoot>
<button type="button" data-testid="after">After</button>
