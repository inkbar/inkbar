// The live box a redact-area or freetext drag draws: `.ink-draft[data-ink-draft=<kind>]`,
// `position:absolute; pointer-events:none`, with left/top/width/height from the drag, relative
// to the page host. Geometry only: its look comes from the theme. When the host renders drafts
// (`ToolContext.draft`), the element also carries `data-custom`, stays empty for the host's
// content, and each placement is reported.
import { clampedCssIn } from './controller'

import type { PageHit, ToolContext, ToolId } from './controller'
import type { CssRect } from '../transform'

export interface BoxDraft {
  /**
   * Places the draft between `from` and the pointer, creating it on the first call. `from` is
   * the press as the page shows now (`pressNow`).
   */
  paint(from: PageHit, e: PointerEvent): void
  /** Removes the draft, and tells a host renderer it is gone. */
  clear(): void
}

export function boxDraft(
  kind: 'redact' | 'freetext',
  tool: ToolId,
  ctx: () => ToolContext | undefined
): BoxDraft {
  let el: HTMLElement | undefined
  let shown = false

  return {
    paint(from, e) {
      const css = clampedCssIn(from.host, e)
      const reporter = ctx()?.draft
      if (!el) {
        el = from.host.ownerDocument.createElement('div')
        el.className = 'ink-draft'
        el.dataset.inkDraft = kind
        el.style.position = 'absolute'
        el.style.pointerEvents = 'none'
        if (reporter) el.dataset.custom = ''
      }
      // A page that remounted mid-drag has a new host.
      if (el.parentElement !== from.host) from.host.append(el)
      const rect: CssRect = {
        left: Math.min(from.css.x, css.x),
        top: Math.min(from.css.y, css.y),
        width: Math.abs(css.x - from.css.x),
        height: Math.abs(css.y - from.css.y),
      }
      el.style.left = `${rect.left}px`
      el.style.top = `${rect.top}px`
      el.style.width = `${rect.width}px`
      el.style.height = `${rect.height}px`
      if (reporter) {
        reporter.show({ page: from.page, tool, rect, element: el })
        shown = true
      }
    },
    clear() {
      el?.remove()
      el = undefined
      if (shown) ctx()?.draft?.hide()
      shown = false
    },
  }
}
