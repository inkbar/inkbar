# Annotation tour

Every creation tool, on a document that already has one of each annotation.

A scenario in the [Inkbar sandbox](https://sandbox.inkbar.dev/pr-preview/pr-652/index.md).

- Guide: [Annotations](https://inkbar.dev/docs/guides/annotations/) ([Markdown](https://inkbar.dev/docs/guides/annotations.md))
- Open it in the sandbox: [React](https://sandbox.inkbar.dev/pr-preview/pr-652/#/react/tour), [Vue](https://sandbox.inkbar.dev/pr-preview/pr-652/#/vue/tour), [Svelte](https://sandbox.inkbar.dev/pr-preview/pr-652/#/svelte/tour), [TypeScript](https://sandbox.inkbar.dev/pr-preview/pr-652/#/vanilla/tour)
- Sample document: [tour.pdf](https://sandbox.inkbar.dev/pr-preview/pr-652/documents/tour.pdf)

Every scenario imports `virtual:inkbar-assets`, which Inkbar's Vite plugin (`inkbar()` from `@inkbar/core/vite`) provides. It exports `assets`: the URLs of the PDF engine and its worker, the fallback fonts and the files that run a form's scripts. The [Quickstart](https://inkbar.dev/docs/quickstart/) ([Markdown](https://inkbar.dev/docs/quickstart.md)) shows how to add the plugin.

## React

Install: `pnpm add @inkbar/react @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/tour/react.tsx

Path in the repository: `apps/sandbox/src/scenarios/tour/react.tsx` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/react.tsx))

```tsx
/*
 * Every creation tool, on a document that already has one of each annotation. The toolbars are
 * built from Inkbar's components, so each control is yours to keep, move or drop. The viewer
 * reports what happens through its callbacks; this file passes each one to `log`.
 */
import { allTools } from '@inkbar/core/dom'
import {
  InkDownloadButton,
  InkPrintButton,
  InkColorMenu,
  InkHighlightMenu,
  InkLineStyleMenu,
  InkNextPage,
  InkPageCount,
  InkPageInput,
  InkPrevPage,
  InkRedo,
  InkRoot,
  InkShapeMenu,
  InkSignatureMenu,
  InkTextStyleMenu,
  InkThreadPopover,
  InkIcon,
  InkToolbar,
  InkToolbarButton,
  InkToolbarSeparator,
  InkToolButton,
  InkUndo,
  InkViewport,
  InkZoomIn,
  InkZoomOut,
  InkZoomSelect,
} from '@inkbar/react'
import '@inkbar/theme/theme.css'
import { useEffect, useRef } from 'react'
import { assets } from 'virtual:inkbar-assets'

import { FileUp } from '../../shared/file-up'
import { signatureFonts, storage } from '../../shared/signatures'

import type { ScenarioProps } from '../../frameworks/types'
import type { InkDocument } from '@inkbar/core'

const tools = allTools()

export default function AnnotationTour({
  source,
  messages,
  locale,
  labels,
  log,
  onDocument,
  openFile,
}: ScenarioProps) {
  /** Stops following the open document's annotations. */
  const unfollow = useRef<() => void>(undefined)
  useEffect(() => () => unfollow.current?.(), [])

  function onReady(doc: InkDocument) {
    log('onReady', { pages: doc.pages.length })
    // The annotation list is a readable on the document: follow it while the document is open.
    unfollow.current?.()
    unfollow.current = doc.annotations.list.subscribe((list) =>
      log('annotations.list', { count: list.length })
    )
    onDocument(doc)
  }

  return (
    <InkRoot
      src={source}
      messages={messages}
      locale={locale}
      assets={assets}
      tools={tools}
      storage={storage}
      signatureFonts={signatureFonts}
      onReady={onReady}
      onToolChange={(tool) => log('onToolChange', tool)}
      onActivate={(id) => log('onActivate', id)}
      className="scenario-root"
    >
      <InkToolbar className="scenario-toolbar">
        <div className="scenario-group" role="group" aria-label={labels.tools}>
          <InkHighlightMenu />
          <InkToolButton tool="select-text" />
          <InkToolButton tool="select" />
          <InkToolButton tool="redact-area" />
          <InkToolButton tool="sketch" />
          <InkToolButton tool="draw" />
          <InkShapeMenu />
          <InkToolButton tool="freetext" />
          <InkSignatureMenu />
          <InkToolButton tool="note" />
        </div>
        <InkToolbarSeparator />
        <div className="scenario-group" role="group" aria-label={labels.style}>
          <InkLineStyleMenu />
          <InkColorMenu property="border" />
          <InkColorMenu property="fill" />
          <InkTextStyleMenu />
        </div>
        <div className="scenario-group" role="group" aria-label={labels.history}>
          <InkUndo />
          <InkRedo />
        </div>
        <div
          className="scenario-group scenario-file"
          role="group"
          aria-label={labels.file}
        >
          <InkToolbarButton
            aria-label={labels.openPdf}
            title={labels.openPdf}
            onClick={openFile}
          >
            <InkIcon icon={FileUp} />
            {labels.open}
          </InkToolbarButton>
          <InkDownloadButton />
          <InkPrintButton />
        </div>
      </InkToolbar>
      <InkViewport />
      <InkToolbar label={labels.pageAndZoom} className="scenario-status-bar">
        <div className="scenario-group" role="group" aria-label={labels.page}>
          <InkPrevPage />
          <InkPageInput />
          <InkPageCount />
          <InkNextPage />
        </div>
        <div
          className="scenario-group scenario-zoom"
          role="group"
          aria-label={labels.zoom}
        >
          <InkZoomOut />
          <InkZoomSelect />
          <InkZoomIn />
        </div>
      </InkToolbar>
      <InkThreadPopover />
    </InkRoot>
  )
}
```

## Vue

Install: `pnpm add @inkbar/vue @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/tour/vue.vue

Path in the repository: `apps/sandbox/src/scenarios/tour/vue.vue` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/vue.vue))

```vue
<script setup lang="ts">
/*
 * Every creation tool, on a document that already has one of each annotation. The toolbars are
 * built from Inkbar's components, so each control is yours to keep, move or drop. The viewer
 * reports what happens through its events; this file passes each one to `log`.
 */
import { allTools } from '@inkbar/core/dom'
import {
  InkDownloadButton,
  InkPrintButton,
  InkColorMenu,
  InkHighlightMenu,
  InkLineStyleMenu,
  InkNextPage,
  InkPageCount,
  InkPageInput,
  InkPrevPage,
  InkRedo,
  InkRoot,
  InkShapeMenu,
  InkSignatureMenu,
  InkTextStyleMenu,
  InkThreadPopover,
  InkIcon,
  InkToolbar,
  InkToolbarButton,
  InkToolbarSeparator,
  InkToolButton,
  InkUndo,
  InkViewport,
  InkZoomIn,
  InkZoomOut,
  InkZoomSelect,
} from '@inkbar/vue'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'
import { onBeforeUnmount } from 'vue'

import { FileUp } from '../../shared/file-up'
import { signatureFonts, storage } from '../../shared/signatures'

import type { ScenarioProps } from '../../frameworks/types'
import type { InkDocument } from '@inkbar/core'
import type { ToolId } from '@inkbar/core/dom'

const { source, messages, locale, labels, log, onDocument, openFile } =
  defineProps<ScenarioProps>()

const tools = allTools()
/** Stops following the open document's annotations. */
let unfollow = (): void => undefined
onBeforeUnmount(() => unfollow())

function onReady(doc: InkDocument): void {
  log('@ready', { pages: doc.pages.length })
  // The annotation list is a readable on the document: follow it while the document is open.
  unfollow()
  unfollow = doc.annotations.list.subscribe((list) =>
    log('annotations.list', { count: list.length })
  )
  onDocument(doc)
}

function onTool(tool: ToolId): void {
  log('@update:tool', tool)
}

function onActivate(id: string): void {
  log('@activate', id)
}
</script>

<template>
  <InkRoot
    :src="source"
    :messages="messages"
    :locale="locale"
    :assets="assets"
    :tools="tools"
    :storage="storage"
    :signature-fonts="signatureFonts"
    class="scenario-root"
    @ready="onReady"
    @update:tool="onTool"
    @activate="onActivate"
  >
    <InkToolbar class="scenario-toolbar">
      <div class="scenario-group" role="group" :aria-label="labels.tools">
        <InkHighlightMenu />
        <InkToolButton tool="select-text" />
        <InkToolButton tool="select" />
        <InkToolButton tool="redact-area" />
        <InkToolButton tool="sketch" />
        <InkToolButton tool="draw" />
        <InkShapeMenu />
        <InkToolButton tool="freetext" />
        <InkSignatureMenu />
        <InkToolButton tool="note" />
      </div>
      <InkToolbarSeparator />
      <div class="scenario-group" role="group" :aria-label="labels.style">
        <InkLineStyleMenu />
        <InkColorMenu property="border" />
        <InkColorMenu property="fill" />
        <InkTextStyleMenu />
      </div>
      <div class="scenario-group" role="group" :aria-label="labels.history">
        <InkUndo />
        <InkRedo />
      </div>
      <div class="scenario-group scenario-file" role="group" :aria-label="labels.file">
        <InkToolbarButton
          :aria-label="labels.openPdf"
          :title="labels.openPdf"
          @click="openFile"
        >
          <InkIcon :icon="FileUp" />
          {{ labels.open }}
        </InkToolbarButton>
        <InkDownloadButton />
        <InkPrintButton />
      </div>
    </InkToolbar>
    <InkViewport />
    <InkToolbar :label="labels.pageAndZoom" class="scenario-status-bar">
      <div class="scenario-group" role="group" :aria-label="labels.page">
        <InkPrevPage />
        <InkPageInput />
        <InkPageCount />
        <InkNextPage />
      </div>
      <div class="scenario-group scenario-zoom" role="group" :aria-label="labels.zoom">
        <InkZoomOut />
        <InkZoomSelect />
        <InkZoomIn />
      </div>
    </InkToolbar>
    <InkThreadPopover />
  </InkRoot>
</template>
```

## Svelte

Install: `pnpm add @inkbar/svelte @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/tour/svelte.svelte

Path in the repository: `apps/sandbox/src/scenarios/tour/svelte.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/svelte.svelte))

```svelte
<script lang="ts">
  /*
   * Every creation tool, on a document that already has one of each annotation. The toolbars
   * are built from Inkbar's components, so each control is yours to keep, move or drop. The
   * viewer reports what happens through its callbacks; this file passes each one to `log`.
   */
  import { allTools } from '@inkbar/core/dom'
  import {
    InkDownloadButton,
    InkPrintButton,
    InkColorMenu,
    InkHighlightMenu,
    InkLineStyleMenu,
    InkNextPage,
    InkPageCount,
    InkPageInput,
    InkPrevPage,
    InkRedo,
    InkRoot,
    InkShapeMenu,
    InkSignatureMenu,
    InkTextStyleMenu,
    InkThreadPopover,
    InkIcon,
    InkToolbar,
    InkToolbarButton,
    InkToolbarSeparator,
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

  import { FileUp } from '../../shared/file-up'
  import { signatureFonts, storage } from '../../shared/signatures'

  import type { ScenarioProps } from '../../frameworks/types'
  import type { InkDocument } from '@inkbar/core'

  let { source, messages, locale, labels, log, onDocument, openFile }: ScenarioProps =
    $props()

  const tools = allTools()
  /** Stops following the open document's annotations. */
  let unfollow = (): void => undefined
  onDestroy(() => unfollow())

  function onReady(doc: InkDocument): void {
    log('onReady', { pages: doc.pages.length })
    // The annotation list is a readable on the document: follow it while the document is open.
    unfollow()
    unfollow = doc.annotations.list.subscribe((list) =>
      log('annotations.list', { count: list.length })
    )
    onDocument(doc)
  }
</script>

<InkRoot
  src={source}
  {messages}
  {locale}
  {assets}
  {tools}
  {storage}
  {signatureFonts}
  {onReady}
  onToolChange={(tool) => log('onToolChange', tool)}
  onActivate={(id) => log('onActivate', id)}
  class="scenario-root"
>
  <InkToolbar class="scenario-toolbar">
    <div class="scenario-group" role="group" aria-label={labels.tools}>
      <InkHighlightMenu />
      <InkToolButton tool="select-text" />
      <InkToolButton tool="select" />
      <InkToolButton tool="redact-area" />
      <InkToolButton tool="sketch" />
      <InkToolButton tool="draw" />
      <InkShapeMenu />
      <InkToolButton tool="freetext" />
      <InkSignatureMenu />
      <InkToolButton tool="note" />
    </div>
    <InkToolbarSeparator />
    <div class="scenario-group" role="group" aria-label={labels.style}>
      <InkLineStyleMenu />
      <InkColorMenu property="border" />
      <InkColorMenu property="fill" />
      <InkTextStyleMenu />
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
```

## TypeScript

Install: `pnpm add @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/tour/vanilla.ts

Path in the repository: `apps/sandbox/src/scenarios/tour/vanilla.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/vanilla.ts))

