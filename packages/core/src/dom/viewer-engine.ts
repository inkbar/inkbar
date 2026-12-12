/*
 * The wiring every viewer needs: a viewport over the scroll element, page layers in each page
 * host it creates, page-error tracking, the tool controller and keyboard shortcuts. Framework
 * bindings and `createViewer` sit on top: they render their own chrome and get pages and
 * errors back through the callbacks.
 */
import { InkError, isInkError } from '../model/errors'
import {
  quadContainsPoint,
  rectContainsPoint,
  rectFromQuad,
  type Point,
  type Rect,
} from '../model/geometry'
import { readonly, writable, type Readable } from '../model/readable'
import {
  createSignatureLibrary,
  createStorageSignatureStore,
  type SignatureLibrary,
} from '../model/signatures'
import { createMemoryStorage, type InkStorage } from '../model/storage'

import { editingPaused } from './editing-paused'
import { createEngineNotice } from './engine-notice'
import { hasControl, type FormsMode, type SignFieldRequest } from './form-layer'
import { pageStopOrder } from './form-order'
import { createMarkFocus, type MarkFocus, type MarkFocusController } from './mark-focus'
import {
  createMessageState,
  type MessageState,
  type MessageStore,
} from './messages-state'
import { createNavigation, type Navigation } from './navigation'
import { createPageMount, type PageLayer, type PageMount } from './page-mount'
import { createPluginLayers } from './plugins/layer'
import { redactionBusy } from './redaction-actions'
import { createSearchHighlights } from './search/highlights'
import { getSelectionQuads } from './selection'
import { createSelectionAnchor } from './selection-anchor'
import { guardSelectionDrag } from './selection-drag'
import { trackTextSelection, type TextSelection } from './text-selection'
import {
  createToolController,
  createToolOptions,
  trackToolStyle,
  withHostTools,
  type Tool,
  type DraftState,
  type ToolController,
  type ToolId,
  type ToolOptions,
} from './tools'
import {
  markSelection as markPages,
  type SelectionMarkOverrides,
  type SelectionMarkType,
} from './tools/mark-selection'
import { FONT_FAMILIES, SIGNATURE_FONTS } from './ui'
import {
  createViewport,
  type FitPadding,
  type Viewport,
  type ZoomValue,
} from './viewport'
import { attachViewportKeys, VIEWPORT_KEYS } from './viewport-keys'

import type { LayoutMode } from './layout'
import type { DecorateAnnotation } from './overlay'
import type { PluginHost } from './plugins/host'
import type { SearchController } from './search/controller'
import type { PageTransform, ViewRotation } from './transform'
import type { InkMessagesInput } from '../messages'
import type { ToolStyle } from '../model/annotations/tool-style'
import type { InkDocument } from '../model/document'
import type { FormWidget, ViewerAction } from '../model/form/types'
import type { PageLink } from '../model/links'

/** A user-space point on a page, used to put the scroll position back after a rebuild. */
interface ScrollAnchor {
  page: number
  user: Point
  /** Whether the vertical position is restored too, not only the horizontal one. */
  vertical: boolean
}

