<script module lang="ts">
  import type { TextSelectionHandle } from '../hooks/useTextSelection.svelte.js'
  import type { TextSelection } from '@inkbar/core/dom'
  import type { Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'

  /** What the `children` snippet of `InkSelectionMenu` receives. */
  export type SelectionMenuSlotProps = Pick<TextSelectionHandle, 'markAs' | 'clear'> & {
    /** The selection the menu is showing for. */
    selection: TextSelection
  }

  export type InkSelectionMenuProps = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
    /** The menu's content: the host's buttons, given the selection and the actions on it. */
    children?: Snippet<[SelectionMenuSlotProps]> | undefined
    /**
     * The side of the selection the menu takes when both fit. Default `'top'`. It still flips
     * at the window edge, and after a touch selection it sits below whatever this says.
     */
    placement?: 'top' | 'bottom' | undefined
  }
</script>

<script lang="ts">
  /*
   * A toolbar by the text selected in the pages, for the host's own buttons: Highlight, Redact,
   * Copy, an app's "Ask about this". It shows while there is a selection, which happens only
   * under the `select-text` tool, and goes with it.
   *
   * It sits above the selection, or below it after a touch selection, where the system's own
   * menu is not, flipping at the window edge, and follows the selection as the pages scroll and
   * zoom: placed by core's `placePanel`, as `createSelectionMenu` places its panel. Showing it
   * does not move focus. A press in it keeps the selection, so a button's click can call
   * `markAs`; Tab from the text reaches its first button, Shift+Tab from there goes back, and
   * Escape in it clears the selection (`bindSelectionMenu`). A press outside collapses the
   * selection, which closes it.
   *
   * The panel is a `role="toolbar"` element portalled to `<body>` and marked
   * `data-ink-selection-menu`; other props such as `class` and `aria-label` go to it.
   * `aria-label` defaults to `messages.selection.menu`.
   */
  import { bindSelectionMenu, observeSelectionAnchor, placePanel } from '@inkbar/core/dom'
  import { untrack } from 'svelte'

  import { useInkContext } from '../context.js'
  import { useTextSelection } from '../hooks/useTextSelection.svelte.js'
  import { useReadable } from '../use-readable.svelte.js'

  import { portal } from './portal.js'

  let { children, placement = 'top', ...rest }: InkSelectionMenuProps = $props()

  const ctx = useInkContext('InkSelectionMenu')
  const text = useTextSelection()
  const { markAs, clear } = text
  const scroll = useReadable(() => ctx.viewportEl, null)
  /** The viewer's scroll element, else the root: the viewer `bindSelectionMenu` joins. */
  const viewerRoot = $derived(scroll.current ?? ctx.rootEl)

  /** The engine's `[data-ink-selection-anchor]` element while there is a selection. */
  let anchor = $state.raw<HTMLElement | null>(null)
  let panel = $state.raw<HTMLDivElement | null>(null)
  const selection = $derived(text.selection)
  const open = $derived(anchor !== null && selection !== null)

  /** Places the panel by the anchor. Reads its state untracked: observers and effects call it. */
  function place(): void {
    untrack(() => {
      const el = panel
      const at = anchor
      if (!el || !at) return
      const below = selection?.touch === true || placement === 'bottom'
      placePanel(el, at.getBoundingClientRect(), below ? 'below' : 'above')
    })
  }

  $effect(() => {
    const root = ctx.rootEl
    if (!root) return
    const stop = observeSelectionAnchor(root, (el) => {
      if (!el) {
        // Removing the panel would drop focus to the body: keep the keyboard in the viewer.
        const panelEl = untrack(() => panel)
        const active = root.ownerDocument.activeElement
        if (panelEl && active instanceof HTMLElement && panelEl.contains(active))
          (root.querySelector<HTMLElement>('[data-ink-scroll]') ?? root).focus({
            preventScroll: true,
          })
      }
      anchor = el
    })
    return () => {
      stop()
      anchor = null
    }
  })

  // The anchor changes size with the selection and on zoom; the panel with its content.
  $effect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const resizes = new ResizeObserver(place)
    if (anchor) resizes.observe(anchor)
    if (panel) resizes.observe(panel)
    return () => resizes.disconnect()
  })

  // The panel's behaviour while it is mounted.
  $effect(() => {
    const el = panel
    const root = viewerRoot
    if (!el || !root) return
    return bindSelectionMenu(root, el, { onEscape: clear })
  })

  // Its first placement before it paints, and again as the selection changes: the anchor moves
  // within its page, which no resize reports.
  $effect(() => {
    void panel
    void anchor
    void selection
    void placement
    place()
  })

  // The viewer's scroll element and any scrolling ancestor in the host page.
  $effect(() => {
    if (!open) return
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  })
</script>

{#if open && selection}
  <!-- Moves the panel to the body and leaves this wrapper, hidden, where it is written. -->
  <div hidden {@attach portal(ctx.rootEl?.ownerDocument.body ?? document.body)}>
    <div
      aria-label={ctx.messages.selection.menu}
      {...rest}
      bind:this={panel}
      role="toolbar"
      data-ink-selection-menu=""
    >
      {@render children?.({ selection, markAs, clear })}
    </div>
  </div>
{/if}
