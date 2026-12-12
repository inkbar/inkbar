<script setup lang="ts">
/*
 * Download and print buttons in a toolbar over a document. `engine` makes the held engine
 * (core's `test-support/held-write-engine.ts`) the one the root's document uses, through core's engine factory: `held`
 * holds its writes, `unavailable` stops it at its first write with no engine starting after it.
 * The codes of the errors the root emits show in `errors`.
 */
import { _setEngineFactory } from '@inkbar/core'
import { onUnmounted, ref } from 'vue'

import { holdEngine } from '../../../core/src/test-support/held-write-engine'
import InkDownloadButton from '../../src/components/InkDownloadButton.vue'
import InkPrintButton from '../../src/components/InkPrintButton.vue'
import InkRoot from '../../src/components/InkRoot.vue'
import InkToolbar from '../../src/components/InkToolbar.vue'
import InkViewport from '../../src/components/InkViewport.vue'

import type { DocumentSource, InkError, PdfAssets } from '@inkbar/core'
import type { FileKeys } from '@inkbar/core/dom'

const props = withDefaults(
  defineProps<{
    src: DocumentSource
    assets: PdfAssets
    filename?: string | undefined
    fileKeys?: FileKeys | undefined
    engine?: 'held' | 'unavailable' | undefined
  }>(),
  // Vue turns an absent prop that may be a boolean into false; the root's default is both keys.
  { filename: undefined, fileKeys: undefined, engine: undefined }
)
if (props.engine)
  onUnmounted(holdEngine(_setEngineFactory, props.engine === 'unavailable'))
const errors = ref<string[]>([])
const onError = (e: InkError) => errors.value.push(e.code)
</script>

<template>
  <InkRoot :src="src" :assets="assets" :zoom="1" :file-keys="fileKeys" @error="onError">
    <InkToolbar>
      <InkDownloadButton :filename="filename" />
      <InkPrintButton />
    </InkToolbar>
    <!-- Test-only box: the scroll container needs a bounded height. -->
    <div style="height: 400px; width: 600px"><InkViewport /></div>
    <output data-testid="errors">{{ errors.join(' ') }}</output>
  </InkRoot>
</template>
