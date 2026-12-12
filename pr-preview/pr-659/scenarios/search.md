# Search a long document

Two hundred pages. Only the pages near the viewport render, and search runs across all of them.

A scenario in the [Inkbar sandbox](https://sandbox.inkbar.dev/pr-preview/pr-659/index.md).

- Guide: [Search](https://inkbar.dev/docs/guides/search/) ([Markdown](https://inkbar.dev/docs/guides/search.md))
- Open it in the sandbox: [React](https://sandbox.inkbar.dev/pr-preview/pr-659/#/react/search), [Vue](https://sandbox.inkbar.dev/pr-preview/pr-659/#/vue/search), [Svelte](https://sandbox.inkbar.dev/pr-preview/pr-659/#/svelte/search), [TypeScript](https://sandbox.inkbar.dev/pr-preview/pr-659/#/vanilla/search)
- Sample document: [long.pdf](https://sandbox.inkbar.dev/pr-preview/pr-659/documents/long.pdf)

Every scenario imports `virtual:inkbar-assets`, which Inkbar's Vite plugin (`inkbar()` from `@inkbar/core/vite`) provides. It exports `assets`: the URLs of the PDF engine and its worker, the fallback fonts and the files that run a form's scripts. The [Quickstart](https://inkbar.dev/docs/quickstart/) ([Markdown](https://inkbar.dev/docs/quickstart.md)) shows how to add the plugin.

## React

Install: `pnpm add @inkbar/react @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/search/react.tsx

Path in the repository: `apps/sandbox/src/scenarios/search/react.tsx` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/react.tsx))

```tsx
/*
 * Two hundred pages, and no creation tools. The viewer renders only the pages near the
 * viewport, but search reads every page's text, so the find bar counts every hit and steps to
 * any of them. Find opens the bar, as does Ctrl+F or Cmd+F. The results sidebar lists every
 * hit and shows only while there are hits. useSearch gives the same state the bar shows, for a
 * control of your own.
 */
import {
  InkDownloadButton,
  InkPrintButton,
  InkFindBar,
  InkNextPage,
  InkPageCount,
  InkPageInput,
  InkPrevPage,
  InkRoot,
  InkSearchButton,
  InkSearchResults,
  InkIcon,
  InkToolbar,
  InkToolbarButton,
  InkToolButton,
  InkViewport,
  InkZoomIn,
  InkZoomOut,
  InkZoomSelect,
  useSearch,
} from '@inkbar/react'
import '@inkbar/theme/theme.css'
import { useEffect } from 'react'
import { assets } from 'virtual:inkbar-assets'

import { FileUp } from '../../shared/file-up'
import { storage } from '../../shared/signatures'

import type { Log, ScenarioProps } from '../../frameworks/types'
import type { ScenarioLabels } from '../../shared/strings/types'
import type { InkDocument } from '@inkbar/core'

/**
 * Every hit, in a panel right of the pages; the find bar is the query field. Your code decides
 * when it shows: here, while the search has hits. It sits inside InkRoot to reach search.
 */
function ResultsSidebar({ labels }: { labels: ScenarioLabels }) {
  const hasResults = useSearch().state.hits.length > 0
  // Hidden rather than removed, so the list keeps its scroll between searches.
  return (
    <aside className="results-aside" aria-labelledby="results-title" hidden={!hasResults}>
      <h2 id="results-title" className="results-aside-title">
        {labels.searchResults}
      </h2>
      <InkSearchResults field={false} />
    </aside>
  )
}

/**
 * Logs each finished search and each step to a hit, while the find bar is open. It sits inside
 * InkRoot to reach search.
 */
function SearchLog({ log }: { log: Log }) {
  const { open, query, hits, current, scanning } = useSearch().state
  const count = hits.length
  useEffect(() => {
    if (open && query && !scanning) log('search', { query, hits: count, current })
  }, [open, query, count, current, scanning, log])
  return null
}

export default function SearchLongDocument({
  source,
  messages,
  locale,
  labels,
  log,
  onDocument,
  openFile,
}: ScenarioProps) {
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
      onReady={onReady}
      className="scenario-root"
    >
      <InkToolbar className="scenario-toolbar">
        <div className="scenario-group" role="group" aria-label={labels.tools}>
          <InkToolButton tool="select-text" />
          <InkToolButton tool="select" />
        </div>
        <InkSearchButton />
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
        <ResultsSidebar labels={labels} />
      </div>
      <InkFindBar />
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
      <SearchLog log={log} />
    </InkRoot>
  )
}
```

## Vue

Install: `pnpm add @inkbar/vue @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/search/vue.vue

Path in the repository: `apps/sandbox/src/scenarios/search/vue.vue` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/vue.vue))

```vue
<script setup lang="ts">
/*
 * Two hundred pages, and no creation tools. The viewer renders only the pages near the
 * viewport, but search reads every page's text, so the find bar counts every hit and steps to
 * any of them. Find opens the bar, as does Ctrl+F or Cmd+F. ResultsSidebar, beside this file,
 * lists every hit and shows only while there are hits. useSearch gives the same state the bar
 * shows, for a control of your own.
 */
import {
  InkDownloadButton,
  InkPrintButton,
  InkFindBar,
  InkNextPage,
  InkPageCount,
  InkPageInput,
  InkPrevPage,
  InkRoot,
  InkSearchButton,
  InkIcon,
  InkToolbar,
  InkToolbarButton,
  InkToolButton,
  InkViewport,
  InkZoomIn,
  InkZoomOut,
  InkZoomSelect,
  useSearch,
} from '@inkbar/vue'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'
import { defineComponent, watch } from 'vue'

import { FileUp } from '../../shared/file-up'
import { storage } from '../../shared/signatures'

import ResultsSidebar from './ResultsSidebar.vue'

import type { ScenarioProps } from '../../frameworks/types'
import type { InkDocument } from '@inkbar/core'

const { source, messages, locale, labels, log, onDocument, openFile } =
  defineProps<ScenarioProps>()

/**
 * Logs each finished search and each step to a hit, while the find bar is open. It sits inside
 * InkRoot to reach search.
 */
const SearchLog = defineComponent(() => {
  const { state } = useSearch()
  watch(
    [
      () => state.value.open,
      () => state.value.query,
      () => state.value.hits.length,
      () => state.value.current,
      () => state.value.scanning,
    ],
    ([open, query, hits, current, scanning]) => {
      if (open && query && !scanning) log('search', { query, hits, current })
    }
  )
  return () => null
})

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
    class="scenario-root"
    @ready="onReady"
  >
    <InkToolbar class="scenario-toolbar">
      <div class="scenario-group" role="group" :aria-label="labels.tools">
        <InkToolButton tool="select-text" />
        <InkToolButton tool="select" />
      </div>
      <InkSearchButton />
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
      <ResultsSidebar :labels="labels" />
    </div>
    <InkFindBar />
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
    <SearchLog />
  </InkRoot>
</template>
```

### src/scenarios/search/ResultsSidebar.vue

Path in the repository: `apps/sandbox/src/scenarios/search/ResultsSidebar.vue` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/ResultsSidebar.vue))

