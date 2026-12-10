import { createContext, useContext } from 'react'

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
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  clear: () => void
  /**
   * Runs `fn` and records what it changes as one undo step. The host still receives one change
   * per add. Controlled, the history groups the resulting list changes into one step, and
   * `canUndo` updates once the current task ends. Any other change the host applies in that
   * same window joins the step.
   */
  batch: (fn: () => void) => void
}

export interface InkContext {
  assets: PdfAssets
  document: InkDocument | null
  /** `loading` from the moment a document starts opening, then the document's own status. */
  status: InkStatus
  /**
   * The dialog's state machine for a locked file; `null` when InkRoot's `passwordPrompt` is
   * false. InkViewport drives its dialog from it.
   */
  passwordPrompt: PasswordPrompt | null
  annotations: readonly Annotation[]
  selection: readonly string[]
  /**
   * The plugins from InkRoot's `plugins` prop, set up once the root has mounted and kept for
   * its life; `null` before that, and on the server. InkViewport hands it to the engine;
   * InkCommand places its commands.
   */
  pluginHost: PluginHost | null
  /**
   * The search controller from the same set-up as `pluginHost`: shared by the find bar, the
   * search button, the engine's highlights and the plugins. `null` before the root has
   * mounted, and on the server.
   */
  search: SearchController | null
  /** InkViewport's scroll element while it is mounted: the plugins' `root`. */
  viewportEl: Writable<HTMLElement | null>
  /** Set by InkViewport once it has built its viewport and tool controller. */
  viewport: Viewport | null
  tools: ToolController | null
  /**
   * The engine's navigation (jumps with Back and Forward), set by InkViewport when it builds
   * the engine and cleared when it is torn down; `null` before that, and on the server.
   */
  navigation: Navigation | null
  setNavigation: (navigation: Navigation | null) => void
  /**
   * InkViewport's viewer engine, set when it builds the engine and cleared when it is torn
   * down; `null` before that, and on the server. `useTextSelection` and `InkSelectionMenu`
   * read the text selection from it.
   */
  engine: ViewerEngine | null
  setEngine: (engine: ViewerEngine | null) => void
  /** Desired tool; InkViewport applies it to the controller. */
  tool: ToolId
  setTool: (id: ToolId) => void
  /** Host tools from InkRoot's `tools` prop; InkViewport registers them. */
  hostTools: Tool[] | undefined
  /**
   * The ids of the tools the current viewer was built with, set by InkViewport through
   * `setOpenedToolIds`; `null` while there is none. A tool added to `tools` later is
   * registered from the next build.
   */
  openedToolIds: readonly ToolId[] | null
  setOpenedToolIds: (ids: readonly ToolId[] | null) => void
  /**
   * Calls InkRoot's current `decorateAnnotation` prop. The function itself stays the same
   * across renders, so a new prop does not re-render the context's consumers.
   */
  decorateAnnotation: DecorateAnnotation
  /**
   * Calls `listener` after InkRoot's `decorateAnnotation` prop changes; InkViewport re-applies
   * the decorations then. Returns the unsubscribe.
   */
  onDecorateAnnotationChange: (listener: () => void) => () => void
  /** The font families text boxes offer: InkRoot's `fonts`, else `FONT_FAMILIES`. */
  fonts: readonly string[]
  /** The tools' options for InkRoot's life, so they persist across documents. */
  toolOptions: ToolOptions
  /**
   * InkRoot's `storage` (memory by default), fixed for the root's life. The signatures, the
   * plugins' settings and each `InkSidebar`'s width are kept in it.
   */
  storage: InkStorage
  /**
   * InkRoot's `minDocumentWidth` (`MIN_DOCUMENT_WIDTH` by default), fixed for the root's life.
   * Each `InkSidebar` without its own takes it.
   */
  minDocumentWidth: number
  /** The saved signatures: kept in InkRoot's `storage` under `signatures`. */
  signatures: SignatureLibrary
  /** The fonts a typed signature offers: InkRoot's `signatureFonts`, else `SIGNATURE_FONTS`. */
  signatureFonts: readonly string[]
  /** The open document's tool style; `null` while no document is open. */
  toolStyle: ToolStyle | null
  /** Desired zoom and page from the host's props; InkViewport applies and reports back. */
  zoomModel: ZoomValue | undefined
  pageModel: number | undefined
  reportZoom: (z: ZoomValue) => void
  reportPage: (p: number) => void
  /** Last activated annotation (Enter, click with the note tool, etc.). Popovers key off this. */
  activated: string | null
  /**
   * Activates annotation `id`, or clears the activation with `null`. This is the context's
   * own: unlike core's `Viewer.setActivated`, it calls InkRoot's `onActivate` for an id, and
   * it does not check that the id is in the document.
   */
  setActivated: (id: string | null) => void
  history: InkHistory
  rootEl: HTMLElement | null
  setViewport: (viewport: Viewport | null, tools: ToolController | null) => void
  /** InkRoot's `formHighlight`; InkViewport reads it when it builds the viewer. */
  formHighlight: boolean | undefined
  /** InkRoot's `markFocus`; InkViewport reads it when it builds the viewer. */
  markFocus: MarkFocus | undefined
  /**
   * Every string the components show: InkRoot's `messages` over English. A new object on each
   * change, so a component that reads it while rendering follows it, label functions included.
   */
  messages: InkMessages
  /** InkRoot's `locale`, for dates; undefined for the browser's. */
  locale: string | undefined
  /**
   * The one message state for the root's life, which `messages` and `locale` mirror, read-only:
   * InkRoot alone sets it, from its props. Core's factories subscribe to it.
   */
  messageState: Readable<MessageState>
  /** Calls InkRoot's `onAction` one microtask later. */
  reportAction: (action: ViewerAction) => void
  /** Calls InkRoot's `onError`, for failures after the document opened (a refused signing). */
  reportError: (error: InkError) => void
  /**
   * For a download or print that failed: when the copy could not be written (`SaveFailed`),
   * calls InkRoot's `onError` and tells the reader why in InkViewport's message box. Any other
   * failure is ignored, as before.
   */
  reportFileError: (error: unknown) => void
  /**
   * Calls `show` with each message InkRoot has for the reader in InkViewport's message box: a
   * download or print that failed (`reportFileError`), and what applying redactions did or why
   * it failed. Returns the stop.
   */
  onFileMessage: (show: (message: string) => void) => () => void
  /**
   * Applies the open document's redaction marks and shows the redacted file: what
   * `useRedaction().apply` does.
   */
  applyRedactions: () => Promise<RedactionResult | null>
  /**
   * The view a document opened on redacted bytes starts from (the one it replaced, tool
   * included), for InkViewport's first build of it; undefined for any other document, and on
   * any later call for the same one.
   */
  keptView: (doc: InkDocument) => RedactionView | undefined
}

export const InkContextObject = createContext<InkContext | null>(null)

/**
 * The context for hooks: throws a readable error when called outside a component rendered
 * inside `InkRoot`.
 */
export function useInkContext(consumer: string): InkContext {
  const ctx = useContext(InkContextObject)
  if (!ctx)
    throw new Error(
      `[inkbar] ${consumer} must be called in a component inside <InkRoot>.`
    )
  return ctx
}