```ts
/*
 * Every creation tool, on a document that already has one of each annotation, without a
 * framework. createViewer renders the viewer and its popovers, and Inkbar's controls build the
 * toolbars, so each one is yours to keep, move or drop. The viewer reports what happens through
 * its options and readables; this file passes each one to `log`.
 */
import {
  allTools,
  createColorMenu,
  createHighlightMenu,
  createDownloadButton,
  createIcon,
  createPrintButton,
  createLineStyleMenu,
  createNextPage,
  createPageCount,
  createPageInput,
  createPrevPage,
  createRedo,
  createShapeMenu,
  createSignatureMenu,
  createTextStyleMenu,
  createToolbar,
  createToolbarSeparator,
  createToolButton,
  createUndo,
  createViewer,
  createZoomIn,
  createZoomOut,
  createZoomSelect,
} from '@inkbar/core/dom'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'

import { FileUp } from '../../shared/file-up'
import { signatureFonts, storage } from '../../shared/signatures'

import type { ScenarioProps } from '../../frameworks/types'
import type { ScenarioLabels } from '../../shared/strings/types'
import type { DocumentSource, InkMessagesInput } from '@inkbar/core'

export function mount(
  el: HTMLElement,
  { source, messages, locale, labels, log, onDocument, openFile }: ScenarioProps
) {
  /** The groups this file names itself, each with its name in a set of labels. */
  const groups: [HTMLElement, (words: ScenarioLabels) => string][] = []
  function group(
    label: (words: ScenarioLabels) => string,
    className: string,
    ...controls: HTMLElement[]
  ): HTMLElement {
    const g = document.createElement('div')
    g.className = className
    g.setAttribute('role', 'group')
    g.append(...controls)
    groups.push([g, label])
    return g
  }

  /** Stops following the last document's annotations. */
  let unfollow = (): void => undefined
  const viewer = createViewer(el, {
    source,
    ...(messages ? { messages } : {}),
    ...(locale ? { locale } : {}),
    assets,
    tools: allTools(),
    storage,
    signatureFonts,
    onReady: (doc) => {
      log('onReady', { pages: doc.pages.length })
      // The annotation list is a readable on the document: follow it while the document is open.
      unfollow()
      unfollow = doc.annotations.list.subscribe((list) =>
        log('annotations.list', { count: list.length })
      )
      onDocument(doc)
    },
    onActivate: (id) => log('onActivate', id),
  })
  viewer.element.classList.add('scenario-root')

  // The tool controller changes when a document opens, so follow the current one's tool.
  let unfollowTool = (): void => undefined
  const unfollowTools = viewer.tools.subscribe((controller) => {
    unfollowTool()
    unfollowTool = controller
      ? controller.active.subscribe((tool) => log('tools.active', tool))
      : () => undefined
  })

  const tools = createToolbar({ messages: viewer.messages })
  tools.classList.add('scenario-toolbar')
  tools.append(
    group(
      (w) => w.tools,
      'scenario-group',
      createHighlightMenu(viewer),
      createToolButton(viewer, 'select-text'),
      createToolButton(viewer, 'select'),
      createToolButton(viewer, 'redact-area'),
      createToolButton(viewer, 'sketch'),
      createToolButton(viewer, 'draw'),
      createShapeMenu(viewer),
      createToolButton(viewer, 'freetext'),
      createSignatureMenu(viewer),
      createToolButton(viewer, 'note')
    ),
    createToolbarSeparator(),
    group(
      (w) => w.style,
      'scenario-group',
      createLineStyleMenu(viewer),
      createColorMenu(viewer, { property: 'border' }),
      createColorMenu(viewer, { property: 'fill' }),
      createTextStyleMenu(viewer)
    ),
    group((w) => w.history, 'scenario-group', createUndo(viewer), createRedo(viewer))
  )

  const status = createToolbar({ label: labels.pageAndZoom })
  status.classList.add('scenario-status-bar')
  status.append(
    group(
      (w) => w.page,
      'scenario-group',
      createPrevPage(viewer),
      createPageInput(viewer),
      createPageCount(viewer),
      createNextPage(viewer)
    ),
    group(
      (w) => w.zoom,
      'scenario-group scenario-zoom',
      createZoomOut(viewer),
      createZoomSelect(viewer),
      createZoomIn(viewer)
    )
  )

  // Your own button joins the toolbar like the built-in ones: arrow keys reach it.
  const openButton = document.createElement('button')
  openButton.type = 'button'
  const openText = document.createTextNode('')
  openButton.append(createIcon(FileUp), openText)
  openButton.addEventListener('click', openFile)
  tools.append(
    group(
      (w) => w.file,
      'scenario-group scenario-file',
      openButton,
      createDownloadButton(viewer),
      createPrintButton(viewer)
    )
  )

  viewer.element.prepend(tools)
  viewer.element.append(status)

  /** Writes the words this file supplies itself; a change of language writes them again. */
  function showLabels(words: ScenarioLabels): void {
    for (const [g, label] of groups) g.setAttribute('aria-label', label(words))
    status.setAttribute('aria-label', words.pageAndZoom)
    openButton.setAttribute('aria-label', words.openPdf)
    openButton.title = words.openPdf
    openText.data = words.open
  }
  showLabels(labels)

  return {
    open: (next: DocumentSource) => viewer.open(next),
    setLanguage(
      m: InkMessagesInput | undefined,
      l: string | undefined,
      words: ScenarioLabels
    ) {
      showLabels(words)
      viewer.setMessages(m)
      viewer.setLocale(l)
    },
    destroy() {
      unfollow()
      unfollowTool()
      unfollowTools()
      viewer.destroy()
    },
  }
}
```

