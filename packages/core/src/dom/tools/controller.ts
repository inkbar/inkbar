// The controller writes to the root: `data-ink-tool="<id>"` (a marker for themes and tests;
// `data-tool` belongs to toolbar buttons), `data-ink-made` and `data-ink-edits` (below) and
// `style.cursor` from the active tool. All are structural, and all are removed on destroy.
//
// `pointerdown` is listened for in the capture phase. The overlay stops propagation of presses
// on annotation shapes other than text markup (so a creation tool never starts a drag from
// one), but a capture listener on the root runs before that, so the controller can pass the
// pressed annotation's id to the tool. Move, up and key events bubble normally.
//
// When a tool starts a gesture (its `onPointerDown` returns true) the controller captures the
// pointer on the root, so the release still arrives when it happens outside. `pointercancel`
// and `lostpointercapture` reach the tool as `onPointerCancel`. `touch-action` is the theme's or
// host's, except for two claims: the viewport claims pinch on the container (`pan-x pan-y`)
// unless `pinchZoom` is false, and this controller sets `pinch-zoom` on the pages element
// (a direct child of the root, `data-ink-pages`) while a tool with `claimsTouch` is ready, so
// one finger drags with the tool instead of panning. Two fingers still scroll and zoom. Safari on
// iPad can still scroll under that value, so a claimed one-finger `touchmove` on the pages is
// also cancelled (a non-passive listener on the root).
//
// One gesture runs at a time, except that a pen takes over from a touch: a press by a pen cancels
// the live touch gesture (a resting palm) and starts its own.
//
// The controller tracks the pressed pointer. Switching tools mid-press cancels the old tool's
// gesture and swallows that pointer's release, so the new tool never sees half a gesture.
// `lostpointercapture` after a completed release is not a cancel. Only primary-button presses
// and releases reach tools. The root's own inline cursor is restored on destroy.
//
// A one-shot tool (`kind: 'one-shot'`) is used once, then hands back to `select-text`. It is
// ready until it reports what it made (`ctx.made`), then made, with `data-ink-made` on the
// root. A press on empty page (a page or a gap between pages, not a scroll bar) while made, or
// Escape, ends it (`ctx.done`), and the tool never sees that press. A press on another annotation switches to `select-text` and goes to it, so
// the same press can drag: in either state, bar text markup, which switches only when made. Whether a press finds the tool
// made is read before anything the press itself does: on the window when it is created, or on
// the document once a free-text editor (which listens on the window) has committed. So a note
// dropped by the press that closes its popover still counts as made. Removing everything it
// made (Delete, undo, a controlled host refusing the add) returns the tool to ready; the
// selection moving to something else switches to `select-text`.
//
// While made, a press on a made item or on its handles goes to the controller's own selection
// editor (selection-edit.ts) instead of the tool, as under `select-text`: a drag moves it, a
// handle resizes it, a press inside a made text box reopens its editor, and the tool stays on
// and made. Escape in an editor on a made text box (opened that way, or by Enter or a
// double-click) commits and ends the tool, as in a new box. Delete and
// Backspace go to the selection editor too, so the made item can be removed without switching.
//
// A sticky tool may name annotation types it edits (`edits`). The root then carries
// `data-ink-edits="<types>"` while the tool is active, and a press on an annotation of one of
// those types, or on its handles, goes to the same selection editor: a drag moves it, a handle
// resizes it, and the tool stays on. Delete and Backspace go there too while every selected
// annotation is of one of those types.
//
// A press the tool or the selection editor keeps from the browser (`preventDefault`) would
// leave focus where it was, such as on the toolbar button that picked the tool, and the
// tool's keys never reach the root from there. So that press moves focus to the root, as an
// unhandled press on it does.
//
// The controller reports presses nothing else acted on (`onPress`, timed by press.ts): a still
// press or a touch or pen long press on a mounted page, under `select-text` or `select` only.
// A creation tool owns every press, even a still click that makes nothing. Presses on an
// annotation, a resize handle, a link, a form field, a plugin mark or a free-text editor, the
// press that ends a made one-shot tool, a press that commits an open free-text editor or closes
// an open popover, and presses off any page report nothing. Like the made state, whether a
// press commits or closes something is read on the window, before the editor or popover sees it. Under `select`
// an empty press starts a marquee, and one that never grows past the slop is still a press.
// Clearing the selection does not count as acting on a press. A second touch drops the first
// touch's press and its tool's gesture (it is a pinch, not a press). Nothing here prevents a
// long press's default, so text selection and the browser's own menus behave as before.
//
// Links in the file (`linkAt`, the engine's hit test in user space) are found the same way, as
// the link layer takes no pointer events: a still press that would be reported and lands on a
// link goes to `onLink` instead of `onPress`. So does a touch tap. A press with Shift, Ctrl,
// Cmd or Alt down never follows (Shift extends the text selection): it is an ordinary press. A drag past the slop selects
// text or draws a marquee, a long press still goes to `onPress`, and a press on an annotation,
// a field or an editor over a link never follows it. A creation or plugin tool never asks. While
// no press is under way, a move under `select-text` or `select` sets the root's cursor to
// `pointer` over a link and back to the tool's off it, and reports the link to `onLinkHover`.
import { isTextMarkup } from '../../model/annotations/edit'
import {
  createToolStyle,
  type StyleGroup,
  type ToolStyle,
} from '../../model/annotations/tool-style'
import { readonly, writable, type Readable } from '../../model/readable'
import {
  canEditFreeText,
  closedEditor,
  editFreeTextIn,
  editorFor,
} from '../freetext-editor'