```vue
<script setup lang="ts">
/*
 * Every hit, in a panel right of the pages; the find bar is the query field. Your code decides
 * when it shows: here, while the search has hits. It sits inside InkRoot to reach search.
 */
import { InkSearchResults, useSearch } from '@inkbar/vue'
import { computed } from 'vue'

import type { ScenarioLabels } from '../../shared/strings/types'

const { labels } = defineProps<{ labels: ScenarioLabels }>()

const { state } = useSearch()
const hasResults = computed(() => state.value.hits.length > 0)
</script>

<template>
  <!-- Hidden rather than removed, so the list keeps its scroll between searches. -->
  <aside class="results-aside" aria-labelledby="results-title" :hidden="!hasResults">
    <h2 id="results-title" class="results-aside-title">{{ labels.searchResults }}</h2>
    <InkSearchResults :field="false" />
  </aside>
</template>
```

## Svelte

Install: `pnpm add @inkbar/svelte @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/search/svelte.svelte

Path in the repository: `apps/sandbox/src/scenarios/search/svelte.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/svelte.svelte))

```svelte
<script lang="ts">
  /*
   * Two hundred pages, and no creation tools. The viewer renders only the pages near the
   * viewport, but search reads every page's text, so the find bar counts every hit and steps
   * to any of them. Find opens the bar, as does Ctrl+F or Cmd+F. ResultsSidebar, beside this
   * file, lists every hit and shows only while there are hits. useSearch gives the same state
   * the bar shows, for a control of your own: SearchLog, beside this file, logs it.
   */
  import {
    InkDownloadButton,
    InkPrintButton,
    InkFindBar,
    InkNextPage,
    InkPageCount,
    InkPageInput,
    InkPrevPage,
    InkRoot,
    InkSearchButton,
    InkIcon,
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

  import { FileUp } from '../../shared/file-up'
  import { storage } from '../../shared/signatures'

  import ResultsSidebar from './ResultsSidebar.svelte'
  import SearchLog from './SearchLog.svelte'

  import type { ScenarioProps } from '../../frameworks/types'
  import type { InkDocument } from '@inkbar/core'

  let { source, messages, locale, labels, log, onDocument, openFile }: ScenarioProps =
    $props()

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
  {onReady}
  class="scenario-root"
>
  <InkToolbar class="scenario-toolbar">
    <div class="scenario-group" role="group" aria-label={labels.tools}>
      <InkToolButton tool="select-text" />
      <InkToolButton tool="select" />
    </div>
    <InkSearchButton />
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
    <ResultsSidebar {labels} />
  </div>
  <InkFindBar />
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
  <SearchLog {log} />
</InkRoot>
```

### src/scenarios/search/ResultsSidebar.svelte

