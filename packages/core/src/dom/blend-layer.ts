// The drawings Inkbar puts onto the page with a blend: one layer per page, between the page
// content (canvas, text layer, a mask's dimming) and the annotation overlay. The overlay is a
// stacking context of its own, so a blend inside it would mix only with the overlay's other
// annotations, never with the page: text markup the file drew with `Multiply` is drawn here
// instead, one SVG per annotation, each with its blend, and the overlay keeps its element for
// hits, the selection and the comment marker.
//
// The layer is in the page only while it draws something. Inline styles and attributes are
// structural: it is `position:absolute; left:0; top:0; pointer-events:none` at the page's CSS
// size, and makes no stacking context of its own, so its drawings mix with the page under it.
import { multiplied } from '../model/annotations/drawing/describe'

import { drawingFor } from './drawing-context'
import { paintItems } from './drawing-svg'

import type { PageTransform } from './transform'
import type { Annotation } from '../model/annotations/types'

const SVG = 'http://www.w3.org/2000/svg'

export interface BlendLayer {
  /** The layer's element while it is in the page: only while it draws something. */
  attached(): HTMLElement | undefined
  /**
   * Draws each of `list` at `t`, multiplied, in this order, through `attempt`, which says whether
   * it drew: one that did not is left empty. Drops the rest.
   */
  update(
    list: readonly Annotation[],
    t: PageTransform,
    attempt: (a: Annotation, draw: () => void) => boolean
  ): void
  destroy(): void
}

/** The page's blend layer: its element goes into `host` just before `before`, the overlay. */
export function createBlendLayer(host: HTMLElement, before: Node): BlendLayer {
  const doc = host.ownerDocument
  const element = doc.createElement('div')
  element.className = 'ink-blend-layer'
  element.dataset.inkBlendLayer = ''
  element.setAttribute('aria-hidden', 'true')
  element.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;'
  /** Each drawn annotation's SVG, with what it was drawn from. */
  const drawn = new Map<string, { a: Annotation; t: PageTransform; svg: SVGSVGElement }>()

  return {
    attached: () => (element.parentNode === host ? element : undefined),
    update(list, t, attempt) {
      if (list.length === 0) element.remove()
      else if (element.parentNode !== host || element.nextSibling !== before)
        host.insertBefore(element, before)
      element.style.width = `${t.cssWidth}px`
      element.style.height = `${t.cssHeight}px`
      const ids = new Set(list.map((a) => a.id))
      for (const [id, entry] of drawn) {
        if (ids.has(id)) continue
        entry.svg.remove()
        drawn.delete(id)
      }
      let next = element.firstElementChild
      for (const a of list) {
        let entry = drawn.get(a.id)
        if (!entry || entry.a !== a || entry.t !== t) {
          const svg = entry?.svg ?? doc.createElementNS(SVG, 'svg')
          if (!attempt(a, () => paint(svg, a, t))) svg.replaceChildren()
          entry = { a, t, svg }
          drawn.set(a.id, entry)
        }
        if (entry.svg === next) next = next.nextElementSibling
        else element.insertBefore(entry.svg, next)
      }
    },
    destroy() {
      element.remove()
      drawn.clear()
    },
  }
}

/** `a`'s drawing, multiplied, across the whole page: empty when it has none. */
function paint(svg: SVGSVGElement, a: Annotation, t: PageTransform): void {
  svg.replaceChildren()
  svg.removeAttribute('style')
  svg.setAttribute('aria-hidden', 'true')
  svg.dataset.annotation = a.id
  svg.setAttribute('width', String(t.cssWidth))
  svg.setAttribute('height', String(t.cssHeight))
  svg.setAttribute('viewBox', `0 0 ${t.cssWidth} ${t.cssHeight}`)
  const drawing = drawingFor(a, t)
  if (drawing)
    paintItems(svg, multiplied(drawing), t, {
      left: 0,
      top: 0,
      width: t.cssWidth,
      height: t.cssHeight,
    })
  svg.style.position = 'absolute'
  svg.style.left = '0'
  svg.style.top = '0'
}
