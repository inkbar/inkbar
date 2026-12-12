<script setup lang="ts">
import { allTools } from '@inkbar/core/dom'
import { ref, shallowRef } from 'vue'

import InkRoot from '../../src/components/InkRoot.vue'
import InkSelectionMenu from '../../src/components/InkSelectionMenu.vue'
import InkViewport from '../../src/components/InkViewport.vue'

import SelectionProbe from './SelectionProbe.vue'

import type { Annotation, DocumentSource, PdfAssets } from '@inkbar/core'
import type { ToolId } from '@inkbar/core/dom'

const props = defineProps<{
  src: DocumentSource
  assets: PdfAssets
  /** The host owns the list through v-model. */
  controlled?: boolean | undefined
  tool?: ToolId | undefined
  /** Passed to the menu as its `aria-label`. */
  label?: string | undefined
  placement?: 'top' | 'bottom' | undefined
}>()

const list = shallowRef<Annotation[]>([])
const proposals = ref(0)
const tools = allTools()
/** What each button's click saw, and the ids `markAs` returned. */
const clicks = ref<{ text: string; ids: string[] }[]>([])

function onUpdate(next: Annotation[]): void {
  proposals.value += 1
  list.value = next
}
</script>

<template>
  <InkRoot
    :src="src"
    :assets="assets"
    :zoom="1"
    :tool="tool"
    :tools="tools"
    :annotations="props.controlled ? list : undefined"
    @update:annotations="onUpdate"
  >
    <output data-testid="proposals">{{ proposals }}</output>
    <output data-testid="clicks">{{ JSON.stringify(clicks) }}</output>
    <SelectionProbe />
    <!-- Test-only box: the scroll container needs a bounded height to scroll. -->
    <div style="height: 600px; width: 900px; margin-top: 120px">
      <InkViewport />
    </div>
    <InkSelectionMenu
      v-slot="{ selection, markAs, clear }"
      class="host-menu"
      :placement="placement ?? 'top'"
      v-bind="label ? { 'aria-label': label } : {}"
    >
      <span>Mark as</span>
      <button
        type="button"
        @click="clicks.push({ text: selection.text, ids: markAs('redact') })"
      >
        Redact
      </button>
      <button
        type="button"
        @click="clicks.push({ text: selection.text, ids: markAs('highlight') })"
      >
        Highlight
      </button>
      <button type="button" @click="clear">Dismiss</button>
    </InkSelectionMenu>
  </InkRoot>
</template>
