<script setup lang="ts">
/*
 * Host content for one mark: a box per line, a button per action and the value the harness
 * provides. Several roots, so each lands directly in the mark's container and takes presses on
 * its own.
 */
import { inject } from 'vue'

import type { MarkSlotProps } from '../../src'

defineProps<{ mark: MarkSlotProps }>()

const appValue = inject<string>('app-value', 'missing')
</script>

<template>
  <span
    v-for="(r, i) in mark.rects"
    :key="i"
    class="line"
    :style="{
      position: 'absolute',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      background: 'rgb(255 200 0 / 0.4)',
    }"
  />
  <span data-testid="app-value" :data-state="mark.state" :data-focused="mark.focused">
    {{ appValue }}
  </span>
  <button
    v-for="a in mark.actions"
    :key="a.key"
    type="button"
    :tabindex="mark.tabbable ? 0 : -1"
    style="position: absolute; left: 0; bottom: -20px; font-size: 10px"
    :style="{ left: a.key === 'Accept' ? '0' : '60px' }"
    @click="a.run()"
  >
    {{ a.label }}
  </button>
</template>