export interface MountViewerOptions {
  container: HTMLElement
  document: InkDocument
  zoom?: ZoomValue
  page?: number
  mode?: LayoutMode
  rotation?: ViewRotation
  gap?: number
  /**
   * The space the fit zooms keep around a page, CSS px: a number for every side, or `x` (left
   * and right) and `y` (above and below). Default: the gap. See `FitPadding`.
   */
  fitPadding?: FitPadding
  buffer?: number
  /** Zoom the document on a two-finger pinch. Default `true`; see `ViewportOptions.pinchZoom`. */
  pinchZoom?: boolean
  tool?: ToolId
  /**
   * The creation tools (`allTools()`, or the ones the host imports); `select-text` and `select`
   * are always present. A later tool replaces an earlier one with its id, so a host tool can
   * replace a core one. The same instances are reused when the engine rebuilds.
   */
  tools?: Tool[]
  /**
   * The tools' options (the shape kind, the highlight kind…). A binding or `createViewer` passes
   * one it keeps for its own life, so options persist across documents, as for the life of the
   * viewer. By default the engine makes one, which lasts as long as the engine.
   */
  toolOptions?: ToolOptions
  /**
   * The style the tools create with. A binding passes its own, made with `trackToolStyle` and
   * its own history (and keeps its active group in step with the tool). By default the engine
   * makes one over the document's history.
   */
  toolStyle?: ToolStyle
  /**
   * The history the tools group a gesture's changes with (a group move, a sketch's swap to its
   * shape). A binding passes its own, so a controlled host's undo steps match the gesture. By
   * default the document's history.
   */
  toolHistory?: { batch(fn: () => void): void }
  /**
   * The font families text boxes offer, replacing the default `FONT_FAMILIES` (the PDF
   * standard families). Fonts beyond those are the PDF writer's to embed.
   */
  fonts?: string[]
  /**
   * What the viewer keeps between visits, such as saved signatures. Default: memory, gone on
   * reload (`createMemoryStorage`). `createLocalStorage()` keeps it in the browser.
   */
  storage?: InkStorage
  /**
   * The templates the `signature` tool and the signature controls share. A binding or
   * `createViewer` passes its own, so they outlive one document. A function is read each time
   * the library is needed, so a host that swaps its library after mount reaches the tool too.
   */
  signatureLibrary?: SignatureLibrary | (() => SignatureLibrary)
  /**
   * The handwriting fonts a typed signature offers. The host loads them (`@font-face`).
   * Default `SIGNATURE_FONTS`.
   */
  signatureFonts?: string[]
  /**
   * Tints fillable form fields, as other PDF viewers do. Default true. False sets
   * `data-ink-form-highlight="off"` on the container and each page's form layer.
   */
  formHighlight?: boolean
  /**
   * False leaves the file's links out: no link elements, no Tab stops, and a press on one does
   * nothing. Default true. The outline and `navigation` still work.
   */
  links?: boolean
  /**
   * What the pages do with the file's form fields: `'editable'` (the default), `'readonly'`
   * (values shown; no input, focus or Tab stop) or `'off'` (no field controls; the page shows
   * the fields as the file draws them). See `FormsMode`.
   */
  forms?: FormsMode
  /**
   * How Tab reaches the marks: annotations and plugin marks. `'tab'` (the default): each mark
   * is a Tab stop of its own. `'roving'`: the marks are one Tab stop together, so Tab enters the
   * viewer once and leaves it with the next press. `'none'`: no mark is a Tab stop; a press on a
   * mark or the host's own code focuses one, and the arrow keys move on from there.
   */
  markFocus?: MarkFocus
  /**
   * The words the page layers show (annotation, link and form field labels), over English:
   * any group, any subset of its keys. `setMessages` replaces them in place.
   */
  messages?: InkMessagesInput
  /** The locale dates are formatted for. Default: the `lang` of `messages`, else the browser's. */
  locale?: string
  /**
   * @internal A message state to share instead of making one from `messages` and `locale`:
   * `createViewer` passes its own, so the words outlive each document.
   */
  _messageState?: MessageStore
  /**
   * An empty signature field was activated: sign it, for instance by offering the saved
   * signatures anchored to `req.anchor` and calling `signField` with the one picked.
   * `createViewer` opens its signature menu here. Without it the field does nothing.
   */
  onSignField?(req: SignFieldRequest): void
  /**
   * The viewer asked the host to do something: a form's submit, mail, print or prompt, or a
   * link to a URL. Inkbar itself never does any of these.
   */
  onAction?(action: ViewerAction): void
  /** A form script called `app.alert`: show `message` (text, not markup) without blocking. */
  onFormAlert?(message: string): void
  /** Annotation content is rendered by the host (custom slots). Changing it needs `rebuild`. */
  customAnnotations?: boolean
  /**
   * The area-redaction and text-box drafts are rendered by the host (the draft slot): their
   * element is left empty and published as `draft`. Changing it needs `rebuild`.
   */
  customDrafts?: boolean
  /**
   * The app's own data attributes, classes and description for each annotation element, to
   * style or find its marks: `{ data: { 'my-flag': 'on' } }` writes `data-my-flag="on"`.
   * Decorations re-apply whenever the annotations change; when the function's output changes
   * for another reason (app state it reads), call `redecorate()`. Core's attributes and `ink-`
   * classes cannot be overridden.
   */
  decorateAnnotation?: DecorateAnnotation
  /**
   * The viewer's plugins. Their tools join `tools`, their layers are drawn on every page the
   * engine mounts, and the host's `decorate` replaces `decorateAnnotation`: build the host with
   * the app's decoration (its `decorate` option) so the two compose.
   */
  plugins?: PluginHost
  /**
   * The viewer's search controller. Its matches are highlighted on every page the engine
   * mounts, below the annotations.
   */
  search?: SearchController
  onActivate?(id: string): void
  /**
   * After every (re)build: subscribe to the new viewport and controller here. It fires inside
   * `mountViewer` before it returns, and after the build's `onPageMount` calls.
   */
  onBuild?(viewport: Viewport, tools: ToolController): void
  /**
   * The viewport mounts pages synchronously, so a build's `onPageMount` calls fire before its
   * `onBuild` (on the first build, before `mountViewer` returns). Do not read `engine.viewport`
   * or `engine.tools` here: during a rebuild they still point at the destroyed objects. Use
   * the arguments, or wait for `onBuild`.
   */
  onPageMount?(page: number, mount: PageMount, host: HTMLElement): void
  /** Same ordering rule as `onPageMount`: do not read `engine.viewport` or `engine.tools`. */
  onPageUnmount?(page: number): void
  /**
   * `error` when a page's canvas or text layer fails; `null` once every failed layer recovers.
   * Unmounting a failed page does not emit `null`: hosts that track errors by page must clear
   * them in `onPageUnmount`. Same ordering rule as `onPageMount`: do not read `engine.viewport`
   * or `engine.tools`. While the document has stopped reading (`document.engineStopped`) a page
   * that cannot draw reports nothing: the notice over the pages is the one message.
   */
  onPageError?(page: number, error: InkError | null): void
  /**
   * The document stopped reading (`document.engineStopped`): `EngineUnavailable`, once per stop.
   * Meanwhile a notice over the pages offers to start it again, and annotating pauses.
   */
  onError?(error: InkError): void
}

