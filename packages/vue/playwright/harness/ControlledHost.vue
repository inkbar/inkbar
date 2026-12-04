<script setup lang="ts">
import { computed, ref } from 'vue'

import InkRoot from '../../src/components/InkRoot.vue'

import ComposableProbe from './ComposableProbe.vue'

import type { Annotation, PdfAssets } from '@inkbar/core'

defineProps<{
  src: string
  assets: PdfAssets
  history?: boolean
  fileAnnotations?: 'editable' | 'locked'
}>()

/** A host that owns the list through v-model, the way an app would. */
const list = ref<Annotation[]>([])
/** The host's entries, as much of each as the tests read. */
const entries = computed(() =>
  JSON.stringify(
    list.value.map(
      ({ id, color, removed, locked, lockReason, deletable, textLocked, source }) => ({
        id,
        color,
        removed,
        locked,
        lockReason,
        deletable,
        textLocked,
        source,
      })
    )
  )
)
</script>

<template>
  <InkRoot
    v-model:annotations="list"
    :src="src"
    :assets="assets"
    :history="history"
    :file-annotations="fileAnnotations"
  >
    <ComposableProbe />
    <output data-testid="host-count">{{ list.length }}</output>
    <output data-testid="host-list">{{ entries }}</output>
  </InkRoot>
</template>