import { createToolOptions, type ToolOptions } from './options'
import { createPressTracker, type PagePress, type PressKind } from './press'
import { createSelectionEdit, type SelectionEdit } from './selection-edit'
import { unknownTool } from './unknown'

import type { InkMessages, Label } from '../../messages'
import type { AnnotationStore } from '../../model/annotations/store'
import type { Annotation } from '../../model/annotations/types'
import type { Point } from '../../model/geometry'
import type { PageLink } from '../../model/links'
import type { SignatureLibrary } from '../../model/signatures'
import type { SelectionQuads } from '../selection'
import type { CssRect } from '../transform'
import type { Viewport, ViewportHit } from '../viewport'
import type { IconNode } from '@inkbar/icons'

/** The tools every viewer has. Creation tools are the host's to pass. */
export type CoreToolId = 'select-text' | 'select'
/** A core tool's id, or any id a host registers a tool under. */
export type ToolId = CoreToolId | (string & {})

/**
 * A one-shot tool switches back to `select-text` once it has made something and the user moves
 * on; a sticky tool stays on. A tool without a kind is sticky.
 */
export type ToolKind = 'one-shot' | 'sticky'

export interface PageHit extends ViewportHit {
  /** Pointer position in user space. */
  user: Point
  /** Pointer position relative to the page host's top-left, CSS px. */
  css: Point
}

/** A box tool's live draft, as reported to a host that renders drafts. */
export interface DraftState {
  page: number
  /** The tool drawing it. */
  tool: ToolId
  /** The box, CSS px relative to the page host. */
  rect: CssRect
  /** The draft element core placed: `data-custom`, empty, `pointer-events: none`. */
  element: HTMLElement
}

/** Where box tools report their live draft when the host renders drafts. */
export interface DraftReporter {
  show(draft: DraftState): void
  hide(): void
}

export interface ToolContext {
  store: AnnotationStore
  viewport: Viewport
  /** The element pointer and key events are listened on (the viewport container). */
  root: HTMLElement
  /** The live text selection as user-space quads, one entry per page. */
  selectionQuads(): SelectionQuads[]
  clearSelection(): void
  onActivate?(id: string): void
  /** The style each group creates with, shared with the style controls. */
  toolStyle: ToolStyle
  /** The active tool's current options. */
  options<O extends object>(): O
  /**
   * Groups a gesture's changes into one undo step (a group move). Without it each change is
   * its own step.
   */
  history?: { batch(fn: () => void): void }
  /** The signature templates the `signature` tool places. Without it, it places nothing. */
  signatures?: SignatureLibrary | undefined
  /**
   * Set when the host renders drafts: the area-redaction and text-box tools report their live
   * draft here and leave its element empty for the host's content.
   */
  draft?: DraftReporter | undefined
  /** The viewer's words now, for what a tool labels (a text box's editor). English without. */
  messages?: InkMessages | undefined
  /**
   * A one-shot tool reports what it just made, already added and selected. Does nothing under
   * a sticky tool or with an empty list.
   */
  made(ids: readonly string[]): void
  /** Clears the selection and switches to `select-text`. */
  done(): void
}

