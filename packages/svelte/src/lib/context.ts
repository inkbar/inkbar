import { getContext, setContext } from 'svelte'

import type {
  Annotation,
  ViewerAction,
  InkDocument,
  InkError,
  InkMessages,
  InkStatus,
  InkStorage,
  PdfAssets,
  PluginHistory,
  Readable,
  RedactionResult,
  SignatureLibrary,
  Writable,
} from '@inkbar/core'
import type {
  DecorateAnnotation,
  MarkFocus,
  MessageState,
  Navigation,
  PasswordPrompt,
  PluginHost,
  RedactionView,
  SearchController,
  Tool,
  ToolController,
  ToolId,
  ToolOptions,
  ToolStyle,
  ViewerEngine,
  Viewport,
  ZoomValue,
} from '@inkbar/core/dom'

export type { InkStatus }

/**
 * Undo and redo for the current document, whichever mode its annotations are in. `track` and
 * `react` (from `PluginHistory`) reach the same history, so plugin stores undo with the edits.
 */
export interface InkHistory extends PluginHistory {
  readonly canUndo: boolean
  readonly canRedo: boolean
  undo(): void
  redo(): void
  clear(): void
  /**
   * Runs `fn` and records what it changes as one undo step. The host still receives one change
   * per add. Controlled, the history groups the resulting list changes into one step, and
   * `canUndo` updates once the current task ends. Any other change the host applies in that
   * same window joins the step.
   */
  batch(fn: () => void): void
}

/**
 * What InkRoot shares with everything inside it. Every `readonly` member is a getter over
 * InkRoot's state, so a template or effect that reads one re-runs when it changes.
 */
