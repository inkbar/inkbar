<script setup lang="ts">
/*
 * A host that owns the list, turns every edit and deletion down with
 * `refuse()`, the way an app with rules of its own would.
 */
import { computed, ref, shallowRef } from 'vue'

import InkRoot from '../../src/components/InkRoot.vue'

import ComposableProbe from './ComposableProbe.vue'

import type { Annotation, AnnotationChange, InkDocument, PdfAssets } from '@inkbar/core'

defineProps<{ src: string; assets: PdfAssets }>()

const list = ref<Annotation[]>([])
const doc = shallowRef<InkDocument>()
const refused = ref<string[]>([])
const entries = computed(() =>
  JSON.stringify(list.value.map(({ id, rect }) => ({ id, x: rect.x })))
)
function onProposal(next: Annotation[], change: AnnotationChange): void {
  if (change.kind !== 'update' && change.kind !== 'remove') {
    list.value = next
    return
  }
  refused.value = [...refused.value, change.kind]
  doc.value?.annotations.refuse()
}
</script>

<template>
  <InkRoot
    :annotations="list"
    :src="src"
    :assets="assets"
    :history="true"
    @update:annotations="onProposal"
    @ready="(d) => (doc = d)"
  >
    <ComposableProbe />
    <output data-testid="host-list">{{ entries }}</output>
    <output data-testid="refused">{{ refused.join(' ') }}</output>
  </InkRoot>
</template>