export interface Tool<O extends object = object> {
  id: ToolId
  /**
   * The accessible name a toolbar button shows: text, or a function read each time the button
   * is labelled. Without it a built-in tool takes its name from `messages.tools`, else the id.
   */
  label?: Label
  /** The icon a toolbar button shows for a tool core has no icon for. */
  icon?: IconNode
  /** Default sticky. */
  kind?: ToolKind
  /**
   * Annotation types a sticky tool edits in place. A press on one of them, or on its handles,
   * moves or resizes it as under a select tool and never reaches the tool, which stays on. A
   * locked one is selected and stays put. A one-shot tool ignores the list.
   */
  edits?: readonly Annotation['type'][]
  cursor: string
  /**
   * When true, one finger drags with the tool over the document instead of scrolling it,
   * while the tool is active (and, for a one-shot tool, until it has made something). Two
   * fingers still scroll and zoom.
   */
  claimsTouch?: boolean
  /** Style group the tool creates into; select tools have none. */
  styleGroup?: StyleGroup
  /** Option defaults. Options persist per tool for the viewer's life. */
  defaultOptions?: O
  activate(ctx: ToolContext): void
  deactivate(): void
  /**
   * Runs in the capture phase, before the overlay sees the press. `annotationId` is set when
   * the press landed on an annotation; the overlay then selects and activates it (text markup
   * on a click, other types on the press), so tools other than the select tools should ignore
   * such presses. Calling `e.stopPropagation()` here keeps the overlay from handling it.
   * Return true when the press starts a gesture: the controller then captures the pointer
   * until it is released or cancelled.
   */
  onPointerDown?(
    e: PointerEvent,
    hit: PageHit | undefined,
    annotationId?: string
  ): boolean | void
  /**
   * A move with `e.buttons === 0` during a gesture means the release was missed (it happened
   * where no listener saw it): tools treat it as a cancel.
   */
  onPointerMove?(e: PointerEvent, hit: PageHit | undefined): void
  onPointerUp?(e: PointerEvent, hit: PageHit | undefined): void
  /** `pointercancel` or `lostpointercapture`: drop any gesture in progress without writing. */
  onPointerCancel?(e: PointerEvent): void
  onKeyDown?(e: KeyboardEvent): void
}

export interface ToolController {
  readonly active: Readable<ToolId>
  /** Switches to the tool, first merging `options` into its options. */
  set(id: ToolId, options?: object): void
  /** Merges `patch` into a tool's options without switching to it. */
  setOptions(id: ToolId, patch: object): void
  options(id: ToolId): Readable<object>
  destroy(): void
}

export interface ToolControllerOptions {
  /**
   * The controller adds `options`, `made` and `done`; `toolStyle` defaults to one of the
   * controller's own.
   */
  ctx: Omit<ToolContext, 'toolStyle' | 'options' | 'made' | 'done'> & {
    toolStyle?: ToolStyle
  }
  /** Default `'select-text'`. */
  initial?: ToolId
  tools: Tool[]
  /**
   * Where options live. Pass the same registry to each controller that replaces another (a
   * rebuild) so options persist; by default the controller keeps its own.
   */
  options?: ToolOptions
  /**
   * A press or long press on a page that nothing in Inkbar acted on (see the top of
   * controller.ts for which presses count).
   */
  onPress?(kind: PressKind, press: PagePress): void
  /**
   * The link at a user-space point on a page, if one is followed there. Asked only under
   * `select-text` and `select`.
   */
  linkAt?(page: number, point: Point): PageLink | undefined
  /** A still press or a tap on a link (see the top of controller.ts); it is not an `onPress`. */
  onLink?(link: PageLink): void
  /**
   * The link a press would follow is now `link`, or none: the pointer moved onto or off it,
   * left the viewport, or the tool changed. Called once per change, and with `undefined` on
   * destroy when a link was hovered.
   */
  onLinkHover?(link: PageLink | undefined): void
}

/** What a gesture reads from a pointer event, to build the same pointer again later. */
function pointerAt(e: PointerEvent): PointerEventInit {
  return {
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    isPrimary: e.isPrimary,
    clientX: e.clientX,
    clientY: e.clientY,
    // The press is down: a replay with no buttons would read as a missed release.
    buttons: e.buttons || 1,
    pressure: e.pressure,
    shiftKey: e.shiftKey,
    altKey: e.altKey,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
  }
}

/** Host-relative CSS point for a client point. */
export function cssIn(host: HTMLElement, e: { clientX: number; clientY: number }): Point {
  const r = host.getBoundingClientRect()
  // A pinch or ctrl+wheel shows its zoom as a CSS scale on the pages until it settles, while
  // the page transforms stay as they were: undo the scale, so the point is in the host's own px.
  const { width, height } = laidOut(host)
  const sx = width > 0 ? r.width / width : 1
  const sy = height > 0 ? r.height / height : 1
  return { x: (e.clientX - r.left) / sx, y: (e.clientY - r.top) / sy }
}

/**
 * The host's size before any CSS transform: the exact width and height the viewport sets on it,
 * else its rounded offset size.
 */
function laidOut(host: HTMLElement): { width: number; height: number } {
  return {
    width: parseFloat(host.style.width) || host.offsetWidth,
    height: parseFloat(host.style.height) || host.offsetHeight,
  }
}

/** Like `cssIn`, clamped to the host's box, so a drag past the page edge stops at the edge. */
export function clampedCssIn(
  host: HTMLElement,
  e: { clientX: number; clientY: number }
): Point {
  const p = cssIn(host, e)
  const { width, height } = laidOut(host)
  return {
    x: Math.min(Math.max(p.x, 0), width),
    y: Math.min(Math.max(p.y, 0), height),
  }
}

/** The mounted page under a client point, with the point in CSS px and user space. */
export function hitFor(
  ctx: ToolContext,
  e: { clientX: number; clientY: number }
): PageHit | undefined {
  const hit = ctx.viewport.pageAtCss(e.clientX, e.clientY)
  if (!hit) return undefined
  const css = cssIn(hit.host, e)
  return { ...hit, css, user: hit.transform.fromCss(css) }
}

