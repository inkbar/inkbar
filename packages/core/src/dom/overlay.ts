// Inline styles here are structural or geometric only: the container is
// `position:absolute; inset:0; pointer-events:none` so it covers the page without eating
// events, and each annotation element is `position:absolute` with `left/top/width/height`
// from `annotationBox` (stroked paths padded once by their stroke, and thin ones by their wider
// hit twin), or from
// `PageTransform.toCssRect(a.rect)` for custom elements. Hit-testing
// follows the drawn shape, not the box: elements are `pointer-events:none` and their shapes
// opt back in (overlay-render.ts), so a press beside a shape still reaches the text layer.
// Edit handles (`.ink-handle[data-handle]`, none on a pinned annotation) are 8px `position:absolute;
// pointer-events:auto` boxes on the element's corners or a line's ends, placed with
// left/top; their look is the theme's.
// Custom elements are the exception and stay `pointer-events:auto`: the host draws them and
// only it knows their shape. Every visual (colour, opacity, stroke, fill) is an SVG
// attribute with the same inline style, or a theme hook.
import { freeTextBox } from '../model/annotations/callout'
import { asShown, dimmingMask, readingOrder } from '../model/annotations/drawing/describe'
import {
  hasCallout,
  hasCornerHandles,
  hasEdgeHandles,
  hasRectGeometry,
  isTextMarkup,
  keepsAspect,
  resizedBox,
  resizedRect,
  translated,
} from '../model/annotations/edit'
import { isProduction } from '../model/env'

import { createBlendLayer } from './blend-layer'
import { canEditFreeText, editFreeTextIn, editorFor } from './freetext-editor'
import { createLoupeLayer } from './loupe-layer'
import { createMaskLayer } from './mask-layer'
import { ENGLISH, type MessageState } from './messages-state'
import {
  annotationBox,
  handleBox,
  freeTextLocalBox,
  hasComment,
  renderAnnotationContent,
  renderHitArea,
  syncHandles,
  type HandleSpec,
} from './overlay-render'
import { onPage, paintedOnCanvas } from './painted'
import { fileLockSentence } from './ui'
import { createUndrawnGuard } from './undrawn'

import type { MarkFocus } from './mark-focus'
import type { InkMessages } from '../messages'
import type { PageTransform } from './transform'
import type { AnnotationStore } from '../model/annotations/store'
import type { Annotation } from '../model/annotations/types'
import type { InkDocument } from '../model/document'
import type { Point } from '../model/geometry'
import type { Readable } from '../model/readable'

export interface OverlayOptions {
  host: HTMLElement
  /** 0-based page index this overlay shows. */
  page: number
  store: AnnotationStore
  transform: PageTransform
  /** Called when an annotation is clicked, or activated with Enter or Space. */
  onActivate?(id: string): void
  /** Return true to render only the positioned shell; the host (e.g. a Vue slot) fills it. */
  isCustom?(annotation: Annotation): boolean
  /**
   * The document the page belongs to. Loupes magnify its page content; without it they show
   * only their rim.
   */
  document?: InkDocument
  /** Fixed device pixel ratio for loupes; `window.devicePixelRatio` when omitted. */
  devicePixelRatio?: number
  /**
   * The app's own data attributes, classes and description for an annotation's element, read
   * whenever the annotations change and on `redecorate`. Core's own attributes and `ink-`
   * classes win over them.
   */
  decorate?: DecorateAnnotation
  /** The words the elements are labelled with; English when omitted. */
  messages?: Readable<MessageState>
  /**
   * What the page canvas on screen paints besides what the file's annotations say. `onCanvas`:
   * a lifted annotation whose file copy is still on the canvas until a render without it lands.
   * Like an embedded annotation, each gets a hit area and no paint (and dims nothing) while it
   * holds; a loupe's lens renders out of sight meanwhile, so it shows with its rim. `leftOut`: a
   * file annotation whose copy the canvas on screen leaves out, which the overlay draws until a
   * render that paints it lands. The overlay draws again when `subscribe` calls back.
   */
  canvasCopies?: CanvasCopies
  /**
   * Who sets the elements' `tabIndex`. `'tab'` (the default): the overlay, each element a Tab
   * stop. `'roving'` and `'none'`: the viewer's mark focus controller (`mark-focus.ts`), which
   * also owns ArrowUp and ArrowDown and where focus goes when a focused element goes away.
   */
  markFocus?: Readable<MarkFocus>
}

