// While a mouse drag selects text, the browser places the selection's end by what is under the
// pointer. Over a layer above the text (an annotation, a link, a form field) or over the blank
// space between lines there is no text to find, and the end jumps to the end of the page's text.
// For the length of a mouse press on text that no listener prevented, this module:
//
// - sets `inert` on the layers above each page's text, so the pointer finds the text under them;
// - stretches an empty element (`data-ink-text-end`) under each selected layer's spans and keeps
//   it beside the selection's moving end, so that blank space resolves to where the selection
//   already ends.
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

  const onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') release()
  }

  // On the window, after the page's own listeners: a press one of them prevented selects
  // nothing. The release is captured there, so it runs before the listeners that read the
  // selection.
  view.addEventListener('mousedown', onDown)
  view.addEventListener('pointerup', onUp, true)
  view.addEventListener('pointercancel', onUp, true)
  view.addEventListener('blur', release)
  doc.addEventListener('selectionchange', onSelectionChange)

  return () => {
    release()
    view.removeEventListener('mousedown', onDown)
    view.removeEventListener('pointerup', onUp, true)
    view.removeEventListener('pointercancel', onUp, true)
    view.removeEventListener('blur', release)
    doc.removeEventListener('selectionchange', onSelectionChange)
  }
}
