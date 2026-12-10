import { rectFromQuads } from '../model/geometry'

import type { TextSelection } from './text-selection'
import type { PageTransform } from './transform'

const ATTR = 'data-ink-selection-anchor'

/** The viewer's text selection anchor under `root`, if it is in the DOM. */
export function selectionAnchorFor(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[${ATTR}]`)
}

/**
 * Resolves the viewer's `[data-ink-selection-anchor]` element and keeps resolving while
 * `root`'s subtree changes: the engine adds, moves and removes it as the selection changes, so
 * a menu anchored to it has to follow. Calls `onChange` once now and again whenever the answer
 * changes. The returned function stops observing.
 */
export function observeSelectionAnchor(
  root: HTMLElement,
  onChange: (el: HTMLElement | null) => void
): () => void {
  let last: HTMLElement | null | undefined
  const resolve = (): void => {
    const found = selectionAnchorFor(root)
    if (found === last) return
    last = found
    onChange(found)
  }
  resolve()
  const observer = new MutationObserver(resolve)
  observer.observe(root, { childList: true, subtree: true })
  return () => observer.disconnect()
}

export interface SelectionAnchor {
  /** Places the anchor for `selection`, or removes it for null. */
  set(selection: TextSelection | null): void
  /**
   * A page mounted, or changed zoom or rotation: `overlay` is the element covering its box,
   * positioned at the page's top-left. The anchor moves if that page holds it.
   */
  pageChanged(page: number, overlay: HTMLElement, transform: PageTransform): void
  /** A page unmounted; its overlay, and the anchor in it, went with it. */
  pageGone(page: number): void
  destroy(): void
}

/**
 * Keeps one invisible, non-interactive element on the last page of the selection, sized to
 * that page's quads, so a menu can anchor to the selection and follow it as the page scrolls,
 * zooms and rotates.
 */
export function createSelectionAnchor(): SelectionAnchor {
  const pages = new Map<number, { overlay: HTMLElement; transform: PageTransform }>()
  let selection: TextSelection | null = null
  let el: HTMLElement | undefined

  function remove(): void {
    el?.remove()
    el = undefined
  }

  function place(): void {
    const last = selection?.pages[selection.pages.length - 1]
    const page = last && last.quads.length > 0 ? pages.get(last.page) : undefined
    if (!last || !page) {
      remove()
      return
    }
    const css = page.transform.toCssRect(rectFromQuads(last.quads))
    if (el && el.parentElement !== page.overlay) remove()
    if (!el) {
      el = page.overlay.ownerDocument.createElement('div')
      el.setAttribute(ATTR, '')
      el.setAttribute('aria-hidden', 'true')
      page.overlay.append(el)
    }
    el.style.cssText =
      'position:absolute;pointer-events:none;visibility:hidden;' +
      `left:${css.left}px;top:${css.top}px;width:${css.width}px;height:${css.height}px;`
  }

  return {
    set(next) {
      selection = next
      place()
    },
    pageChanged(page, overlay, transform) {
      pages.set(page, { overlay, transform })
      place()
    },
    pageGone(page) {
      pages.delete(page)
      place()
    },
    destroy() {
      selection = null
      pages.clear()
      remove()
    },
  }
}
