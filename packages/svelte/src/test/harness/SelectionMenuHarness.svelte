<script lang="ts">
  import { allTools } from '@inkbar/core/dom'

  import InkRoot from '../../lib/components/InkRoot.svelte'
  import InkSelectionMenu from '../../lib/components/InkSelectionMenu.svelte'
  import InkViewport from '../../lib/components/InkViewport.svelte'

  import SelectionProbe from './SelectionProbe.svelte'

  import type { Annotation, DocumentSource, PdfAssets } from '@inkbar/core'
  import type { ToolId } from '@inkbar/core/dom'

  let {
    src,
    assets,
    controlled = false,
    tool,
    label,
    placement,
  }: {
    src: DocumentSource
    assets: PdfAssets
    /** The host owns the list through a function binding. */
    controlled?: boolean | undefined
    tool?: ToolId | undefined
    /** Passed to the menu as its `aria-label`. */
    label?: string | undefined
    placement?: 'top' | 'bottom' | undefined
  } = $props()

  const tools = allTools()
  let list = $state.raw<Annotation[]>([])
  let proposals = $state(0)
  /** What each button's click saw, and the ids `markAs` returned. */
  let clicks = $state.raw<{ text: string; ids: string[] }[]>([])

  // The binding's type includes the unbound `undefined`; InkRoot only ever proposes a list.
  function onProposal(next: Annotation[] | undefined): void {
    if (!next) return
    proposals += 1
    list = next
  }
</script>

<InkRoot
  {src}
  {assets}
  zoom={1}
  {tool}
  {tools}
  bind:annotations={() => (controlled ? list : undefined), onProposal}
>
  <output data-testid="proposals">{proposals}</output>
  <output data-testid="clicks">{JSON.stringify(clicks)}</output>
  <SelectionProbe />
  <!-- Test-only box: the scroll container needs a bounded height to scroll. -->
  <div style="height: 600px; width: 900px; margin-top: 120px">
    <InkViewport />
  </div>
  <InkSelectionMenu
    class="host-menu"
    {placement}
    {...label ? { 'aria-label': label } : {}}
  >
    {#snippet children({ selection, markAs, clear })}
      <span>Mark as</span>
      <button
        type="button"
        onclick={() =>
          (clicks = [...clicks, { text: selection.text, ids: markAs('redact') }])}
      >
        Redact
      </button>
      <button
        type="button"
        onclick={() =>
          (clicks = [...clicks, { text: selection.text, ids: markAs('highlight') }])}
      >
        Highlight
      </button>
      <button type="button" onclick={clear}>Dismiss</button>
    {/snippet}
  </InkSelectionMenu>
</InkRoot>