export interface InkContext {
  /**
   * The dialog's state machine for a locked file; `null` when InkRoot's `passwordPrompt` is
   * false. InkViewport drives its dialog from it.
   */
  readonly passwordPrompt: PasswordPrompt | null
  readonly assets: PdfAssets
  readonly document: InkDocument | null
  /** `loading` from the moment a document starts opening, then the document's own status. */
  readonly status: InkStatus
  readonly annotations: readonly Annotation[]
  readonly selection: readonly string[]
  /**
   * The plugins from InkRoot's `plugins` prop, set up once the root has mounted and kept for
   * its life; `null` before that, and on the server. InkViewport hands it to the engine;
   * InkCommand places its commands.
   */
  readonly pluginHost: PluginHost | null
  /**
   * The root's search controller, built with the plugin host and kept for its life; `null`
   * before the root has mounted, and on the server. InkViewport hands it to the engine, which
   * draws the highlights; `useSearch` and the find bar read it.
   */
  readonly search: SearchController | null
  /** InkViewport's scroll element while it is mounted: the plugins' `root`. */
  readonly viewportEl: Writable<HTMLElement | null>
  /** Set by InkViewport once it has built its viewport and tool controller. */
  readonly viewport: Viewport | null
  readonly tools: ToolController | null
  /**
   * The engine's navigation (jumps with Back and Forward), set by InkViewport when it builds
   * the engine and cleared when it is torn down; `null` before that, and on the server.
   */
  readonly navigation: Navigation | null
  setNavigation(navigation: Navigation | null): void
  /**
   * InkViewport's viewer engine, set when it builds the engine and cleared when it is torn
   * down; `null` before that, and on the server. `useTextSelection` and `InkSelectionMenu` read
   * the text selection from it.
   */
  readonly engine: ViewerEngine | null
  setEngine(engine: ViewerEngine | null): void
  /** Desired tool; InkViewport applies it to the controller. */
  readonly tool: ToolId
  setTool(id: ToolId): void
  /** Host tools from InkRoot's `tools` prop; InkViewport registers them. */
  readonly hostTools: Tool[] | undefined
  /**
   * The ids of the tools the current viewer was built with, set by InkViewport; `null` while
   * there is none. A tool added to `tools` later is registered from the next build.
   */
  readonly openedToolIds: readonly ToolId[] | null
  setOpenedToolIds(ids: readonly ToolId[] | null): void
  /** InkRoot's `decorateAnnotation` prop. InkViewport re-applies decorations when it changes. */
  readonly decorateAnnotation: DecorateAnnotation | undefined
  /** The font families text boxes offer: InkRoot's `fonts`, else `FONT_FAMILIES`. */
  readonly fonts: readonly string[]
  /** The tools' options for InkRoot's life, so they persist across documents. */
  readonly toolOptions: ToolOptions
  /**
   * What InkRoot's `storage` holds between visits (memory by default): the signatures, each
   * `InkSidebar`'s width and the plugins' settings. Read once, when the root is created.
   */
  readonly storage: InkStorage
  /**
   * InkRoot's `minDocumentWidth` (`MIN_DOCUMENT_WIDTH` by default), fixed for the root's life.
   * Each `InkSidebar` without its own takes it.
   */
  readonly minDocumentWidth: number
  /** The saved signatures: kept in InkRoot's `storage` under `signatures`. */
  readonly signatures: SignatureLibrary
  /** The fonts a typed signature offers: InkRoot's `signatureFonts`, else `SIGNATURE_FONTS`. */
  readonly signatureFonts: readonly string[]
  /** The open document's tool style; `null` while no document is open. */
  readonly toolStyle: ToolStyle | null
  /** Desired zoom and page from the host's props; InkViewport applies and reports back. */
  readonly zoomModel: ZoomValue | undefined
  readonly pageModel: number | undefined
  reportZoom(z: ZoomValue): void
  reportPage(p: number): void
  /** Last activated annotation (Enter, click with the note tool, etc.). Popovers key off this. */
  readonly activated: string | null
  /**
   * Activates annotation `id`, or clears the activation with `null`. This is the context's
   * own: unlike core's `Viewer.setActivated`, it calls InkRoot's `onActivate` for an id, and
   * it does not check that the id is in the document.
   */
  setActivated(id: string | null): void
  readonly history: InkHistory
  readonly rootEl: HTMLElement | null
  setViewport(viewport: Viewport | null, tools: ToolController | null): void
  /** InkRoot's `formHighlight`; InkViewport reads it when it builds the viewer. */
  readonly formHighlight: boolean | undefined
  /** InkRoot's `markFocus`; InkViewport reads it when it builds the viewer. */
  readonly markFocus: MarkFocus | undefined
  /**
   * Every string the components show: InkRoot's `messages` over English. A new object on each
   * change, so a template or `$derived` that reads it follows it, label functions included.
   */
  readonly messages: InkMessages
  /** InkRoot's `locale`, for dates; undefined for the browser's. */
  readonly locale: string | undefined
  /**
   * The one message state for the root's life, which `messages` and `locale` mirror, read-only:
   * InkRoot alone sets it, from its props. Core's factories subscribe to it.
   */
  readonly messageState: Readable<MessageState>
  /** Calls InkRoot's `onaction`. */
  reportAction(action: ViewerAction): void
  /** Calls InkRoot's `onError`, for failures after the document opened (a refused signing). */
  reportError(error: InkError): void
  /**
   * For a download or print that failed: when the copy could not be written (`SaveFailed`),
   * calls InkRoot's `onError` and tells the reader why in InkViewport's message box. Any other
   * failure is ignored, as before.
   */
  reportFileError(this: void, error: unknown): void
  /**
   * Calls `show` with each message InkRoot has for the reader in InkViewport's message box: a
   * download or print that failed (`reportFileError`), and what applying redactions did or why
   * it failed. Returns the stop.
   */
  onFileMessage(show: (message: string) => void): () => void
  /**
   * Applies the open document's redaction marks and shows the redacted file: what
   * `useRedaction().apply` does.
   */
  applyRedactions(): Promise<RedactionResult | null>
  /**
   * The view a document opened on redacted bytes starts from (the one it replaced, tool
   * included), for InkViewport's first build of it; undefined for any other document, and on
   * any later call for the same one.
   */
  keptView(doc: InkDocument): RedactionView | undefined
}

const KEY = Symbol('inkbar')

/**
 * `activated` as last set, not tracked, per context. Internal to the package. For code that
 * runs while an effect is torn down (a popover's close handler): there Svelte serves a
 * reactive read the value from before the change that caused the teardown.
 */
const activatedPeeks = new WeakMap<InkContext, () => string | null>()

/** Called once by InkRoot during its initialisation. */
export function setInkContext(ctx: InkContext, peekActivated: () => string | null): void {
  activatedPeeks.set(ctx, peekActivated)
  setContext(KEY, ctx)
}

/** The untracked `activated` of a context made by InkRoot. Not part of the public entry. */
export function peekActivated(ctx: InkContext): string | null {
  const peek = activatedPeeks.get(ctx)
  return peek ? peek() : ctx.activated
}

/**
 * The context for hooks and components: throws a readable error when called outside a component
 * rendered inside `InkRoot`, including when called outside any component at all.
 */
export function useInkContext(consumer: string): InkContext {
  let ctx: InkContext | undefined
  try {
    ctx = getContext<InkContext | undefined>(KEY)
  } catch {
    ctx = undefined
  }
  if (!ctx)
    throw new Error(
      `[inkbar] ${consumer} must be called in a component inside <InkRoot>.`
    )
  return ctx
}

/**
 * The context when there is one, else undefined: for components that also work outside
 * `InkRoot`. Internal to the package.
 */
export function useOptionalInkContext(): InkContext | undefined {
  try {
    return getContext<InkContext | undefined>(KEY)
  } catch {
    return undefined
  }
}