export interface ViewerEngine {
  readonly viewport: Viewport
  readonly tools: ToolController
  /**
   * The style each group creates with, shared by the tools and the style controls. It lives as
   * long as the engine, across rebuilds.
   */
  readonly toolStyle: ToolStyle
  /** The font families text boxes offer: the `fonts` option, else `FONT_FAMILIES`. */
  readonly fonts: readonly string[]
  /** The signature templates: the host's current library, or the engine's own. */
  readonly signatures: SignatureLibrary
  /** The `storage` option, or a new memory store. */
  readonly storage: InkStorage
  /** The fonts a typed signature offers: the `signatureFonts` option, else `SIGNATURE_FONTS`. */
  readonly signatureFonts: readonly string[]
  readonly pages: ReadonlyMap<number, PageMount>
  /**
   * Back and forward through the document's jumps: links, outline items and form buttons that
   * go to a page. It lasts as long as the engine, across rebuilds, and starts empty for each
   * document. URL targets reach `onAction`.
   */
  readonly navigation: Navigation
  /**
   * Recreates the viewport for construction-only options, keeping zoom, page, mode, rotation
   * and tool. The scroll position is kept too: the user-space point at the top-left of the
   * visible area stays there. When that corner is in a gap rather than on a page, the page below
   * the gap lands where `scrollToPage` puts it, with the new gap above it.
   */
  rebuild(opts: {
    gap?: number
    buffer?: number
    pinchZoom?: boolean
    customAnnotations?: boolean
    customDrafts?: boolean
    links?: boolean
    forms?: FormsMode
  }): void
  /**
   * Runs `decorateAnnotation` (or the plugins' `decorate`) again for every mounted annotation
   * element, without re-rendering anything else. Call it when the decorations would change but
   * no annotation did.
   */
  redecorate(): void
  /**
   * Turns the form field tint on or off for the mounted pages and those mounted later, in
   * place: no page renders again and no field loses focus or typed text.
   */
  setFormHighlight(on: boolean): void
  /** Replaces the `markFocus` option, in place: nothing renders again. */
  setMarkFocus(mode: MarkFocus): void
  /**
   * Replaces the `fitPadding` option for this viewport and the ones `rebuild` makes;
   * `undefined` goes back to the gap. Only a zoom that is a fit mode changes.
   */
  setFitPadding(padding: FitPadding | undefined): void
  /**
   * The words and locale the page layers show now. Each change sets a new value, so
   * subscribers re-run even when nothing differs.
   */
  readonly messages: Readable<MessageState>
  /**
   * The live area-redaction or text-box draft while one is dragged out, for the host to render
   * into its element; always `null` without `customDrafts`. It lasts across rebuilds.
   */
  readonly draft: Readable<DraftState | null>
  /**
   * Replaces the `messages` option: English with `messages` over it. The mounted pages relabel
   * in place; nothing renders again and nothing loses focus. Calling it with the same object
   * relabels too, which re-reads a host's label functions.
   */
  setMessages(messages: InkMessagesInput | undefined): void
  /** Replaces the `locale` option, in place as `setMessages` does. */
  setLocale(locale: string | undefined): void
  /**
   * The text selected in this viewer's pages, once it settles: on release of a press, on each
   * keyboard change, and after a touch selection goes quiet. Null while nothing is selected
   * here, while the active tool is not `select-text`, while editing is paused
   * (`editingPaused`), and once the engine is destroyed. One readable for the engine's life,
   * across rebuilds.
   */
  readonly textSelection: Readable<TextSelection | null>
  /**
   * Marks the last published `textSelection` as `type`, one annotation per page, styled as the
   * tools style them with `overrides` over that, in one undo step. Then it clears the text
   * selection and selects the marks. Returns their ids (in controlled mode, the proposed ones),
   * or `[]` when nothing is selected, the active tool is not `select-text` or editing is paused.
   * It works from the snapshot, so a press that collapsed the selection first still marks what
   * was shown.
   */
  markSelection<T extends SelectionMarkType>(
    type: T,
    overrides?: SelectionMarkOverrides<T>
  ): string[]
  /** Removes the text selection from this viewer's pages and publishes null. */
  clearTextSelection(): void
  destroy(): void
}

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'summary',
  '[tabindex]',
  '[contenteditable]',
].join(', ')

/** Whether `c` takes focus from Tab: enabled, rendered, visible and not inert. */
function tabbable(c: HTMLElement): boolean {
  if (c.matches(':disabled') || c.closest('[inert]') || c.getClientRects().length === 0)
    return false
  return c.ownerDocument.defaultView?.getComputedStyle(c).visibility === 'visible'
}

/**
 * The element the browser's Tab moves to from `from` (`back`: Shift+Tab), skipping `from`'s
 * own descendants (`from` may be the viewer). Forward, that is the next element in document
 * order with tabindex 0: from a tabindex-0 control the browser never moves to a positive one.
 * Back, it is the previous tabindex-0 element, else the last of the positive tabindex ones,
 * which the browser visits first. Inside a shadow root it looks only within that root.
 */
function nextFocusable(from: Element, back: boolean): HTMLElement | undefined {
  // The tree the viewer lives in: a shadow root that hosts it, else the document.
  const root = from.getRootNode()
  const scope: ParentNode = root instanceof ShadowRoot ? root : from.ownerDocument
  const all = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (c) => c.tabIndex >= 0 && !from.contains(c) && tabbable(c)
  )
  const after = (c: Element) =>
    (from.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  const zero = all.filter((c) => c.tabIndex === 0)
  if (!back) return zero.find(after)
  const before = zero.filter((c) => !after(c)).at(-1)
  if (before) return before
  // Positive tabindex elements go first, by tabindex and then document order.
  return all
    .filter((c) => c.tabIndex > 0)
    .sort((a, b) => a.tabIndex - b.tabIndex)
    .at(-1)
}

/** The tools under which form fields take input: the pointer tools, which make nothing. */
const FORM_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['select-text', 'select'])

/**
 * Mounts a viewer of `opts.document` in `opts.container`, the element the pages scroll in. While
 * the document is stopped a notice shows over the pages: it goes just before the container and
 * is placed against the nearest positioned ancestor, so give the container a positioned parent
 * (`position: relative`, say). `createViewer` does.
 */
