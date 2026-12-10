# Press and long press

A plugin hears presses and long presses on the page. On a phone or tablet, pinch to zoom the document.

A scenario in the [Inkbar sandbox](https://sandbox.inkbar.dev/pr-preview/pr-600/index.md).

- Guide: [Writing a plugin](https://inkbar.dev/docs/guides/writing-a-plugin/) ([Markdown](https://inkbar.dev/docs/guides/writing-a-plugin.md))
- Open it in the sandbox: [React](https://sandbox.inkbar.dev/pr-preview/pr-600/#/react/events), [Vue](https://sandbox.inkbar.dev/pr-preview/pr-600/#/vue/events), [Svelte](https://sandbox.inkbar.dev/pr-preview/pr-600/#/svelte/events), [TypeScript](https://sandbox.inkbar.dev/pr-preview/pr-600/#/vanilla/events)
- Sample document: [letter.pdf](https://sandbox.inkbar.dev/pr-preview/pr-600/documents/letter.pdf)

Every scenario imports `virtual:inkbar-assets`, which Inkbar's Vite plugin (`inkbar()` from `@inkbar/core/vite`) provides. It exports `assets`: the URLs of the PDF engine and its worker, the fallback fonts and the files that run a form's scripts. The [Quickstart](https://inkbar.dev/docs/quickstart/) ([Markdown](https://inkbar.dev/docs/quickstart.md)) shows how to add the plugin.

## React

Install: `pnpm add @inkbar/react @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/events/react.tsx

Path in the repository: `apps/sandbox/src/scenarios/events/react.tsx` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/react.tsx))

```tsx
/*
 * A plugin that hears presses and long presses (src/plugin/presses.ts). Register it in
 * `plugins`; it logs each one here and marks where it landed. Presses reach plugins only under
 * the select tools, and only when nothing in the viewer took them. A mouse click is a press; a
 * finger or pen held still for half a second is a long press. On a phone or tablet, two
 * fingers zoom the document rather than the page.
 */
import {
  InkDownloadButton,
  InkIcon,
  InkNextPage,
  InkPageCount,
  InkPageInput,
  InkPrevPage,
  InkPrintButton,
  InkRoot,
  InkToolbar,
  InkToolbarButton,
  InkToolButton,
  InkViewport,
  InkZoomIn,
  InkZoomOut,
  InkZoomSelect,
} from '@inkbar/react'
import '@inkbar/theme/theme.css'
import { useMemo } from 'react'
import { assets } from 'virtual:inkbar-assets'

import { pressesPlugin } from '../../plugin/presses'
import '../../plugin/presses.css'
import { FileUp } from '../../shared/file-up'
import { storage } from '../../shared/signatures'

import type { ScenarioProps } from '../../frameworks/types'
import type { InkDocument } from '@inkbar/core'

export default function PressAndLongPress({
  source,
  messages,
  locale,
  labels,
  log,
  onDocument,
  openFile,
}: ScenarioProps) {
  // The viewer sets plugins up once, so make the list once.
  const plugins = useMemo(() => [pressesPlugin({ log })], [log])

  function onReady(doc: InkDocument) {
    log('onReady', { pages: doc.pages.length })
    onDocument(doc)
  }

  return (
    <InkRoot
      src={source}
      messages={messages}
      locale={locale}
      assets={assets}
      storage={storage}
      plugins={plugins}
      onReady={onReady}
      className="scenario-root"
    >
      <InkToolbar className="scenario-toolbar">
        <div className="scenario-group" role="group" aria-label={labels.tools}>
          <InkToolButton tool="select-text" />
          <InkToolButton tool="select" />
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
      <div className="scenario-body">
        <InkViewport />
      </div>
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
    </InkRoot>
  )
}
```

## Vue

Install: `pnpm add @inkbar/vue @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/events/vue.vue

Path in the repository: `apps/sandbox/src/scenarios/events/vue.vue` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/vue.vue))

```vue
<script setup lang="ts">
/*
 * A plugin that hears presses and long presses (src/plugin/presses.ts). Register it in
 * `plugins`; it logs each one here and marks where it landed. Presses reach plugins only under
 * the select tools, and only when nothing in the viewer took them. A mouse click is a press; a
 * finger or pen held still for half a second is a long press. On a phone or tablet, two
 * fingers zoom the document rather than the page.
 */
import {
  InkDownloadButton,
  InkIcon,
  InkNextPage,
  InkPageCount,
  InkPageInput,
  InkPrevPage,
  InkPrintButton,
  InkRoot,
  InkToolbar,
  InkToolbarButton,
  InkToolButton,
  InkViewport,
  InkZoomIn,
  InkZoomOut,
  InkZoomSelect,
} from '@inkbar/vue'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'

import { pressesPlugin } from '../../plugin/presses'
import '../../plugin/presses.css'
import { FileUp } from '../../shared/file-up'
import { storage } from '../../shared/signatures'

import type { ScenarioProps } from '../../frameworks/types'
import type { InkDocument } from '@inkbar/core'

const { source, messages, locale, labels, log, onDocument, openFile } =
  defineProps<ScenarioProps>()

const plugins = [pressesPlugin({ log })]

function onReady(doc: InkDocument): void {
  log('@ready', { pages: doc.pages.length })
  onDocument(doc)
}
</script>

<template>
  <InkRoot
    :src="source"
    :messages="messages"
    :locale="locale"
    :assets="assets"
    :storage="storage"
    :plugins="plugins"
    class="scenario-root"
    @ready="onReady"
  >
    <InkToolbar class="scenario-toolbar">
      <div class="scenario-group" role="group" :aria-label="labels.tools">
        <InkToolButton tool="select-text" />
        <InkToolButton tool="select" />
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
    <div class="scenario-body">
      <InkViewport />
    </div>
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
  </InkRoot>
</template>
```

## Svelte

Install: `pnpm add @inkbar/svelte @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/events/svelte.svelte

Path in the repository: `apps/sandbox/src/scenarios/events/svelte.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/svelte.svelte))

```svelte
<script lang="ts">
  /*
   * A plugin that hears presses and long presses (src/plugin/presses.ts). Register it in
   * `plugins`; it logs each one here and marks where it landed. Presses reach plugins only
   * under the select tools, and only when nothing in the viewer took them. A mouse click is a
   * press; a finger or pen held still for half a second is a long press. On a phone or tablet,
   * two fingers zoom the document rather than the page.
   */
  import {
    InkDownloadButton,
    InkIcon,
    InkNextPage,
    InkPageCount,
    InkPageInput,
    InkPrevPage,
    InkPrintButton,
    InkRoot,
    InkToolbar,
    InkToolbarButton,
    InkToolButton,
    InkViewport,
    InkZoomIn,
    InkZoomOut,
    InkZoomSelect,
  } from '@inkbar/svelte'
  import '@inkbar/theme/theme.css'
  import { assets } from 'virtual:inkbar-assets'

  import { pressesPlugin } from '../../plugin/presses'
  import '../../plugin/presses.css'
  import { FileUp } from '../../shared/file-up'
  import { storage } from '../../shared/signatures'

  import type { ScenarioProps } from '../../frameworks/types'
  import type { InkDocument } from '@inkbar/core'

  let { source, messages, locale, labels, log, onDocument, openFile }: ScenarioProps =
    $props()

  // A closure, so the plugin always logs through the current `log`.
  const plugins = [pressesPlugin({ log: (name, payload) => log(name, payload) })]

  function onReady(doc: InkDocument): void {
    log('onReady', { pages: doc.pages.length })
    onDocument(doc)
  }
</script>

<InkRoot
  src={source}
  {messages}
  {locale}
  {assets}
  {storage}
  {plugins}
  {onReady}
  class="scenario-root"
>
  <InkToolbar class="scenario-toolbar">
    <div class="scenario-group" role="group" aria-label={labels.tools}>
      <InkToolButton tool="select-text" />
      <InkToolButton tool="select" />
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
  <div class="scenario-body">
    <InkViewport />
  </div>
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
</InkRoot>
```

## TypeScript

Install: `pnpm add @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/events/vanilla.ts

Path in the repository: `apps/sandbox/src/scenarios/events/vanilla.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/vanilla.ts))