## Files the scenario imports from the sandbox

The files above import these from the sandbox's `src/`.

- `src/frameworks/types.ts` imports only types from `src/scenarios/registry.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/registry.ts)), which is not included here.
- `src/shared/strings/types.ts` imports only types from `src/plugin/suggestions.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/plugin/suggestions.ts)), which is not included here.
- `src/shared/strings/types.ts` imports only types from `src/scenarios/registry.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/registry.ts)), which is not included here.
- `src/shared/strings/types.ts` imports only types from `src/shell/frameworks.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/shell/frameworks.ts)), which is not included here.

### src/frameworks/types.ts

Path in the repository: `apps/sandbox/src/frameworks/types.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/frameworks/types.ts))

```ts
import type { ScenarioId } from '../scenarios/registry.ts'
import type { ScenarioLabels } from '../shared/strings/types.ts'
import type { DocumentSource, InkDocument, InkMessagesInput } from '@inkbar/core'

export type Log = (name: string, value: unknown) => void

/** What every scenario receives from the shell. */
export interface ScenarioProps {
  source: DocumentSource
  /** The language set for the viewer's text; `undefined` is English. */
  messages: InkMessagesInput | undefined
  /** The locale for dates and numbers; `undefined` follows `messages`. */
  locale: string | undefined
  /** The words the scenario supplies itself, in the same language as `messages`. */
  labels: ScenarioLabels
  log: Log
  /** Passed to the scenario's viewer ready callback. */
  onDocument(this: void, doc: InkDocument): void
  /** Asks for a PDF from your computer and opens it in this scenario, as a drop would. */
  openFile(this: void): void
}

