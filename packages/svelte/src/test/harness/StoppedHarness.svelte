<script lang="ts">
  /*
   * A document whose stopped flag the test sets, through the function `onStopper` hears. The
   * flag stands in for the document's `engineStopped`: the harness swaps it in when the root
   * says the document is ready, before the viewport mounts, so the viewer follows it as it would
   * a real stop. Nothing actually stops.
   */
  import InkRoot from '../../lib/components/InkRoot.svelte'
  import InkViewport from '../../lib/components/InkViewport.svelte'

  import type { DocumentSource, InkDocument, InkError, PdfAssets } from '@inkbar/core'

  let {
    src,
    assets,
    onError,
    onStopper,
  }: {
    src: DocumentSource
    assets: PdfAssets
    onError?: (error: InkError) => void
    /** Hears the function that sets the stopped flag, once the document is ready. */
    onStopper: (set: (stopped: boolean) => void) => void
  } = $props()

  /** A boolean store with the document's `engineStopped` shape. */
  function flag() {
    let value = false
    let subs: ((v: boolean) => void)[] = []
    return {
      get: () => value,
      subscribe(fn: (v: boolean) => void) {
        subs = [...subs, fn]
        return () => {
          subs = subs.filter((sub) => sub !== fn)
        }
      },
      set(next: boolean) {
        if (next === value) return
        value = next
        for (const fn of subs) fn(value)
      },
    }
  }

  function onReady(doc: InkDocument): void {
    const stopped = flag()
    Object.defineProperty(doc, 'engineStopped', { value: stopped })
    onStopper((on) => stopped.set(on))
  }
</script>

<InkRoot {src} {assets} zoom={1} {onReady} {onError}>
  <!-- Test-only box: the scroll container needs a bounded height. -->
  <div style="height: 400px; width: 600px"><InkViewport /></div>
</InkRoot>
