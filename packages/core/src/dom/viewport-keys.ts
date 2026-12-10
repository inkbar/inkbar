import { HOST_WIDGETS } from './host-widgets'

import type { Viewport } from './viewport'

export interface ViewportKeysOptions {
  viewport: Viewport
  /** Read on every key, so it follows the open document. */
  pageCount: () => number
  /**
   * Read on every key: when it returns true, keys from annotation elements reach the viewport
   * too (`markFocus: 'roving'`, where the marks are where a keyboard user sits). Inputs and
   * editable content, a free text editor included, stay ignored.
   */
  annotationKeys?: () => boolean
}

/** Factor `+`/`=` zoom in by; `-` zooms out by its inverse. */
const ZOOM_STEP = 1.25

/** @internal The keys the viewport handles. */
export const VIEWPORT_KEYS: ReadonlySet<string> = new Set([
  '+',
  '=',
  '-',
  'Home',
  'End',
  'PageDown',
  'PageUp',
])

/** Keys typed here belong to the element, not the viewport. */
const IGNORE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
/** Annotation elements, ignored too unless `annotationKeys` says otherwise. */
const ANNOTATION = '[data-annotation]'

/** Whether `target` is in a host's widget in a host-rendered mark, which takes keys itself. */
const inHostWidget = (target: Element): boolean =>
  target.closest(HOST_WIDGETS)?.closest('[data-custom]') != null

/**
 * Keyboard shortcuts for a focused viewport container: `+` or `=` and `-` zoom, `Home` and
 * `End` go to the first and last page, `PageDown` and `PageUp` to the next and previous.
 * Events from inputs, editable content, widgets in host-rendered marks and (unless
 * `annotationKeys`) annotation elements, chords with Ctrl, Meta or Alt (browser zoom stays the
 * browser's), and events already handled are left alone. Only handled keys are prevented.
 * Returns a function that removes the listener.
 */
export function attachViewportKeys(
  el: HTMLElement,
  opts: ViewportKeysOptions
): () => void {
  const { viewport } = opts
  const onKeydown = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.target instanceof Element) {
      if (e.target.closest(IGNORE) || inHostWidget(e.target)) return
      if (e.target.closest(ANNOTATION) && !opts.annotationKeys?.()) return
    }
    switch (e.key) {
      case '+':
      case '=':
        viewport.zoomBy(ZOOM_STEP)
        break
      case '-':
        viewport.zoomBy(1 / ZOOM_STEP)
        break
      case 'Home':
        viewport.scrollToPage(0)
        break
      case 'End':
        viewport.scrollToPage(opts.pageCount() - 1)
        break
      case 'PageDown':
        viewport.scrollToPage(viewport.currentPage.get() + 1)
        break
      case 'PageUp':
        viewport.scrollToPage(viewport.currentPage.get() - 1)
        break
      default:
        return
    }
    e.preventDefault()
  }
  el.addEventListener('keydown', onKeydown)
  return () => el.removeEventListener('keydown', onKeydown)
}
