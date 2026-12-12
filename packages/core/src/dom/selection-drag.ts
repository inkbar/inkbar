// While a mouse drag selects text, the browser places the selection's end by what is under the
// pointer. Over a layer above the text (an annotation, a link, a form field) or over the blank
// space between lines there is no text to find, and the end jumps to the end of the page's text.
// For the length of a mouse press on text that no listener prevented, this module:
//
// - sets `inert` on the layers above each page's text, so the pointer finds the text under them;
// - stretches an empty element (`data-ink-text-end`) under each selected layer's spans and keeps
//   it beside the selection's moving end, so that blank space resolves to where the selection
//   already ends;
// - when the pointer moves over blank space past the start or the end of the nearest run of
//   text, puts that element before or after the run first, so the selection ends at the start
//   or the end of that line. The same happens on a move that reaches blank space before the
//   element was placed at all: a drag that jumps there in one move would otherwise find it
//   unselectable and select nothing.
//
// A press on blank space is not handled: the browser places the selection's start before any
// listener can move the element.
//
// The element is structural and styled inline: `position:absolute; inset:100% 0 0` (no height)
// at rest, `top:0` while stretched.

const LAYER = '[data-ink-text-layer]'
const END = '[data-ink-text-end]'
const BASE =
  'position:absolute;inset:100% 0 0;z-index:0;transform:none;cursor:default;user-select:none;'

/** The layer's own end element, made on first use: a remount of the layer's spans drops it. */
function endOf(layer: Element): HTMLElement {
  const found = layer.querySelector<HTMLElement>(END)
  if (found) return found
  const end = layer.ownerDocument.createElement('div')
  end.dataset.inkTextEnd = ''
  end.setAttribute('role', 'presentation')
  end.style.cssText = BASE
  layer.append(end)
  return end
}

/** A run of text's box, against its layer's top left corner. */
interface RunBox {
  span: Element
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Whether the text in `span` runs towards smaller coordinates along `axis` (a page turned
 * half way round, or a quarter turn that reads upwards). Read from where its first and last
 * characters sit; a run of one character reads the usual way.
 */
function reversed(span: Element, axis: 'x' | 'y'): boolean {
  const text = span.firstChild
  if (!text || text.nodeType !== Node.TEXT_NODE) return false
  const length = (text as Text).length
  if (length < 2) return false
  const range = span.ownerDocument.createRange()
  const centre = (offset: number): number => {
    range.setStart(text, offset)
    range.setEnd(text, offset + 1)
    const r = range.getBoundingClientRect()
    return axis === 'x' ? r.left + r.width / 2 : r.top + r.height / 2
  }
  return centre(length - 1) < centre(0)
}

/**
 * A range's client rects without the box of a stretched end element, which a range that
 * reaches it counts as selected.
 */
export function rangeRects(range: Range, layer: Element): DOMRect[] {
  const rects = [...range.getClientRects()]
  const end = layer.querySelector(END)
  if (!end || !range.intersectsNode(end)) return rects
  const box = end.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return rects
  const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.5
  return rects.filter(
    (r) =>
      !(
        same(r.left, box.left) &&
        same(r.top, box.top) &&
        same(r.width, box.width) &&
        same(r.height, box.height)
      )
  )
}

/**
 * Keeps a mouse drag that selects text in `root` from running to the end of the page's text
 * when the pointer is over a layer above the text or over blank space. Returns its teardown.
 */
export function guardSelectionDrag(root: HTMLElement): () => void {
  const doc = root.ownerDocument
  const view = doc.defaultView ?? window
  /** A mouse press that selects text is under way. */
  let pressed = false
  /** The layers this press made inert. */
  const inerted = new Set<HTMLElement>()
  /** The text layers whose end element is stretched. */
  const stretched = new Set<Element>()
  /** Each layer's runs of text, measured once per press and layer box. */
  const measured = new Map<Element, { key: string; runs: RunBox[] }>()

  const layers = (): Element[] => [...root.querySelectorAll(LAYER)]

  /** Makes the layers above each mounted page's text inert, pages mounted mid-drag included. */
  const cover = (): void => {
    for (const layer of layers()) {
      for (const el of layer.parentElement?.children ?? []) {
        if (!(el instanceof HTMLElement) || el === layer) continue
        if (el.matches('[data-ink-canvas-layer]') || el.inert) continue
        el.inert = true
        inerted.add(el)
      }
    }
  }

  const stretch = (layer: Element): HTMLElement => {
    const end = endOf(layer)
    end.style.top = '0'
    stretched.add(layer)
    return end
  }

  const rest = (layer: Element): void => {
    stretched.delete(layer)
    const end = layer.querySelector<HTMLElement>(END)
    if (!end) return
    end.style.cssText = BASE
    // Back to the end of the layer. A selection boundary inside it moves to where it stood.
    if (end.parentElement !== layer || end.nextSibling) layer.append(end)
  }

  const release = (): void => {
    pressed = false
    for (const el of inerted) el.inert = false
    inerted.clear()
    for (const layer of [...stretched]) rest(layer)
    measured.clear()
  }

  /** The layer's runs of text and their boxes, read again when the layer moves or resizes. */
  const runsOf = (layer: Element): { runs: RunBox[]; left: number; top: number } => {
    const box = layer.getBoundingClientRect()
    const key = `${box.width}x${box.height}:${layer.childElementCount}`
    let held = measured.get(layer)
    if (held?.key !== key) {
      const runs: RunBox[] = []
      for (const span of layer.children) {
        if (span.matches(END) || !span.firstChild) continue
        const r = span.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) continue
        runs.push({
          span,
          left: r.left - box.left,
          top: r.top - box.top,
          right: r.right - box.left,
          bottom: r.bottom - box.top,
        })
      }
      held = { key, runs }
      measured.set(layer, held)
    }
    return { runs: held.runs, left: box.left, top: box.top }
  }