export interface MountedScenario {
  update(source: DocumentSource): void
  /** Changes the language in place: the viewer stays mounted and keeps its state. */
  setLanguage(
    messages: InkMessagesInput | undefined,
    locale: string | undefined,
    labels: ScenarioLabels
  ): void
  unmount(): void
}

export type MountScenario = (
  scenario: ScenarioId,
  el: HTMLElement,
  props: ScenarioProps
) => Promise<MountedScenario>
```

### src/shared/file-up.ts

Path in the repository: `apps/sandbox/src/shared/file-up.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/shared/file-up.ts))

```ts
/*
 * Lucide's file-up icon (ISC licence), in the shape @inkbar/icons uses, so InkIcon and
 * createIcon draw it like the toolbar's own icons.
 */
import type { IconNode } from '@inkbar/icons'

export const FileUp: IconNode = [
  [
    'path',
    {
      d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z',
    },
  ],
  ['path', { d: 'M14 2v5a1 1 0 0 0 1 1h5' }],
  ['path', { d: 'M12 12v6' }],
  ['path', { d: 'm15 15-3-3-3 3' }],
]
```

### src/shared/signatures.ts

Path in the repository: `apps/sandbox/src/shared/signatures.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/shared/signatures.ts))

```ts
import { createLocalStorage } from '@inkbar/core'

