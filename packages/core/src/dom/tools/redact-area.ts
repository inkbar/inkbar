// The live draft is a `boxDraft` (see box-draft.ts).
import { Square } from '@inkbar/icons'

import { isTextMarkup } from '../../model/annotations/edit'

import { boxDraft } from './box-draft'
import {
  clampedCssIn,
  isViewportEnter,
  pressNow,
  type PageHit,
  type Tool,
  type ToolContext,
} from './controller'
import { markSelection } from './mark-selection'

/** Smallest drag, in CSS px on each axis, that draws a box rather than counting as a click. */
const MIN_CSS = 3

export interface RedactAreaToolOptions {
  /**
   * Keeps the tool on after each box, so several can be drawn in a row. Each box is its own
   * undo step and is selected once drawn. A press on an existing redaction moves it, or
   * resizes it from a handle (a locked one is selected and stays put), and a press on any
   * other annotation draws a new box over it.
   * Escape, or picking another tool, switches back. Default false: one box, then `select-text`.
   */
  sticky?: boolean
}

/**
 * Draws a redaction box by dragging, or turns the text selection into text redactions on a
 * click or on Enter.
 */
export function redactAreaTool(opts: RedactAreaToolOptions = {}): Tool {
  const sticky = opts.sticky === true
  let ctx: ToolContext | undefined
  let start: PageHit | undefined
  const draft = boxDraft('redact', 'redact-area', () => ctx)

  /** Selects what the tool just added, together, and reports it made. */
  const made = (c: ToolContext, ids: string[]): void => {
    c.store.select(ids)
    c.made(ids)
  }

  /** Text redactions from the live selection, one per page. False when nothing is selected. */
  const fromSelection = (): boolean => {
    if (!ctx) return false
    const selections = ctx.selectionQuads()
    if (selections.length === 0) return false
    const c = ctx
    const ids = markSelection(c, selections, 'redact')
    c.clearSelection()
    made(c, ids)
    return true
  }

  const clear = (): void => {
    draft.clear()
    start = undefined
  }

  return {
    id: 'redact-area',
    icon: Square,
    kind: sticky ? 'sticky' : 'one-shot',
    ...(sticky ? { edits: ['redact'] as const } : {}),
    claimsTouch: true,
    cursor: 'crosshair',
    styleGroup: 'redact',
    activate(c) {
      ctx = c
    },
    deactivate() {
      clear()
      ctx = undefined
    },
    onPointerDown(e, hit, annotationId) {
      if (!hit) return
      if (annotationId !== undefined && sticky) {
        // Sticky: a press on a redaction never gets here (`edits`). On any other annotation
        // it draws over it, as the freehand tools do.
        e.stopPropagation()
      } else if (annotationId !== undefined) {
        // Text markup would let a drag through to text selection, which the next click here
        // turns into a text redaction. Claim the press instead, as rectangle select does: a
        // drag from markup draws an area, and a click redacts the live selection.
        const a = ctx?.store.get(annotationId)
        if (!a || !isTextMarkup(a)) return
        e.stopPropagation()
      }
      start = hit
      // Keeps the press from starting a text selection; an existing one survives for the
      // text-derived mode on pointerup.
      e.preventDefault()
      return true
    },
    onPointerMove(e) {
      if (!start || !ctx) return
      // No button down: the release was missed, so drop the draft. A host scrolled out of
      // the mounted range is gone with it.
      const from = e.buttons === 0 ? undefined : pressNow(ctx, start)
      if (!from) {
        clear()
        return
      }
      draft.paint(from, e)
    },
    onPointerCancel() {
      clear()
    },
    onPointerUp(e) {
      if (!ctx || !start) return
      const from = pressNow(ctx, start)
      if (!from) {
        clear()
        return
      }
      const css = clampedCssIn(from.host, e)
      const width = Math.abs(css.x - from.css.x)
      const height = Math.abs(css.y - from.css.y)
      if (width >= MIN_CSS && height >= MIN_CSS) {
        const rect = from.transform.fromCssRect({
          left: Math.min(from.css.x, css.x),
          top: Math.min(from.css.y, css.y),
          width,
          height,
        })
        const a = ctx.store.add(
          ctx.toolStyle.resolve('redact', { type: 'redact', page: from.page, rect })
        )
        made(ctx, [a.id])
      } else {
        fromSelection()
      }
      clear()
    },
    onKeyDown(e) {
      // Sticky: Escape ends the tool, dropping a box in progress. The one-shot tool's Escape is
      // the controller's.
      if (sticky && !!ctx && e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        clear()
        ctx.done()
        return
      }
      // One-shot: Escape drops a drag in progress, so the release that follows adds nothing.
      if (e.key === 'Escape' && start) {
        clear()
        e.preventDefault()
        return
      }
      // The keyboard path for text marks: select text, then Enter.
      if (!!ctx && isViewportEnter(e, ctx.root) && fromSelection()) e.preventDefault()
    },
  }
}
