/*
 * A toolbar by the text selected in a viewer made by `createViewer`, for the host's own
 * buttons: Highlight, Redact, Copy, an app's "Ask about this".
 */
import { observeSelectionAnchor } from '../selection-anchor'
import { bindSelectionMenu } from '../selection-menu'

import { onViewerDestroy, type Viewer } from './create-viewer'
import { h } from './dom'
import { placePanel } from './popover'

/** Options for `createSelectionMenu`. */
export interface SelectionMenuOptions {
  /**
   * Attributes for the panel, such as `class`, `aria-label` or the app's own `data-*` keys.
   * `role="toolbar"` and `data-ink-selection-menu` are always set; `aria-label` defaults to
   * `messages.selection.menu`.
   */
  attrs?: Record<string, string>
  /**
   * The side of the selection the menu takes when both fit: `'top'` (the default) or
   * `'bottom'`. It still flips to the other side at the window edge. After a touch selection
   * the menu sits below whatever this says, clear of the system's own menu above.
   */
  placement?: 'top' | 'bottom'
}

/** The selection menu's panel; see `createSelectionMenu`. */
export interface SelectionMenu {
  /** The panel element, on `<body>`. Fill it with the host's buttons. */
  readonly panel: HTMLElement
  /** Removes the panel and its listeners. The viewer's `destroy` calls it too. */
  destroy(): void
}

/**
 * Creates a `role="toolbar"` panel on `<body>` that shows by the viewer's text selection while
 * there is one (`viewer.textSelection`) and hides when it goes. It sits above the selection
 * (below with `placement: 'bottom'`), or below it after a touch selection, where the system's
 * own menu is not, flipping at the window edge, and follows the selection as the pages scroll and zoom. Showing it does not move
 * focus. A press in it keeps the selection, so a button's click can call
 * `viewer.markSelection`; Tab from the text reaches its first button, Shift+Tab from there goes
 * back, and Escape in it clears the selection (`bindSelectionMenu`). The host fills `panel`.
 */
export function createSelectionMenu(
  viewer: Viewer,
  opts: SelectionMenuOptions = {}
): SelectionMenu {
  const root = viewer.element
  const attrs = opts.attrs ?? {}
  const label = (): string => viewer.messages.get().messages.selection.menu
  const panel = h('div', {
    'aria-label': label(),
    ...attrs,
    role: 'toolbar',
    'data-ink-selection-menu': '',
    hidden: '',
  })
  document.body.append(panel)
  let anchor: HTMLElement | null = null

  const place = (): void => {
    if (!anchor || panel.hidden) return
    const touch = viewer.textSelection.get()?.touch
    const prefer = touch || opts.placement === 'bottom' ? 'below' : 'above'
    placePanel(panel, anchor.getBoundingClientRect(), prefer)
  }

  // The anchor changes size with the selection and on zoom; the panel with its content.
  const resizes = new ResizeObserver(place)
  resizes.observe(panel)

  const stopBehaviour = bindSelectionMenu(root, panel, {
    onEscape: () => viewer.clearTextSelection(),
  })
  const stopAnchor = observeSelectionAnchor(root, (el) => {
    if (anchor) resizes.unobserve(anchor)
    anchor = el
    if (!el) {
      // Hiding the panel would drop focus to the body: keep the keyboard in the viewer.
      const active = document.activeElement
      if (!panel.hidden && active instanceof HTMLElement && panel.contains(active))
        root
          .querySelector<HTMLElement>('[data-ink-scroll]')
          ?.focus({ preventScroll: true })
      panel.hidden = true
      return
    }
    resizes.observe(el)
    panel.hidden = false
    place()
  })
  // The anchor moves within its page as the selection changes, which no resize reports.
  const stopSelection = viewer.textSelection.subscribe(place)
  const stopMessages = viewer.messages.subscribe(() => {
    if (!('aria-label' in attrs)) panel.setAttribute('aria-label', label())
  })
  // The viewer's scroll element and any scrolling ancestor in the host page.
  window.addEventListener('scroll', place, true)
  window.addEventListener('resize', place)

  let destroyed = false
  const destroy = (): void => {
    if (destroyed) return
    destroyed = true
    stopAnchor()
    stopBehaviour()
    stopSelection()
    stopMessages()
    resizes.disconnect()
    window.removeEventListener('scroll', place, true)
    window.removeEventListener('resize', place)
    panel.remove()
  }
  onViewerDestroy(viewer, destroy)
  return { panel, destroy }
}
