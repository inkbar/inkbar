<script lang="ts">
  import InkRoot from '../../lib/components/InkRoot.svelte'

  import HookProbe from './HookProbe.svelte'

  import type { Annotation, AnnotationChange, InkDocument, PdfAssets } from '@inkbar/core'

  /**
   * A host that owns the list, turns every edit and deletion down with
   * `refuse()`, the way an app with rules of its own would. The binding's setter does nothing:
   * `onAnnotationsChange` decides, with the change in hand.
   */
  let { src, assets }: { src: string; assets: PdfAssets } = $props()

  let list = $state.raw<Annotation[]>([])
  let refused = $state.raw<string[]>([])
  let doc: InkDocument | undefined

  function onProposal(next: Annotation[], change: AnnotationChange): void {
    if (change.kind !== 'update' && change.kind !== 'remove') {
      list = next
      return
    }
    refused = [...refused, change.kind]
    doc?.annotations.refuse()
  }
</script>

<InkRoot
  {src}
  {assets}
  bind:annotations={() => list, () => undefined}
  history={true}
  onReady={(d) => (doc = d)}
  onAnnotationsChange={onProposal}
>
  <HookProbe />
  <output data-testid="host-list"
    >{JSON.stringify(list.map(({ id, rect }) => ({ id, x: rect.x })))}</output
  >
  <output data-testid="refused">{refused.join(' ')}</output>
</InkRoot>
