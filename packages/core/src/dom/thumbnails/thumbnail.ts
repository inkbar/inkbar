/*
 * A page thumbnail: one page drawn as a static image at a small size, with the page's live
 * annotations and plugin marks on top. The painter works on any element the caller gives it (a
 * binding's own markup, or `createThumbnail`'s div): it adds a class, `role="img"`, an
 * accessible name, its size and three layers, and `destroy()` takes all of that back off.
 *
 * Nothing renders until the element comes within 200px of the visible area; before that, and
 * while no document is open, the element is a placeholder of the right size. The canvas is the
 * page renderer's, with every form widget drawn as the PDF saved it. The annotations layer
 * paints each annotation from its drawing (a mask's dimming under the others, a loupe's rim but
 * not its lens) and the marks layer copies each plugin mark (rect, class and style), with no
 * handles, hit areas, focus or pointer handling: the layers are inert.
 *
 * Thumbnails ignore the viewer's rotation; only the page's own /Rotate applies.
 */
import { resolveLabel, type Label } from '../../messages'
import {
  asRedrawn,
  asShown,
  dimmingMask,
  multiplied,
} from '../../model/annotations/drawing/describe'
import { drawingFor } from '../drawing-context'
import { paintDrawing } from '../drawing-svg'
import { ENGLISH, type MessageState } from '../messages-state'
import { annotationBox } from '../overlay-render'
import { canvasCopies } from '../page-mount'
import { createPageRenderer, type PageRenderer } from '../page-renderer'
import { onPage, paintedOnCanvas } from '../painted'
import { toCssName } from '../plugins/api/marks'
import { createPageTransform, type PageTransform } from '../transform'
import { createUndrawnGuard } from '../undrawn'
import {
  messagesOf,
  onViewerDestroy,
  pluginHostOf,
  type Viewer,
} from '../viewer/create-viewer'

import type { Annotation } from '../../model/annotations/types'
import type { InkDocument } from '../../model/document'
import type { PageInfo } from '../../model/pages'
import type { Readable } from '../../model/readable'
import type { RecordBase } from '../../model/records'
import type { CanvasCopies } from '../overlay'
import type { PluginHost } from '../plugins/host'

/** Width in CSS pixels when neither `width` nor `height` is given and `--ink-thumbnail-width` is unset. */
export const THUMBNAIL_WIDTH = 120

/** A positive length in px, such as `160px` or `96.5px`. */
const PX = /^\s*(\d+(?:\.\d+)?|\.\d+)px\s*$/i

/**
 * `--ink-thumbnail-width` in CSS pixels as computed on `el` (the token inherits from the root
 * or sidebar that sets it), or null when it is unset. The theme sets no value. Only px values
 * count: another unit, a value of 0 or an element outside a document is as good as unset.
 */
export function thumbnailWidthToken(el: Element | null | undefined): number | null {
  const view = el?.isConnected ? el.ownerDocument.defaultView : null
  if (!view) return null
  const match = PX.exec(
    view.getComputedStyle(el!).getPropertyValue('--ink-thumbnail-width')
  )
  const width = match ? Number(match[1]) : 0
  return width > 0 ? width : null
}

/** Height over width of a placeholder with no page to take its shape from: A4 portrait. */
const PLACEHOLDER_RATIO = Math.SQRT2

/** How far outside the visible area a thumbnail starts to render. */
const ROOT_MARGIN = '200px'

export interface ThumbnailDeps {
  document: Readable<InkDocument | null>
  /** Where plugin marks come from. Without it, the thumbnail draws no marks. */
  pluginHost?: Readable<PluginHost | null>
  /** The words of the default name; English when omitted. */
  messages?: Readable<MessageState>
}

