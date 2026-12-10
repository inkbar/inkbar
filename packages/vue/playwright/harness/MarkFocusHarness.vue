<script setup lang="ts">
/* A viewport of the suggestions plugin's marks between two focusable buttons. */
import InkRoot from '../../src/components/InkRoot.vue'
import InkViewport from '../../src/components/InkViewport.vue'

import { suggestions, suggestionsPlugin } from './suggestions-plugin'

import type { DocumentSource, PdfAssets } from '@inkbar/core'
import type { MarkFocus } from '@inkbar/core/dom'

const props = defineProps<{
  src: DocumentSource | null
  assets: PdfAssets
  /** How many open suggestions the document starts with. */
  initial: number
  markFocus?: MarkFocus
}>()

const plugins = [suggestionsPlugin({ initial: suggestions(props.initial) })]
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
    <div style="height: 450px; width: 600px"><InkViewport /></div>
  </InkRoot>
  <button data-testid="after">After</button>
</template>