/**
 * A drag's press as the page shows now: the same user-space point, with the page's current host
 * and transform and its CSS position under them. A zoom or rotation mid-drag changes all three,
 * so a tool reads its press through this on every move and on the release. Undefined once the
 * page has left the mounted range.
 */
export function pressNow(ctx: ToolContext, press: PageHit): PageHit | undefined {
  const host = ctx.viewport.hostFor(press.page)
  if (!host?.isConnected) return undefined
  const transform = ctx.viewport.transformFor(press.page)
  if (host === press.host && transform === press.transform) return press
  return { ...press, host, transform, css: transform.toCss(press.user) }
}

const NO_OPTIONS_VALUE: object = Object.freeze({})
const NO_OPTIONS: Readable<object> = {
  get: () => NO_OPTIONS_VALUE,
  subscribe: () => () => {},
}

export function createToolController(opts: ToolControllerOptions): ToolController {
  const byId = new Map(opts.tools.map((t) => [t.id, t]))
  const active = writable<ToolId>(opts.initial ?? 'select-text')
  let current: Tool | undefined
  const registry = opts.options ?? createToolOptions()
  registry.register(opts.tools)
  const ctx: ToolContext = {
    ...opts.ctx,
    // Read through, as a spread copies a getter's value once: the host's library and messages
    // may change.
    get signatures() {
      return opts.ctx.signatures
    },
    get messages() {
      return opts.ctx.messages
    },
    toolStyle:
      opts.ctx.toolStyle ??
      createToolStyle({
        store: opts.ctx.store,
        history: opts.ctx.history ?? { batch: (fn) => fn() },
        activeGroup: () => current?.styleGroup,
        active,
      }),
    // `current` is the activating tool already, so `activate` reads its own options.
    options: <O extends object>() => registry.get(current?.id ?? active.get()) as O,
    made(ids) {
      if (current?.kind !== 'one-shot' || ids.length === 0) return
      clearMade()
      made = [...ids]
      ctx.root.dataset.inkMade = ''
      applyClaim()
      stopMade = [
        ctx.store.list.subscribe(checkMade),
        ctx.store.selection.subscribe(checkMade),
      ]
    },
    done() {
      clearMade()
      ctx.store.select([])
      set('select-text')
    },
  }
  const originalCursor = ctx.root.style.cursor
  /** The pointer between a primary press and its release or cancel. */
  let pressed: number | undefined
  /** Whether `pressed` is a touch, which a second touch turns into a pinch. */
  let pressedTouch = false
  /** Where `pressed` was last seen, in client px, with what the gesture reads from an event. */
  let pressedAt: PointerEventInit | undefined
  /** Pointers whose release belongs to a tool that is no longer active. */
  const swallow = new Set<number>()
  /** What the active one-shot tool made; undefined while it is ready. */
  let made: string[] | undefined
  let stopMade: (() => void)[] = []
  /** Whether the press now under way found the tool made (see the top of the file). */
  let pressFoundMade = false
  /** Whether the press now under way commits an open editor or closes an open popover. */
  let pressDismisses = false
  /** Moves and resizes what the active one-shot tool made and what the active tool edits. */
  let madeEdit: SelectionEdit | undefined
  /** The press now under way went to `madeEdit`, not the tool. */
  let editingMade = false
  /** The root's cursor is the pointer for a link under it. */
  let overLink = false
  /** The link last reported to `onLinkHover`. */
  let hovered: PageLink | undefined
  /** The press now under way had a modifier key down, so it does not follow a link. */
  let pressModified = false
  const presses = createPressTracker({
    onPress: (press) => {
      const link = !pressModified && opts.onLink && opts.linkAt?.(press.page, press.point)
      if (link) opts.onLink!(link)
      else opts.onPress?.('press', press)
    },
    onLongPress: (press) => opts.onPress?.('long-press', press),
  })

  function clearMade(): void {
    stopMade.forEach((stop) => stop())
    stopMade = []
    made = undefined
    delete ctx.root.dataset.inkMade
    applyClaim()
  }
  /**
   * Turns off one-finger panning on the pages element while a claiming tool is ready. The
   * viewport never sets `touch-action` there, so removing the property restores it. A host
   * without a pages element (no `createViewport`) gets no claim.
   */
  function applyClaim(): void {
    const pages = pagesOf()
    if (!pages) return
    if (claiming()) pages.style.touchAction = 'pinch-zoom'
    else pages.style.removeProperty('touch-action')
  }
  function pagesOf(): HTMLElement | null {
    return ctx.root.querySelector<HTMLElement>(':scope > [data-ink-pages]')
  }
  /** True while the active tool claims touch: it claims it and, if one-shot, is still ready. */
  function claiming(): boolean {
    return current?.claimsTouch === true && made === undefined
  }
  /**
   * Safari on iPad can let a one-finger drag scroll the container despite the claim's
   * `touch-action`, then cancel the tool's gesture. So a claimed one-finger move on the pages
   * also cancels the browser's scroll. Two fingers are left to the pinch handler or the browser.
   */
  const onTouchMove = (e: TouchEvent): void => {
    if (!e.cancelable || e.touches.length !== 1 || !claiming()) return
    const pages = pagesOf()
    if (pages && e.target instanceof Node && pages.contains(e.target)) e.preventDefault()
  }
  /** Leaves the made state when its items are gone, or switches when the selection moved on. */
  function checkMade(): void {
    if (!made) return
    const store = ctx.store
    if (!made.some((id) => (store.get(id) ?? store._getProposed(id)) !== undefined)) {
      clearMade()
      return
    }
    const selected = store.selection.get()
    if (!made.some((id) => selected.includes(id))) set('select-text')
  }

  /** True under the tools whose still presses are reported and may follow a link. */
  const selecting = (): boolean =>
    current?.id === 'select-text' || current?.id === 'select'

  /** True for events from a pointer other than the one whose press is live. */
  const foreign = (e: PointerEvent): boolean =>
    pressed !== undefined && pressed !== e.pointerId

  const readFirst = (e: PointerEvent): void => {
    pressFoundMade = made !== undefined
    pressDismisses = dismisses(e.target, ctx.root.ownerDocument)
  }
  const readAfterEditor = (): void => {
    pressFoundMade ||= made !== undefined
  }
  const onDown = (e: PointerEvent): void => {
    // A second touch is a pinch: the first touch's press and its tool's gesture are over. A
    // pen's stroke survives a resting palm.
    if (e.pointerType === 'touch' && !e.isPrimary) {
      presses.cancel()
      if (pressedTouch) cancelPressed()
      return
    }
    // A pen means the hand is drawing, so a touch that began first was a resting palm: drop it
    // and let the pen's press through. `isPrimary` is per pointer type, so the pen's press is
    // primary even while the touch is down.
    if (e.pointerType === 'pen' && pressedTouch && pressed !== undefined) {
      presses.cancel()
      cancelPressed()
    }
    if (!e.isPrimary || e.button !== 0 || inCustomContent(e.target)) return
    // One gesture at a time: a second pointer pressing mid-gesture is ignored.
    if (foreign(e)) return
    swallow.delete(e.pointerId)
    pressedTouch = e.pointerType === 'touch'
    const target = e.target instanceof Element ? e.target : null
    const annotationId =
      target?.closest('[data-annotation]')?.getAttribute('data-annotation') ?? undefined
    const hit = hitFor(ctx, e)
    const reportable =
      selecting() &&
      !onAnnotation(target) &&
      !pressDismisses &&
      !closedEditor(e) &&
      hit !== undefined
    presses.cancel()
    if (current?.kind === 'one-shot') {
      // Empty page is a page or the gaps between pages, not the viewport's own scroll bars.
      if (pressFoundMade && annotationId === undefined && !onScrollBar(e, ctx.root)) {
        // No text selection starts. The press still bubbles, so a host's popover sees a
        // press outside it and closes.
        e.preventDefault()
        // The release belongs to no tool.
        swallow.add(e.pointerId)
        ctx.done()
        return
      }
      const a = annotationId === undefined ? undefined : ctx.store.get(annotationId)
      if (a && made?.includes(a.id) && madeEdit) {
        editPress(e, hit, a.id)
        return
      }
      // Text markup counts as another annotation once the tool has made something; while it
      // is ready the tool may claim the press (area redaction draws from it).
      if (a && (!isTextMarkup(a) || pressFoundMade)) set('select-text')
    }
    const edited = annotationId === undefined ? undefined : ctx.store.get(annotationId)
    if (edited && edits()?.includes(edited.type) && madeEdit) {
      editPress(e, hit, edited.id)
      return
    }
    pressed = e.pointerId
    pressedAt = pointerAt(e)
    if (current?.onPointerDown?.(e, hit, annotationId) === true) capture(e.pointerId)
    focusRoot(e)
    // Whatever the tool returned: a marquee that stays within the slop is still a press.
    pressModified = e.shiftKey || e.ctrlKey || e.metaKey || e.altKey
    if (reportable && pressed === e.pointerId)
      presses.down(e, { page: hit.page, point: hit.user, pointerType: pointerTypeOf(e) })
  }
  /** Hands the press on annotation `id` to the selection editor instead of the tool. */
  function editPress(e: PointerEvent, hit: PageHit | undefined, id: string): void {
    pressed = e.pointerId
    pressedAt = pointerAt(e)
    editingMade = true
    if (madeEdit!.onPointerDown(e, hit, id) === true) capture(e.pointerId)
    focusRoot(e)
  }
  /** Moves focus to the root for a press kept from the browser (see the top of the file). */
  function focusRoot(e: PointerEvent): void {
    if (!e.defaultPrevented) return
    // In a shadow tree the document's focused element is the host, so ask the root's own tree.
    const tree = ctx.root.getRootNode() as Document | ShadowRoot
    const focused = tree.activeElement
    if (focused && ctx.root.contains(focused)) return
    // A host's bare container takes focus from script once it has a `tabindex`.
    if (!ctx.root.hasAttribute('tabindex')) ctx.root.tabIndex = -1
    // No focus ring: the pointer moved focus here, whatever picked the tool.
    ctx.root.focus({ preventScroll: true, focusVisible: false })
  }
  /** The types the active tool edits in place: a sticky tool's `edits`, when it has any. */
  function edits(): readonly Annotation['type'][] | undefined {
    if (!current?.edits?.length || current.kind === 'one-shot') return undefined
    return current.edits
  }
  /** Whether something is selected and all of it is of a type the active tool edits. */
  function editsSelected(): boolean {
    const types = edits()
    const selected = ctx.store.selection.get()
    if (!types || selected.length === 0) return false
    return selected.every((id) => {
      const a = ctx.store.get(id)
      return a !== undefined && types.includes(a.type)
    })
  }
  const onMove = (e: PointerEvent): void => {
    if (!e.isPrimary || foreign(e)) return
    // A buttonless move means the release was missed: the press is over (tools drop their
    // own gesture on the same signal), so another pointer may press again.
    const missed = pressed === e.pointerId && e.buttons === 0
    if (missed) {
      pressed = undefined
      presses.cancel()
    } else presses.move(e)
    if (pressed === e.pointerId) pressedAt = pointerAt(e)
    if (editingMade) {
      madeEdit?.onPointerMove(e, hitFor(ctx, e))
      if (missed) editingMade = false
      return
    }
    current?.onPointerMove?.(e, hitFor(ctx, e))
    if (pressed === undefined) hoverLink(e)
  }
  /**
   * The view moved under a still pointer: a zoom, a rotation, a resize or a scroll. The live
   * gesture gets the pointer again as a move, so its preview shows what the next real move
   * would. A fresh event, so a stroke takes no stale coalesced samples.
   */
  function replayPressed(): void {
    if (pressed === undefined || pressedAt?.pointerId !== pressed) return
    onMove(new PointerEvent('pointermove', pressedAt))
  }
  // Layout publishes before the hosts take their new size: replay once they have.
  const stopLayout = ctx.viewport.layout.subscribe(() => queueMicrotask(replayPressed))
  /** Shows the pointer cursor over a link a press would follow (see the top of the file). */
  function hoverLink(e: PointerEvent): void {
    const link = selecting() && !onAnnotation(e.target) ? linkUnder(e) : undefined
    hover(link)
    const over = link !== undefined
    if (over === overLink || !current) return
    overLink = over
    ctx.root.style.cursor = over ? 'pointer' : current.cursor
  }
  /** Reports `link` as hovered when it is not already. */
  function hover(link: PageLink | undefined): void {
    if (link?.id === hovered?.id && link?.page === hovered?.page) return
    hovered = link
    opts.onLinkHover?.(link)
  }
  const onLeave = (): void => hover(undefined)
  function linkUnder(e: PointerEvent): PageLink | undefined {
    if (!opts.linkAt || inCustomContent(e.target)) return undefined
    const hit = hitFor(ctx, e)
    return hit && opts.linkAt(hit.page, hit.user)
  }
  const onUp = (e: PointerEvent): void => {
    if (!e.isPrimary || e.button !== 0 || foreign(e)) return
    const own = pressed === e.pointerId
    if (own) pressed = undefined
    if (swallow.delete(e.pointerId)) {
      release(e.pointerId)
      return
    }
    // A release in a host's content (a plugin mark's, a custom annotation's) whose press the
    // controller never took is the host's: a tool acting on it would, say, turn a live text
    // selection into markup. A release that ends a gesture the controller started still counts.
    if (!own && inCustomContent(e.target)) return
    if (editingMade) {
      editingMade = false
      madeEdit?.onPointerUp(e, hitFor(ctx, e))
    } else current?.onPointerUp?.(e, hitFor(ctx, e))
    release(e.pointerId)
    presses.up(e)
  }
  const onCancel = (e: PointerEvent): void => {
    if (!e.isPrimary || foreign(e)) return
    // Capture is also lost when a completed release frees it: only a live press cancels.
    if (e.type === 'lostpointercapture' && pressed !== e.pointerId) return
    if (pressed === e.pointerId) pressed = undefined
    swallow.delete(e.pointerId)
    presses.cancel()
    if (editingMade) {
      editingMade = false
      madeEdit?.onPointerCancel()
    } else current?.onPointerCancel?.(e)
  }
  /**
   * Escape mid-drag, wherever focus is. The tool's press takes no focus, so after a toolbar
   * pick focus stays on the toolbar and the key never reaches `onKey` on the root. Keys typed
   * inside the root still go through `onKey` alone.
   */
  const onPressEscape = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || pressed === undefined || editingMade) return
    if (e.target instanceof Node && ctx.root.contains(e.target)) return
    current?.onKeyDown?.(e)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (inCustomContent(e.target)) return
    if (made && e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      ctx.done()
      return
    }
    if ((made || editsSelected()) && (e.key === 'Delete' || e.key === 'Backspace')) {
      madeEdit?.onKeyDown(e)
      return
    }
    current?.onKeyDown?.(e)
    // Enter that no tool took edits the one selected text box, wherever focus is in the viewport.
    if (isViewportEnter(e, ctx.root)) editSelectedText(e)
  }
  /**
   * Escape in an editor on a made text box, however it was opened (a press inside, Enter, a
   * double-click): commits and ends the tool. Captured, as the editor keeps its keys to itself.
   */
  const onEditorEscape = (e: KeyboardEvent): void => {
    if (!made || e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
    const target = e.target instanceof Element ? e.target : null
    if (!target?.closest('[data-ink-editor]')) return
    const el = target.closest<HTMLElement>('[data-annotation]')
    const id = el?.getAttribute('data-annotation')
    if (!el || !id || !made.includes(id)) return
    e.preventDefault()
    e.stopPropagation()
    editorFor(el)?.close(true)
    ctx.done()
  }
  function editSelectedText(e: KeyboardEvent): void {
    const selected = ctx.store.selection.get()
    if (selected.length !== 1) return
    const id = selected[0]!
    const a = ctx.store.get(id)
    const el = ctx.root.querySelector<HTMLElement>(
      `[data-annotation="${CSS.escape(id)}"]`
    )
    if (!canEditFreeText(a, el, ctx.store) || !el) return
    e.preventDefault()
    editFreeTextIn(ctx.store, el, id, ctx.viewport.transformFor(a.page), {
      label: ctx.messages?.annotations.freetext,
    })
  }

  // Capture is best effort: synthetic events may carry a pointer id the browser does not know.
  function capture(id: number): void {
    try {
      ctx.root.setPointerCapture?.(id)
    } catch {
      // Not an active pointer: the gesture still works while the pointer stays over the root.
    }
  }
  function release(id: number): void {
    try {
      if (ctx.root.hasPointerCapture?.(id)) ctx.root.releasePointerCapture(id)
    } catch {
      // Already released.
    }
  }
  const doc = ctx.root.ownerDocument
  doc.defaultView?.addEventListener('pointerdown', readFirst, { capture: true })
  doc.addEventListener('pointerdown', readAfterEditor, { capture: true })
  ctx.root.addEventListener('pointerdown', onDown, { capture: true })
  ctx.root.addEventListener('pointermove', onMove)
  ctx.root.addEventListener('pointerleave', onLeave)
  ctx.root.addEventListener('pointerup', onUp)
  ctx.root.addEventListener('pointercancel', onCancel)
  ctx.root.addEventListener('lostpointercapture', onCancel)
  ctx.root.addEventListener('keydown', onKey)
  doc.addEventListener('keydown', onPressEscape, { capture: true })
  ctx.root.addEventListener('keydown', onEditorEscape, { capture: true })
  ctx.root.addEventListener('touchmove', onTouchMove, { passive: false })
  ctx.root.addEventListener('scroll', replayPressed, { passive: true })

  const loggedUnknown = new Set<ToolId>()
  function logUnknownOnce(id: ToolId): void {
    if (loggedUnknown.has(id)) return
    loggedUnknown.add(id)
    console.error(unknownTool(id, [...byId.keys()]))
  }

  function set(id: ToolId, options?: object): void {
    const next = byId.get(id)
    if (!next) {
      console.error(unknownTool(id, [...byId.keys()]))
      return
    }
    if (options) registry.merge(id, options)
    presses.cancel()
    cancelPressed()
    editingMade = false
    madeEdit?.reset()
    current?.deactivate()
    // After `deactivate`, which may commit an open edit and report it made.
    clearMade()
    current = next
    madeEdit = next.kind === 'one-shot' || edits() ? createSelectionEdit(ctx) : undefined
    next.activate(ctx)
    ctx.root.dataset.inkTool = id
    const edited = edits()
    if (edited) ctx.root.dataset.inkEdits = edited.join(' ')
    else delete ctx.root.dataset.inkEdits
    ctx.root.style.cursor = next.cursor
    overLink = false
    hover(undefined)
    applyClaim()
    active.set(id)
  }
  /** Ends the live press's gesture, if any, and keeps its release from every tool. */
  function cancelPressed(): void {
    if (pressed === undefined) return
    if (editingMade) {
      editingMade = false
      madeEdit?.onPointerCancel()
    } else
      current?.onPointerCancel?.(
        new PointerEvent('pointercancel', { pointerId: pressed, isPrimary: true })
      )
    swallow.add(pressed)
    pressed = undefined
  }
  set(opts.initial ?? 'select-text')
  if (
    current === undefined &&
    opts.initial !== undefined &&
    opts.initial !== 'select-text'
  )
    set('select-text')

  return {
    active: readonly(active),
    set,
    setOptions(id, patch) {
      if (!byId.has(id)) return logUnknownOnce(id)
      registry.merge(id, patch)
    },
    options(id) {
      if (!byId.has(id)) {
        logUnknownOnce(id)
        return NO_OPTIONS
      }
      return registry.readable(id)
    },
    destroy() {
      presses.destroy()
      madeEdit?.reset()
      madeEdit = undefined
      current?.deactivate()
      current = undefined
      clearMade()
      doc.defaultView?.removeEventListener('pointerdown', readFirst, { capture: true })
      doc.removeEventListener('pointerdown', readAfterEditor, { capture: true })
      ctx.root.removeEventListener('pointerdown', onDown, { capture: true })
      ctx.root.removeEventListener('pointermove', onMove)
      ctx.root.removeEventListener('pointerleave', onLeave)
      hover(undefined)
      ctx.root.removeEventListener('pointerup', onUp)
      ctx.root.removeEventListener('pointercancel', onCancel)
      ctx.root.removeEventListener('lostpointercapture', onCancel)
      ctx.root.removeEventListener('keydown', onKey)
      doc.removeEventListener('keydown', onPressEscape, { capture: true })
      ctx.root.removeEventListener('keydown', onEditorEscape, { capture: true })
      ctx.root.removeEventListener('touchmove', onTouchMove)
      ctx.root.removeEventListener('scroll', replayPressed)
      stopLayout()
      delete ctx.root.dataset.inkTool
      delete ctx.root.dataset.inkEdits
      ctx.root.style.cursor = originalCursor
    },
  }
}