export interface ThumbnailOptions {
  /** Zero-based page index. */
  page: number
  /**
   * Width in CSS pixels; the height follows the page's shape. Wins over `height`. With neither,
   * `--ink-thumbnail-width` as computed on the element (positive px only), else `THUMBNAIL_WIDTH`.
   */
  width?: number | undefined
  /** Height in CSS pixels, used when `width` is absent; the width follows the page's shape. */
  height?: number | undefined
  /** Draw the page's annotations. Default true. */
  annotations?: boolean | undefined
  /** Draw plugin marks. Default true. */
  marks?: boolean | undefined
  /**
   * The accessible name. Default `messages.thumbnails.page` ("Page N", N being `page + 1`). A
   * function is read again on every change of words.
   */
  label?: Label | undefined
}

export interface ThumbnailPainter {
  /** Applies changed options; the others stay as they were. An option given as `undefined` goes back to its default. */
  update(opts: Partial<ThumbnailOptions>): void
  /** Stops painting and removes everything the painter added to the element. */
  destroy(): void
}

/**
 * CSS size and zoom for `page` fitted to width or height (width wins when both), /Rotate
 * applied. With neither, the width is `fallback`.
 */
export function thumbnailSize(
  page: PageInfo,
  size: { width?: number | undefined; height?: number | undefined },
  fallback = THUMBNAIL_WIDTH
): { width: number; height: number; zoom: number } {
  // The page's size at zoom 1, /Rotate and /UserUnit applied.
  const unit = createPageTransform(page, 1)
  if (size.width === undefined && size.height !== undefined) {
    const zoom = size.height / unit.cssHeight
    return { width: unit.cssWidth * zoom, height: size.height, zoom }
  }
  const width = size.width ?? fallback
  const zoom = width / unit.cssWidth
  return { width, height: unit.cssHeight * zoom, zoom }
}

/** The placeholder's size with no page to measure: `width`, else `height`, else `fallback` wide. */
function placeholderSize(
  opts: ThumbnailOptions,
  fallback: number
): { width: number; height: number } {
  if (opts.width === undefined && opts.height !== undefined)
    return { width: opts.height / PLACEHOLDER_RATIO, height: opts.height }
  const width = opts.width ?? fallback
  return { width, height: width * PLACEHOLDER_RATIO }
}

/** Restores an attribute to `value`, removing it when it was absent. */
function restoreAttr(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name)
  else el.setAttribute(name, value)
}

/**
 * Paints page `opts.page` of the open document into `el`. The element keeps its own children
 * and classes; the painter appends its layers after them.
 */
