<script module lang="ts">
  import type { MarkSlotProps, MarkTarget } from '@inkbar/core/dom'
  import type { Snippet } from 'svelte'

  export interface InkMarkProps {
    target: MarkTarget
    children: Snippet<[MarkSlotProps]>
  }
</script>

<script lang="ts">
  /*
   * Slot props for one host-rendered plugin mark. It renders only its children: core draws the
   * mark's empty container, and InkPage portals this into it. It tracks what the target does not
   * carry: the host's selection for the mark's key, focus on or inside the container, whether
   * editing is paused, and InkRoot's `markFocus`.
   */
  import { editingPaused, markSlotProps } from '@inkbar/core/dom'

  import { useInkContext } from '../context.js'
  import { useReadable } from '../use-readable.svelte.js'

  let { target, children }: InkMarkProps = $props()

  const ctx = useInkContext('InkMark')

  const selectedId = useReadable(
    () => ctx.pluginHost?.selection(target.key).selected ?? null,
    null
  )
  const paused = useReadable(
    () => (ctx.document ? editingPaused(ctx.document) : null),
    false
  )

  const element = $derived(target.element)
  let focused = $state(false)
  $effect(() => {
    const el = element
    focused = el.contains(el.ownerDocument.activeElement)
    const onIn = (): void => {
      focused = true
    }
    // Focus moving between the container and its content stays inside.
    const onOut = (e: FocusEvent): void => {
      focused = e.relatedTarget instanceof Node && el.contains(e.relatedTarget)
    }
    el.addEventListener('focusin', onIn)
    el.addEventListener('focusout', onOut)
    return () => {
      el.removeEventListener('focusin', onIn)
      el.removeEventListener('focusout', onOut)
    }
  })

  const slotProps = $derived(
    markSlotProps(target, {
      selected: selectedId.current === target.record.id,
      focused,
      markFocus: ctx.markFocus ?? 'tab',
      paused: paused.current,
    })
  )
</script>

{@render children(slotProps)}