/** @internal What the page canvas on screen paints, and leaves out, of the file's annotations. */
export interface CanvasCopies {
  onCanvas(a: Annotation): boolean
  leftOut?(a: Annotation): boolean
  subscribe(fn: () => void): () => void
}

/** No annotation drawn in place of the file's copy. */
const NONE: ReadonlySet<string> = new Set()

/**
 * Data attributes, classes, a description and a title an app adds to an annotation's element,
 * to style, find or explain its own marks. Each `data` key is written as `data-<key>`.
 */
export interface AnnotationDecoration {
  /** Written as data-<key>; keys are lower-case kebab (/^[a-z][a-z0-9-]*$/). */
  data?: Readonly<Record<string, string>>
  classes?: readonly string[]
  /**
   * Extra words screen readers announce after the element's label, such as "Needs review".
   * Written as `aria-description`.
   */
  description?: string
  /**
   * Words pointer users see when they hover the annotation, such as who made it. Written as
   * `title`. An annotation the viewer will not move or restyle keeps its own title, which says
   * why.
   */
  title?: string
}

/** Returns the decoration for an annotation's element, or undefined for none. */
export type DecorateAnnotation = (
  annotation: Annotation
) => AnnotationDecoration | undefined

export interface Overlay {
  readonly element: HTMLElement
  /** Repositions every element and redraws content for a new zoom or rotation. */
  update(transform: PageTransform): void
  elementFor(id: string): HTMLElement | undefined
  /** Runs `decorate` again for every element, for when its output changed but no annotation did. */
  redecorate(): void
  destroy(): void
}

type State = 'idle' | 'hover' | 'selected'

/** A text position: a node and an offset in it. */
interface Caret {
  node: Node
  offset: number
}

/** Pointer travel, CSS px, within which a press on text markup is still a click. */
const CLICK_SLOP = 3
/** Longest press, ms, that still counts as a click on text markup. */
const CLICK_MS = 500