export function createThumbnailPainter(
  el: HTMLElement,
  deps: ThumbnailDeps,
  initial: ThumbnailOptions
): ThumbnailPainter {
  const doc = el.ownerDocument
  let opts: ThumbnailOptions = { ...initial }

  // What the element had, so `destroy` leaves it as it was.
  const had = {
    class: el.classList.contains('ink-thumbnail'),
    role: el.getAttribute('role'),
    label: el.getAttribute('aria-label'),
    width: el.style.width,
    height: el.style.height,
  }
  el.classList.add('ink-thumbnail')
  el.setAttribute('role', 'img')

  /** A full-size layer: hidden from assistive tech, and inert so presses pass through it. */
  const layer = (className: string): HTMLElement => {
    const div = doc.createElement('div')
    div.className = className
    div.setAttribute('aria-hidden', 'true')
    div.inert = true
    div.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;'
    return div
  }
  const canvasLayer = layer('ink-thumbnail-canvas')
  el.append(canvasLayer)
  let annotationsLayer: HTMLElement | null = null
  let marksLayer: HTMLElement | null = null

  let current = deps.document.get()
  let host = deps.pluginHost?.get() ?? null
  let transform: PageTransform | null = null
  /** Whether the element is within the root margin of the visible area now. */
  let near = false
  /** Whether it ever was: the layers keep following edits once drawn. */
  let seen = false
  let destroyed = false

  let renderer: PageRenderer | null = null
  /** The document, page and transform `renderer` paints. */
  let painting: { doc: InkDocument; page: number; transform: PageTransform } | null = null

  const pageInfo = (): PageInfo | null => current?.pages[opts.page] ?? null

  /** Sizes the element and builds the transform; keeps the transform when nothing changed. */
  function layout(): void {
    const page = pageInfo()
    // The token is read only when it is used: a given width or height wins over it.
    const fallback =
      opts.width === undefined && opts.height === undefined
        ? (thumbnailWidthToken(el) ?? THUMBNAIL_WIDTH)
        : THUMBNAIL_WIDTH
    let size: { width: number; height: number }
    if (page) {
      const fit = thumbnailSize(page, opts, fallback)
      size = fit
      if (transform?.page !== page || transform.zoom !== fit.zoom)
        transform = createPageTransform(page, fit.zoom)
    } else {
      size = placeholderSize(opts, fallback)
      transform = null
    }
    el.style.width = `${size.width}px`
    el.style.height = `${size.height}px`
    name()
  }

  const messages = deps.messages ?? ENGLISH
  /** Names the element: its label, else "Page N" in the words now. */
  function name(): void {
    const fallback = messages.get().messages.thumbnails.page({ page: opts.page + 1 })
    el.setAttribute(
      'aria-label',
      opts.label === undefined ? fallback : resolveLabel(opts.label, fallback)
    )
  }

  /** Stops following what the canvas on screen paints and leaves out. */
  let stopCopies: (() => void) | null = null
  /** What the canvas on screen paints and leaves out, while there is a canvas. */
  let copies: CanvasCopies | undefined

  function dropCanvas(): void {
    stopCopies?.()
    stopCopies = null
    copies = undefined
    renderer?.destroy()
    renderer = null
    painting = null
  }

  function paintCanvas(): void {
    if (!current || !transform) {
      dropCanvas()
      return
    }
    if (!near) return
    if (painting?.doc === current && painting.page === opts.page) {
      if (painting.transform !== transform) {
        painting.transform = transform
        renderer!.update(transform)
      }
      return
    }
    dropCanvas()
    // A failed render leaves the placeholder; the viewport reports the page's error.
    renderer = createPageRenderer({
      document: current,
      page: opts.page,
      host: canvasLayer,
      transform,
      drawWidgets: true,
      background: true,
    })
    painting = { doc: current, page: opts.page, transform }
    // Each annotation shows once: a lifted one from the canvas until the render without its
    // file copy lands, from the annotations layer after; a file one handed back to the page from
    // the annotations layer until the render that paints it lands.
    copies = canvasCopies(current, renderer)
    stopCopies = copies.subscribe(drawAnnotations)
  }

  const guard = createUndrawnGuard()

  /** Each drawn annotation's element and what it was drawn from. */
  const drawn = new Map<string, { a: Annotation; t: PageTransform; node: HTMLElement }>()

  function drawAnnotations(): void {
    if (!annotationsLayer) return
    // What the page's overlay draws: no replies but those it draws in place of the file's
    // copy, and nothing the canvas has painted already.
    const takenOver = current?._takenOver.get()
    const shown =
      seen && current && transform && takenOver
        ? onPage(current.annotations.list.get(), opts.page, takenOver, copies).filter(
            (a) => !paintedOnCanvas(a, takenOver, copies)
          )
        : []
    // A page-wide drawing (a mask's dimming) goes under the rest, as it does on a page, and a
    // page dims for one mask only, the one its overlay picks. A file note is drawn as the
    // overlay draws it (`asShown`).
    const redrawn = current?._redrawn.get() ?? new Set<string>()
    const wide = dimmingMask(shown)
    const list = [
      ...(wide ? [wide] : []),
      ...shown.filter((a) => a.type !== 'mask').map((a) => asShown(a, redrawn)),
    ]
    const ids = new Set(list.map((a) => a.id))
    for (const [id, entry] of drawn) {
      if (ids.has(id)) continue
      entry.node.remove()
      drawn.delete(id)
      guard.forget(id)
    }
    let next = annotationsLayer.firstElementChild
    for (const a of list) {
      // A list with anything in it has a transform.
      const t = transform!
      let entry = drawn.get(a.id)
      if (!entry) {
        const node = doc.createElement('div')
        node.className = 'ink-thumbnail-annotation'
        node.style.position = 'absolute'
        entry = { a, t, node }
        drawn.set(a.id, entry)
        draw(entry)
      } else if (entry.a !== a || entry.t !== t) {
        entry.a = a
        entry.t = t
        draw(entry)
      }
      if (entry.node === next) next = next.nextElementSibling
      else annotationsLayer.insertBefore(entry.node, next)
    }
  }

  function draw({ a, t, node }: { a: Annotation; t: PageTransform; node: HTMLElement }) {
    node.dataset.type = a.type
    const described = guard.value(a, 'was left undrawn', () => drawingFor(a, t))
    // The file's text markup drawn with `Multiply` is multiplied here too: a thumbnail's
    // annotations mix with its canvas, nothing between isolating them.
    const drawing =
      described && a.source === 'pdf' && current?._multiplied.get().has(a.id)
        ? multiplied(described)
        : described
    // A page-wide drawing is painted over the whole page; the others over their own box (a file
    // note's icon box).
    const box =
      drawing?.layer === 'page'
        ? { left: 0, top: 0, width: t.cssWidth, height: t.cssHeight }
        : annotationBox(asRedrawn(a), t)
    node.style.left = `${box.left}px`
    node.style.top = `${box.top}px`
    node.style.width = `${box.width}px`
    node.style.height = `${box.height}px`
    // A drawing that fails to paint leaves the annotation empty.
    if (
      !drawing ||
      !guard.attempt(a, 'was left undrawn', () => paintDrawing(node, drawing, t, box))
    )
      node.replaceChildren()
  }

  function drawMarks(): void {
    if (!marksLayer) return
    const marks: HTMLElement[] = []
    const t = transform
    if (seen && host && t) {
      for (const key of host.marks.keys()) {
        for (const record of host
          .records<RecordBase & { page: number }>(key)
          .list.get()) {
          if (record.page !== opts.page) continue
          const reg = host.marks.resolve(key, record)
          if (!reg) continue
          const mark = doc.createElement('div')
          if (reg.className) mark.className = reg.className
          for (const [name, value] of Object.entries(
            (reg.style?.(record) ?? {}) as Record<string, string>
          ))
            mark.style.setProperty(toCssName(name), value)
          mark.dataset.record = record.id
          mark.dataset.plugin = reg.plugin
          const r = t.toCssRect(reg.rect(record))
          mark.style.position = 'absolute'
          mark.style.left = `${r.left}px`
          mark.style.top = `${r.top}px`
          mark.style.width = `${r.width}px`
          mark.style.height = `${r.height}px`
          marks.push(mark)
        }
      }
    }
    marksLayer.replaceChildren(...marks)
  }

  // Subscriptions, each restarted when what it follows changes.
  let stopAnnotations: (() => void) | null = null
  let stopRegistry: (() => void) | null = null
  let stopRecords: (() => void)[] = []

  function followAnnotations(): void {
    stopAnnotations?.()
    if (!annotationsLayer || !current) {
      stopAnnotations = null
      return
    }
    // The list, and which of the file's annotations Inkbar draws in place of the file's copy.
    const stops = [
      current.annotations.list.subscribe(drawAnnotations),
      current._takenOver.subscribe(drawAnnotations),
    ]
    stopAnnotations = () => stops.forEach((stop) => stop())
  }

  function followRecords(): void {
    for (const stop of stopRecords) stop()
    stopRecords =
      marksLayer && host
        ? host.marks.keys().map((key) => host!.records(key).list.subscribe(drawMarks))
        : []
  }

  function followMarks(): void {
    stopRegistry?.()
    stopRegistry =
      marksLayer && host
        ? host.marks.watch(() => {
            followRecords()
            drawMarks()
          })
        : null
    followRecords()
  }

  /** Adds or removes the optional layers, keeping canvas, annotations, marks in that order. */
  function placeLayers(): void {
    const wantAnnotations = opts.annotations ?? true
    if (wantAnnotations && !annotationsLayer) {
      annotationsLayer = layer('ink-thumbnail-annotations')
      canvasLayer.after(annotationsLayer)
      followAnnotations()
    } else if (!wantAnnotations && annotationsLayer) {
      annotationsLayer.remove()
      annotationsLayer = null
      drawn.clear()
      followAnnotations()
    }
    const wantMarks = opts.marks ?? true
    if (wantMarks && !marksLayer) {
      marksLayer = layer('ink-thumbnail-marks')
      ;(annotationsLayer ?? canvasLayer).after(marksLayer)
      followMarks()
    } else if (!wantMarks && marksLayer) {
      marksLayer.remove()
      marksLayer = null
      followMarks()
    }
  }

  function refresh(): void {
    layout()
    placeLayers()
    paintCanvas()
    drawAnnotations()
    drawMarks()
  }

  const stopDocument = deps.document.subscribe((next) => {
    current = next
    // Another document is another page: nothing drawn from the last one carries over.
    dropCanvas()
    followAnnotations()
    refresh()
  })
  const stopMessages = messages.subscribe(() => {
    if (!destroyed) name()
  })
  const stopHost = deps.pluginHost?.subscribe((next) => {
    host = next
    followMarks()
    drawMarks()
  })

  const onNear = (isNear: boolean): void => {
    if (destroyed || isNear === near) return
    near = isNear
    if (!near) return
    const first = !seen
    seen = true
    // An element made before it was placed (`createThumbnail`'s) reads the token now it is in.
    layout()
    paintCanvas()
    if (first) {
      drawAnnotations()
      drawMarks()
    }
  }
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          (entries) => onNear(entries[entries.length - 1]!.isIntersecting),
          { rootMargin: ROOT_MARGIN }
        )
  observer?.observe(el)

  refresh()
  // Without an observer (outside a browser), it is always in view.
  if (!observer) onNear(true)

  return {
    update(patch) {
      if (destroyed) return
      const changed = (Object.keys(patch) as (keyof ThumbnailOptions)[]).filter(
        (key) => !Object.is(patch[key], opts[key])
      )
      opts = { ...opts, ...patch }
      // A new label alone, as a binding's inline function gives each render: name it, no more.
      if (changed.length > 0 && changed.every((key) => key === 'label')) return name()
      refresh()
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      observer?.disconnect()
      stopDocument()
      stopMessages()
      stopHost?.()
      stopAnnotations?.()
      stopRegistry?.()
      for (const stop of stopRecords) stop()
      dropCanvas()
      canvasLayer.remove()
      annotationsLayer?.remove()
      marksLayer?.remove()
      drawn.clear()
      if (!had.class) el.classList.remove('ink-thumbnail')
      restoreAttr(el, 'role', had.role)
      restoreAttr(el, 'aria-label', had.label)
      el.style.width = had.width
      el.style.height = had.height
    },
  }
}

/**
 * A thumbnail of page `opts.page` of `viewer`'s open document, with its annotations and plugin
 * marks. Place it anywhere; it stops when the viewer is destroyed.
 */
export function createThumbnail(viewer: Viewer, opts: ThumbnailOptions): HTMLElement {
  const el = viewer.element.ownerDocument.createElement('div')
  const host = pluginHostOf(viewer)
  const painter = createThumbnailPainter(
    el,
    {
      document: viewer.document,
      pluginHost: { get: () => host, subscribe: () => () => undefined },
      messages: messagesOf(viewer),
    },
    opts
  )
  onViewerDestroy(viewer, () => painter.destroy())
  return el
}