export function mountViewer(opts: MountViewerOptions): ViewerEngine {
  const { container: el, document: doc } = opts
  let highlight = opts.formHighlight ?? true
  /** The `markFocus` option, which the page overlays and the mark stop follow. */
  const markFocus = writable<MarkFocus>(opts.markFocus ?? 'tab')
  if (!highlight) el.dataset.inkFormHighlight = 'off'
  /** The words for the engine's life, across rebuilds: the viewer's, or the engine's own. */
  const messages = opts._messageState ?? createMessageState(opts.messages, opts.locale)
  // New words: every open text box editor is renamed in place, a new box's editor included,
  // which the text box tool opens before the box has an element of its own.
  const stopEditorNames = messages.subscribe(({ messages: m }) => {
    for (const field of el.querySelectorAll('[data-ink-editor]'))
      field.setAttribute('aria-label', m.annotations.freetext)
  })
  // While the document's marks are applied the viewer takes no input: an edit made meanwhile
  // would not reach the redacted file. The apply is short, and the document is replaced after it.
  const applying = redactionBusy(doc)
  // Meanwhile a polite live region beside the pages says so: inert content is not read out.
  const applyingStatus = el.ownerDocument.createElement('div')
  applyingStatus.className = 'ink-visually-hidden'
  applyingStatus.setAttribute('aria-live', 'polite')
  applyingStatus.setAttribute('data-ink-redaction-status', '')
  el.after(applyingStatus)
  const sayApplying = (): void => {
    const said = applying.get() ? messages.get().messages.viewer.redacting : ''
    if (applyingStatus.textContent !== said) applyingStatus.textContent = said
  }
  const stopApplying = applying.subscribe(sayApplying)
  const stopPaused = applying.subscribe((on) => el.toggleAttribute('inert', on))
  const stopApplyingWords = messages.subscribe(sayApplying)
  el.toggleAttribute('inert', applying.get())
  /** The element the viewport puts the pages in; a rebuild makes a new one. */
  const pagesOf = (): HTMLElement | null =>
    el.querySelector<HTMLElement>(':scope > [data-ink-pages]')
  /**
   * While the document has stopped reading, the pages, and pages mounted meanwhile, are inert:
   * they take no press, focus or key. The scroll area itself is not, so the wheel, touch, the
   * keyboard and the scroll bars still scroll it, and zoom still works.
   */
  const pausePages = (on: boolean): void => {
    pagesOf()?.toggleAttribute('inert', on)
  }
  // The tools listen on the scroll area, which takes the presses that pass the inert pages: no
  // tool hears them while stopped. Captured, and added before the tools' own listeners.
  const onStoppedPress = (e: PointerEvent): void => {
    if (doc.engineStopped.get()) e.stopImmediatePropagation()
  }
  // Nor a key that would act on the selection: Delete, Enter or an arrow's nudge. Chords, Tab
  // and the viewport's own keys go on; an arrow, Space or Page key still scrolls by default.
  const onStoppedKey = (e: KeyboardEvent): void => {
    if (!doc.engineStopped.get() || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Tab' || VIEWPORT_KEYS.has(e.key)) return
    e.stopImmediatePropagation()
  }
  el.addEventListener('pointerdown', onStoppedPress, { capture: true })
  el.addEventListener('keydown', onStoppedKey, { capture: true })
  const notice = createEngineNotice({
    container: el,
    document: doc,
    messages,
    onError: (error) => opts.onError?.(error),
    pause: pausePages,
  })
  const pages = new Map<number, PageMount>()
  let gap = opts.gap
  let fitPadding = opts.fitPadding
  let buffer = opts.buffer
  let pinchZoom = opts.pinchZoom
  let custom = opts.customAnnotations ?? false
  let linksOn = opts.links ?? true
  let forms: FormsMode = opts.forms ?? 'editable'
  /** The links the pages show and follow: none while `links` is off. */
  const pageLinks = (page: number): readonly PageLink[] =>
    linksOn ? doc.links(page) : []
  let customDrafts = opts.customDrafts ?? false
  const draft = writable<DraftState | null>(null)
  const draftReporter = {
    show: (d: DraftState) => draft.set(d),
    hide: () => draft.set(null),
  }
  let viewport: Viewport
  let tools: ToolController
  let stopKeys: () => void = () => undefined
  let stopActive: () => void = () => undefined
  let stopSelectionTool: () => void = () => undefined
  let stopFormTools: () => void = () => undefined
  let stopPageEvents: () => void = () => undefined
  let marks: MarkFocusController | undefined
  let destroyed = false
  const plugins = opts.plugins
  const hostTools = [...(opts.tools ?? []), ...(plugins?.tools ?? [])]
  /** Plugin layers follow the host for the engine's life, across rebuilds. */
  const layers = plugins && createPluginLayers(plugins)
  /** Match highlights follow the controller for the engine's life, across rebuilds. */
  const highlights = opts.search && createSearchHighlights(opts.search)
  const decorate: DecorateAnnotation = plugins
    ? (a) => plugins.decorate(a)
    : (a) => opts.decorateAnnotation?.(a)
  /** A plugin's `ctx.redecorate()` reaches every page this engine has mounted. */
  const stopRedecorate = plugins?.watchRedecorate(() => {
    for (const mount of pages.values()) mount.overlay.redecorate()
  })
  /** The plugin host follows the `markFocus` option, for its host-rendered marks' actions. */
  plugins?.setMarkFocus(markFocus.get())
  const stopPluginFocus =
    plugins && markFocus.subscribe((mode) => plugins.setMarkFocus(mode))
  /** Option values outlive rebuilds: every controller shares this registry. */
  const toolOptions = opts.toolOptions ?? createToolOptions()
  /** Without a host style, the engine's own follows the active tool across rebuilds. */
  const tracker = opts.toolStyle
    ? undefined
    : trackToolStyle({
        store: doc.annotations,
        history: opts.toolHistory ?? doc.history,
        tools: hostTools,
        tool: opts.tool,
      })
  const toolStyle = opts.toolStyle ?? (tracker as NonNullable<typeof tracker>).toolStyle
  const storage = opts.storage ?? createMemoryStorage()
  const host = opts.signatureLibrary
  const own = host
    ? undefined
    : createSignatureLibrary(createStorageSignatureStore(storage))
  /** The library now: a host getter is read each time, so a swapped library takes effect. */
  const signatures = (): SignatureLibrary =>
    typeof host === 'function' ? host() : (host ?? (own as SignatureLibrary))
  void signatures().refresh()

  const paused = editingPaused(doc)
  /** Whether the text selection is published and can be marked: select-text, not paused. */
  const selectionEnabled = (): boolean =>
    !destroyed &&
    (tools as ToolController | undefined)?.active.get() === 'select-text' &&
    !paused.get()
  /** First, so a release puts the text layers back before the tracker reads the selection. */
  const stopSelectionDrag = guardSelectionDrag(el)
  /**
   * The text selection follows the scroll element for the engine's life; pages count only while
   * mounted, read through the current viewport.
   */
  const textTracker = trackTextSelection({
    root: el,
    pageFor: (pageHost) => {
      const page = Number(pageHost.dataset.page)
      if (destroyed || !pages.has(page)) return undefined
      return { page, transform: viewport.transformFor(page) }
    },
    enabled: selectionEnabled,
  })
  /** What callers see: the tracker's value, and null once the engine is gone. */
  const textSelection = writable<TextSelection | null>(null)
  /** The invisible element menus anchor to, on the last selected page. */
  const selectionAnchor = createSelectionAnchor()
  const stopTextSelection = textTracker.state.subscribe((value) => {
    // The anchor first, so a subscriber that places a menu reads the new selection's anchor.
    selectionAnchor.set(destroyed ? null : value)
    textSelection.set(destroyed ? null : value)
  })
  const stopSelectionPaused = paused.subscribe(() => textTracker.refresh())
  /**
   * Escape in the viewer clears a text selection. Heard on the window, so the viewer's own
   * Escape handlers, a popover's on the document included, run first: one that took the key
   * prevents its default, and the selection stays.
   */
  const onSelectionEscape = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
    if (!textSelection.get() || !e.composedPath().includes(el)) return
    e.preventDefault()
    textTracker.clear()
  }
  const win = el.ownerDocument.defaultView
  win?.addEventListener('keydown', onSelectionEscape)

  function mountPage(page: number, host: HTMLElement, transform: PageTransform): void {
    /** Layers that failed and have not rendered since; the error clears when this empties. */
    const failed = new Set<PageLayer>()
    let error: InkError | null = null
    const isCustom = custom
    const mount = createPageMount({
      document: doc,
      page,
      host,
      transform,
      store: doc.annotations,
      onActivate: (id) => opts.onActivate?.(id),
      isCustom: () => isCustom,
      decorate,
      formHighlight: highlight,
      messages,
      markFocus,
      // While a build mounts its pages, `tools` is unset or the old controller; the build
      // refreshes the fields once its controller exists.
      formActive: formsActive,
      links: linksOn,
      forms,
      onSignField: (req) => opts.onSignField?.(req),
      followLink: (target, o) => void navigation.follow(target, o),
      ...(layers ? { layers } : {}),
      ...(highlights ? { highlights } : {}),
      onError: (cause, layer) => {
        // The document has stopped reading: the notice says so, and the page keeps what it
        // has drawn until it starts again.
        if (
          isInkError(cause) &&
          cause.code === 'EngineUnavailable' &&
          doc.engineStopped.get()
        )
          return
        failed.add(layer)
        // The first failure wins: a canvas and a text layer failing together report once.
        if (error) return
        error = isInkError(cause)
          ? cause
          : new InkError(
              'InvalidPdf',
              cause instanceof Error ? cause.message : String(cause),
              { page },
              cause
            )
        host.setAttribute('data-state', 'error')
        opts.onPageError?.(page, error)
      },
      onRendered: (layer) => {
        failed.delete(layer)
        if (!error || failed.size > 0) return
        error = null
        host.removeAttribute('data-state')
        opts.onPageError?.(page, null)
      },
    })
    pages.set(page, mount)
    selectionAnchor.pageChanged(page, mount.overlay.element, transform)
    opts.onPageMount?.(page, mount, host)
    if (tabWait?.page === page) tabWait.retry()
  }

  /** Whether form fields take input under the active tool. */
  const formsActive = (): boolean => {
    if (forms !== 'editable') return false
    const id = (tools as ToolController | undefined)?.active.get()
    return id !== undefined && FORM_TOOLS.has(id)
  }

  /**
   * The first stop (`last`: the last) in Tab order on `page`, by its user-space rect, among the
   * fields with a control to stop at (while fields take input) and the links Inkbar follows.
   * `widgets` holds those fields' widgets by page.
   */
  function tabEdge(
    page: number,
    last: boolean,
    widgets: ReadonlyMap<number, readonly FormWidget[]>
  ): Rect | undefined {
    const state = doc.form.widgetState.get()
    const shown = (widgets.get(page) ?? []).filter(
      (w) => !(state[w.id]?.hidden ?? (w.hidden || w.printOnly))
    )
    const links = pageLinks(page).filter((l) => l.target.kind !== 'unsupported')
    if (shown.length === 0 && links.length === 0) return undefined
    const rects = new Map<string, Rect>([
      ...shown.map((w) => [w.id, w.rect] as const),
      ...links.map(
        (l) => [l.id, l.quads?.[0] ? rectFromQuad(l.quads[0]) : l.rect] as const
      ),
    ])
    const order = pageStopOrder(
      shown,
      links,
      doc.form._tabs.get(page),
      doc.pages[page],
      page,
      doc.form._structure.get(page)
    )
    const id = last ? order.at(-1) : order[0]
    return id === undefined ? undefined : rects.get(id)
  }

  /** The page a Tab waits for: its stops were not mounted when the view scrolled to it. */
  let tabWait: { page: number; retry: () => void; cancel: () => void } | undefined

  /** The first stop of `page` (`back`: its last), once the page is mounted. */
  const edgeStop = (page: number, back: boolean): HTMLElement | undefined => {
    const stops = pages.get(page)?.tabStops() ?? []
    return back ? stops.at(-1) : stops[0]
  }

  /**
   * Focuses `page`'s edge stop when the page mounts, or on the next animation frame,
   * whichever comes first. Tries once; when the page still has no stop, Tab goes where the
   * browser would have taken it from `from` (`nextFocusable`), or past the viewer when `from`
   * has unmounted. With nowhere to go, focus returns to the document.
   */
  function awaitTabStop(page: number, back: boolean, from: Element): void {
    tabWait?.cancel()
    const frame = requestAnimationFrame(() => wait.retry())
    const wait = {
      page,
      retry: () => {
        wait.cancel()
        if (destroyed) return
        const stop = edgeStop(page, back)
        if (stop) {
          stop.focus()
          return
        }
        const next = nextFocusable(from.isConnected ? from : el, back)
        if (next) next.focus()
        // Nothing to move to: give focus back to the document, as the browser would leave the
        // page, so the next Tab starts over from there.
        else if (from instanceof HTMLElement && from.isConnected) from.blur()
        else (el.ownerDocument.activeElement as HTMLElement | null)?.blur()
      },
      cancel: () => {
        cancelAnimationFrame(frame)
        if (tabWait === wait) tabWait = undefined
      },
    }
    tabWait = wait
  }

  /**
   * Tab among a page's fields and links, and across pages. On a page with both, Tab follows the
   * page's one order of them: they sit in two layers, so the browser's own Tab would visit one
   * layer and then the other. Tab on a page's last stop (Shift+Tab on its first) goes to the
   * first (last) stop of the next (previous) page that has any, mounting it and scrolling it
   * into view. A page that has not mounted once the view scrolls to it gets one more try, when
   * it mounts or on the next frame; after that, focus moves on as the browser's Tab would. Past
   * the last page's stops, Tab leaves the viewer as usual.
   */
  function onPageTab(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented)
      return
    const target = e.target
    if (
      !(target instanceof HTMLElement) ||
      !target.closest('[data-ink-form-layer], [data-ink-link-layer]')
    )
      return
    const back = e.shiftKey
    const from = [...pages].find(
      ([, m]) => m.form?.element.contains(target) || m.links?.element.contains(target)
    )
    if (!from) return
    const [page, mount] = from
    const stops = mount.tabStops()
    const at = stops.indexOf(target)
    if (at < 0) return
    const within = stops[back ? at - 1 : at + 1]
    if (within) {
      if (mount.form && mount.links) {
        e.preventDefault()
        within.focus()
      }
      return
    }
    const fields = formsActive() ? doc.form.fields.get() : []
    const widgets = new Map<number, FormWidget[]>()
    for (const f of fields)
      if (hasControl(f))
        for (const w of f.widgets) {
          const list = widgets.get(w.page) ?? []
          list.push(w)
          widgets.set(w.page, list)
        }
    for (
      let next = page + (back ? -1 : 1);
      next >= 0 && next < doc.pages.length;
      next += back ? -1 : 1
    ) {
      const rect = tabEdge(next, back, widgets)
      if (!rect) continue
      viewport.scrollToRect(next, rect)
      const to = edgeStop(next, back)
      if (to) {
        e.preventDefault()
        to.focus()
        return
      }
      if (!pages.has(next)) {
        e.preventDefault()
        awaitTabStop(next, back, target)
        return
      }
    }
    // Past the ends in `'roving'` mode the browser's Tab would follow the DOM, where the marks
    // come after each page's fields and links: Tab leaves the viewer instead, and Shift+Tab
    // goes to the marks' one stop.
    if (markFocus.get() !== 'roving') return
    const to = back ? marks?.entry() : nextFocusable(el, false)
    if (to) {
      e.preventDefault()
      to.focus()
    } else if (!back) {
      // Nothing after the viewer: the browser's Tab leaves the page, as from any last stop,
      // passing by the marks' stop that may follow this one in the DOM. Blurring instead would
      // leave the browser's Tab to start from here next time, and land on that stop.
      marks?.passOver()
    }
  }
  el.addEventListener('keydown', onPageTab)

  /**
   * The Tab key pressed now, and whether with Shift: set on its keydown, wherever focus is, and
   * cleared once the browser has moved focus for it, so a pointer press never counts.
   */
  let tabbing: { back: boolean } | undefined
  const onTabKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Tab') return
    const press = { back: e.shiftKey }
    tabbing = press
    setTimeout(() => {
      if (tabbing === press) tabbing = undefined
    })
  }
  el.ownerDocument.addEventListener('keydown', onTabKey, true)

  /**
   * Tab from outside a page onto its fields and links starts at the page's first stop (Shift+Tab
   * at its last). The browser enters by DOM order, which on a page with both is the first link or
   * the last field, so stops before it in the page's order would be skipped.
   */
  function onStopFocus(e: FocusEvent): void {
    const target = e.target
    if (!tabbing || !(target instanceof HTMLElement)) return
    const on = [...pages.values()].find(
      (m) => m.form?.element.contains(target) || m.links?.element.contains(target)
    )
    if (!on?.form || !on.links) return
    const from = e.relatedTarget
    if (
      from instanceof Node &&
      (on.form.element.contains(from) || on.links.element.contains(from))
    )
      return
    const stops = on.tabStops()
    if (!stops.includes(target)) return
    const edge = tabbing.back ? stops.at(-1) : stops[0]
    if (edge && edge !== target) edge.focus()
  }
  el.addEventListener('focusin', onStopFocus)

  const reportAction = (a: ViewerAction): void => opts.onAction?.(a)

  /**
   * History of the jumps made in this document. "Here" is the point the rebuild anchor keeps:
   * the top-left of the visible area as an `xyz` destination, so Back puts the view where it
   * was. When that corner is in a gap, `top` is left out and the page lands at its top.
   */
  const navigation = createNavigation({
    viewport: () => (destroyed ? undefined : viewport),
    document: () => (destroyed ? undefined : doc),
    here: () => {
      const a = scrollAnchor(viewport)
      return (
        a && {
          page: a.page,
          fit: 'xyz',
          left: a.user.x,
          top: a.vertical ? a.user.y : undefined,
        }
      )
    },
    report: reportAction,
  })

  // What the form asks of the host, and a field's go-to action, which the viewer runs itself
  // as a jump Back returns from.
  const stopForm = [
    doc.form.on('action', reportAction),
    doc.form.on('alert', (message) => opts.onFormAlert?.(message)),
    doc.form.on('goto', (page) => navigation.goTo({ page, fit: 'fit' })),
  ]

  /**
   * The page whose open scripts ran last, and has not closed since. Page open and close events
   * follow the viewport's current page, as Acrobat runs them for the page a person is on, not for
   * the pages mounted around it; a rebuild that keeps the page sends neither.
   */
  let openPage: number | undefined
  function openPageEvents(next: number | undefined): void {
    if (next === openPage) return
    if (openPage !== undefined) void doc.form._pageEvent(openPage, 'PageClose')
    openPage = next
    if (next !== undefined) void doc.form._pageEvent(next, 'PageOpen')
  }

  function unmountPage(page: number): void {
    const mount = pages.get(page)
    if (!mount) return
    pages.delete(page)
    selectionAnchor.pageGone(page)
    // The selection loses that page's part.
    textTracker.refresh()
    // A draft on this page leaves with its host; the tool drops it on its next pointer event.
    if (draft.get()?.page === page) draft.set(null)
    opts.onPageUnmount?.(page)
    mount.destroy()
  }

  /** The client point at the top-left of the container's visible content area. */
  function viewTopLeft(): Point {
    const r = el.getBoundingClientRect()
    return { x: r.left + el.clientLeft, y: r.top + el.clientTop }
  }

  /** The client point of the pages element's top-left: the origin of the layout's page boxes. */
  function layoutOrigin(): Point | undefined {
    const pagesEl = el.querySelector<HTMLElement>(':scope > [data-ink-pages]')
    if (!pagesEl) return undefined
    const r = pagesEl.getBoundingClientRect()
    return { x: r.left, y: r.top }
  }

  /**
   * Where the view sits before a rebuild: the user-space point under the top-left of the
   * visible area, on the page whose box contains it. When the top of the view is in a gap or a
   * margin, only the horizontal position is kept, and the page lands where `scrollToPage` puts
   * it, the new gap above it (a view resting at a page boundary stays at that boundary).
   */
  function scrollAnchor(vp: Viewport): ScrollAnchor | undefined {
    const o = layoutOrigin()
    if (!o) return undefined
    const corner = viewTopLeft()
    const x = corner.x - o.x
    const y = corner.y - o.y
    const boxes = vp.layout.get().boxes
    const inside = boxes.find((b) => y >= b.top && y < b.top + b.height)
    // In a gap or margin: the page just below it, which the view reaches first. Past the
    // last page there is none, so the current page stands in.
    const box =
      inside ??
      boxes.find((b) => b.top > y) ??
      boxes.find((b) => b.index === vp.currentPage.get())
    if (!box) return undefined
    // Transforms are affine, so a point left or right of the page maps back exactly too.
    const user = vp.transformFor(box.index).fromCss({ x: x - box.left, y: y - box.top })
    return { page: box.index, user, vertical: inside !== undefined }
  }

  /** Scrolls so the anchor's point sits under the top-left of the visible area again. */
  function restoreScroll(vp: Viewport, anchor: ScrollAnchor): void {
    const o = layoutOrigin()
    const box = vp.layout.get().boxes.find((b) => b.index === anchor.page)
    if (!o || !box) return
    const css = vp.transformFor(anchor.page).toCss(anchor.user)
    const corner = viewTopLeft()
    el.scrollLeft += o.x + box.left + css.x - corner.x
    if (anchor.vertical) el.scrollTop += o.y + box.top + css.y - corner.y
  }

  /**
   * The link a press at user-space `point` on `page` follows: of the live links whose quads (or
   * rect, without quads) hold the point, the topmost, which is the last in the file. Unsupported
   * links are not live, and nor are destinations the page's link layer found go nowhere (it
   * marks their stop `aria-disabled`).
   */
  function linkAt(vp: Viewport, page: number, point: Point): PageLink | undefined {
    const host = vp.hostFor(page)
    const dead = (l: PageLink): boolean =>
      host
        ?.querySelector(`[data-ink-link-layer] [data-ink-link="${CSS.escape(l.id)}"]`)
        ?.getAttribute('aria-disabled') === 'true'
    const links = pageLinks(page)
    for (let i = links.length - 1; i >= 0; i--) {
      const l = links[i]!
      const hit = l.quads?.length
        ? l.quads.some((q) => quadContainsPoint(q, point))
        : rectContainsPoint(l.rect, point)
      if (hit && l.target.kind !== 'unsupported' && !dead(l)) return l
    }
    return undefined
  }

  /** The pieces of the hovered link, which carry `data-ink-hover` for the theme's tint. */
  let hoveredPieces: Element[] = []
  function markHover(vp: Viewport, link: PageLink | undefined): void {
    for (const piece of hoveredPieces) piece.removeAttribute('data-ink-hover')
    hoveredPieces = link
      ? [
          ...(vp
            .hostFor(link.page)
            ?.querySelectorAll(
              `[data-ink-link-layer] [data-ink-link="${CSS.escape(link.id)}"]`
            ) ?? []),
        ]
      : []
    for (const piece of hoveredPieces) piece.setAttribute('data-ink-hover', '')
  }

  function build(state: {
    zoom: ZoomValue
    page: number | undefined
    mode: LayoutMode | undefined
    rotation: ViewRotation | undefined
    tool: ToolId | undefined
    anchor?: ScrollAnchor | undefined
  }): void {
    const vp = createViewport({
      container: el,
      document: doc,
      zoom: state.zoom,
      ...(state.mode === undefined ? {} : { mode: state.mode }),
      ...(state.rotation === undefined ? {} : { rotation: state.rotation }),
      ...(gap === undefined ? {} : { gap }),
      ...(fitPadding === undefined ? {} : { fitPadding }),
      ...(buffer === undefined ? {} : { buffer }),
      ...(pinchZoom === undefined ? {} : { pinchZoom }),
      onMount: mountPage,
      onUpdate: (page, _host, transform) => {
        const mount = pages.get(page)
        if (!mount) return
        mount.update(transform)
        selectionAnchor.pageChanged(page, mount.overlay.element, transform)
      },
      onUnmount: unmountPage,
    })
    // Pages a rebuild mounts while the document is stopped are inert as well.
    if (doc.engineStopped.get()) pausePages(true)
    const list = withHostTools(hostTools)
    const tc = createToolController({
      ...(state.tool === undefined ? {} : { initial: state.tool }),
      tools: list,
      options: toolOptions,
      ...(plugins && { onPress: (kind, press) => plugins.emitPress(kind, press) }),
      linkAt: (page, point) => linkAt(vp, page, point),
      onLink: (link) => void navigation.follow(link.target, { from: link.page }),
      onLinkHover: (link) => markHover(vp, link),
      ctx: {
        toolStyle,
        store: doc.annotations,
        viewport: vp,
        root: el,
        selectionQuads: () =>
          getSelectionQuads(el, (host) => {
            const page = Number(host.dataset.page)
            return { page, transform: vp.transformFor(page) }
          }),
        clearSelection: () =>
          el.ownerDocument.defaultView?.getSelection()?.removeAllRanges(),
        onActivate: (id) => opts.onActivate?.(id),
        ...(customDrafts ? { draft: draftReporter } : {}),
        history: opts.toolHistory ?? doc.history,
        get signatures() {
          return signatures()
        },
        get messages() {
          return messages.get().messages
        },
      },
    })
    viewport = vp
    tools = tc
    marks = createMarkFocus({
      container: el,
      viewport: vp,
      document: doc,
      store: doc.annotations,
      plugins,
      mode: markFocus,
      fieldStops: () =>
        [...pages].sort(([a], [b]) => a - b).flatMap(([, mount]) => mount.tabStops()),
      outside: (back) => nextFocusable(el, back),
    })
    if (tracker) {
      tracker.setTool(tc.active.get())
      stopActive = tc.active.subscribe((id) => tracker.setTool(id))
    }
    const refreshForms = () => {
      for (const mount of pages.values()) mount.form?.refresh()
    }
    stopFormTools = tc.active.subscribe(refreshForms)
    refreshForms()
    stopSelectionTool = tc.active.subscribe(() => textTracker.refresh())
    textTracker.refresh()
    stopKeys = attachViewportKeys(el, {
      viewport: vp,
      pageCount: () => doc.pages.length,
      annotationKeys: () => markFocus.get() !== 'tab',
    })
    // A view resting in a gap lands on the page below it, not on the most visible page.
    // The scroll position resets on teardown, so the guard below must not skip a gap anchor.
    if (state.anchor && !state.anchor.vertical) vp.scrollToPage(state.anchor.page)
    else if (state.page !== undefined && state.page !== vp.currentPage.get())
      vp.scrollToPage(state.page)
    if (state.anchor) restoreScroll(vp, state.anchor)
    openPageEvents(vp.currentPage.get())
    stopPageEvents = vp.currentPage.subscribe(openPageEvents)
    opts.onBuild?.(vp, tc)
  }

  function teardown(): void {
    // First, so the pages going hand nothing to it.
    marks?.destroy()
    stopKeys()
    stopActive()
    stopFormTools()
    stopSelectionTool()
    stopPageEvents()
    tools.destroy()
    // A draft goes with its build, whether or not its tool said so.
    draft.set(null)
    // The viewport unmounts every page it mounted, which destroys the page mounts.
    viewport.destroy()
    for (const page of [...pages.keys()]) unmountPage(page)
  }

  build({
    zoom: opts.zoom ?? 'fit-width',
    page: opts.page,
    mode: opts.mode,
    rotation: opts.rotation,
    tool: opts.tool,
  })

  return {
    get viewport() {
      return viewport
    },
    get tools() {
      return tools
    },
    toolStyle,
    fonts: opts.fonts ? [...opts.fonts] : FONT_FAMILIES,
    get signatures() {
      return signatures()
    },
    storage,
    signatureFonts: opts.signatureFonts ? [...opts.signatureFonts] : SIGNATURE_FONTS,
    pages,
    navigation,
    rebuild(next) {
      if (destroyed) return
      const state = {
        zoom: viewport.zoom.get(),
        page: viewport.currentPage.get(),
        mode: viewport.mode.get(),
        rotation: viewport.rotation.get(),
        tool: tools.active.get(),
        anchor: scrollAnchor(viewport),
      }
      teardown()
      if (next.gap !== undefined) gap = next.gap
      if (next.buffer !== undefined) buffer = next.buffer
      if (next.pinchZoom !== undefined) pinchZoom = next.pinchZoom
      if (next.customAnnotations !== undefined) custom = next.customAnnotations
      if (next.customDrafts !== undefined) customDrafts = next.customDrafts
      if (next.links !== undefined) linksOn = next.links
      if (next.forms !== undefined) forms = next.forms
      build(state)
    },
    redecorate() {
      if (destroyed) return
      for (const mount of pages.values()) mount.overlay.redecorate()
    },
    setFormHighlight(on) {
      if (destroyed || on === highlight) return
      highlight = on
      if (on) delete el.dataset.inkFormHighlight
      else el.dataset.inkFormHighlight = 'off'
      for (const mount of pages.values()) mount.form?.setHighlight(on)
    },
    setMarkFocus(mode) {
      if (!destroyed) markFocus.set(mode)
    },
    setFitPadding(padding) {
      if (destroyed) return
      fitPadding = padding
      viewport.setFitPadding(padding)
    },
    messages: readonly(messages),
    draft: readonly(draft),
    setMessages(next) {
      if (!destroyed) messages.setMessages(next)
    },
    setLocale(next) {
      if (!destroyed) messages.setLocale(next)
    },
    textSelection: readonly(textSelection),
    markSelection(type, overrides) {
      const snapshot = textSelection.get()
      if (!snapshot || !selectionEnabled()) return []
      const ids = markPages(
        {
          store: doc.annotations,
          toolStyle,
          history: opts.toolHistory ?? doc.history,
        },
        snapshot.pages,
        type,
        overrides
      )
      textTracker.clear()
      return ids
    },
    clearTextSelection() {
      if (!destroyed) textTracker.clear()
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      stopEditorNames()
      stopApplying()
      stopPaused()
      stopApplyingWords()
      notice.destroy()
      applyingStatus.remove()
      el.removeAttribute('inert')
      el.removeEventListener('pointerdown', onStoppedPress, { capture: true })
      el.removeEventListener('keydown', onStoppedKey, { capture: true })
      teardown()
      textTracker.destroy()
      stopSelectionDrag()
      stopTextSelection()
      selectionAnchor.destroy()
      stopSelectionPaused()
      win?.removeEventListener('keydown', onSelectionEscape)
      textSelection.set(null)
      openPageEvents(undefined)
      layers?.destroy()
      highlights?.destroy()
      stopRedecorate?.()
      stopPluginFocus?.()
      el.removeEventListener('keydown', onPageTab)
      el.ownerDocument.removeEventListener('keydown', onTabKey, true)
      el.removeEventListener('focusin', onStopFocus)
      tabWait?.cancel()
      for (const stop of stopForm) stop()
      // The engine is one document's: its history goes with it.
      navigation.clear()
      if (!highlight) delete el.dataset.inkFormHighlight
    },
  }
}