/**
 * True for an unmodified, unhandled Enter on the viewport's own elements: the scroll element
 * (`root`), a page host, or content of a page's text layer or canvas layer. Every other target
 * (annotations, custom slot content, any control a host puts in the page) keeps its Enter.
 * This is the keyboard trigger for the creation tools.
 */
export function isViewportEnter(e: KeyboardEvent, root: HTMLElement): boolean {
  if (e.key !== 'Enter' || e.defaultPrevented) return false
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return false
  const target = e.target
  if (target === root) return true
  if (!(target instanceof Element) || !root.contains(target)) return false
  if (target.matches('.ink-page[data-page]')) return true
  return target.closest('[data-ink-text-layer], [data-ink-canvas-layer]') !== null
}

/** True for a target on an annotation, a resize handle or a host's own link. */
function onAnnotation(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest('[data-annotation], a[href], [data-handle]') !== null
}

function pointerTypeOf(e: PointerEvent): PagePress['pointerType'] {
  return e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse'
}

/**
 * True when a press on `target` commits an open free-text editor (which has focus while open) or
 * closes an open Inkbar popover (a press outside it does).
 */
function dismisses(target: EventTarget | null, doc: Document): boolean {
  if (doc.activeElement?.closest('[data-ink-editor]')) return true
  const node = target instanceof Node ? target : null
  return [...doc.querySelectorAll<HTMLElement>('[data-ink-popover]')].some(
    (panel) => !panel.hidden && !panel.contains(node)
  )
}