  /**
   * The run of text nearest a client point in `layer`, and where the point stands against it:
   * `before` its first character, `after` its last, or `beside` it (above or below the line),
   * then with the half of the run the point is nearer.
   */
  const nearest = (
    layer: Element,
    clientX: number,
    clientY: number
  ):
    | { span: Element; side: 'before' | 'after' | 'beside'; firstHalf: boolean }
    | undefined => {
    const { runs, left, top } = runsOf(layer)
    const x = clientX - left
    const y = clientY - top
    // A run level with the point (the point is in the band its line covers) wins over a
    // nearer run on another line: past the end of a short line, that line is the one meant.
    let best: RunBox | undefined
    let least = Infinity
    let bestLevel = false
    for (const run of runs) {
      const dx = Math.max(run.left - x, 0, x - run.right)
      const dy = Math.max(run.top - y, 0, y - run.bottom)
      const level = run.right - run.left >= run.bottom - run.top ? dy === 0 : dx === 0
      const d = dx * dx + dy * dy
      if (level === bestLevel ? d < least : level) {
        least = d
        best = run
        bestLevel = level
      }
    }
    if (!best) return undefined
    // The longer side of the box is the way the text runs.
    const axis = best.right - best.left >= best.bottom - best.top ? 'x' : 'y'
    const [from, to, at] =
      axis === 'x' ? [best.left, best.right, x] : [best.top, best.bottom, y]
    const back = reversed(best.span, axis)
    const firstHalf = at < (from + to) / 2 !== back
    if (at < from) return { span: best.span, side: back ? 'after' : 'before', firstHalf }
    if (at > to) return { span: best.span, side: back ? 'before' : 'after', firstHalf }
    return { span: best.span, side: 'beside', firstHalf }
  }