/** Arrow keys as user-space unit steps (y grows upwards). */
const ARROW_STEPS: Record<string, { x: number; y: number }> = {
  ArrowRight: { x: 1, y: 0 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowUp: { x: 0, y: 1 },
  ArrowDown: { x: 0, y: -1 },
}

/** Stops the click the browser sends after the release under way, if one comes. */
function swallowClick(view: Window): void {
  const stop = (e: Event): void => {
    e.stopPropagation()
    e.preventDefault()
  }
  view.addEventListener('click', stop, { capture: true, once: true })
  // The click, when there is one, comes before this timer.
  view.setTimeout(() => view.removeEventListener('click', stop, { capture: true }), 0)
}

/** What a host puts in a custom element that takes presses of its own. */
const CONTROL =
  'a[href], button, input, select, textarea, summary, label, [tabindex], [role="button"], ' +
  '[role="link"], [contenteditable]:not([contenteditable="false"])'

/** True for a target on or in a control inside `node`, the annotation's own element. */
function onControl(target: EventTarget | null, node: HTMLElement): boolean {
  if (!(target instanceof Element)) return false
  const control = target.closest(CONTROL)
  return control !== null && control !== node && node.contains(control)
}

function ariaLabel(a: Annotation, m: InkMessages): string {
  const t = m.annotations
  const base =
    a.subject === 'Signature' && (a.type === 'ink' || a.type === 'stamp')
      ? t.signature
      : t[a.type]
  const named = hasComment(a) ? t.withComment({ name: base }) : base
  return a.author ? t.byAuthor({ name: named, author: a.author }) : named
}

/** A decoration's data key: lower-case kebab, as written after `data-`. */
const DECORATION_KEY = /^[a-z][a-z0-9-]*$/

/**
 * `data-*` keys core writes on an annotation element or inside it; a decoration cannot set
 * them. `data-ink-*` is core's too.
 */
const RESERVED_DATA = new Set([
  'annotation',
  'type',
  'source',
  'locked',
  'state',
  'custom',
  'handle',
  'framed',
  'align',
  'bubble',
  'border',
  'icon',
  'ending',
])

/** Skipped decoration keys and classes already warned about. */
const warnedDecorations = new Set<string>()

function warnDecoration(what: string, why: string): void {
  if (isProduction() || warnedDecorations.has(what)) return
  warnedDecorations.add(what)
  console.warn(`[inkbar] annotation decoration: skipped ${what}: ${why}`)
}

/** What a decoration applied to an element last time, to take off what the next drops. */
interface Applied {
  data: Set<string>
  classes: Set<string>
  description: boolean
}

function usableData(key: string): boolean {
  if (!DECORATION_KEY.test(key)) {
    warnDecoration(`data key "${key}"`, 'keys are lower-case kebab')
    return false
  }
  if (RESERVED_DATA.has(key) || key === 'ink' || key.startsWith('ink-')) {
    warnDecoration(`data key "${key}"`, 'core sets it')
    return false
  }
  return true
}

function usableClass(name: string): boolean {
  if (name.startsWith('ink-')) {
    warnDecoration(`class "${name}"`, "`ink-` classes are core's")
    return false
  }
  // classList rejects empty and whitespace tokens.
  if (name === '' || /\s/.test(name)) {
    warnDecoration(`class "${name}"`, 'not a single class name')
    return false
  }
  return true
}

function setFlag(node: HTMLElement, key: string, on: boolean): void {
  if (on) node.dataset[key] = ''
  else delete node.dataset[key]
}

export function createOverlay(opts: OverlayOptions): Overlay {
  const { store, page } = opts
  const messages = opts.messages ?? ENGLISH
  const doc = opts.host.ownerDocument
  let transform = opts.transform
  const root = doc.createElement('div')
  root.className = 'ink-overlay'
  root.dataset.inkOverlay = ''
  root.style.cssText = 'position:absolute;inset:0;pointer-events:none;'
  opts.host.append(root)

  const elements = new Map<string, HTMLElement>()
  const blends = createBlendLayer(opts.host, root)
  // The mask's dimming goes under the blend layer, which goes under the overlay.
  const masks = createMaskLayer(opts.host, () => blends.attached() ?? root)
  const loupes = opts.document
    ? createLoupeLayer({
        document: opts.document,
        ...(opts.devicePixelRatio === undefined
          ? {}
          : { devicePixelRatio: opts.devicePixelRatio }),
      })
    : undefined
  /** What each element's content was last drawn from; absent when it has none of ours. */
  const drawn = new Map<string, { a: Annotation; t: PageTransform; canvas: boolean }>()
  /** The file's annotations Inkbar draws in place of the file's copy (`_takenOver`). */
  const takenOver = (): ReadonlySet<string> => opts.document?._takenOver.get() ?? NONE
  /** Whether the page canvas paints `a`, so the overlay gives it only a hit area. */
  const onCanvas = (a: Annotation): boolean =>
    paintedOnCanvas(a, takenOver(), opts.canvasCopies)
  /** The file's annotations whose drawing an edit changed (`_redrawn`). */
  const redrawn = (): ReadonlySet<string> => opts.document?._redrawn.get() ?? NONE
  /** The file's text markup whose redraw multiplies (`_multiplied`). */
  const multipliedIds = (): ReadonlySet<string> =>
    opts.document?._multiplied.get() ?? NONE
  /**
   * Whether the blend layer draws `a`, so the overlay gives it only a hit area: the file's text
   * markup drawn with `Multiply`, once Inkbar draws it in place of the file's copy.
   */
  const blended = (a: Annotation): boolean =>
    a.source === 'pdf' && !onCanvas(a) && multipliedIds().has(a.id)
  /** `a` as the overlay places and draws it: a file note it draws, in its icon box. */
  const drawnAs = (a: Annotation): Annotation => (onCanvas(a) ? a : asShown(a, redrawn()))
  const hovered = new Set<string>()
  /** The decoration each element last got, so a later one can drop what it no longer has. */
  const decorated = new WeakMap<HTMLElement, Applied>()
  let order: string[] = []
  let destroyed = false
  const roving = (): boolean => (opts.markFocus?.get() ?? 'tab') !== 'tab'

  function stateOf(id: string, selected: ReadonlySet<string>): State {
    if (selected.has(id)) return 'selected'
    return hovered.has(id) ? 'hover' : 'idle'
  }

  function applyState(node: HTMLElement, id: string): void {
    const selected = new Set(store.selection.get())
    const anyHere = order.some((x) => selected.has(x))
    const state = stateOf(id, selected)
    node.dataset.state = state
    node.setAttribute('aria-pressed', String(state === 'selected'))
    if (!roving()) node.tabIndex = !anyHere || state === 'selected' ? 0 : -1
    const a = store.get(id)
    // A pinned annotation (a signature filling its field) is selected to be deleted, never
    // moved or resized.
    syncHandles(
      node,
      a &&
        store.canEdit(a) &&
        !store._isPinned(id) &&
        state === 'selected' &&
        editsSelection(a.type)
        ? handleSpec(node, a)
        : { kind: 'none' }
    )
  }

  /** `handleBox` relative to an element at `left`,`top`. */
  function handleLocalBox(a: Annotation, left: number, top: number) {
    const box = handleBox(a, transform)
    return {
      left: box.left - left,
      top: box.top - top,
      width: box.width,
      height: box.height,
    }
  }

  /**
   * Line ends for a line, corners for what a corner drag resizes (a free text's on its text
   * box), plus the tip for a callout, else none.
   */
  function handleSpec(node: HTMLElement, a: Annotation): HandleSpec {
    const left = parseFloat(node.style.left) || 0
    const top = parseFloat(node.style.top) || 0
    if (a.type === 'line') {
      const local = (p: Point): Point => {
        const c = transform.toCss(p)
        return { x: c.x - left, y: c.y - top }
      }
      return { kind: 'ends', start: local(a.start), end: local(a.end) }
    }
    if (!hasCornerHandles(a)) return { kind: 'none' }
    const corners =
      a.type === 'freetext'
        ? { kind: 'corners' as const, ...freeTextLocalBox(a, transform) }
        : {
            kind: 'corners' as const,
            // On the drawn shape, inside the padding its hit area may add.
            ...handleLocalBox(a, left, top),
            edges: hasEdgeHandles(a),
          }
    if (!hasCallout(a)) return corners
    const tip = transform.toCss(a.callout[0])
    return { ...corners, tail: { x: tip.x - left, y: tip.y - top } }
  }

  /**
   * True while the tool controller marks the tool root (an ancestor) with a select tool,
   * `data-ink-tool="select"` or `"select-text"`, or with `data-ink-made`: what a creation tool
   * just made can be moved and resized too. So can a type the active tool edits, listed in
   * `data-ink-edits`.
   */
  function editsSelection(type: Annotation['type']): boolean {
    const root = opts.host.closest('[data-ink-tool]')
    const tool = root?.getAttribute('data-ink-tool')
    return (
      tool === 'select' ||
      tool === 'select-text' ||
      root?.hasAttribute('data-ink-made') === true ||
      root?.getAttribute('data-ink-edits')?.split(' ').includes(type) === true
    )
  }
  // Re-sync handles on a tool switch. The controller's root is normally the viewport
  // container; pages can mount before the controller marks it, so fall back to that.
  const toolRoot =
    opts.host.closest('[data-ink-tool]') ?? opts.host.closest('[data-ink-viewport]')
  const Observer = doc.defaultView?.MutationObserver
  let toolObserver: MutationObserver | undefined
  if (toolRoot && Observer) {
    toolObserver = new Observer(() => {
      if (destroyed) return
      for (const [id, node] of elements) applyState(node, id)
    })
    toolObserver.observe(toolRoot, {
      attributes: true,
      attributeFilter: ['data-ink-tool', 'data-ink-made', 'data-ink-edits'],
    })
  }

  function applyAttributes(node: HTMLElement, a: Annotation): void {
    node.dataset.type = a.type
    node.dataset.source = a.source
    setFlag(node, 'locked', !store.canEdit(a))
    setFlag(node, 'inkPinned', store._isPinned(a.id))
    node.setAttribute('aria-label', ariaLabel(a, messages.get().messages))
    applyDecoration(node, a)
  }

  /** The title each element's decoration asked for. */
  const titles = new WeakMap<HTMLElement, string>()

  /**
   * A file annotation the viewer will not move or restyle says why as its title, which pointer
   * users see on hover and screen readers announce as its description. The others show the
   * title their decoration gives, if any.
   */
  function applyTitle(node: HTMLElement, a: Annotation, m: InkMessages): void {
    const sentence = !store.canEdit(a)
      ? fileLockSentence(a, m, store.canRemove(a), {
          hostRendered: opts.isCustom?.(a) === true,
        })
      : undefined
    const title = sentence ?? titles.get(node)
    if (title === undefined) node.removeAttribute('title')
    else if (node.title !== title) node.title = title
  }

  /**
   * The app's data attributes, classes, description and title, from `decorate`; a throw adds
   * none. The element's title follows.
   */
  function applyDecoration(node: HTMLElement, a: Annotation): void {
    let decoration: AnnotationDecoration | undefined
    try {
      decoration = opts.decorate?.(a)
    } catch (error) {
      console.error(error)
    }
    if (decoration?.title) titles.set(node, decoration.title)
    else titles.delete(node)
    applyTitle(node, a, messages.get().messages)
    const prev = decorated.get(node)
    if (!decoration && !prev) return
    const next: Applied = { data: new Set(), classes: new Set(), description: false }
    for (const [key, value] of Object.entries(decoration?.data ?? {})) {
      if (!usableData(key)) continue
      node.setAttribute(`data-${key}`, value)
      next.data.add(key)
    }
    for (const name of decoration?.classes ?? []) {
      if (!usableClass(name)) continue
      node.classList.add(name)
      next.classes.add(name)
    }
    if (decoration?.description) {
      node.setAttribute('aria-description', decoration.description)
      next.description = true
    } else if (prev?.description) node.removeAttribute('aria-description')
    for (const key of prev?.data ?? [])
      if (!next.data.has(key)) node.removeAttribute(`data-${key}`)
    for (const name of prev?.classes ?? [])
      if (!next.classes.has(name)) node.classList.remove(name)
    decorated.set(node, next)
  }

  function applyGeometry(node: HTMLElement, a: Annotation): void {
    // Custom elements hold host content laid out against the annotation's own rect.
    const box =
      opts.isCustom?.(a) === true
        ? transform.toCssRect(a.rect)
        : annotationBox(drawnAs(a), transform)
    node.style.left = `${box.left}px`
    node.style.top = `${box.top}px`
    node.style.width = `${box.width}px`
    node.style.height = `${box.height}px`
  }

  const guard = createUndrawnGuard()

  function applyContent(node: HTMLElement, a: Annotation): void {
    const custom = opts.isCustom?.(a) === true
    setFlag(node, 'custom', custom)
    node.style.pointerEvents = custom ? 'auto' : 'none'
    // Custom elements are the host's to fill: draw nothing.
    if (custom) {
      loupes?.drop(a.id)
      if (drawn.delete(a.id)) node.replaceChildren()
      return
    }
    // One the canvas or the blend layer paints gets only a hit area here.
    const canvas = onCanvas(a) || blended(a)
    const last = drawn.get(a.id)
    if (last?.a === a && last.t === transform && last.canvas === canvas) return
    const ok = guard.attempt(
      a,
      canvas ? 'could not get a hit area' : 'was left undrawn',
      () => {
        // Annotations the page canvas already shows (the file's own, which the engine draws)
        // get only an invisible hit area.
        if (canvas) renderHitArea(node, blended(a) ? asShown(a, redrawn()) : a, transform)
        else renderAnnotationContent(node, asShown(a, redrawn()), transform)
        // A loupe the canvas still paints renders its lens out of sight meanwhile, so that
        // rim and lens show together when the overlay takes it over.
        if (a.type === 'loupe') loupes?.attach(node, a, transform, canvas)
        else loupes?.drop(a.id)
      }
    )
    if (!ok) {
      // One annotation that cannot be drawn is left empty; the page's others still draw.
      node.replaceChildren()
      loupes?.drop(a.id)
    }
    // A failed annotation stays empty until it or the transform changes.
    drawn.set(a.id, { a, t: transform, canvas })
  }

  /**
   * Opens the in-place editor on a free-text box. False when it cannot be edited: not free text,
   * its text locked (`canEditFreeText`), or host-rendered.
   */
  function edit(id: string): boolean {
    const a = store.get(id)
    const node = elements.get(id)
    if (!node || !canEditFreeText(a, node, store) || opts.isCustom?.(a) === true)
      return false
    if (editorFor(node)) return true
    return (
      editFreeTextIn(store, node, id, transform, {
        label: messages.get().messages.annotations.freetext,
      }) !== undefined
    )
  }

  /** Commits every open editor: before a redraw that would lose it, or teardown. */
  function closeEditors(): void {
    for (const node of elements.values()) editorFor(node)?.close(true)
  }

  function activate(id: string): void {
    store.select([id])
    opts.onActivate?.(id)
  }

  /** The live press on text markup, until its release or cancel. */
  let markupPress: (() => void) | undefined

  /**
   * A press on text markup does nothing yet. A release within `CLICK_SLOP` px and `CLICK_MS`
   * of it selects and activates the markup (with `Shift`, toggles it in the selection); a
   * longer drag selects the text under it instead, from the press point to the pointer, as a
   * drag on the bare text would. Rectangle select claims markup presses before they get here.
   * With `activates` false the release does nothing: the click belongs to the host's content,
   * unless the press became a drag, whose click is stopped.
   */
  function pressMarkup(e: PointerEvent, id: string, activates = true): void {
    // The browser's own selection would start inside the overlay, not the text: drive it here.
    e.preventDefault()
    markupPress?.()
    const view = doc.defaultView
    if (!view) return
    const { clientX: x0, clientY: y0, pointerId, timeStamp: t0 } = e
    // Taken now: a zoom or scroll before the drag starts would put other text under (x0, y0).
    const anchor = caretAt(x0, y0)
    let dragging = false
    const mine = (ev: PointerEvent): boolean => ev.pointerId === pointerId
    const onMove = (ev: PointerEvent): void => {
      if (!mine(ev)) return
      if (ev.buttons === 0) return end()
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) <= CLICK_SLOP) return
      dragging = true
      const focus = caretAt(ev.clientX, ev.clientY)
      if (anchor && focus)
        doc
          .getSelection()
          ?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset)
    }
    const onUp = (ev: PointerEvent): void => {
      if (!mine(ev) || ev.button !== 0) return
      end()
      // The click that follows a drag is not a click on the host's content.
      if (dragging && !activates) swallowClick(view)
      if (
        activates &&
        !dragging &&
        !destroyed &&
        Math.hypot(ev.clientX - x0, ev.clientY - y0) <= CLICK_SLOP &&
        ev.timeStamp - t0 <= CLICK_MS &&
        store.get(id)
      ) {
        if (!(e.shiftKey || ev.shiftKey)) return activate(id)
        // Shift-click adds the markup to the selection, or takes it out.
        const selected = store.selection.get()
        store.select(
          selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
        )
      }
    }
    const onCancel = (ev: PointerEvent): void => {
      if (mine(ev)) end()
    }
    const end = (): void => {
      view.removeEventListener('pointermove', onMove, true)
      view.removeEventListener('pointerup', onUp, true)
      view.removeEventListener('pointercancel', onCancel, true)
      if (markupPress === end) markupPress = undefined
    }
    // Capture on the window: the release still arrives when a tool captured the pointer or a
    // handler on the way stops it.
    view.addEventListener('pointermove', onMove, true)
    view.addEventListener('pointerup', onUp, true)
    view.addEventListener('pointercancel', onCancel, true)
    markupPress = end
  }

  /**
   * The text position under a client point on this page's text layer, looked up with the
   * overlay hidden so the markup on top does not answer instead. None where the point is not
   * on a run of text.
   */
  function caretAt(x: number, y: number): Caret | undefined {
    const visibility = root.style.visibility
    root.style.visibility = 'hidden'
    let caret: Caret | undefined
    try {
      if (typeof doc.caretPositionFromPoint === 'function') {
        const p = doc.caretPositionFromPoint(x, y)
        if (p) caret = { node: p.offsetNode, offset: p.offset }
      } else if (typeof doc.caretRangeFromPoint === 'function') {
        const r = doc.caretRangeFromPoint(x, y)
        if (r) caret = { node: r.startContainer, offset: r.startOffset }
      }
    } finally {
      root.style.visibility = visibility
    }
    // Only text under the point counts. Over blank space the browser answers with the layer,
    // or with the start or end of a line nearby.
    const layer = opts.host.querySelector('[data-ink-text-layer]')
    const span = caret?.node.nodeType === Node.TEXT_NODE ? caret.node.parentElement : null
    if (!caret || !span || !layer?.contains(span)) return undefined
    const box = span.getBoundingClientRect()
    const inside =
      x >= box.left - 1 && x <= box.right + 1 && y >= box.top - 1 && y <= box.bottom + 1
    return inside ? caret : undefined
  }

  function focusAt(index: number): void {
    const id = order[Math.max(0, Math.min(order.length - 1, index))]
    if (id !== undefined) elements.get(id)?.focus()
  }

  /**
   * `Shift+Arrow` moves the annotation 1 pt in user space (`Shift+Alt+Arrow` 10 pt; up is +y).
   * `Ctrl+Shift+Arrow` or `Meta+Shift+Arrow` resizes a rect-shaped one by 1 pt: Right and Down
   * grow it, Left and Up shrink it, keeping its top-left corner. A free text resizes its text
   * box, as its corner handles do. Locked items ignore both.
   * Returns true when the key was one of these chords.
   */
  function onEditKey(e: KeyboardEvent, id: string): boolean {
    const step = ARROW_STEPS[e.key]
    if (!step || !e.shiftKey) return false
    e.preventDefault()
    const a = store.get(id)
    if (!a || !store.canEdit(a) || store._isPinned(id)) return true
    if (e.ctrlKey || e.metaKey) {
      if (a.type === 'freetext')
        store.update(id, resizedBox(a, resizedRect(freeTextBox(a), step.x, -step.y)))
      else if (hasRectGeometry(a))
        store.update(id, { rect: resizedRect(a.rect, step.x, -step.y, keepsAspect(a)) })
      return true
    }
    const by = e.altKey ? 10 : 1
    store.update(id, translated(a, step.x * by, step.y * by))
    return true
  }

  function onKey(e: KeyboardEvent, id: string): void {
    if (onEditKey(e, id)) return
    switch (e.key) {
      case 'Enter':
      case ' ':
        e.preventDefault()
        // Enter on a free-text box edits it in place.
        if (e.key === 'Enter' && edit(id)) store.select([id])
        else activate(id)
        break
      case 'Delete':
      case 'Backspace': {
        // The overlay owns deletion from a focused annotation: it removes that one only, never
        // the rest of the selection. `preventDefault` tells the select tool to stand down.
        e.preventDefault()
        const a = store.get(id)
        if (a && store.canRemove(a)) store.remove(id)
        break
      }
      case 'Escape':
        e.preventDefault()
        store.select([])
        break
      case 'ArrowDown':
      case 'ArrowUp':
        // Roving, the viewer moves between every mark, across pages.
        if (roving()) break
        e.preventDefault()
        focusAt(order.indexOf(id) + (e.key === 'ArrowDown' ? 1 : -1))
        break
      default:
    }
  }

  function create(id: string): HTMLElement {
    const node = doc.createElement('div')
    node.className = 'ink-annotation'
    node.dataset.annotation = id
    node.setAttribute('role', 'button')
    node.style.position = 'absolute'
    node.addEventListener('pointerenter', () => {
      hovered.add(id)
      applyState(node, id)
    })
    node.addEventListener('pointerleave', () => {
      hovered.delete(id)
      applyState(node, id)
    })
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      // Presses in a free-text editor place the caret: they are the editor's.
      if (e.target instanceof Element && e.target.closest('[data-ink-editor]')) return
      // A press on a custom element's own content (a host's button, say) is that content's:
      // no selection, and it bubbles on to the host's delegated handlers.
      if (
        e.target !== node &&
        node.hasAttribute('data-custom') &&
        !(e.target instanceof Element && e.target.closest('[data-handle]'))
      ) {
        // Text markup the host draws still gives a drag to the text under it. The click stays
        // the host's, and so does a press on a control or one the host prevented.
        const a = store.get(id)
        if (a && isTextMarkup(a) && !e.defaultPrevented && !onControl(e.target, node))
          pressMarkup(e, id, false)
        return
      }
      // Text markup waits for the release: a drag across it is a text selection.
      const a = store.get(id)
      if (a && isTextMarkup(a)) {
        pressMarkup(e, id)
        return
      }
      // A tool listening on the page root must not start a drag from this press.
      e.stopPropagation()
      // A form field keeps its keys (Delete edits its text), so a press on an annotation over
      // the fields takes focus from it: Delete then removes the annotation, a signature
      // filling its field included.
      if (doc.activeElement?.closest('[data-ink-form-layer]'))
        node.focus({ preventScroll: true })
      activate(id)
    })
    node.addEventListener('dblclick', (e) => {
      if (e.target instanceof Element && e.target.closest('[data-ink-editor]')) return
      if (edit(id)) e.preventDefault()
    })
    node.addEventListener('keydown', (e) => {
      // Keys typed in descendants (a custom element's buttons and inputs) are theirs.
      if (e.target !== node) return
      onKey(e, id)
    })
    return node
  }

  function render(): void {
    if (destroyed) return
    // Replies show in the thread popover only: no element, hit area or tab stop here, but for
    // one the overlay draws in place of the file's copy.
    const current = onPage(store.list.get(), page, takenOver(), opts.canvasCopies).sort(
      readingOrder
    )
    const ids = new Set(current.map((a) => a.id))
    const active = doc.activeElement
    let focusId = [...elements].find(([, n]) => n === active)?.[0]
    /** The focused element is going away with nothing on this page to take over. */
    let focusRoot = false

    if (focusId !== undefined && !ids.has(focusId) && roving()) {
      // The viewer's mark stop says where focus goes when its mark goes.
      focusId = undefined
    } else if (focusId !== undefined && !ids.has(focusId)) {
      // The focused element is going away: hand focus to the next survivor, else the previous.
      const i = order.indexOf(focusId)
      focusId =
        order.slice(i + 1).find((x) => ids.has(x)) ??
        order
          .slice(0, i)
          .reverse()
          .find((x) => ids.has(x))
      focusRoot = focusId === undefined
    }
    for (const [id, node] of elements) {
      if (ids.has(id)) continue
      // The box is gone (removed elsewhere, or undone): its edit goes with it.
      editorFor(node)?.close(false)
      node.remove()
      loupes?.drop(id)
      elements.delete(id)
      drawn.delete(id)
      guard.forget(id)
      hovered.delete(id)
    }

    // Only what the overlay draws dims the page: the canvas paints an embedded mask already.
    const mask = dimmingMask(current.filter((a) => !onCanvas(a)))
    if (
      !mask ||
      !guard.attempt(mask, 'was left undrawn', () => masks.update(mask, transform))
    )
      masks.update(undefined, transform)

    blends.update(
      current.filter(blended).map((a) => asShown(a, redrawn())),
      transform,
      (a, draw) => guard.attempt(a, 'was left undrawn', draw)
    )

    order = current.map((a) => a.id)
    for (const a of current) {
      let node = elements.get(a.id)
      if (!node) {
        node = create(a.id)
        elements.set(a.id, node)
      }
      applyAttributes(node, a)
      // An open editor owns the element's content and box until it closes, so only its
      // attributes and state follow the store meanwhile.
      if (!editorFor(node)) {
        applyGeometry(node, a)
        applyContent(node, a)
      }
      applyState(node, a.id)
    }

    // DOM order is tab order: keep it in reading order. Moving nodes blurs them, so only
    // re-append when the order actually changed.
    const inDom = [...root.children]
    if (
      inDom.length !== order.length ||
      order.some((id, i) => inDom[i] !== elements.get(id))
    ) {
      for (const id of order) root.append(elements.get(id)!)
    }
    if (focusId !== undefined) {
      const target = elements.get(focusId)
      if (target && doc.activeElement !== target) target.focus({ preventScroll: true })
    } else if (focusRoot) {
      // Last one on the page: back to the scroll element (as the popovers do), not <body>.
      const scroll = opts.host.closest<HTMLElement>('[data-ink-viewport]')
      if (scroll) {
        // A container the host did not make focusable still takes focus from script.
        if (!scroll.hasAttribute('tabindex')) scroll.tabIndex = -1
        scroll.focus({ preventScroll: true })
      }
    }
  }

  const offList = store.list.subscribe(render)
  const offCopies = opts.canvasCopies?.subscribe(render)
  const offTakenOver = opts.document?._takenOver.subscribe(render)
  const offSelection = store.selection.subscribe(() => {
    for (const [id, node] of elements) applyState(node, id)
  })
  // A switch of who owns the tab indexes: 'tab' takes them back as the selection says.
  const offMarkFocus = opts.markFocus?.subscribe(() => {
    if (destroyed) return
    for (const [id, node] of elements) applyState(node, id)
  })
  const offPinned = store._pinned.subscribe(() => {
    if (destroyed) return
    for (const [id, node] of elements) {
      setFlag(node, 'inkPinned', store._isPinned(id))
      applyState(node, id)
    }
  })
  /** New words: every element and open editor is relabelled in place. */
  const offMessages = messages.subscribe(({ messages: m }) => {
    if (destroyed) return
    for (const [id, node] of elements) {
      const a = store.get(id)
      if (!a) continue
      node.setAttribute('aria-label', ariaLabel(a, m))
      applyTitle(node, a, m)
    }
    for (const field of root.querySelectorAll('[data-ink-editor]'))
      field.setAttribute('aria-label', m.annotations.freetext)
  })
  render()

  return {
    element: root,
    update(next) {
      // An editor is laid out for one zoom and rotation: a change to either commits it first
      // (focus moves to its box). Any other relayout leaves it open.
      if (next.zoom !== transform.zoom || next.rotation !== transform.rotation)
        closeEditors()
      transform = next
      render()
    },
    elementFor: (id) => elements.get(id),
    redecorate() {
      if (destroyed) return
      for (const [id, node] of elements) {
        const a = store.get(id)
        if (a) applyDecoration(node, a)
      }
    },
    destroy() {
      if (destroyed) return
      closeEditors()
      destroyed = true
      markupPress?.()
      offList()
      offCopies?.()
      offTakenOver?.()
      offSelection()
      offPinned()
      offMarkFocus?.()
      offMessages()
      toolObserver?.disconnect()
      loupes?.destroy()
      masks.destroy()
      blends.destroy()
      root.remove()
      elements.clear()
      drawn.clear()
      hovered.clear()
      order = []
    },
  }
}
