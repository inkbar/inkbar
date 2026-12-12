<script lang="ts">
  import { allTools } from '@inkbar/core/dom'

  import InkRoot from '../../lib/components/InkRoot.svelte'
  import InkViewport from '../../lib/components/InkViewport.svelte'

  import type { DocumentSource, InkDocument, PdfAssets } from '@inkbar/core'
  import type {
    AnnotationSlotProps,
    DecorateAnnotation,
    DraftSlotProps,
    FitPadding,
    FormsMode,
    ToolId,
    ZoomValue,
  } from '@inkbar/core/dom'

  let {
    src,
    assets,
    zoom,
    page,
    buffer = 2,
    gap = 16,
    fitPadding,
    links = true,
    forms = 'editable',
    pinchZoom,
    customAnnotations = false,
    customDraft = false,
    drawingTools = false,
    customLoading = false,
    passwordPrompt,
    tool,
    decorateAnnotation,
    failPage,
    failText,
    onZoomChange,
    onPageChange,
  }: {
    src: DocumentSource | null
    assets: PdfAssets
    zoom?: ZoomValue | undefined
    page?: number | undefined
    buffer?: number
    gap?: number
    fitPadding?: FitPadding | undefined
    links?: boolean
    forms?: FormsMode
    pinchZoom?: boolean | undefined
    customAnnotations?: boolean
    /** Renders the draft snippet as `.my-draft`, with the tool and the box's width on it. */
    customDraft?: boolean
    /** Registers every core tool, so `tool` can name a drawing tool. */
    drawingTools?: boolean
    customLoading?: boolean
    passwordPrompt?: boolean | undefined
    tool?: ToolId | undefined
    decorateAnnotation?: DecorateAnnotation | undefined
    /** Zero-based page whose page lookups reject until the Heal button is pressed. */
    failPage?: number | undefined
    /** Zero-based page whose text content fails to load (its canvas still renders). */
    failText?: number | undefined
    onZoomChange?: ((z: ZoomValue) => void) | undefined
    onPageChange?: ((p: number) => void) | undefined
  } = $props()

  let clicks = $state(0)
  const tools = allTools()
  // A host that keeps its viewport options in one object and makes a new one, with the same
  // values, on every Restate press: the viewport's `gap` and `buffer` props are invalidated
  // without changing.
  let restated = $state(0)
  const options = $derived({ gap, buffer, restated })
  // Stands in for a page the engine cannot render: the canvas draws through the reader's `draw`
  // and the text layer reads through its `text`, so failing them fails that page's mount and
  // nothing else.
  let failing = true
  function heal(): void {
    failing = false
  }
  function onReady(doc: InkDocument): void {
    const target = failPage
    const textTarget = failText
    if (target === undefined && textTarget === undefined) return
    const reader = doc._reader
    const draw = reader.draw.bind(reader)
    reader.draw = async (request, ...rest) => {
      if (failing && request.page === target)
        throw new Error('The page could not be drawn by the engine')
      return draw(request, ...rest)
    }
    const text = reader.text.bind(reader)
    reader.text = async (page, ...rest) => {
      if (failing && page === target)
        throw new Error('The page could not be drawn by the engine')
      // Only the text layer reads text here: failing the read fails that layer alone.
      if (page === textTarget) throw new Error('No text from the engine')
      return text(page, ...rest)
    }
  }
</script>

{#snippet loadingSlot()}
  <span data-testid="custom-loading">Opening the file</span>
{/snippet}

{#snippet draftBox({ tool: draftTool, rect }: DraftSlotProps)}
  <div
    class="my-draft"
    style="width: 100%; height: 100%; outline: 1px dashed"
    data-tool={draftTool}
    data-width={rect.width}
  ></div>
{/snippet}

{#snippet pin({
  annotation,
  state: pinState,
  locked,
  select,
  remove,
}: AnnotationSlotProps)}
  <span
    class="my-pin"
    data-type={annotation.type}
    data-pin-state={pinState}
    data-pin-locked={String(locked)}
  >
    Pin
  </span>
  {#if annotation.type === 'redact'}
    <button type="button" data-testid="select" onclick={select}>Select</button>
    <button type="button" data-testid="remove" onclick={remove}>Remove</button>
    <input data-testid="slot-input" aria-label="Comment" />
  {/if}
{/snippet}

<div>
  <button type="button" data-testid="outside" onclick={() => (clicks += 1)}>
    Outside {clicks}
  </button>
  <button type="button" data-testid="heal" onclick={heal}>Heal</button>
  <button type="button" data-testid="restate" onclick={() => (restated += 1)}>
    Restated {restated}
  </button>
  <InkRoot
    {src}
    {assets}
    {zoom}
    {page}
    {tool}
    tools={drawingTools ? tools : undefined}
    {passwordPrompt}
    {decorateAnnotation}
    {onZoomChange}
    {onPageChange}
    {onReady}
  >
    <!-- Test-only box: the scroll container needs a bounded height to scroll. -->
    <div style="height: 700px; width: 900px">
      <InkViewport
        buffer={options.buffer}
        gap={options.gap}
        {fitPadding}
        {links}
        {forms}
        {...pinchZoom === undefined ? {} : { pinchZoom }}
        loading={customLoading ? loadingSlot : undefined}
        annotation={customAnnotations ? pin : undefined}
        draft={customDraft ? draftBox : undefined}
      />
    </div>
  </InkRoot>
</div>