  /** Puts the focus layer's end element beside the span that holds the selection's focus. */
  const follow = (sel: Selection): void => {
    const focus = sel.focusNode
    const held = focus?.nodeType === Node.TEXT_NODE ? focus.parentNode : focus
    if (!(held instanceof Element) || held.matches(`${LAYER}, ${END}`)) return
    const layer = held.closest(LAYER)
    if (!layer || !root.contains(layer)) return
    const end = stretch(layer)
    const range = sel.getRangeAt(0)
    const backward =
      !sel.isCollapsed &&
      range.startContainer === focus &&
      range.startOffset === sel.focusOffset
    let span = held
    let before = backward
    if (!backward && sel.focusOffset === 0) {
      // The selection ends before this span: the end element goes after the text before it.
      let earlier = span.previousElementSibling
      while (earlier && (earlier === end || earlier.childNodes.length === 0))
        earlier = earlier.previousElementSibling
      if (earlier) span = earlier
      else before = true
    }
    if (before) {
      if (span.previousSibling !== end) span.before(end)
    } else if (span.nextSibling !== end) span.after(end)
    end.style.userSelect = 'text'
  }

  const onSelectionChange = (): void => {
    if (!pressed) return
    cover()
    const sel = view.getSelection()
    if (!sel || sel.rangeCount === 0) return
    for (const layer of layers()) {
      let active = false
      for (let i = 0; i < sel.rangeCount && !active; i++)
        active = sel.getRangeAt(i).intersectsNode(layer)
      if (active) stretch(layer)
    }
    follow(sel)
  }

  /** A press on text that the page left to the browser starts a selection. */
  const onDown = (e: MouseEvent): void => {
    if (e.button !== 0) return
    release()
    if (e.defaultPrevented || !(e.target instanceof Element)) return
    const layer = e.target.closest(LAYER)
    if (!layer || !root.contains(layer)) return
    pressed = true
    cover()
    stretch(layer)
  }

  /**
   * A move over blank space, before the browser places the selection's end for it: the end
   * element goes before or after the nearest run of text when the pointer is past its start
   * or its end. Beside a run (between lines) the element stays where the selection ends,
   * unless nothing placed it yet in this press: then it goes to the nearer end of the run.
   */
  const onMove = (e: MouseEvent): void => {
    if (!pressed || !(e.target instanceof Element)) return
    const layer = e.target.closest(LAYER)
    if (!layer || !root.contains(layer)) return
    // On a run of text the browser finds the character itself.
    if (e.target !== layer && !e.target.matches(END)) return
    const at = nearest(layer, e.clientX, e.clientY)
    if (!at) return
    const end = endOf(layer)
    const placed = stretched.has(layer) && end.style.userSelect === 'text'
    if (at.side === 'beside' && placed) return
    const before = at.side === 'beside' ? at.firstHalf : at.side === 'before'
    stretch(layer)
    if (before) {
      if (at.span.previousSibling !== end) at.span.before(end)
    } else if (at.span.nextSibling !== end) at.span.after(end)
    end.style.userSelect = 'text'
  }

  const onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') release()
  }

  // On the window, after the page's own listeners: a press one of them prevented selects
  // nothing. The move and the release are captured there: the move runs before the browser
  // extends the selection for it, the release before the listeners that read the selection.
  view.addEventListener('mousedown', onDown)
  view.addEventListener('mousemove', onMove, true)
  view.addEventListener('pointerup', onUp, true)
  view.addEventListener('pointercancel', onUp, true)
  view.addEventListener('blur', release)
  doc.addEventListener('selectionchange', onSelectionChange)

  return () => {
    release()
    view.removeEventListener('mousedown', onDown)
    view.removeEventListener('mousemove', onMove, true)
    view.removeEventListener('pointerup', onUp, true)
    view.removeEventListener('pointercancel', onUp, true)
    view.removeEventListener('blur', release)
    doc.removeEventListener('selectionchange', onSelectionChange)
  }
}
