<script setup lang="ts">
/*
 * Slot props for one host-rendered plugin mark. It renders only its default slot: core draws
 * the mark's empty container, and InkPage teleports this into it. It tracks what the target
 * does not carry: the host's selection for the mark's key, focus on or inside the container,
 * whether editing is paused, and the viewer's `markFocus`.
 */
import { editingPaused, markSlotProps } from '@inkbar/core/dom'
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'

import { injectInkContext } from '../context'
import { useReadable } from '../use-readable'

import type { MarkSlotProps, MarkTarget } from '@inkbar/core/dom'

const props = defineProps<{ target: MarkTarget }>()

defineSlots<{ default?(props: MarkSlotProps): unknown }>()

const ctx = injectInkContext()

const selectedId = useReadable(
  () => ctx.pluginHost.value?.selection(props.target.key).selected ?? null,
  null
)
const paused = useReadable(
  () => (ctx.document.value ? editingPaused(ctx.document.value) : null),
  false
)

const focused = shallowRef(false)
let stopFocus: (() => void) | undefined
watch(
  () => props.target.element,
  (el) => {
    stopFocus?.()
    focused.value = el.contains(document.activeElement)
    const onIn = (): void => {
      focused.value = true
    }
    // Focus moving between the container and its content stays inside.
    const onOut = (e: FocusEvent): void => {
      focused.value = e.relatedTarget instanceof Node && el.contains(e.relatedTarget)
    }
    el.addEventListener('focusin', onIn)
    el.addEventListener('focusout', onOut)
    stopFocus = () => {
      el.removeEventListener('focusin', onIn)
      el.removeEventListener('focusout', onOut)
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => stopFocus?.())

const slotProps = computed(() =>
  markSlotProps(props.target, {
    selected: selectedId.value === props.target.record.id,
    focused: focused.value,
    markFocus: ctx.markFocus.value ?? 'tab',
    paused: paused.value,
  })
)
</script>

<template>
  <slot v-bind="slotProps" />
</template>