```ts
/*
 * A plugin that hears presses and long presses (src/plugin/presses.ts). Register it in
 * `plugins`; it logs each one here and marks where it landed. Presses reach plugins only under
 * the select tools, and only when nothing in the viewer took them. A mouse click is a press; a
 * finger or pen held still for half a second is a long press. On a phone or tablet, two
 * fingers zoom the document rather than the page.
 */
import {
  createDownloadButton,
  createIcon,
  createNextPage,
  createPageCount,
  createPageInput,
  createPrevPage,
  createPrintButton,
  createToolbar,
  createToolButton,
  createViewer,
  createZoomIn,
  createZoomOut,
  createZoomSelect,
} from '@inkbar/core/dom'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'

import { pressesPlugin } from '../../plugin/presses'
import '../../plugin/presses.css'
import { FileUp } from '../../shared/file-up'
import { storage } from '../../shared/signatures'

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

  const viewer = createViewer(el, {
    storage,
    source,
    ...(messages ? { messages } : {}),
    ...(locale ? { locale } : {}),
    assets,
    plugins: [pressesPlugin({ log })],
    onReady: (doc) => {
      log('onReady', { pages: doc.pages.length })
      onDocument(doc)
    },
  })
  viewer.element.classList.add('scenario-root')

  const tools = createToolbar({ messages: viewer.messages })
  tools.classList.add('scenario-toolbar')
  tools.append(
    group(
      (w) => w.tools,
      'scenario-group',
      createToolButton(viewer, 'select-text'),
      createToolButton(viewer, 'select')
    )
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
    destroy: () => viewer.destroy(),
  }
}
```

