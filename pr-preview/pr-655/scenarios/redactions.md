# Custom plugins

A plugin adds its own command, records, marks and cards, and runs in every framework. This one suggests redactions.

A scenario in the [Inkbar sandbox](https://sandbox.inkbar.dev/pr-preview/pr-655/index.md).

- Guide: [Writing a plugin](https://inkbar.dev/docs/guides/writing-a-plugin/) ([Markdown](https://inkbar.dev/docs/guides/writing-a-plugin.md))
- Open it in the sandbox: [React](https://sandbox.inkbar.dev/pr-preview/pr-655/#/react/redactions), [Vue](https://sandbox.inkbar.dev/pr-preview/pr-655/#/vue/redactions), [Svelte](https://sandbox.inkbar.dev/pr-preview/pr-655/#/svelte/redactions), [TypeScript](https://sandbox.inkbar.dev/pr-preview/pr-655/#/vanilla/redactions)
- Sample document: [redactions.pdf](https://sandbox.inkbar.dev/pr-preview/pr-655/documents/redactions.pdf)

Every scenario imports `virtual:inkbar-assets`, which Inkbar's Vite plugin (`inkbar()` from `@inkbar/core/vite`) provides. It exports `assets`: the URLs of the PDF engine and its worker, the fallback fonts and the files that run a form's scripts. The [Quickstart](https://inkbar.dev/docs/quickstart/) ([Markdown](https://inkbar.dev/docs/quickstart.md)) shows how to add the plugin.

## React

Install: `pnpm add @inkbar/react @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/redactions/react.tsx

Path in the repository: `apps/sandbox/src/scenarios/redactions/react.tsx` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/react.tsx))

```tsx
/*
 * Suggest redactions is a plugin (src/plugin/suggestions.ts). Register it in `plugins` and place
 * its command where you want with InkCommand. Suggest adds the plugin's own records, draws a mark
 * on each and opens a card when you press one. Accept turns a suggestion into a redaction.
 * Thumbnails of the pages sit in the left sidebar; ReviewSidebar is the right.
 */
import { allTools, type SidebarOpen } from '@inkbar/core/dom'
import { Check, Square, SquareDashed } from '@inkbar/icons'
import {
  InkApplyRedactions,
  InkDownloadButton,
  InkPrintButton,
  InkColorMenu,
  InkCommand,
  InkHighlightMenu,
  InkLineStyleMenu,
  InkNextPage,
  InkPageCount,
  InkPanel,
  InkPageInput,
  InkPrevPage,
  InkRecordList,
  InkRedo,
  InkRoot,
  InkShapeMenu,
  InkSidebar,
  InkSignatureMenu,
  InkTextStyleMenu,
  InkThreadPopover,
  InkThumbnails,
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
  useAnnotations,
  useCommand,
  useRecords,
} from '@inkbar/react'
import '@inkbar/theme/theme.css'
import { useEffect, useRef, useState } from 'react'
import { assets } from 'virtual:inkbar-assets'

import {
  acceptedFrom,
  suggestionsPlugin,
  type Suggestion,
} from '../../plugin/suggestions'
import '../../plugin/suggestions.css'
import { FileUp } from '../../shared/file-up'
import { signatureFonts, storage } from '../../shared/signatures'

import type { Log, ScenarioProps } from '../../frameworks/types'
import type { ScenarioLabels } from '../../shared/strings/types'
import type { InkDocument } from '@inkbar/core'

const tools = allTools()

/** Logs each result of the Suggest command. It sits inside InkRoot to reach the command. */
function CommandLog({ log }: { log: Log }) {
  const { status } = useCommand('sandbox.suggest')
  useEffect(() => {
    if (status) log('command', status)
  }, [status, log])
  return null
}

/**
 * The right sidebar. Suggestions lists the plugin's open suggestions as the cards their marks
 * open. Accepted is your own component on useRecords: Undo accept puts a suggestion back up for
 * review and removes its redaction, in one undo step. The sidebar opens Suggestions when the
 * Suggest command finishes. It sits inside InkRoot to reach the records and the command.
 */
function ReviewSidebar({ labels }: { labels: ScenarioLabels }) {
  const { records, handle } = useRecords<Suggestion>('sandbox.suggestions')
  const { annotations, remove } = useAnnotations()
  const { busy } = useCommand('sandbox.suggest')

  // Closed until Suggest has something to show.
  const [open, setOpen] = useState<SidebarOpen>(null)
  const wasBusy = useRef(busy)
  useEffect(() => {
    if (wasBusy.current && !busy) setOpen('suggestions')
    wasBusy.current = busy
  }, [busy])

  const openCount = records.filter((s) => s.status === 'suggested').length
  const accepted = records.filter((s) => s.status === 'accepted')

  function undoAccept(suggestion: Suggestion) {
    handle?.batch(() => {
      handle.update(suggestion.id, { status: 'suggested' })
      for (const a of annotations) if (acceptedFrom(a) === suggestion.id) remove(a.id)
    })
  }

  return (
    <InkSidebar
      name="redactions-right"
      side="right"
      layout="rail"
      open={open}
      onOpenChange={setOpen}
    >
      <InkPanel
        id="suggestions"
        label={labels.suggestions}
        icon={SquareDashed}
        badge={openCount}
      >
        <InkRecordList records="sandbox.suggestions" />
      </InkPanel>
      <InkPanel id="accepted" label={labels.accepted} icon={Check}>
        <div className="accepted">
          {accepted.length > 0 ? (
            <ul>
              {accepted.map((s) => (
                <li key={s.id}>
                  <span className="accepted-reason">{labels.plugin.reasons[s.kind]}</span>
                  <span className="accepted-meta">
                    {labels.acceptedAt({ text: s.text, page: s.page + 1 })}
                  </span>
                  <button type="button" onClick={() => undoAccept(s)}>
                    {labels.undoAccept}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="accepted-empty">{labels.nothingAccepted}</p>
          )}
        </div>
      </InkPanel>
    </InkSidebar>
  )
}

export default function SuggestRedactions({
  source,
  messages,
  locale,
  labels,
  log,
  onDocument,
  openFile,
}: ScenarioProps) {
  // The plugin reads its words when it shows them, from the latest labels, so they follow
  // the language. The plugin itself is made once. The ref is written during render, not in an
  // effect, because InkRoot applies the new messages in a layout effect that runs before this
  // component's effects, and the plugin reads its words at that moment.
  const text = useRef(labels.plugin)
  text.current = labels.plugin
  const [plugins] = useState(() => [suggestionsPlugin({ text: () => text.current })])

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
      tools={tools}
      plugins={plugins}
      storage={storage}
      signatureFonts={signatureFonts}
      onReady={onReady}
      onActivate={(id) => log('onActivate', id)}
      className="scenario-root"
    >
      <InkToolbar className="scenario-toolbar">
        <div className="scenario-group" role="group" aria-label={labels.tools}>
          <InkHighlightMenu />
          <InkToolButton tool="select-text" />
          <InkToolButton tool="select" />
          <InkToolButton tool="redact-area" />
          <InkApplyRedactions />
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
        <div className="scenario-actions" role="group" aria-label={labels.suggest}>
          <InkCommand id="sandbox.suggest" />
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
        {/* The Pages panel starts closed, leaving the pages the room. */}
        <InkSidebar name="redactions-left" side="left" layout="rail" defaultOpen={null}>
          <InkPanel id="pages" label={labels.pages} icon={Square}>
            <InkThumbnails />
          </InkPanel>
        </InkSidebar>
        <InkViewport />
        <ReviewSidebar labels={labels} />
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
      <InkThreadPopover />
      <CommandLog log={log} />
    </InkRoot>
  )
}
```

## Vue

Install: `pnpm add @inkbar/vue @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/redactions/vue.vue

Path in the repository: `apps/sandbox/src/scenarios/redactions/vue.vue` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/vue.vue))

```vue
<script setup lang="ts">
/*
 * Suggest redactions is a plugin (src/plugin/suggestions.ts). Register it in `plugins` and place
 * its command where you want with InkCommand. Suggest adds the plugin's own records, draws a mark
 * on each and opens a card when you press one. Accept turns a suggestion into a redaction.
 * Thumbnails of the pages sit in the left sidebar; ReviewSidebar, beside this file, is the right.
 */
import { allTools, type SidebarOpen } from '@inkbar/core/dom'
import { Square } from '@inkbar/icons'
import {
  InkApplyRedactions,
  InkDownloadButton,
  InkPrintButton,
  InkColorMenu,
  InkCommand,
  InkHighlightMenu,
  InkLineStyleMenu,
  InkNextPage,
  InkPageCount,
  InkPanel,
  InkPageInput,
  InkPrevPage,
  InkRedo,
  InkRoot,
  InkShapeMenu,
  InkSidebar,
  InkSignatureMenu,
  InkTextStyleMenu,
  InkThreadPopover,
  InkThumbnails,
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
  useCommand,
} from '@inkbar/vue'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'
import { defineComponent, ref, watch } from 'vue'

import { suggestionsPlugin } from '../../plugin/suggestions'
import '../../plugin/suggestions.css'
import { FileUp } from '../../shared/file-up'
import { signatureFonts, storage } from '../../shared/signatures'

import ReviewSidebar from './ReviewSidebar.vue'

import type { ScenarioProps } from '../../frameworks/types'
import type { InkDocument } from '@inkbar/core'

const { source, messages, locale, labels, log, onDocument, openFile } =
  defineProps<ScenarioProps>()

const tools = allTools()
// The plugin reads its words when it shows them, so they follow the language.
const plugins = [suggestionsPlugin({ text: () => labels.plugin })]

/** The Pages panel starts closed, leaving the pages the room. */
const pagesOpen = ref<SidebarOpen | undefined>(null)

/** Logs each result of the Suggest command. It sits inside InkRoot to reach the command. */
const CommandLog = defineComponent(() => {
  const { status } = useCommand('sandbox.suggest')
  watch(status, (text) => {
    if (text) log('command', text)
  })
  return () => null
})

function onReady(doc: InkDocument): void {
  log('@ready', { pages: doc.pages.length })
  onDocument(doc)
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
    :plugins="plugins"
    :storage="storage"
    :signature-fonts="signatureFonts"
    class="scenario-root"
    @ready="onReady"
    @activate="onActivate"
  >
    <InkToolbar class="scenario-toolbar">
      <div class="scenario-group" role="group" :aria-label="labels.tools">
        <InkHighlightMenu />
        <InkToolButton tool="select-text" />
        <InkToolButton tool="select" />
        <InkToolButton tool="redact-area" />
        <InkApplyRedactions />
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
      <div class="scenario-actions" role="group" :aria-label="labels.suggest">
        <InkCommand id="sandbox.suggest" />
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
      <InkSidebar
        v-model:open="pagesOpen"
        name="redactions-left"
        side="left"
        layout="rail"
      >
        <InkPanel id="pages" :label="labels.pages" :icon="Square">
          <InkThumbnails />
        </InkPanel>
      </InkSidebar>
      <InkViewport />
      <ReviewSidebar :labels="labels" />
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
    <InkThreadPopover />
    <CommandLog />
  </InkRoot>
</template>
```

### src/scenarios/redactions/ReviewSidebar.vue

Path in the repository: `apps/sandbox/src/scenarios/redactions/ReviewSidebar.vue` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/ReviewSidebar.vue))

```vue
<script setup lang="ts">
/*
 * The right sidebar. Suggestions lists the plugin's open suggestions as the cards their marks
 * open. Accepted is your own component on useRecords: Undo accept puts a suggestion back up for
 * review and removes its redaction, in one undo step. The sidebar opens Suggestions when the
 * Suggest command finishes. It sits inside InkRoot to reach the records and the command.
 */
import { Check, SquareDashed } from '@inkbar/icons'
import {
  InkPanel,
  InkRecordList,
  InkSidebar,
  useAnnotations,
  useCommand,
  useRecords,
} from '@inkbar/vue'
import { computed, ref, watch } from 'vue'

import { acceptedFrom, type Suggestion } from '../../plugin/suggestions'

import type { ScenarioLabels } from '../../shared/strings/types'
import type { SidebarOpen } from '@inkbar/core/dom'

const { labels } = defineProps<{ labels: ScenarioLabels }>()

const { records, handle } = useRecords<Suggestion>('sandbox.suggestions')
const { annotations, remove } = useAnnotations()
const { busy } = useCommand('sandbox.suggest')

/** Closed until Suggest has something to show. */
const open = ref<SidebarOpen | undefined>(null)
watch(busy, (now, before) => {
  if (before && !now) open.value = 'suggestions'
})

const openCount = computed(
  () => records.value.filter((s) => s.status === 'suggested').length
)
const accepted = computed(() => records.value.filter((s) => s.status === 'accepted'))

function undoAccept(suggestion: Suggestion): void {
  const records = handle.value
  records?.batch(() => {
    records.update(suggestion.id, { status: 'suggested' })
    for (const a of annotations.value) if (acceptedFrom(a) === suggestion.id) remove(a.id)
  })
}
</script>

<template>
  <InkSidebar v-model:open="open" name="redactions-right" side="right" layout="rail">
    <InkPanel
      id="suggestions"
      :label="labels.suggestions"
      :icon="SquareDashed"
      :badge="openCount"
    >
      <InkRecordList records="sandbox.suggestions" />
    </InkPanel>
    <InkPanel id="accepted" :label="labels.accepted" :icon="Check">
      <div class="accepted">
        <ul v-if="accepted.length">
          <li v-for="s in accepted" :key="s.id">
            <span class="accepted-reason">{{ labels.plugin.reasons[s.kind] }}</span>
            <span class="accepted-meta">{{
              labels.acceptedAt({ text: s.text, page: s.page + 1 })
            }}</span>
            <button type="button" @click="undoAccept(s)">{{ labels.undoAccept }}</button>
          </li>
        </ul>
        <p v-else class="accepted-empty">{{ labels.nothingAccepted }}</p>
      </div>
    </InkPanel>
  </InkSidebar>
</template>
```

## Svelte

Install: `pnpm add @inkbar/svelte @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/redactions/svelte.svelte

Path in the repository: `apps/sandbox/src/scenarios/redactions/svelte.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/svelte.svelte))

```svelte
<script lang="ts">
  /*
   * Suggest redactions is a plugin (src/plugin/suggestions.ts). Register it in `plugins` and
   * place its command where you want with InkCommand. Suggest adds the plugin's own records,
   * draws a mark on each and opens a card when you press one. Accept turns a suggestion into a
   * redaction. CommandLog, beside this file, logs each result of the command. Thumbnails of
   * the pages sit in the left sidebar; ReviewSidebar, beside this file, is the right.
   */
  import { allTools, type SidebarOpen } from '@inkbar/core/dom'
  import { Square } from '@inkbar/icons'
  import {
    InkApplyRedactions,
    InkDownloadButton,
    InkPrintButton,
    InkColorMenu,
    InkCommand,
    InkHighlightMenu,
    InkLineStyleMenu,
    InkNextPage,
    InkPageCount,
    InkPanel,
    InkPageInput,
    InkPrevPage,
    InkRedo,
    InkRoot,
    InkShapeMenu,
    InkSidebar,
    InkSignatureMenu,
    InkTextStyleMenu,
    InkThreadPopover,
    InkThumbnails,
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
  import { assets } from 'virtual:inkbar-assets'

  import { suggestionsPlugin } from '../../plugin/suggestions'
  import '../../plugin/suggestions.css'
  import { FileUp } from '../../shared/file-up'
  import { signatureFonts, storage } from '../../shared/signatures'

  import CommandLog from './CommandLog.svelte'
  import ReviewSidebar from './ReviewSidebar.svelte'

  import type { ScenarioProps } from '../../frameworks/types'
  import type { InkDocument } from '@inkbar/core'

  let { source, messages, locale, labels, log, onDocument, openFile }: ScenarioProps =
    $props()

  const tools = allTools()
  // The plugin reads its words when it shows them, so they follow the language.
  const plugins = [suggestionsPlugin({ text: () => labels.plugin })]

  /** The Pages panel starts closed, leaving the pages the room. */
  let pagesOpen = $state<SidebarOpen>(null)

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
  {tools}
  {plugins}
  {storage}
  {signatureFonts}
  {onReady}
  onActivate={(id) => log('onActivate', id)}
  class="scenario-root"
>
  <InkToolbar class="scenario-toolbar">
    <div class="scenario-group" role="group" aria-label={labels.tools}>
      <InkHighlightMenu />
      <InkToolButton tool="select-text" />
      <InkToolButton tool="select" />
      <InkToolButton tool="redact-area" />
      <InkApplyRedactions />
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
    <div class="scenario-actions" role="group" aria-label={labels.suggest}>
      <InkCommand id="sandbox.suggest" />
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
    <InkSidebar name="redactions-left" side="left" layout="rail" bind:open={pagesOpen}>
      <InkPanel id="pages" label={labels.pages} icon={Square}>
        <InkThumbnails />
      </InkPanel>
    </InkSidebar>
    <InkViewport />
    <ReviewSidebar {labels} />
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
  <InkThreadPopover />
  <CommandLog {log} />
</InkRoot>
```

### src/scenarios/redactions/ReviewSidebar.svelte

Path in the repository: `apps/sandbox/src/scenarios/redactions/ReviewSidebar.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/ReviewSidebar.svelte))

```svelte
<script lang="ts">
  /*
   * The right sidebar. Suggestions lists the plugin's open suggestions as the cards their marks
   * open. Accepted is your own component on useRecords: Undo accept puts a suggestion back up
   * for review and removes its redaction, in one undo step. The sidebar opens Suggestions when
   * the Suggest command finishes. It sits inside InkRoot to reach the records and the command.
   */
  import { Check, SquareDashed } from '@inkbar/icons'
  import {
    InkPanel,
    InkRecordList,
    InkSidebar,
    useAnnotations,
    useCommand,
    useRecords,
  } from '@inkbar/svelte'

  import { acceptedFrom, type Suggestion } from '../../plugin/suggestions'

  import type { ScenarioLabels } from '../../shared/strings/types'
  import type { SidebarOpen } from '@inkbar/core/dom'

  let { labels }: { labels: ScenarioLabels } = $props()

  const suggestions = useRecords<Suggestion>('sandbox.suggestions')
  const annotations = useAnnotations()
  const command = useCommand('sandbox.suggest')

  /** Closed until Suggest has something to show. */
  let open = $state<SidebarOpen>(null)
  let wasBusy = false
  $effect(() => {
    const busy = command.busy
    if (wasBusy && !busy) open = 'suggestions'
    wasBusy = busy
  })

  const openCount = $derived(
    suggestions.records.filter((s) => s.status === 'suggested').length
  )
  const accepted = $derived(suggestions.records.filter((s) => s.status === 'accepted'))

  function undoAccept(suggestion: Suggestion): void {
    const records = suggestions.handle
    records?.batch(() => {
      records.update(suggestion.id, { status: 'suggested' })
      for (const a of annotations.annotations)
        if (acceptedFrom(a) === suggestion.id) annotations.remove(a.id)
    })
  }
</script>

<InkSidebar name="redactions-right" side="right" layout="rail" bind:open>
  <InkPanel
    id="suggestions"
    label={labels.suggestions}
    icon={SquareDashed}
    badge={openCount}
  >
    <InkRecordList records="sandbox.suggestions" />
  </InkPanel>
  <InkPanel id="accepted" label={labels.accepted} icon={Check}>
    <div class="accepted">
      {#if accepted.length > 0}
        <ul>
          {#each accepted as s (s.id)}
            <li>
              <span class="accepted-reason">{labels.plugin.reasons[s.kind]}</span>
              <span class="accepted-meta">
                {labels.acceptedAt({ text: s.text, page: s.page + 1 })}
              </span>
              <button type="button" onclick={() => undoAccept(s)}
                >{labels.undoAccept}</button
              >
            </li>
          {/each}
        </ul>
      {:else}
        <p class="accepted-empty">{labels.nothingAccepted}</p>
      {/if}
    </div>
  </InkPanel>
</InkSidebar>
```

### src/scenarios/redactions/CommandLog.svelte

Path in the repository: `apps/sandbox/src/scenarios/redactions/CommandLog.svelte` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/CommandLog.svelte))

```svelte
<script lang="ts">
  /* Logs each result of the Suggest command. It sits inside InkRoot to reach the command. */
  import { useCommand } from '@inkbar/svelte'

  import type { Log } from '../../frameworks/types'

  let { log }: { log: Log } = $props()

  const command = useCommand('sandbox.suggest')
  $effect(() => {
    if (command.status) log('command', command.status)
  })
</script>
```

## TypeScript

Install: `pnpm add @inkbar/core @inkbar/theme @inkbar/icons`

### src/scenarios/redactions/vanilla.ts

Path in the repository: `apps/sandbox/src/scenarios/redactions/vanilla.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/vanilla.ts))

```ts
/*
 * Suggest redactions is a plugin (src/plugin/suggestions.ts). Register it in `plugins` and place
 * its command where you want with createCommandButton. Suggest adds the plugin's own records,
 * draws a mark on each and opens a card when you press one. Accept turns a suggestion into a
 * redaction. Thumbnails of the pages sit in a sidebar on the left. On the right, the plugin's
 * open suggestions as a list, and the ones accepted so far, written here on `viewer.records`.
 */
import {
  allTools,
  createColorMenu,
  createCommandButton,
  createHighlightMenu,
  createApplyRedactionsButton,
  createDownloadButton,
  createIcon,
  createPrintButton,
  createLineStyleMenu,
  createNextPage,
  createPageCount,
  createPageInput,
  createPrevPage,
  createRecordList,
  createRedo,
  createShapeMenu,
  createSidebar,
  createSignatureMenu,
  createTextStyleMenu,
  createThumbnails,
  createToolbar,
  createToolbarSeparator,
  createToolButton,
  createUndo,
  createViewer,
  createZoomIn,
  createZoomOut,
  createZoomSelect,
  type SidebarPanelInfo,
} from '@inkbar/core/dom'
import { Check, Square, SquareDashed } from '@inkbar/icons'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'

import {
  acceptedFrom,
  suggestionsPlugin,
  type Suggestion,
} from '../../plugin/suggestions'
import '../../plugin/suggestions.css'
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

  /** The words this file supplies itself, and the plugin's; a change of language replaces them. */
  let current = labels
  const viewer = createViewer(el, {
    source,
    ...(messages ? { messages } : {}),
    ...(locale ? { locale } : {}),
    assets,
    tools: allTools(),
    // The plugin reads its words when it shows them, so they follow the language.
    plugins: [suggestionsPlugin({ text: () => current.plugin })],
    storage,
    signatureFonts,
    onReady: (doc) => {
      log('onReady', { pages: doc.pages.length })
      onDocument(doc)
    },
    onActivate: (id) => log('onActivate', id),
  })
  viewer.element.classList.add('scenario-root')

  // Each result of the Suggest command arrives as its status.
  const suggest = viewer.commands.get('sandbox.suggest')
  const unfollowCommand =
    suggest?.status?.subscribe((status) => {
      if (status) log('command', status)
    }) ?? (() => undefined)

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
      createApplyRedactionsButton(viewer),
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
    group((w) => w.history, 'scenario-group', createUndo(viewer), createRedo(viewer)),
    group(
      (w) => w.suggest,
      'scenario-actions',
      createCommandButton(viewer, 'sandbox.suggest')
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

  const leftPanels = (words: ScenarioLabels): SidebarPanelInfo[] => [
    { id: 'pages', label: words.pages, icon: Square },
  ]
  // Thumbnails of the pages, in a sidebar on the left. It starts closed, leaving the pages the
  // room.
  const left = createSidebar({
    storage,
    name: 'redactions-left',
    side: 'left',
    layout: 'rail',
    panels: leftPanels(labels),
    open: null,
    content: { pages: createThumbnails(viewer) },
    onOpenChange: (open) => left.controller.update({ open }),
  })

  // On the right, the plugin's open suggestions as the cards their marks open, and the ones
  // accepted so far. Closed until Suggest has something to show.
  const suggestions = viewer.records<Suggestion>('sandbox.suggestions')
  const panels = (open: number): SidebarPanelInfo[] => [
    { id: 'suggestions', label: current.suggestions, icon: SquareDashed, badge: open },
    { id: 'accepted', label: current.accepted, icon: Check },
  ]
  const accepted = document.createElement('div')
  accepted.className = 'accepted'
  const right = createSidebar({
    storage,
    name: 'redactions-right',
    side: 'right',
    layout: 'rail',
    panels: panels(0),
    open: null,
    content: {
      suggestions: createRecordList(viewer, { records: 'sandbox.suggestions' }),
      accepted,
    },
    onOpenChange: (open) => right.controller.update({ open }),
  })

  /** Puts a suggestion back up for review and removes its redaction, in one undo step. */
  function undoAccept(suggestion: Suggestion): void {
    suggestions.batch(() => {
      suggestions.update(suggestion.id, { status: 'suggested' })
      const annotations = viewer.document.get()?.annotations
      for (const a of annotations?.list.get() ?? [])
        if (acceptedFrom(a) === suggestion.id) annotations?.remove(a.id)
    })
  }

  function showAccepted(list: readonly Suggestion[]): void {
    const items = list
      .filter((s) => s.status === 'accepted')
      .map((s) => {
        const li = document.createElement('li')
        const reason = document.createElement('span')
        reason.className = 'accepted-reason'
        reason.textContent = current.plugin.reasons[s.kind]
        const meta = document.createElement('span')
        meta.className = 'accepted-meta'
        meta.textContent = current.acceptedAt({ text: s.text, page: s.page + 1 })
        const undo = document.createElement('button')
        undo.type = 'button'
        undo.textContent = current.undoAccept
        undo.addEventListener('click', () => undoAccept(s))
        li.append(reason, meta, undo)
        return li
      })
    if (items.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'accepted-empty'
      empty.textContent = current.nothingAccepted
      accepted.replaceChildren(empty)
    } else {
      const ul = document.createElement('ul')
      ul.append(...items)
      accepted.replaceChildren(ul)
    }
  }

  const showSuggestions = (list: readonly Suggestion[]): void => {
    right.controller.update({
      panels: panels(list.filter((s) => s.status === 'suggested').length),
    })
    showAccepted(list)
  }
  const unfollowRecords = suggestions.list.subscribe(showSuggestions)

  // Suggest opens the Suggestions panel when it finishes.
  let wasBusy = false
  const unfollowBusy =
    suggest?.busy.subscribe((busy) => {
      if (wasBusy && !busy) right.controller.update({ open: 'suggestions' })
      wasBusy = busy
    }) ?? (() => undefined)

  // The sidebars go either side of the pages.
  const body = document.createElement('div')
  body.className = 'scenario-body'
  const viewport = viewer.element.querySelector('[data-ink-viewport-root]')
  viewport?.replaceWith(body)
  body.append(left.element, ...(viewport ? [viewport] : []), right.element)

  viewer.element.prepend(tools)
  viewer.element.append(status)

  /** Writes the words this file supplies itself; a change of language writes them again. */
  function showLabels(words: ScenarioLabels): void {
    current = words
    for (const [g, label] of groups) g.setAttribute('aria-label', label(words))
    status.setAttribute('aria-label', words.pageAndZoom)
    openButton.setAttribute('aria-label', words.openPdf)
    openButton.title = words.openPdf
    openText.data = words.open
    left.controller.update({ panels: leftPanels(words) })
    showSuggestions(suggestions.list.get())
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
      unfollowCommand()
      unfollowRecords()
      unfollowBusy()
      left.controller.destroy()
      right.controller.destroy()
      viewer.destroy()
    },
  }
}
```

## Files every framework uses

Each framework's version of this scenario also uses these files.

### src/plugin/suggestions.ts

Path in the repository: `apps/sandbox/src/plugin/suggestions.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/plugin/suggestions.ts))

```ts
/*
 * Suggest redactions, written as an Inkbar plugin. It uses only Inkbar's public API, and the
 * same plugin runs on every framework: each registers it in `plugins` and places its
 * Suggest button where it wants.
 *
 * A suggestion is the plugin's own record, not an annotation. Suggest adds them; each open one
 * is drawn as a dashed mark that opens a review card. Accept turns the suggestion into a real
 * redaction, Dismiss sets it aside, and deleting that redaction puts the suggestion back. Every
 * one of those is one undo step.
 *
 * Suggest searches the open document for a fixed list of made-up values: the customer records
 * in the sandbox's documents. A real plugin would ask its own service, or receive them from the
 * host through `initial`.
 *
 * Every word the plugin shows comes from `text`, English unless the host passes its own. The
 * host passes a function, and Inkbar calls the labels that read it again whenever the viewer's
 * language changes, so the button, the marks and an open card follow the host's language.
 */
import { rectFromQuads } from '@inkbar/core'
import { definePlugin, type PluginStoreOptions } from '@inkbar/core/dom'

import { englishText, type KindId, type SuggestionsText } from './suggestions-text.ts'

import type {
  Annotation,
  InkDocument,
  Quad,
  Rect,
  RecordBase,
  SearchHit,
} from '@inkbar/core'

export { englishText, type KindId, type SuggestionsText }

export interface Suggestion extends RecordBase {
  /** Page index, from 0. */
  page: number
  /** Where the text is, in PDF user space. */
  quads: Quad[]
  /** The box around `quads`, where the mark goes. */
  rect: Rect
  /** From 0 to 1. */
  confidence: number
  /** What the text is. The card names it in the reader's language, from `text`. */
  kind: KindId
  /** `kind` in English, kept with the record as data. */
  reason: string
  explanation?: string
  /** The text the quads cover. */
  text: string
  status: 'suggested' | 'accepted' | 'dismissed'
}

/** A kind of personal data, and the values of it that Suggest looks for. */
interface Kind {
  /** The first suggestion of this kind takes it as its id, the next `<id>-2`, and so on. */
  id: KindId
  confidence: number
  values: readonly string[]
}

// Names and addresses are left out on purpose: the reader redacts those by hand.
/** Every value is made up, like the documents that hold them. */
const KINDS: readonly Kind[] = [
  {
    id: 'ni-number',
    confidence: 0.95,
    values: ['QQ123456C', 'QQ654321A'],
  },
  {
    id: 'email',
    confidence: 0.85,
    values: ['m.okafor@example.com', 'dan.price@example.com', 'aisha.rahman@example.com'],
  },
  {
    id: 'phone',
    confidence: 0.6,
    values: ['07700 900123', '07700 900456', '07700 900789'],
  },
]

export function confidenceLevel(confidence: number): 'Low' | 'Medium' | 'High' {
  return confidence < 0.5 ? 'Low' : confidence < 0.8 ? 'Medium' : 'High'
}

const COLORS = { Low: '#D4A017', Medium: '#E67E22', High: '#C0392B' }

/** The colour a suggestion is drawn in. */
export function confidenceColor(confidence: number): string {
  return COLORS[confidenceLevel(confidence)]
}

/**
 * The id of the suggestion a redaction was accepted from, if it was. Accept stores the link on
 * the redaction, at `custom.sandbox.suggestions`, so a host can find it.
 */
export function acceptedFrom(annotation: Annotation): string | undefined {
  const own = annotation.custom?.['sandbox']
  const id =
    own && typeof own === 'object'
      ? (own as Record<string, unknown>)['suggestions']
      : undefined
  return typeof id === 'string' ? id : undefined
}

/** The card's meta line: how sure the suggestion is. */
function confidenceText(text: SuggestionsText, confidence: number): string {
  const level = confidenceLevel(confidence)
  return level === 'Low'
    ? text.lowConfidence
    : level === 'Medium'
      ? text.mediumConfidence
      : text.highConfidence
}

/**
 * Every place the document holds one of the values in `KINDS`, in reading order. Waits 400 ms
 * first, like a network round trip, and stops if `signal` aborts. A PDF without those values
 * gets none.
 */
export async function findSuggestions(
  doc: InkDocument,
  { signal }: { signal?: AbortSignal } = {}
): Promise<Suggestion[]> {
  await new Promise((resolve) => setTimeout(resolve, 400))
  signal?.throwIfAborted()
  // `doc.search` is the find bar's search: each hit has its page, text offsets and quads.
  const options = { matchCase: true, ...(signal && { signal }) }
  const found: { kind: Kind; hit: SearchHit }[] = []
  for (const kind of KINDS)
    for (const value of kind.values)
      for (const hit of await doc.search(value, options).all()) found.push({ kind, hit })
  // Reading order: page by page, then where each hit starts in its page's text.
  found.sort((a, b) => a.hit.page - b.hit.page || a.hit.start - b.hit.start)

  const seen = new Map<string, number>()
  return found.map(({ kind, hit }) => {
    const n = (seen.get(kind.id) ?? 0) + 1
    seen.set(kind.id, n)
    return {
      id: n === 1 ? kind.id : `${kind.id}-${n}`,
      page: hit.page,
      quads: hit.quads,
      rect: hit.rect,
      confidence: kind.confidence,
      kind: kind.id,
      reason: englishText.reasons[kind.id],
      explanation: englishText.explanations[kind.id],
      text: hit.text,
      status: 'suggested',
    }
  })
}

export interface SuggestionsOptions {
  /**
   * `suggestions.initial`: the suggestions a document opens with, the host's saved ones say.
   * `suggestions.onChange`: called after every change, to save them. Inkbar keeps no plugin data.
   */
  records?: { suggestions?: PluginStoreOptions<Suggestion> }
  /**
   * The plugin's words. It calls this each time it shows them, so a host that changes language
   * returns the new words from here. Default: English.
   */
  text?: () => SuggestionsText
}

export const suggestionsPlugin = definePlugin<SuggestionsOptions>(
  'sandbox',
  (plugin, options) => {
    const text = options?.text ?? (() => englishText)
    const suggestions = plugin.records<Suggestion>('suggestions')

    // Accept adds a redaction linked to its suggestion. Deleting that redaction puts the
    // suggestion back up for review, inside the delete's undo step.
    const redaction = suggestions.annotates('redact', {
      from: (s) => ({ page: s.page, quads: s.quads }),
      onRemoved: (s) => suggestions.update(s.id, { status: 'suggested' }),
    })

    plugin.command(
      'suggest',
      () => text().command,
      async ({ doc, signal }) => {
        const found = await findSuggestions(doc, { signal })
        // Bound to this run's document: if another file opened meanwhile, this adds nothing.
        const count = suggestions.in(doc).addMissing(found).length
        return text().found({ count })
      },
      { errorStatus: () => text().failed }
    )

    // Marks and an open card are drawn again when the viewer's language changes, so each reads
    // `text()` as it draws.
    plugin
      .marks(suggestions, {
        where: (s) => s.status === 'suggested',
        rect: (s) => s.rect,
        // One box per line of text, for hosts that draw the mark themselves.
        rects: (s) => s.quads.map((q) => rectFromQuads([q])),
        label: (s) => text().mark({ reason: text().reasons[s.kind] }),
        style: (s) => ({ borderColor: confidenceColor(s.confidence) }),
        className: 'sandbox-suggestion',
        card: (s) => ({
          title: () => text().reasons[s.kind],
          label: () => text().card,
          meta: confidenceText(text(), s.confidence),
          swatch: confidenceColor(s.confidence),
          body: text().explanations[s.kind],
          actions: [
            {
              label: () => text().accept,
              run: () => {
                suggestions.update(s.id, { status: 'accepted' })
                redaction.add(s)
              },
            },
            {
              label: () => text().dismiss,
              run: () => suggestions.update(s.id, { status: 'dismissed' }),
            },
          ],
        }),
      })
      .scrollToFirst()
  }
)
```

### src/plugin/suggestions-text.ts

Path in the repository: `apps/sandbox/src/plugin/suggestions-text.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/plugin/suggestions-text.ts))