Path in the repository: `apps/sandbox/src/scenarios/search/ResultsSidebar.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/ResultsSidebar.svelte))

```svelte
<script lang="ts">
  /*
   * Every hit, in a panel right of the pages; the find bar is the query field. Your code
   * decides when it shows: here, while the search has hits. It sits inside InkRoot to reach
   * search.
   */
  import { InkSearchResults, useSearch } from '@inkbar/svelte'

  import type { ScenarioLabels } from '../../shared/strings/types'

  let { labels }: { labels: ScenarioLabels } = $props()

  const search = useSearch()
  const hasResults = $derived(search.state.hits.length > 0)
</script>

<!-- Hidden rather than removed, so the list keeps its scroll between searches. -->
<aside class="results-aside" aria-labelledby="results-title" hidden={!hasResults}>
  <h2 id="results-title" class="results-aside-title">{labels.searchResults}</h2>
  <InkSearchResults field={false} />
</aside>
```

### src/scenarios/search/SearchLog.svelte

Path in the repository: `apps/sandbox/src/scenarios/search/SearchLog.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/SearchLog.svelte))

```svelte
<script lang="ts">
  /*
   * Logs each finished search and each step to a hit, while the find bar is open. It sits
   * inside InkRoot to reach search.
   */
  import { useSearch } from '@inkbar/svelte'

  import type { Log } from '../../frameworks/types'

  let { log }: { log: Log } = $props()

  const search = useSearch()
  const open = $derived(search.state.open)
  const query = $derived(search.state.query)
  const hits = $derived(search.state.hits.length)
  const current = $derived(search.state.current)
  const scanning = $derived(search.state.scanning)
  $effect(() => {
    if (open && query && !scanning) log('search', { query, hits, current })
  })
</script>
```

## TypeScript

Install: `pnpm add @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/search/vanilla.ts

Path in the repository: `apps/sandbox/src/scenarios/search/vanilla.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/vanilla.ts))

```ts
/*
 * Two hundred pages, and no creation tools. The viewer renders only the pages near the
 * viewport, but search reads every page's text, so the find bar counts every hit and steps to
 * any of them. Find opens the bar, as does Ctrl+F or Cmd+F. The results sidebar lists every
 * hit and shows only while there are hits. `viewer.search` holds the same state the bar shows,
 * for a control of your own.
 */
import {
  createFindBar,
  createDownloadButton,
  createIcon,
  createPrintButton,
  createNextPage,
  createPageCount,
  createPageInput,
  createPrevPage,
  createSearchButton,
  createSearchResults,
  createToolbar,
  createToolButton,
  createViewer,
  createZoomIn,
  createZoomOut,
  createZoomSelect,
} from '@inkbar/core/dom'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'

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
    onReady: (doc) => {
      log('onReady', { pages: doc.pages.length })
      onDocument(doc)
    },
  })
  viewer.element.classList.add('scenario-root')

  // Log each finished search and each step to a hit, while the find bar is open.
  let last = viewer.search.state.get()
  const unfollowSearch = viewer.search.state.subscribe((s) => {
    const finished = last.scanning && !s.scanning
    const stepped = !s.scanning && s.current >= 0 && s.current !== last.current
    last = s
    if (s.open && s.query && (finished || stepped))
      log('search', { query: s.query, hits: s.hits.length, current: s.current })
  })

  const tools = createToolbar({ messages: viewer.messages })
  tools.classList.add('scenario-toolbar')
  tools.append(
    group(
      (w) => w.tools,
      'scenario-group',
      createToolButton(viewer, 'select-text'),
      createToolButton(viewer, 'select')
    ),
    createSearchButton(viewer)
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

  // Every hit, in a panel right of the pages; the find bar is the query field. Your code
  // decides when it shows: here, while the search has hits. Hidden rather than removed, so
  // the list keeps its scroll between searches.
  const results = document.createElement('aside')
  results.className = 'results-aside'
  results.setAttribute('aria-labelledby', 'results-title')
  const title = document.createElement('h2')
  title.id = 'results-title'
  title.className = 'results-aside-title'
  results.append(title, createSearchResults(viewer, { field: false }))
  const showResults = () => {
    results.hidden = viewer.search.state.get().hits.length === 0
  }
  showResults()
  const unfollowResults = viewer.search.state.subscribe(showResults)
  const body = document.createElement('div')
  body.className = 'scenario-body'
  const viewport = viewer.element.querySelector('[data-ink-viewport-root]')
  viewport?.replaceWith(body)
  body.append(...(viewport ? [viewport] : []), results)

  viewer.element.prepend(tools)
  viewer.element.append(status)
  // The find bar floats over the pages, so it goes in the viewport.
  viewport?.append(createFindBar(viewer))

  /** Writes the words this file supplies itself; a change of language writes them again. */
  function showLabels(words: ScenarioLabels): void {
    for (const [g, label] of groups) g.setAttribute('aria-label', label(words))
    status.setAttribute('aria-label', words.pageAndZoom)
    openButton.setAttribute('aria-label', words.openPdf)
    openButton.title = words.openPdf
    openText.data = words.open
    title.textContent = words.searchResults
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
      unfollowSearch()
      unfollowResults()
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
