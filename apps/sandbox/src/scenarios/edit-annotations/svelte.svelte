<script lang="ts">
  /*
   * A PDF another program marked up: notes, highlights, text boxes, shapes, lines and ink.
   * Select one to move, resize or restyle it, or press Delete. Download writes each change into
   * the annotation the file already had, so other programs see it too. One that Inkbar cannot
   * draw again without losing something stays locked, and says why in its thread and on hover.
   * `fileAnnotations: 'locked'` keeps them all as they are.
   */
  import {
    InkDownloadButton,
    InkPrintButton,
    InkColorMenu,
    InkLineStyleMenu,
    InkNextPage,
    InkPageCount,
    InkPageInput,
    InkPrevPage,
    InkRedo,
    InkRoot,
    InkThreadPopover,
    InkIcon,
    InkToolbar,
    InkToolbarButton,
    InkToolButton,
    InkUndo,
    InkViewport,
    InkZoomIn,
    InkZoomOut,
    InkZoomSelect,
  } from '@inkbar/svelte'
  import '@inkbar/theme/theme.css'
  import { onDestroy } from 'svelte'
  import { assets } from 'virtual:inkbar-assets'

  import { changeSummary } from '../../shared/annotation-change'
  import { FileUp } from '../../shared/file-up'
  import { storage } from '../../shared/signatures'

  import type { ScenarioProps } from '../../frameworks/types'
  import type { InkDocument } from '@inkbar/core'

  let { source, messages, locale, labels, log, onDocument, openFile }: ScenarioProps =
    $props()

  /** Stops following the open document's annotation changes. */
  let unfollow = (): void => undefined
  onDestroy(() => unfollow())

  function onReady(doc: InkDocument): void {
    log('onReady', { pages: doc.pages.length })
    // Each document has its own annotation list: follow its changes while it is open.
    unfollow()
    unfollow = doc.annotations.on('change', (change) =>
      log('annotations.change', changeSummary(change))
    )
    onDocument(doc)
  }
</script>

<InkRoot
  src={source}
  {messages}
  {locale}
  {assets}
  {storage}
  fileAnnotations="editable"
  {onReady}
  onError={(error) => log('onError', { code: error.code })}
  onToolChange={(tool) => log('onToolChange', tool)}
  class="scenario-root"
>
  <InkToolbar class="scenario-toolbar">
    <div class="scenario-group" role="group" aria-label={labels.tools}>
      <InkToolButton tool="select-text" />
      <InkToolButton tool="select" />
    </div>
    <div class="scenario-group" role="group" aria-label={labels.style}>
      <InkLineStyleMenu />
      <InkColorMenu property="border" />
      <InkColorMenu property="fill" />
    </div>
    <div class="scenario-group" role="group" aria-label={labels.history}>
      <InkUndo />
      <InkRedo />
    </div>
    <div class="scenario-group scenario-file" role="group" aria-label={labels.file}>
      <InkToolbarButton
        aria-label={labels.openPdf}
        title={labels.openPdf}
        onclick={openFile}
      >
        <InkIcon icon={FileUp} />
        {labels.open}
      </InkToolbarButton>
      <InkDownloadButton />
      <InkPrintButton />
    </div>
  </InkToolbar>
  <InkViewport />
  <InkToolbar label={labels.pageAndZoom} class="scenario-status-bar">
    <div class="scenario-group" role="group" aria-label={labels.page}>
      <InkPrevPage />
      <InkPageInput />
      <InkPageCount />
      <InkNextPage />
    </div>
    <div class="scenario-group scenario-zoom" role="group" aria-label={labels.zoom}>
      <InkZoomOut />
      <InkZoomSelect />
      <InkZoomIn />
    </div>
  </InkToolbar>
  <InkThreadPopover />
</InkRoot>