```ts
/*
 * The words of the Suggest redactions plugin, English by default. A host in another language
 * passes its own through the plugin's `text` option. They sit in a file of their own so a host
 * can import them without the plugin.
 */
import { plural, template, type MessageFn } from '@inkbar/core'

/** The kinds of personal data Suggest looks for. */
export type KindId = 'ni-number' | 'email' | 'phone'

/** Every word the plugin shows. */
export interface SuggestionsText {
  /** The command's button. */
  command: string
  /** The command's status after a run. */
  found: MessageFn<{ count: number }>
  /** The command's status when a run fails. */
  failed: string
  /** A mark's accessible name. */
  mark: MessageFn<{ reason: string }>
  /** The card's accessible name. */
  card: string
  lowConfidence: string
  mediumConfidence: string
  highConfidence: string
  accept: string
  dismiss: string
  /** Each kind's name, the card's title. */
  reasons: Record<KindId, string>
  /** Each kind's explanation, the card's body. */
  explanations: Record<KindId, string>
}

export const englishText: SuggestionsText = {
  command: 'Suggest redactions',
  found: plural('en', 'count', {
    one: '{count} suggestion',
    other: '{count} suggestions',
  }),
  failed: 'Could not check this document.',
  mark: template('en', 'Suggested redaction: {reason}'),
  card: 'Suggested redaction',
  lowConfidence: 'Low confidence',
  mediumConfidence: 'Medium confidence',
  highConfidence: 'High confidence',
  accept: 'Accept',
  dismiss: 'Dismiss',
  reasons: {
    'ni-number': 'National Insurance number',
    email: 'Email address',
    phone: 'Phone number',
  },
  explanations: {
    'ni-number': 'Two letters, six digits and a final letter.',
    email: 'A customer’s email address.',
    phone: 'Eleven digits starting 07, like a UK mobile number.',
  },
}
```

### src/plugin/suggestions.css

Path in the repository: `apps/sandbox/src/plugin/suggestions.css` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/plugin/suggestions.css))

```css
/*
 * The suggestions plugin's marks: a dashed border in the suggestion's confidence colour, which
 * the plugin sets inline. The review card is core's, styled by the theme.
 */

/*
 * A mark sits just outside its text. The layer itself lets presses through to the page; the
 * mark takes them back, whatever the theme does.
 */
.sandbox-suggestion {
  box-sizing: content-box;
  margin: -3px;
  padding: 1px;
  border: 2px dashed;
  border-radius: 3px;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
}
.sandbox-suggestion:hover {
  background: rgb(0 0 0 / 0.06);
}
/* A ring of its own: the theme outlines the mark of the record selected in a list. */
.sandbox-suggestion:focus-visible {
  box-shadow:
    0 0 0 2px var(--ink-surface),
    0 0 0 4px var(--ink-ring);
}
```

## Files the scenario imports from the sandbox

The files above import these from the sandbox's `src/`.

- `src/frameworks/types.ts` imports only types from `src/scenarios/registry.ts` ([on GitHub](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/registry.ts)), which is not included here.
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
