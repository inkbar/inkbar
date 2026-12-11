<script setup lang="ts">
/*
 * A sticky area redaction tool picked from a button outside the root, as a host's own toolbar
 * picks it. `controlled` keeps the annotations in the host with history on. Every tool the
 * root reports shows in `tools`, and the `redacted` events in `redacted`. A text field sits
 * outside the root too. The toolbar applies redactions without asking.
 */
import { redactAreaTool } from '@inkbar/core/dom'
import { computed, ref } from 'vue'

import InkApplyRedactions from '../../src/components/InkApplyRedactions.vue'
import InkRoot from '../../src/components/InkRoot.vue'
import InkToolbar from '../../src/components/InkToolbar.vue'
import InkUndo from '../../src/components/InkUndo.vue'
import InkViewport from '../../src/components/InkViewport.vue'

import type { Annotation, DocumentSource, PdfAssets } from '@inkbar/core'
import type { ToolId } from '@inkbar/core/dom'

const props = defineProps<{
  src: DocumentSource
  assets: PdfAssets
  controlled?: boolean
}>()
const tools = [redactAreaTool({ sticky: true })]
const tool = ref<ToolId>('select-text')
const reported = ref<ToolId[]>([])
const redacted = ref(0)
function onTool(next: ToolId): void {
  reported.value.push(next)
  tool.value = next
}
const annotations = ref<Annotation[]>([])
const model = computed(() =>
  props.controlled
    ? {
        annotations: annotations.value,
        'onUpdate:annotations': (next: Annotation[]) => (annotations.value = next),
        history: true,
      }
    : {}
)
</script>

<template>
  <div>
    <button data-testid="pick" @click="tool = 'redact-area'">Redact</button>
    <input data-testid="field" aria-label="Outside field" />
    <InkRoot
      v-bind="model"
      :src="src"
      :assets="assets"
      :zoom="1"
      :tools="tools"
      :tool="tool"
      :redaction-confirm="false"
      @update:tool="onTool"
      @redacted="redacted++"
    >
      <InkToolbar><InkUndo /><InkApplyRedactions /></InkToolbar>
      <!-- Test-only box: the scroll container needs a bounded height. -->
      <div style="height: 500px; width: 640px"><InkViewport /></div>
    </InkRoot>
    <output data-testid="tools">{{ reported.join(' ') }}</output>
    <output data-testid="redacted">{{ redacted }}</output>
  </div>
</template>
