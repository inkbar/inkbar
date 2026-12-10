<script setup lang="ts">
/*
 * The suggestions plugin with a `mark` slot. `s0` spans two lines; the slot's content reads a
 * value the harness provides.
 */
import { provide } from 'vue'

import InkRoot from '../../src/components/InkRoot.vue'
import InkToolbar from '../../src/components/InkToolbar.vue'
import InkUndo from '../../src/components/InkUndo.vue'
import InkViewport from '../../src/components/InkViewport.vue'

import MarkProbe from './MarkProbe.vue'
import { suggestions, suggestionsPlugin } from './suggestions-plugin'

import type { DocumentSource, PdfAssets } from '@inkbar/core'
import type { MarkFocus } from '@inkbar/core/dom'

const props = defineProps<{
  src: DocumentSource | null
  assets: PdfAssets
  /** How many open suggestions the document starts with. */
  initial: number
  customMarks?: string[]
  markFocus?: MarkFocus
}>()

provide('app-value', 'from the app')

// `s0`: two lines with a gap between them, its rect their union.
const initial = suggestions(props.initial).map((s, i) =>
  i === 0
    ? {
        ...s,
        rect: { x: 72, y: 560, width: 240, height: 60 },
        lines: [
          { x: 72, y: 606, width: 240, height: 14 },
          { x: 72, y: 560, width: 100, height: 14 },
        ],
      }
    : s
)
const plugins = [suggestionsPlugin({ initial, reject: true })]
</script>

<template>
  <button data-testid="before">Before</button>
  <InkRoot
    :src="src"
    :assets="assets"
    :zoom="1"
    :plugins="plugins"
    :mark-focus="markFocus"
  >
    <InkToolbar><InkUndo /></InkToolbar>
    <div style="height: 450px; width: 600px">
      <InkViewport :custom-marks="customMarks">
        <template #mark="mark"><MarkProbe :mark="mark" /></template>
      </InkViewport>
    </div>
  </InkRoot>
  <button data-testid="after">After</button>
</template>
