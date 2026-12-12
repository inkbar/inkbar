<script setup lang="ts">
/*
 * A toolbar by the text selected in the pages, for the host's own buttons: Highlight, Redact,
 * Copy, an app's "Ask about this". It shows while there is a selection, which happens only
 * under the `select-text` tool, and goes with it.
 *
 * It sits above the selection (below with `placement="bottom"`), or below it after a touch selection, where the system's own
 * menu is not, flipping at the window edge, and follows the selection as the pages scroll and
 * zoom: placed by core's `placePanel`, as `createSelectionMenu` places its panel. Showing it does
 * not move focus. A press in it keeps the selection, so a button's click can call `markAs`; Tab
 * from the text reaches its first button, Shift+Tab from there goes back, and Escape in it
 * clears the selection (`bindSelectionMenu`). A press outside collapses the selection, which
 * closes it.
 *
 * The panel is a `role="toolbar"` element on `<body>` marked `data-ink-selection-menu`;
 * attributes such as `class` and `aria-label` fall through to it. `aria-label` defaults to
 * `messages.selection.menu`.
 */
import { bindSelectionMenu, observeSelectionAnchor, placePanel } from '@inkbar/core/dom'
import { computed, onBeforeUnmount, shallowRef, useAttrs, watch } from 'vue'

import { useTextSelection } from '../composables/useTextSelection'
import { injectInkContext } from '../context'

import type { TextSelectionHandle } from '../composables/useTextSelection'
import type { TextSelection } from '@inkbar/core/dom'

/**
 * What the default slot of `InkSelectionMenu` receives: `markAs` and `clear` as
 * `useTextSelection` gives them (`clear` closes the menu).
 */
export type SelectionMenuSlotProps = Pick<TextSelectionHandle, 'markAs' | 'clear'> & {
  /** The selection the menu is showing for. */
  selection: TextSelection
}

defineOptions({ inheritAttrs: false })
const props = withDefaults(
  defineProps<{
    /**
     * The side of the selection the menu takes when both fit. It still flips at the window
     * edge, and after a touch selection it sits below whatever this says.
     */
    placement?: 'top' | 'bottom'
  }>(),
  { placement: 'top' }
)
defineSlots<{ default?(props: SelectionMenuSlotProps): unknown }>()

const ctx = injectInkContext()
const attrs = useAttrs()
const { selection, markAs, clear } = useTextSelection()

/** The engine's `[data-ink-selection-anchor]` element while there is a selection. */
const anchor = shallowRef<HTMLElement | null>(null)
const panel = shallowRef<HTMLElement | null>(null)
const open = computed(() => anchor.value !== null && selection.value !== null)

/** The viewer's scroll element, else the root: the viewer `bindSelectionMenu` joins. */
const viewerRoot = computed(() => ctx.viewportEl.value ?? ctx.rootEl.value)

function place(): void {
  const el = panel.value
  const at = anchor.value
  if (!el || !at) return
  const below = selection.value?.touch === true || props.placement === 'bottom'
  placePanel(el, at.getBoundingClientRect(), below ? 'below' : 'above')
}

// The anchor changes size with the selection and on zoom; the panel with its content.
const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)

watch(
  () => ctx.rootEl.value,
  (root, _previous, onCleanup) => {
    if (!root) return
    const stop = observeSelectionAnchor(root, (el) => {
      if (anchor.value) resizes?.unobserve(anchor.value)
      if (!el) {
        // Removing the panel would drop focus to the body: keep the keyboard in the viewer.
        const active = document.activeElement
        if (panel.value && active instanceof HTMLElement && panel.value.contains(active))
          (root.querySelector<HTMLElement>('[data-ink-scroll]') ?? root).focus({
            preventScroll: true,
          })
      } else resizes?.observe(el)
      anchor.value = el
    })
    onCleanup(() => {
      stop()
      if (anchor.value) resizes?.unobserve(anchor.value)
      anchor.value = null
    })
  },
  { immediate: true }
)

// The panel's behaviour while it is mounted, and its first placement before it paints.
watch(
  [panel, viewerRoot],
  ([el, root], _previous, onCleanup) => {
    if (!el) return
    resizes?.observe(el)
    place()
    const stop = root ? bindSelectionMenu(root, el, { onEscape: clear }) : undefined
    onCleanup(() => {
      stop?.()
      resizes?.unobserve(el)
    })
  },
  { flush: 'post' }
)

// The anchor moves within its page as the selection changes, which no resize reports.
watch(selection, place, { flush: 'sync' })
watch(() => props.placement, place)

// The viewer's scroll element and any scrolling ancestor in the host page.
watch(open, (shown, _previous, onCleanup) => {
  if (!shown) return
  window.addEventListener('scroll', place, true)
  window.addEventListener('resize', place)
  onCleanup(() => {
    window.removeEventListener('scroll', place, true)
    window.removeEventListener('resize', place)
  })
})

onBeforeUnmount(() => resizes?.disconnect())
</script>

<template>
  <Teleport v-if="open && selection" to="body">
    <div
      ref="panel"
      :aria-label="ctx.messages.value.selection.menu"
      v-bind="attrs"
      role="toolbar"
      data-ink-selection-menu
    >
      <slot :selection="selection" :mark-as="markAs" :clear="clear" />
    </div>
  </Teleport>
</template>