/**
 * True for a press on `root` itself outside its client area: on a scroll bar (or its border).
 * Client coordinates only, so a synthetic press gives the same answer as a real one.
 */
function onScrollBar(e: PointerEvent, root: HTMLElement): boolean {
  if (e.target !== root) return false
  const r = root.getBoundingClientRect()
  const x = e.clientX - r.left - root.clientLeft
  const y = e.clientY - r.top - root.clientTop
  return x < 0 || y < 0 || x >= root.clientWidth || y >= root.clientHeight
}

/**
 * True for a target inside a custom annotation element (`data-custom`) but not that element
 * itself: the host's buttons and inputs there own their presses and keys, as in the overlay.
 * A form field's control, a free-text editor and a plugin layer's marks own theirs too.
 */
function inCustomContent(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  // A free-text editor's presses and keys are its own, too, and so are a plugin layer's
  // marks. The layer element itself lets presses through to the page underneath.
  if (target.closest('[data-ink-editor]')) return true
  // A form field takes its own presses and keys while it takes input at all.
  if (target.closest('[data-ink-form-layer] [data-ink-widget]')) return true
  const layer = target.closest('.ink-plugin-layer')
  if (layer && layer !== target) return true
  const el = target.closest('[data-annotation]')
  return (
    el !== null &&
    el !== target &&
    el.hasAttribute('data-custom') &&
    // Resize handles are the overlay's, not the host's content.
    target.closest('[data-handle]') === null
  )
}
