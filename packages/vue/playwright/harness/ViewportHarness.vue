<script setup lang="ts">
import { allTools } from '@inkbar/core/dom'
import { computed, ref } from 'vue'

import InkRoot from '../../src/components/InkRoot.vue'
import InkViewport from '../../src/components/InkViewport.vue'

import type { Annotation, DocumentSource, InkDocument, PdfAssets } from '@inkbar/core'
import type { FitPadding, FormsMode, ToolId, ZoomValue } from '@inkbar/core/dom'

const props = withDefaults(
  defineProps<{
    src: DocumentSource | null
    assets: PdfAssets
    zoom?: ZoomValue | undefined
    page?: number | undefined
    buffer?: number | undefined
    gap?: number | undefined
    fitPadding?: FitPadding | undefined
    links?: boolean | undefined
    forms?: FormsMode | undefined
    pinchZoom?: boolean | undefined
    customAnnotations?: boolean | undefined
    /** Renders the draft slot as `.my-draft`, with the tool and the box's width on it. */
    customDraft?: boolean | undefined
    /** Registers every core tool, so `tool` can name a drawing tool. */
    drawingTools?: boolean | undefined
    customLoading?: boolean | undefined
    tool?: ToolId | undefined
    /** Marks text annotations with `data-test-mark`; a function cannot cross the mount boundary. */
    decorateMark?: string | undefined
    /** Zero-based page whose page lookups reject until the Heal button is pressed. */
    failPage?: number | undefined
    /** Zero-based page whose text content fails to load (its canvas still renders). */
    failText?: number | undefined
    passwordPrompt?: boolean | undefined
  }>(),
  // An absent boolean prop is false in Vue. Undefined instead, so it can be left off the
  // viewport and the viewport's own default applies.
  { pinchZoom: undefined, passwordPrompt: undefined }
)
const emit = defineEmits<{ 'update:zoom': [z: ZoomValue]; 'update:page': [p: number] }>()
const clicks = ref(0)
const tools = allTools()
const decorate = computed(() => {
  const mark = props.decorateMark
  if (mark === undefined) return undefined
  return (a: Annotation) =>
    a.type === 'text' ? { data: { 'test-mark': mark } } : undefined
})

// Stands in for a page the engine cannot render: the canvas draws through the reader's `draw` and
// the text layer reads through its `text`, so failing them fails that page's mount and nothing
// else.
let failing = true
function heal(): void {
  failing = false
}
function onReady(doc: InkDocument): void {
  const target = props.failPage
  const textTarget = props.failText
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

<template>
  <div>
    <button type="button" data-testid="outside" @click="clicks++">
      Outside {{ clicks }}
    </button>
    <button type="button" data-testid="heal" @click="heal">Heal</button>
    <InkRoot
      :src="src"
      :assets="assets"
      :zoom="zoom"
      :page="page"
      :tool="tool"
      :tools="drawingTools ? tools : undefined"
      :password-prompt="passwordPrompt"
      :decorate-annotation="decorate"
      @update:zoom="emit('update:zoom', $event)"
      @update:page="emit('update:page', $event)"
      @ready="onReady"
    >
      <!-- Test-only box: the scroll container needs a bounded height to scroll. -->
      <div style="height: 700px; width: 900px">
        <InkViewport
          :buffer="buffer ?? 2"
          :gap="gap ?? 16"
          :fit-padding="fitPadding"
          :links="links ?? true"
          :forms="forms ?? 'editable'"
          v-bind="pinchZoom === undefined ? {} : { pinchZoom }"
        >
          <template v-if="customDraft" #draft="d">
            <div
              class="my-draft"
              style="width: 100%; height: 100%; outline: 1px dashed"
              :data-tool="d.tool"
              :data-width="d.rect.width"
            />
          </template>
          <template v-if="customLoading" #loading>
            <span data-testid="custom-loading">Opening the file</span>
          </template>
          <template
            v-if="customAnnotations"
            #annotation="{ annotation, state, locked, select, remove }"
          >
            <span
              class="my-pin"
              :data-type="annotation.type"
              :data-pin-state="state"
              :data-pin-locked="String(locked)"
            >
              Pin
            </span>
            <!-- A highlight the host draws as a box over the whole mark. -->
            <div
              v-if="annotation.type === 'highlight'"
              class="my-highlight"
              style="position: absolute; inset: 0"
            />
            <template v-if="annotation.type === 'redact'">
              <button type="button" data-testid="select" @click="select">Select</button>
              <button type="button" data-testid="remove" @click="remove">Remove</button>
              <input data-testid="slot-input" aria-label="Comment" />
            </template>
          </template>
        </InkViewport>
      </div>
    </InkRoot>
  </div>
</template>
