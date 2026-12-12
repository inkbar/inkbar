import { bindSelectionMenu, observeSelectionAnchor, placePanel } from '@inkbar/core/dom'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import { useInkContext } from '../context'
import { useTextSelection, type TextSelectionHandle } from '../hooks/useTextSelection'
import { useLatest } from '../use-latest'
import { useReadable } from '../use-readable'

import type { TextSelection } from '@inkbar/core/dom'

/** What the `children` function of `InkSelectionMenu` receives. */
export type SelectionMenuSlotProps = Pick<TextSelectionHandle, 'markAs' | 'clear'> & {
  /** The selection the menu is showing for. */
  selection: TextSelection
}

export type InkSelectionMenuProps = Omit<ComponentPropsWithoutRef<'div'>, 'children'> & {
  /** The menu's content: the host's buttons, given the selection and the actions on it. */
  children?: ((props: SelectionMenuSlotProps) => ReactNode) | undefined
  /**
   * The side of the selection the menu takes when both fit. Default `'top'`. It still flips
   * at the window edge, and after a touch selection it sits below whatever this says.
   */
  placement?: 'top' | 'bottom' | undefined
}

/**
 * A toolbar by the text selected in the pages, for the host's own buttons: Highlight, Redact,
 * Copy, an app's "Ask about this". It shows while there is a selection, which happens only
 * under the `select-text` tool, and goes with it.
 *
 * It sits above the selection, or below it after a touch selection, where the system's own
 * menu is not, flipping at the window edge, and follows the selection as the pages scroll and
 * zoom: placed by core's `placePanel`, as `createSelectionMenu` places its panel. Showing it does
 * not move focus. A press in it keeps the selection, so a button's click can call `markAs`; Tab
 * from the text reaches its first button, Shift+Tab from there goes back, and Escape in it
 * clears the selection (`bindSelectionMenu`). A press outside collapses the selection, which
 * closes it.
 *
 * The panel is a `role="toolbar"` element portalled to `<body>` and marked
 * `data-ink-selection-menu`; other props such as `className` and `aria-label` go to it.
 * `aria-label` defaults to `messages.selection.menu`.
 */
export function InkSelectionMenu({
  children,
  placement = 'top',
  ...rest
}: InkSelectionMenuProps) {
  const ctx = useInkContext('InkSelectionMenu')
  const { selection, markAs, clear } = useTextSelection()
  const scroll = useReadable(ctx.viewportEl, null)
  const { rootEl } = ctx
  /** The viewer's scroll element, else the root: the viewer `bindSelectionMenu` joins. */
  const viewerRoot = scroll ?? rootEl

  /** The engine's `[data-ink-selection-anchor]` element while there is a selection. */
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const open = anchor !== null && selection !== null

  const latest = useLatest({
    anchor,
    panel,
    below: selection?.touch === true || placement === 'bottom',
  })
  const place = useCallback((): void => {
    const { anchor: at, panel: el, below } = latest.current
    if (!el || !at) return
    placePanel(el, at.getBoundingClientRect(), below ? 'below' : 'above')
  }, [latest])

  useEffect(() => {
    if (!rootEl) return
    const stop = observeSelectionAnchor(rootEl, (el) => {
      if (!el) {
        // Removing the panel would drop focus to the body: keep the keyboard in the viewer.
        const panelEl = latest.current.panel
        const active = rootEl.ownerDocument.activeElement
        if (panelEl && active instanceof HTMLElement && panelEl.contains(active))
          (rootEl.querySelector<HTMLElement>('[data-ink-scroll]') ?? rootEl).focus({
            preventScroll: true,
          })
      }
      setAnchor(el)
    })
    return () => {
      stop()
      setAnchor(null)
    }
  }, [rootEl, latest])

  // The anchor changes size with the selection and on zoom; the panel with its content.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const resizes = new ResizeObserver(place)
    if (anchor) resizes.observe(anchor)
    if (panel) resizes.observe(panel)
    return () => resizes.disconnect()
  }, [anchor, panel, place])

  // The panel's behaviour while it is mounted.
  useLayoutEffect(() => {
    if (!panel || !viewerRoot) return
    return bindSelectionMenu(viewerRoot, panel, { onEscape: clear })
  }, [panel, viewerRoot, clear])

  // Its first placement before it paints, and again as the selection changes: the anchor moves
  // within its page, which no resize reports.
  useLayoutEffect(place, [place, panel, anchor, selection, placement])

  // The viewer's scroll element and any scrolling ancestor in the host page.
  useEffect(() => {
    if (!open) return
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, place])

  if (!open) return null

  return createPortal(
    <div
      aria-label={ctx.messages.selection.menu}
      {...rest}
      ref={setPanel}
      role="toolbar"
      data-ink-selection-menu=""
    >
      {children?.({ selection, markAs, clear })}
    </div>,
    rootEl?.ownerDocument.body ?? document.body
  )
}