## Files every framework uses

Each framework's version of this scenario also uses these files.

### src/plugin/presses.ts

Path in the repository: `apps/sandbox/src/plugin/presses.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/plugin/presses.ts))

```ts
/*
 * A plugin that hears presses and long presses on the page, written against Inkbar's public
 * API. Each one is logged with its page, its point in PDF user space and the kind of pointer,
 * and marked on the page for a moment so you can see where it landed.
 *
 * Inkbar reports only the presses it did not act on itself, and only under the select tools:
 * pressing an annotation, a link or a form field reaches the viewer, not this plugin.
 */
import { definePlugin, type PagePress, type PageTransform } from '@inkbar/core/dom'

export interface PressesOptions {
  /** Called once for each press, with `onPress` or `onLongPress` as the name. */
  log(this: void, name: string, payload: unknown): void
}

type Kind = 'press' | 'long-press'

interface Marker {
  kind: Kind
  page: number
  /** User space on `page`. */
  x: number
  y: number
}

/** How long a marker stays on the page, in ms. */
const MARKER_MS = 1500

const round = (n: number) => Math.round(n * 10) / 10

export const pressesPlugin = definePlugin<PressesOptions>(
  'presses',
  (plugin, { log }) => {
    const markers = new Set<Marker>()
    const timers = new Set<ReturnType<typeof setTimeout>>()

    // One marker per press, placed through the page transform, so zoom moves it with the page.
    const layer = plugin.layer({
      render(el: HTMLElement, page: number, transform: PageTransform) {
        const spans = [...markers]
          .filter((m) => m.page === page)
          .map((m) => {
            const { x, y } = transform.toCss({ x: m.x, y: m.y })
            const span = el.ownerDocument.createElement('span')
            span.className = 'presses-marker'
            span.dataset['kind'] = m.kind
            span.style.left = `${x}px`
            span.style.top = `${y}px`
            return span
          })
        el.replaceChildren(...spans)
      },
    })

    const heard =
      (kind: Kind, name: string) =>
      ({ page, point, pointerType }: PagePress) => {
        const x = round(point.x)
        const y = round(point.y)
        log(name, { page, point: { x, y }, pointerType })

        const marker: Marker = { kind, page, x, y }
        markers.add(marker)
        layer.invalidate(page)
        const timer = setTimeout(() => {
          timers.delete(timer)
          markers.delete(marker)
          layer.invalidate(page)
        }, MARKER_MS)
        timers.add(timer)
      }

    plugin.onPress(heard('press', 'onPress'))
    plugin.onLongPress(heard('long-press', 'onLongPress'))

    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }
)
```

### src/plugin/presses.css

Path in the repository: `apps/sandbox/src/plugin/presses.css` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/plugin/presses.css))

```css
/*
 * The presses plugin's markers: a 16 px ring centred on the point. A press is a hollow ring in
 * the accent colour; a long press is a disc filled with the accent colour inside a ring in the
 * text colour, so the two differ by fill as well as colour.
 *
 * Markers only show where a press landed. They let presses through to the page, so pressing
 * the same spot again still reaches the viewer.
 */
.presses-marker {
  position: absolute;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  margin: -8px 0 0 -8px;
  border: 2px solid var(--ink-accent);
  border-radius: 50%;
  background: transparent;
  box-shadow: 0 0 0 1px var(--ink-surface);
  pointer-events: none;
}
.presses-marker[data-kind='long-press'] {
  border-color: var(--ink-fg);
  background: var(--ink-accent);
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