/*
 * What the sandbox keeps between visits (signatures, sidebar widths) lives in this browser's
 * localStorage under the `inkbar-sandbox` prefix, shared by every scenario. A host would keep
 * it wherever its users' data lives.
 */
export const storage = createLocalStorage('inkbar-sandbox')

/** The handwriting fonts a typed signature offers, loaded in styles/fonts.css. */
export const signatureFonts = ['Dancing Script']
```

### src/shared/strings/types.ts

Path in the repository: `apps/sandbox/src/shared/strings/types.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/shared/strings/types.ts))

```ts
import type { SuggestionsText } from '../../plugin/suggestions.ts'
import type { ScenarioId } from '../../scenarios/registry.ts'
import type { FrameworkId } from '../../shell/frameworks.ts'
import type { MessageFn } from '@inkbar/core'

/**
 * The words a scenario supplies itself, beside the viewer's own: names for its toolbar groups,
 * its own buttons, sidebar panels and anything else it renders. Each scenario reads them as
 * `labels.<name>`.
 */
export interface ScenarioLabels {
  /** The toolbar group of creation tools. */
  tools: string
  /** The toolbar group of style menus. */
  style: string
  /** The toolbar group of Undo and Redo, or of Back and Forward. */
  history: string
  /** The toolbar group of Open, Download and Print. */
  file: string
  /** The status bar group of page controls. */
  page: string
  /** The status bar group of zoom controls. */
  zoom: string
  /** The status bar's own name. */
  pageAndZoom: string
  /** The Open button's accessible name and tooltip. */
  openPdf: string
  /** The Open button's visible text. */
  open: string
  /** The toolbar group holding the Suggest redactions command. */
  suggest: string
  /** The sidebar layout picker. */
  layout: string
  rail: string
  tabs: string
  stack: string
  /** Sidebar panels. */
  outline: string
  pages: string
  search: string
  about: string
  /** The About panel's two paragraphs. */
  aboutFill: string
  aboutRecords: string
  /** The search scenario's results list. */
  searchResults: string
  /** The redactions scenario's right sidebar. */
  suggestions: string
  accepted: string
  undoAccept: string
  nothingAccepted: string
  /** Where an accepted suggestion is: its text and page. */
  acceptedAt: MessageFn<{ text: string; page: number }>
  /** The text selection scenario's two menu buttons. */
  highlight: string
  redact: string
  /** The words of the Suggest redactions plugin. */
  plugin: SuggestionsText
}

/** A scenario's title and blurb in the scenario list and above the viewer. */
export interface ScenarioText {
  title: string
  blurb: string
  /** A line shown under the blurb for one framework, where it differs from the rest. */
  notes?: Partial<Record<FrameworkId, string>>
}

/** The shell's own words: the header, the scenario list, the tabs and the side panels. */
export interface ShellText {
  /** The page title. */
  pageTitle: MessageFn<{ scenario: string; framework: string }>
  /** Read after the logo, which links to the sandbox's start. */
  home: string
  /** What Inkbar is, in one sentence, under the scenario list. */
  about: string
  breadcrumb: string
  /** The header's links. */
  mainLinks: string
  docs: string
  language: string
  /** The left column. */
  scenarios: string
  framework: string
  /** The framework picker's name, with the current framework. */
  frameworkNamed: MessageFn<{ name: string }>
  frameworks: string
  /** The Preview and Code tabs. */
  view: string
  preview: string
  code: string
  dropHint: string
  /** The right column and its tabs. */
  panels: string
  events: string
  values: string
  clear: string
  eventCount: MessageFn<{ count: number }>
  eventsEmpty: string
  valuesNote: string
  fieldValues: string
  /** The Code tab. */
  files: string
  copy: string
  copied: string
  copyFailed: string
  viewOnGitHub: string
  loadingCode: string
  codeFailed: string
  /** Failures in the preview. */
  languageFailed: string
  scenarioFailed: string
  /** Opening your own PDF. */
  notPdf: MessageFn<{ name: string }>
  unreadable: MessageFn<{ name: string }>
  opened: MessageFn<{ name: string }>
  noViewer: MessageFn<{ name: string }>
}

/** Every word the sandbox shows of its own, in one language. */
export interface SandboxStrings {
  lang: string
  shell: ShellText
  scenarios: Record<ScenarioId, ScenarioText>
  labels: ScenarioLabels
}
```
