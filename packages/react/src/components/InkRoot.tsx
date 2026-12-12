import {
  createMemoryStorage,
  createSignatureLibrary,
  createStorageSignatureStore,
  createSnapshotHistory,
  InkError,
  isValidLocale,
  openDocument,
  readonly,
  writable,
} from '@inkbar/core'
import {
  applyRedactionsFlow,
  attachFileKeys,
  attachHistoryKeys,
  fileActionFailure,
  createMessageState,
  createPluginHost,
  createRedactionDialog,
  createSearchController,
  createToolOptions,
  cssVariableDefaults,
  FONT_FAMILIES,
  handleFindKey,
  createPasswordPrompt,
  keepHistoryFocus,
  lockedStatus,
  MIN_DOCUMENT_WIDTH,
  pageSelectionText,
  editingPaused,
  redactionDoneMessage,
  savePictures,
  SIGNATURE_FONTS,
  trackToolStyle,
  unknownTool,
  viewerSearchOf,
} from '@inkbar/core/dom'
import { Slot } from 'radix-ui'
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'

import {
  InkContextObject,
  type InkContext,
  type InkHistory,
  type InkStatus,
} from '../context'
import { registeredToolIds } from '../hooks/useRegisteredTool'
import { MessageStoreContext } from '../message-store'
import { useLatest } from '../use-latest'
import { useReadable } from '../use-readable'

import type {
  Annotation,
  AnnotationChange,
  AnnotationDefaults,
  DocumentSource,
  FieldsChange,
  FieldValues,
  ViewerAction,
  InkDocument,
  InkMessagesInput,
  InkStorage,
  PdfAssets,
  PluginHistory,
  RedactionPreview,
  RedactionResult,
  Writable,
} from '@inkbar/core'
import type {
  DecorateAnnotation,
  FileKeys,
  InkPlugin,
  MarkFocus,
  Navigation,
  PasswordPrompt,
  PluginHost,
  RedactionDialog,
  RedactionReopen,
  RedactionView,
  SearchController,
  Tool,
  ToolController,
  ToolId,
  ViewerEngine,
  Viewport,
  ZoomValue,
} from '@inkbar/core/dom'

export interface InkRootHandle {
  readonly document: InkDocument | null
  readonly status: InkStatus
  readonly rootEl: HTMLElement | null
  /** What `useHistory()` returns inside the root. A controlled host calls `clear()` after loading its saved list. */
  readonly history: InkHistory
}

export interface InkRootProps extends Omit<
  ComponentPropsWithoutRef<'div'>,
  'children' | 'onChange' | 'onError'
> {
  src: DocumentSource | null
  assets: PdfAssets
  password?: string | undefined
  /**
   * Ask the reader for the password of a locked file. Default true. False: a locked file is
   * an error with code `PasswordRequired`, as before.
   */
  passwordPrompt?: boolean | undefined
  /** Colour defaults. Without it, the theme's CSS variables on the root element apply. */
  defaults?: AnnotationDefaults | undefined
  /**
   * Whether the user may edit and delete the annotations a file brought with it. Default
   * `'editable'`; `'locked'` keeps every one of them locked. Read when a document opens.
   */
  fileAnnotations?: 'editable' | 'locked' | undefined
  /**
   * Pass (with `onAnnotationsChange`) to put annotations under the host's control. The mode
   * is fixed when a document opens: passing or dropping this prop later takes effect on the
   * next open.
   */
  annotations?: Annotation[] | undefined
  /**
   * Hears each proposed list, with the change that made it. A host that turns the change down
   * keeps its list and calls `refuse()` on the document's annotations (see the README).
   */
  onAnnotationsChange?:
    ((next: Annotation[], change: AnnotationChange) => void) | undefined
  onChange?: ((change: AnnotationChange) => void) | undefined
  /**
   * Pass (with `onFieldsChange`) to put the form's field values under the host's control. A
   * commit shows at once and is reported after; the host's push wins. The mode is fixed when
   * a document opens, as for `annotations`.
   */
  fields?: FieldValues | undefined
  /**
   * Committed field values, in full, with what changed them, one microtask after the commit.
   * Called only while the fields are controlled.
   */
  onFieldsChange?: ((next: FieldValues, change: FieldsChange) => void) | undefined
  /**
   * The viewer asked the host to submit a form, open a link, send mail, print or prompt. Inkbar
   * does none of these.
   */
  onAction?: ((action: ViewerAction) => void) | undefined
  /** Tints fillable form fields. Default true. A change applies to the open document in place. */
  formHighlight?: boolean | undefined
  /**
   * `'roving'` puts every mark behind one Tab stop, with the arrow keys moving between them.
   * `'none'` gives the marks no Tab stop: a press or your own code focuses one. Default
   * `'tab'`, one stop per mark. A change applies to the open document in place.
   */
  markFocus?: MarkFocus | undefined
  /**
   * Which of the file keys the root takes: Ctrl or Cmd+S to download and Ctrl or Cmd+P to
   * print. Default both. `false` leaves both to the page, and `{ save: false }` or
   * `{ print: false }` leaves one. The buttons work either way.
   */
  fileKeys?: FileKeys | undefined
  tool?: ToolId | undefined
  onToolChange?: ((tool: ToolId) => void) | undefined
  /**
   * The creation tools, such as `allTools()` or a pick of the tool factories. `select-text`
   * and `select` are always present; a tool with either id replaces it. They are read when a
   * document opens: a tool added later is usable from the next open, one removed stops at
   * once. When the active tool goes, the viewer switches to `select-text` and calls
   * `onToolChange`. A controlled `tool` naming a missing tool is reported back as
   * `select-text` and is not applied again when the tool appears later. Each mounted control
   * for a missing tool logs its own `UnknownTool`.
   */
  tools?: Tool[] | undefined
  /**
   * Plugins, set up once when the root mounts; a later change to this prop is not applied.
   * Their tools join `tools`, their decoration and page layers apply to every document, and
   * their commands are placed with `InkCommand` or `useCommand`.
   */
  plugins?: InkPlugin[] | undefined
  /**
   * Adds `data-*` attributes, classes and a screen-reader description to each annotation's
   * element (see `DecorateAnnotation`). Decorations re-apply whenever the annotations change
   * and when this prop changes, without rebuilding the viewer. Pass a new function when its
   * output would change for any other reason.
   */
  decorateAnnotation?: DecorateAnnotation | undefined
  /**
   * The font families text boxes offer, replacing the PDF standard families
   * (`FONT_FAMILIES`). Fonts beyond those are the PDF writer's to embed.
   */
  fonts?: string[] | undefined
  /**
   * Where the viewer keeps what lasts between visits: saved signatures, each `InkSidebar`'s
   * width and the plugins' settings. Default: memory, gone on reload. `createLocalStorage`
   * keeps them in the browser; a host can keep them anywhere. Read once, when the root is
   * created.
   */
  storage?: InkStorage | undefined
  /**
   * The narrowest the document may get beside the sidebars, in CSS px, before a rail
   * sidebar's panel floats over the pages instead. Default 480 (`MIN_DOCUMENT_WIDTH`). Every
   * `InkSidebar` inside takes it unless it has its own. Read once, when the root is created.
   */
  minDocumentWidth?: number | undefined
  /** The handwriting fonts a typed signature offers; the host loads them. */
  signatureFonts?: string[] | undefined
  page?: number | undefined
  onPageChange?: ((page: number) => void) | undefined
  zoom?: ZoomValue | undefined
  onZoomChange?: ((zoom: ZoomValue) => void) | undefined
  /**
   * The words the viewer shows, over English: an object of groups, each with any subset of
   * its keys. Each label is a string, or a function the viewer calls again whenever
   * `messages` or `locale` changes. A change applies in place: nothing remounts and open
   * menus stay open. An inline object is fine: each new one relabels, and nothing loops.
   */
  messages?: InkMessagesInput | undefined
  /**
   * The locale dates are formatted for, and the root's `lang` when it is a valid tag.
   * Default: the `lang` of `messages`, else the browser's.
   */
  locale?: string | undefined
  /** Undo history. Defaults to on for uncontrolled, off for controlled. */
  history?: boolean | undefined
  /**
   * How applying redactions (InkApplyRedactions, `useRedaction`) asks before it applies.
   * Default: the built-in dialog (`createRedactionDialog`). A function asks your own way with
   * what the apply will do: resolve true to apply. `false` applies without asking, for a host
   * that has asked already.
   */
  redactionConfirm?: false | ((preview: RedactionPreview) => Promise<boolean>) | undefined
  /**
   * The redaction marks were applied: `bytes` is the redacted file, which the root now shows
   * in place of `src` (a host that stores files stores these), and `result` says what was done.
   * When it throws, `onError` hears a `RedactionFailed` error with `details.callback`
   * `'onRedacted'`, and the redacted file still opens.
   */
  onRedacted?:
    ((event: { bytes: Uint8Array; result: RedactionResult }) => void) | undefined
  asChild?: boolean | undefined
  onReady?: ((doc: InkDocument) => void) | undefined
  /**
   * Opening failed, or later: a form script failed (`FormScriptError`; the form stays
   * fillable), a signature field refused its signing (`FieldSigned`, `FieldReadOnly`), a
   * download or print could not write its copy (`SaveFailed`), or applying redactions failed
   * (`RedactionFailed`, `EngineUnavailable`, `NothingToRedact`); the last two kinds are also
   * shown to the reader in InkViewport's message box.
   * A later error arrives one microtask after it happened, as `onFieldsChange` does; one from
   * while the document opened arrives after `onReady`.
   */
  onError?: ((error: InkError) => void) | undefined
  onActivate?: ((id: string) => void) | undefined
  children?:
    | ReactNode
    | ((props: { status: InkStatus; document: InkDocument | null }) => ReactNode)
  ref?: Ref<InkRootHandle>
}

type TestHookElement = HTMLElement & { __inkDocument?: InkDocument | undefined }

const IDLE: InkStatus = { state: 'idle' }
const NO_ANNOTATIONS: readonly Annotation[] = []
const NO_IDS: readonly string[] = []
const noop = (): void => undefined

/** The readables the plugin host follows, for the root's life. */
interface RootPlugins {
  /** Set once the document is current, so the host reads the history that goes with it. */
  document: Writable<InkDocument | null>
  /** InkViewport's scroll element while it is mounted. */
  root: Writable<HTMLElement | null>
  activated: Writable<string | null>
}

/** A plugin host and the search controller it shares, and whether they have been torn down. */
interface RootHost {
  host: PluginHost
  search: SearchController
  destroyed: boolean
}

/** Signed URLs change; the key does not. Bytes and Blobs are their own identity. */
function identity(src: DocumentSource | null): unknown {
  if (src === null) return null
  if (typeof src === 'string') return src
  if ('key' in src) return src.key
  return src
}

function isDevelopment(): boolean {
  // Bundlers replace the expression with a literal; raw browser ESM has no `process`.
  try {
    return process.env.NODE_ENV !== 'production'
  } catch {
    return false
  }
}

function setTestHook(el: HTMLElement | null, doc: InkDocument | undefined): void {
  if (el && isDevelopment()) (el as TestHookElement).__inkDocument = doc
}

export function InkRoot({
  src,
  assets,
  password,
  passwordPrompt = true,
  defaults,
  fileAnnotations,
  annotations,
  onAnnotationsChange,
  onChange,
  fields,
  onFieldsChange,
  onAction,
  formHighlight,
  markFocus,
  fileKeys,
  tool,
  onToolChange,
  tools: hostTools,
  plugins: pluginsProp,
  decorateAnnotation,
  fonts: fontsProp,
  storage: storageProp,
  minDocumentWidth: minDocumentWidthProp,
  signatureFonts: signatureFontsProp,
  page,
  onPageChange,
  zoom,
  onZoomChange,
  messages: messagesProp,
  locale: localeProp,
  history,
  redactionConfirm,
  onRedacted,
  asChild = false,
  onReady,
  onError,
  onActivate,
  children,
  ref,
  ...rest
}: InkRootProps) {
  const rootElRef = useRef<HTMLElement | null>(null)
  const [rootEl, setRootElState] = useState<HTMLElement | null>(null)
  const setRootEl = useCallback((el: HTMLElement | null) => {
    rootElRef.current = el
    setRootElState(el)
  }, [])

  const documentRef = useRef<InkDocument | null>(null)
  const [document, setDocument] = useState<InkDocument | null>(null)
  /** Overrides the document's status while opening, and when opening itself failed. */
  const [override, setOverride] = useState<InkStatus | null>(null)
  const [internalTool, setInternalTool] = useState<ToolId>(tool ?? 'select-text')
  const [activated, setActivatedState] = useState<string | null>(null)
  const [viewport, setViewportState] = useState<Viewport | null>(null)
  /** The viewport as of the last `setViewport`, for the plugin host's `scrollTo`. */
  const viewportRef = useRef<Viewport | null>(null)
  const [tools, setToolsState] = useState<ToolController | null>(null)

  const documentStatus = useReadable<InkStatus>(document?.status, IDLE)
  const status = override ?? documentStatus
  const annotationList = useReadable(document?.annotations.list, NO_ANNOTATIONS)
  const selection = useReadable(document?.annotations.selection, NO_IDS)

  // What the next open will do follows the prop; the open document's mode is fixed.
  const controlledProp = annotations !== undefined
  const controlled = document
    ? document.annotations.mode === 'controlled'
    : controlledProp
  const historyEnabled = controlled && history === true
  // Callbacks and options read later than the render that passed them.
  const latest = useLatest({
    src,
    assets,
    fileKeys,
    passwordPrompt,
    defaults,
    fileAnnotations,
    annotations,
    controlled: controlledProp,
    fields,
    onFieldsChange,
    onAction,
    history,
    historyEnabled,
    redactionConfirm,
    onRedacted,
    onAnnotationsChange,
    onChange,
    onReady,
    onError,
    onActivate,
    onToolChange,
    onPageChange,
    onZoomChange,
    hostTools,
    plugins: pluginsProp,
    decorateAnnotation,
    tool: internalTool,
    tools,
  })

  /**
   * Hands `e` to `onError` one microtask later, as `onFieldsChange` and `onAction` are: a
   * script or a press reports from inside its own work. Dropped once `doc` is no longer open.
   */
  const reportErrorFor = useCallback(
    (doc: InkDocument, e: InkError) => {
      queueMicrotask(() => {
        if (documentRef.current !== doc) return
        flushSync(() => latest.current.onError?.(e))
      })
    },
    [latest]
  )

  const snapshotHistory = useMemo(
    () =>
      createSnapshotHistory({
        apply: (list) => documentRef.current?.annotations.replaceAll(list, 'history'),
        enabled: () => latest.current.historyEnabled,
      }),
    [latest]
  )
  // A layout effect, like the one that pushes the list into the store below: history sees each
  // list in the same commit the store does, so a change made once the store has a list (a
  // sketch swapping its stroke for a shape) is never folded into the step before it.
  useLayoutEffect(() => {
    snapshotHistory.observe(annotations)
  }, [annotations, snapshotHistory])

  /** What the plugin host follows; plain readables, so StrictMode's second render is harmless. */
  const [plugins] = useState<RootPlugins>(() => ({
    document: writable<InkDocument | null>(null),
    root: writable<HTMLElement | null>(null),
    activated: writable<string | null>(null),
  }))
  const setActivated = useCallback(
    (id: string | null) => {
      // While the marks are applied, or the document has stopped reading, no thread opens: a reply
      // written then would be lost.
      const doc = documentRef.current
      if (id !== null && doc && editingPaused(doc).get()) return
      setActivatedState(id)
      plugins.activated.set(id)
      if (id) latest.current.onActivate?.(id)
    },
    [latest, plugins]
  )

  /**
   * The history the plugins reach, picked by the open document's mode when they call: the host
   * reads it as soon as a document opens, before this root has rendered with that document.
   */
  const pluginHistory = useMemo<PluginHistory>(() => {
    const active = (): PluginHistory | undefined => {
      const doc = documentRef.current
      if (!doc) return undefined
      return doc.annotations.mode === 'controlled' ? snapshotHistory : doc.history
    }
    return {
      batch: (fn) => {
        const h = active()
        if (h) h.batch(fn)
        else fn()
      },
      track: (store) => active()?.track(store) ?? noop,
      react: (fn) => active()?.react(fn) ?? noop,
    }
  }, [snapshotHistory])

  /*
   * One message state for the root's life. The props are pushed into it; the engine, the plugin
   * host and core's factories share it, and the components read its mirror below. Every set is
   * a new state, so label functions re-run even when the host passes an equal object; an
   * inline object re-renders the root once more per host render, and no more.
   */
  const [messageState] = useState(() => createMessageState(messagesProp, localeProp))
  const [publicMessageState] = useState(() => readonly(messageState))
  const [initialWords] = useState(() => messageState.get())
  /** What the store last took from the props: the first render's went in at creation. */
  const pushed = useRef({ messages: messagesProp, locale: localeProp })
  // Layout effects, so the new words are on screen in the same commit as the new props.
  useLayoutEffect(() => {
    if (pushed.current.messages === messagesProp) return
    pushed.current.messages = messagesProp
    messageState.setMessages(messagesProp)
  }, [messageState, messagesProp])
  useLayoutEffect(() => {
    if (pushed.current.locale === localeProp) return
    pushed.current.locale = localeProp
    messageState.setLocale(localeProp)
  }, [messageState, localeProp])
  const words = useReadable(messageState, initialWords)
  const lang = isValidLocale(words.locale) ? words.locale : undefined

  /*
   * One plugin host for the root's life, built in a layout effect so that no `setup` runs on
   * the server, where nothing would clean it up, and the browser never paints the commands
   * without it. Until then `pluginHost` is null and InkCommand renders its command disabled.
   * Layout effects run before the passive effect that opens the document, so the first
   * document opens with the plugins' stores and reactions.
   */
  // Read once: the sidebars and the plugins load from it as they are created.
  const [storage] = useState(() => storageProp ?? createMemoryStorage())
  // Read once, like `storage`: each sidebar reads it as it is created.
  const [minDocumentWidth] = useState(() => minDocumentWidthProp ?? MIN_DOCUMENT_WIDTH)
  const hostRef = useRef<RootHost | null>(null)
  const [pluginHost, setPluginHost] = useState<PluginHost | null>(null)
  const [search, setSearch] = useState<SearchController | null>(null)
  const hostMounts = useRef(0)
  useLayoutEffect(() => {
    hostMounts.current += 1
    // StrictMode's simulated unmount mounts again at once, and then the host from the first
    // mount stays. Shown again after it was destroyed (an `<Activity>` hidden and shown), or
    // mounted for the first time: start anew.
    if (!hostRef.current || hostRef.current.destroyed) {
      const search = createSearchController({
        document: readonly(plugins.document),
        viewport: () => viewportRef.current,
      })
      const host = createPluginHost({
        plugins: latest.current.plugins ?? [],
        document: readonly(plugins.document),
        history: () => pluginHistory,
        activated: readonly(plugins.activated),
        // As in `createViewer`: an id not in the open document is ignored.
        setActivated: (id) => {
          if (id === null || documentRef.current?.annotations.get(id)) setActivated(id)
        },
        root: readonly(plugins.root),
        decorate: () => latest.current.decorateAnnotation,
        viewport: () => viewportRef.current,
        search: viewerSearchOf(search),
        storage,
        messages: publicMessageState,
      })
      hostRef.current = { host, search, destroyed: false }
      setPluginHost(host)
      setSearch(search)
    }
    return () => {
      hostMounts.current -= 1
      // After the rest of this commit's cleanups, so InkViewport's engine and its plugin layers
      // go first, as in `createViewer`.
      queueMicrotask(() => {
        const current = hostRef.current
        if (hostMounts.current > 0 || !current || current.destroyed) return
        current.destroyed = true
        current.host.destroy()
        current.search.destroy()
      })
    }
    // Once per mount; the host reads only stable values and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /*
   * The reader's retry. `retry` parks the typed password in a ref and bumps `attempt`, which
   * reopens the document; the open reads and clears the ref in the same step that starts the
   * fetch, so nothing outlives that load and StrictMode's discarded first attempt (which never
   * gets that far) leaves it for the real one.
   */
  const retryPassword = useRef<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** The `attempt` the last fetch started for; an effect run for any other cause is a new source. */
  const startedAttempt = useRef(0)
  /** The source identity and host password of the last run, to tell a new source from a retry. */
  const lastSource = useRef<{ identity: unknown; password: string | undefined } | null>(
    null
  )
  const [prompt] = useState<PasswordPrompt>(() =>
    createPasswordPrompt((typed) => {
      retryPassword.current = typed
      setAttempt((n) => n + 1)
    })
  )

  /**
   * The redacted file shown in place of `src` (what `applyRedactionsFlow` said to open), until
   * the host passes a new `src` or password. Each reopen bumps `reopens`, which opens it.
   */
  const reopened = useRef<RedactionReopen | null>(null)
  /**
   * The host's list as it stood when it was proposed the list without the marks, and that
   * proposal. Until the host passes another list, the old one (marks included) is never pushed
   * into the redacted file: the viewer shows the proposed list instead.
   */
  const staleHost = useRef<{
    list: Annotation[] | undefined
    proposed: Annotation[]
  } | null>(null)
  /** The host's list, or the proposed one while the host still holds the stale list. */
  const hostList = useCallback((): Annotation[] | undefined => {
    const current = latest.current.annotations
    const stale = staleHost.current
    return stale && current === stale.list ? stale.proposed : current
  }, [latest])
  const [reopens, setReopens] = useState(0)
  /**
   * What the apply did, to tell the reader once the reopened document shows; read by the open
   * that follows.
   */
  const toTell = useRef<RedactionResult | null>(null)
  /**
   * What to tell the reader of a document that has opened, said once InkViewport has built for
   * it, in the words of that moment.
   */
  const pendingTell = useRef<{ doc: InkDocument; result: RedactionResult } | null>(null)
  /** The password the open document was opened with: a redacted copy opens with it too. */
  const openedWith = useRef<string | undefined>(undefined)
  /** The view each document opened on redacted bytes starts from, until InkViewport reads it. */
  const [keptViews] = useState(() => new WeakMap<InkDocument, RedactionView>())
  /**
   * The built-in confirmation, made on first use (so never on the server) and kept until the
   * root unmounts. `answer` settles the question it is showing.
   */
  const redactionDialog = useRef<RedactionDialog | null>(null)
  const answer = useRef<(apply: boolean) => void>(noop)
  // The dialog speaks of one document: when that one closes or another opens, it closes,
  // answering no, so Apply never reaches a document that has gone.
  const closeDialog = useCallback(() => {
    redactionDialog.current?.close()
    answer.current(false)
  }, [])

  const srcIdentity = identity(src)
  useEffect(() => {
    let cancelled = false
    // A new source or password from the host: the prompt starts over, even when a retry landed
    // in the same batch, so the typed password never reaches the new source.
    const last = lastSource.current
    const newSource =
      last === null || last.identity !== srcIdentity || last.password !== password
    lastSource.current = { identity: srcIdentity, password }
    // The redacted file stood in for the old source only.
    if (newSource) {
      reopened.current = null
      toTell.current = null
    }
    const re = reopened.current
    // A new source: the host's list is its own again.
    if (!re) staleHost.current = null
    // The list, the view and the message are for the first open of the redacted file only: a
    // later open of it (a password attempt) starts as any open does. They are spent once that
    // open has a document, so an open that runs again before then still has them.
    const done = re ? toTell.current : null
    const spend = (): void => {
      if (re && reopened.current === re && (re.initial || re.view))
        reopened.current = { ...re, initial: undefined, view: undefined }
      if (done !== null && toTell.current === done) toTell.current = null
    }
    // A controlled reopen after applying redactions keeps the history as `proposed` left it:
    // emptied, and starting again from the host's answer, which may still be on its way.
    if (!re?.initial) snapshotHistory.clear()
    if (newSource || attempt === startedAttempt.current) {
      retryPassword.current = null
      prompt.reset()
    }
    const source = re ? re.source : latest.current.src
    if (source === null) {
      retryPassword.current = null
      setOverride(null)
      return
    }
    setOverride({ state: 'loading' })
    let opened: InkDocument | null = null
    /** The plugins told of `opened`, and the snapshot history's hold on its store. */
    let told: RootPlugins | null = null
    let detach: () => void = noop
    let stopFormErrors: () => void = noop
    /**
     * A failed open: the locked status when the prompt is on and the file is locked (the prompt
     * is told once `onError` has run), else an error.
     */
    const fail = (error: InkError, keepDocument: boolean): void => {
      const locked = latest.current.passwordPrompt ? lockedStatus(error) : null
      if (!locked) prompt.reset()
      // Flushed, so the dialog never opens over the previous status.
      if (locked) flushSync(() => setOverride(locked))
      else if (!keepDocument) setOverride({ state: 'error', error })
      try {
        latest.current.onError?.(error)
      } finally {
        if (locked && !cancelled) prompt.locked()
      }
    }
    const run = async (typed: string | undefined) => {
      const opening = typed ?? (re ? re.password : password)
      try {
        const doc = await openDocument(source, {
          assets: latest.current.assets,
          password: opening,
          defaults:
            latest.current.defaults ??
            (rootElRef.current ? cssVariableDefaults(rootElRef.current) : undefined),
          fileAnnotations: latest.current.fileAnnotations,
          pictures: savePictures(rootElRef.current?.ownerDocument ?? globalThis.document),
          // Controlled hosts get the snapshot history below; core's own stack stays off.
          history: latest.current.controlled ? false : (latest.current.history ?? true),
          annotations: latest.current.controlled
            ? {
                mode: 'controlled',
                initial: re?.initial ?? hostList() ?? [],
                onChange: (next, change) => {
                  // Lifting is no edit: the list the host answers with re-seeds the history.
                  if (change.kind === 'replace' && change.reason === 'file')
                    snapshotHistory.lifted(change.lifted)
                  // Apply the host's state update, its render and the layout effect that pushes
                  // the list back before core's development check expires. The microtask
                  // leaves React's render, commit and passive-effect contexts, where a host
                  // may call the store, so `flushSync` is always legal; the host sees the
                  // proposal one microtask after the store returned. A proposal made in the
                  // tick this root unmounts or reopens never reaches the host.
                  queueMicrotask(() => {
                    if (cancelled) return
                    flushSync(() => {
                      latest.current.onAnnotationsChange?.(next, change)
                      latest.current.onChange?.(change)
                    })
                  })
                },
              }
            : { mode: 'uncontrolled' },
          fields:
            latest.current.fields !== undefined
              ? {
                  mode: 'controlled',
                  initial: latest.current.fields,
                  // Deferred and flushed as annotation proposals are, for the same reasons.
                  onChange: (next, change) => {
                    queueMicrotask(() => {
                      if (cancelled) return
                      flushSync(() => latest.current.onFieldsChange?.(next, change))
                    })
                  },
                }
              : { mode: 'uncontrolled' },
          _fileName: re?.fileName,
        })
        if (cancelled) {
          doc.destroy()
          return
        }
        opened = doc
        spend()
        if (re?.view) keptViews.set(doc, re.view)
        // The prop may have changed while the file loaded, when there was no store to apply it to.
        const current = hostList()
        if (doc.annotations.mode === 'controlled' && current !== undefined)
          doc.annotations.setControlledValue(current)
        // The same for the fields; a document whose fields opened uncontrolled ignores the push.
        const currentFields = latest.current.fields
        if (currentFields !== undefined) doc.form.setControlledValue(currentFields)
        // A form script that fails leaves the form fillable; the failure goes to `onError`.
        // Subscribed before anyone hears of the document, so the form replays the errors from
        // while it opened here; they are held until `onReady` has run.
        let held: InkError[] | undefined = []
        stopFormErrors = doc.form.on('error', (e) => {
          if (held) held.push(e)
          else reportErrorFor(doc, e)
        })
        const s = doc.status.get()
        // Said once the redacted file shows, after InkViewport has built for it (a build empties
        // its message box); a reopen that fails shows its own failure instead.
        if (done !== null && s.state === 'ready')
          pendingTell.current = { doc, result: done }
        documentRef.current = doc
        openedWith.current = opening
        // Controlled edits run the plugins' reactions inside their own snapshot step.
        if (doc.annotations.mode === 'controlled')
          detach = snapshotHistory.attach(doc.annotations)
        // The document is current, so the host reads its history when it hears of it.
        told = plugins
        told.document.set(doc)
        setDocument(doc)
        setOverride(null)
        setTestHook(rootElRef.current, doc)
        try {
          if (s.state === 'ready') {
            prompt.reset()
            latest.current.onReady?.(doc)
          } else if (s.state === 'error') fail(s.error, true)
        } finally {
          // A host whose `onReady` throws still hears the held errors and every later one.
          const early = held
          held = undefined
          for (const e of early) reportErrorFor(doc, e)
        }
      } catch (cause) {
        if (cancelled) return
        const error =
          cause instanceof InkError
            ? cause
            : new InkError(
                'InvalidPdf',
                cause instanceof Error ? cause.message : String(cause),
                {},
                cause
              )
        fail(error, false)
      }
    }
    // StrictMode's simulated cleanup runs synchronously in the same commit, so deferring one
    // microtask means the discarded first attempt never starts a fetch.
    void Promise.resolve().then(() => {
      if (cancelled) return
      startedAttempt.current = attempt
      const typed = retryPassword.current ?? undefined
      retryPassword.current = null
      return run(typed)
    })
    return () => {
      cancelled = true
      closeDialog()
      // Cleared first, so the plugins close their stores while the document is still alive.
      told?.document.set(null)
      detach()
      stopFormErrors()
      opened?.destroy()
      documentRef.current = null
      openedWith.current = undefined
      setDocument(null)
      setTestHook(rootElRef.current, undefined)
    }
    // `srcIdentity` stands in for `src`: a new URL with the same key is the same document.
  }, [
    srcIdentity,
    password,
    attempt,
    reopens,
    closeDialog,
    keptViews,
    hostList,
    prompt,
    snapshotHistory,
    latest,
    plugins,
    reportErrorFor,
  ])

  useLayoutEffect(() => {
    // The host has not answered the redaction's proposal yet: its old list stays out.
    const stale = staleHost.current
    if (stale && annotations === stale.list) return
    staleHost.current = null
    if (annotations && document?.annotations.mode === 'controlled')
      document.annotations.setControlledValue(annotations)
  }, [annotations, document])

  useLayoutEffect(() => {
    if (fields && document) document.form.setControlledValue(fields)
  }, [fields, document])

  /*
   * The tools are known once the plugin host is set up on mount. A tool id nobody registered is
   * logged as `UnknownTool`; as the active tool, from a `tool` prop or because it left `tools`,
   * it falls back to `select-text`, reported through `onToolChange`. A controlled `tool` that
   * stays on the missing id is not applied again: only a change to the prop is.
   */
  const ready = pluginHost !== null
  /** The ids of the tools the current viewer was built with; InkViewport sets them. */
  const [openedToolIds, setOpenedToolIds] = useState<readonly ToolId[] | null>(null)
  // Keyed by the ids, so a host that passes a new array of the same tools changes nothing.
  const toolKey = registeredToolIds(hostTools, pluginHost, openedToolIds).join('\n')
  const toolIds = useMemo(() => toolKey.split('\n'), [toolKey])
  const registration = useLatest({ ready, toolIds })
  const isRegistered = useCallback(
    (id: ToolId): boolean => {
      const r = registration.current
      return !r.ready || r.toolIds.includes(id)
    },
    [registration]
  )
  const logUnknownTool = useCallback(
    (id: ToolId) => console.error(unknownTool(id, registration.current.toolIds)),
    [registration]
  )
  const fallBack = useCallback(
    (id: ToolId) => {
      logUnknownTool(id)
      setInternalTool('select-text')
      latest.current.onToolChange?.('select-text')
    },
    [latest, logUnknownTool]
  )

  /** The `tool` prop last applied, so a host that keeps passing it does not apply it again. */
  const appliedTool = useRef<ToolId | undefined>(tool)
  // One check for a new `tool` prop, a bad first one once the plugins are known, and an active
  // tool that left `tools`, so a commit that changes several reports once. A new prop is
  // checked before it is applied, so a missing id never reaches the engine.
  useEffect(() => {
    let next = internalTool
    if (tool !== appliedTool.current) {
      appliedTool.current = tool
      if (tool) next = tool
    }
    if (!isRegistered(next)) fallBack(next)
    else if (next !== internalTool) setInternalTool(next)
  }, [tool, ready, toolIds, internalTool, isRegistered, fallBack])

  const setTool = useCallback(
    (id: ToolId) => {
      // As the tool controller does: a missing tool is logged and nothing changes.
      if (!isRegistered(id)) {
        logUnknownTool(id)
        return
      }
      // Picking the active tool again starts it afresh, as after a one-shot tool's use.
      const tc = latest.current.tools
      if (latest.current.tool === id && tc?.active.get() === id) tc.set(id)
      setInternalTool(id)
      latest.current.onToolChange?.(id)
    },
    [latest, isRegistered, logUnknownTool]
  )
  const reportZoom = useCallback(
    (z: ZoomValue) => latest.current.onZoomChange?.(z),
    [latest]
  )
  const reportPage = useCallback(
    (p: number) => latest.current.onPageChange?.(p),
    [latest]
  )
  const reportAction = useCallback(
    (a: ViewerAction) => {
      // As for `onFieldsChange`: the engine reports from inside a press or a script.
      const doc = documentRef.current
      queueMicrotask(() => {
        if (documentRef.current !== doc) return
        flushSync(() => {
          latest.current.onAction?.(a)
        })
      })
    },
    [latest]
  )
  const reportError = useCallback(
    (e: InkError) => {
      if (documentRef.current) reportErrorFor(documentRef.current, e)
    },
    [reportErrorFor]
  )
  /**
   * Who shows the reader a failed download's or print's message, and what applying redactions
   * did: InkViewport, when mounted.
   */
  const [fileMessageListeners] = useState(() => new Set<(message: string) => void>())
  const showMessage = useCallback(
    (message: string) => {
      for (const show of fileMessageListeners) show(message)
    },
    [fileMessageListeners]
  )
  const reportFileError = useCallback(
    (error: unknown) => {
      const failure = fileActionFailure(error, messageState.get().messages)
      if (!failure) return
      showMessage(failure.message)
      reportError(failure.error)
    },
    [messageState, showMessage, reportError]
  )
  const onFileMessage = useCallback(
    (show: (message: string) => void) => {
      fileMessageListeners.add(show)
      return () => {
        fileMessageListeners.delete(show)
      }
    },
    [fileMessageListeners]
  )
  const [navigation, setNavigation] = useState<Navigation | null>(null)
  const [engine, setEngine] = useState<ViewerEngine | null>(null)
  const setViewport = useCallback((vp: Viewport | null, tc: ToolController | null) => {
    viewportRef.current = vp
    setViewportState(vp)
    setToolsState(tc)
  }, [])

  /** False once the root has unmounted: an apply still running then stops. */
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      redactionDialog.current?.destroy()
      redactionDialog.current = null
      answer.current(false)
    }
  }, [])
  useEffect(() => {
    redactionDialog.current?.setMessages(words.messages)
  }, [words.messages])
  // After InkViewport's effects in the same commit, so its build for the reopened document has
  // emptied the message box before the message goes in.
  useEffect(() => {
    const tell = pendingTell.current
    if (!tell || tell.doc !== document || status.state !== 'ready') return
    pendingTell.current = null
    showMessage(redactionDoneMessage(tell.result, messageState.get().messages))
  }, [document, status.state, showMessage, messageState])

  const askInDialog = useCallback(
    (preview: RedactionPreview) => {
      redactionDialog.current ??= createRedactionDialog({
        messages: messageState.get().messages,
        onConfirm: () => answer.current(true),
        onCancel: () => answer.current(false),
      })
      const dialog = redactionDialog.current
      return new Promise<boolean>((resolve) => {
        answer.current = (apply) => {
          answer.current = noop
          resolve(apply)
        }
        dialog.open(preview)
      })
    },
    [messageState]
  )

  /**
   * Applies the open document's redaction marks through core's `applyRedactionsFlow`: asks first
   * (`redactionConfirm`), removes the content under them, calls `onRedacted`, then shows the
   * redacted file in place of `src`, with the same key, file name, password and view.
   * Controlled, the host is proposed its list without the marks and the annotations removed with
   * them (reason `'redaction'`), and the history starts again from its answer. Resolves with
   * what was done, or null when the reader cancelled, nothing was applied, or the root unmounted
   * or another document opened while it ran. A failure leaves the document as it was, is
   * shown in InkViewport's message box and reaches `onError`; it does not reject.
   */
  const applyRedactions = useCallback(async (): Promise<RedactionResult | null> => {
    const doc = documentRef.current
    if (!doc || doc.status.get().state !== 'ready') return null
    const ask = latest.current.redactionConfirm
    const out = await applyRedactionsFlow(doc, {
      confirm: ask === false ? () => Promise.resolve(true) : (ask ?? askInDialog),
      isCurrent: () => alive.current && documentRef.current === doc,
      notify: (event) => latest.current.onRedacted?.(event),
      callbackName: 'onRedacted',
      onError: (error) => reportErrorFor(doc, error),
      showFailure: showMessage,
      messages: () => messageState.get().messages,
      view: () => {
        const vp = viewportRef.current
        const tc = latest.current.tools
        return vp && tc
          ? {
              zoom: vp.zoom.get(),
              page: vp.currentPage.get(),
              mode: vp.mode.get(),
              rotation: vp.rotation.get(),
              tool: tc.active.get(),
            }
          : undefined
      },
      password: openedWith.current,
      proposed: (initial) => {
        staleHost.current = { list: latest.current.annotations, proposed: initial }
        // Armed before the host's answer comes back (one microtask after the proposal), so the
        // answer is the restart, not a step.
        snapshotHistory.replaced()
      },
    })
    if (!out?.reopen) return out?.result ?? null
    reopened.current = out.reopen
    toTell.current = out.result
    // The open effect runs again and opens the redacted file; the old document goes with it.
    setReopens((n) => n + 1)
    return out.result
  }, [latest, askInDialog, reportErrorFor, showMessage, messageState, snapshotHistory])
  const keptView = useCallback(
    (doc: InkDocument) => {
      const view = keptViews.get(doc)
      keptViews.delete(doc)
      return view
    },
    [keptViews]
  )

  /**
   * Whether the open document takes no edits: its redaction marks are being applied, or it has
   * stopped reading (`editingPaused`).
   */
  const paused = useReadable(document ? editingPaused(document) : undefined, false)
  useEffect(() => {
    if (paused) setActivated(null)
  }, [paused, setActivated])
  const snapCanUndo = useReadable(snapshotHistory.canUndo, false)
  const snapCanRedo = useReadable(snapshotHistory.canRedo, false)
  const coreCanUndo = useReadable(document?.history.canUndo, false)
  const coreCanRedo = useReadable(document?.history.canRedo, false)
  const inkHistory = useMemo<InkHistory>(
    () => ({
      // While the marks are applied, or the document has stopped reading, the history stays still,
      // as Undo and Redo show.
      canUndo: !paused && (controlled ? historyEnabled && snapCanUndo : coreCanUndo),
      canRedo: !paused && (controlled ? historyEnabled && snapCanRedo : coreCanRedo),
      undo: () => {
        const doc = documentRef.current
        if (doc && editingPaused(doc).get()) return
        if (controlled) snapshotHistory.undo()
        else doc?.history.undo()
      },
      redo: () => {
        const doc = documentRef.current
        if (doc && editingPaused(doc).get()) return
        if (controlled) snapshotHistory.redo()
        else doc?.history.redo()
      },
      clear: () =>
        controlled ? snapshotHistory.clear() : documentRef.current?.history.clear(),
      batch: (fn) => {
        if (controlled) snapshotHistory.batch(fn)
        else if (documentRef.current) documentRef.current.history.batch(fn)
        else fn()
      },
      track: (store) => pluginHistory.track(store),
      react: (fn) => pluginHistory.react(fn),
    }),
    [
      controlled,
      paused,
      historyEnabled,
      snapCanUndo,
      snapCanRedo,
      coreCanUndo,
      coreCanRedo,
      snapshotHistory,
      pluginHistory,
    ]
  )

  const latestHistory = useLatest(inkHistory)

  // The undo and redo keys anywhere in the root do what InkUndo and InkRedo do. When either
  // button undoes or redoes the last step and disables itself, focus goes back to the document.
  useEffect(() => {
    if (!rootEl) return
    // The flags are read from the stacks, not from the last render: a held key repeats before
    // React renders again, and a stale `canUndo` would prevent a key that undoes nothing.
    const stopKeys = attachHistoryKeys(rootEl, () => {
      const doc = documentRef.current
      if (!doc || editingPaused(doc).get()) return null
      const snap = doc.annotations.mode === 'controlled'
      const on = latest.current.historyEnabled
      return {
        canUndo: snap ? on && snapshotHistory.canUndo.get() : doc.history.canUndo.get(),
        canRedo: snap ? on && snapshotHistory.canRedo.get() : doc.history.canRedo.get(),
        undo: () => latestHistory.current.undo(),
        redo: () => latestHistory.current.redo(),
      }
    })
    const stopFocus = keepHistoryFocus(rootEl, () =>
      rootEl.querySelector<HTMLElement>('[data-ink-scroll]')
    )
    // Ctrl or Cmd+P prints and +S downloads, as InkPrintButton and InkDownloadButton do.
    const stopFileKeys = attachFileKeys(rootEl, () => documentRef.current, {
      keys: () => latest.current.fileKeys,
      onError: reportFileError,
      messages: () => messageState.get().messages,
    })
    return () => {
      stopKeys()
      stopFocus()
      stopFileKeys()
    }
  }, [rootEl, latestHistory, latest, snapshotHistory, reportFileError, messageState])

  /** The document's tool style; it batches through `history`, whichever mode is on. */
  const styleTracker = useMemo(
    () =>
      document
        ? trackToolStyle({
            store: document.annotations,
            history: { batch: (fn) => latestHistory.current.batch(fn) },
            // The plugins' tools too, so a plugin tool's style group applies.
            tools: [...(latest.current.hostTools ?? []), ...(pluginHost?.tools ?? [])],
            tool: latest.current.tool,
          })
        : null,
    [document, latest, latestHistory, pluginHost]
  )
  useEffect(() => {
    styleTracker?.setTool(internalTool)
  }, [styleTracker, internalTool])

  useImperativeHandle(ref, () => ({ document, status, rootEl, history: inkHistory }), [
    document,
    status,
    rootEl,
    inkHistory,
  ])

  // Stable while the host passes the same list.
  const fonts = useMemo<readonly string[]>(() => fontsProp ?? FONT_FAMILIES, [fontsProp])
  const signatureFonts = useMemo<readonly string[]>(
    () => signatureFontsProp ?? SIGNATURE_FONTS,
    [signatureFontsProp]
  )
  const [storageSignatures] = useState(() => createStorageSignatureStore(storage))
  const signatures = useMemo(
    () => createSignatureLibrary(storageSignatures),
    [storageSignatures]
  )
  useEffect(() => {
    void signatures.refresh()
  }, [signatures])
  /** Tool options last as long as the root; the tool style is per document. */
  const [toolOptions] = useState(createToolOptions)

  // The prop is read through a stable function and kept out of the context's dependencies, so
  // an inline arrow does not re-render every consumer. InkViewport hears of a change instead.
  const decorate = useCallback<DecorateAnnotation>(
    (a) => latest.current.decorateAnnotation?.(a),
    [latest]
  )
  const [decorateListeners] = useState(() => new Set<() => void>())
  const onDecorateAnnotationChange = useCallback(
    (listener: () => void) => {
      decorateListeners.add(listener)
      return () => {
        decorateListeners.delete(listener)
      }
    },
    [decorateListeners]
  )
  const decoratedOnce = useRef(false)
  useEffect(() => {
    // The first build reads the prop itself.
    if (!decoratedOnce.current) {
      decoratedOnce.current = true
      return
    }
    for (const listener of decorateListeners) listener()
  }, [decorateAnnotation, decorateListeners])

  const ctx = useMemo<InkContext>(
    () => ({
      passwordPrompt: passwordPrompt ? prompt : null,
      assets,
      document,
      status,
      annotations: annotationList,
      selection,
      viewport,
      tools,
      navigation,
      setNavigation,
      engine,
      setEngine,
      tool: internalTool,
      setTool,
      hostTools,
      openedToolIds,
      setOpenedToolIds,
      decorateAnnotation: decorate,
      onDecorateAnnotationChange,
      fonts,
      toolOptions,
      storage,
      minDocumentWidth,
      signatures,
      signatureFonts,
      toolStyle: styleTracker?.toolStyle ?? null,
      zoomModel: zoom,
      pageModel: page,
      reportZoom,
      reportPage,
      activated,
      setActivated,
      pluginHost,
      search,
      viewportEl: plugins.root,
      history: inkHistory,
      rootEl,
      setViewport,
      formHighlight,
      markFocus,
      messages: words.messages,
      locale: words.locale,
      messageState: publicMessageState,
      reportAction,
      reportError,
      reportFileError,
      onFileMessage,
      applyRedactions,
      keptView,
    }),
    [
      passwordPrompt,
      prompt,
      assets,
      document,
      status,
      annotationList,
      selection,
      viewport,
      tools,
      navigation,
      engine,
      internalTool,
      setTool,
      hostTools,
      openedToolIds,
      decorate,
      onDecorateAnnotationChange,
      fonts,
      toolOptions,
      storage,
      minDocumentWidth,
      signatures,
      signatureFonts,
      styleTracker,
      zoom,
      page,
      reportZoom,
      reportPage,
      activated,
      setActivated,
      pluginHost,
      search,
      plugins,
      inkHistory,
      rootEl,
      setViewport,
      formHighlight,
      markFocus,
      words,
      publicMessageState,
      reportAction,
      reportError,
      reportFileError,
      onFileMessage,
      applyRedactions,
      keptView,
    ]
  )

  /*
   * Ctrl/Cmd+F while focus is in the root and a find bar is mounted; else the browser's. A
   * native listener: the handler reads the event's `currentTarget`, which React's delegated
   * synthetic events do not leave on the root.
   */
  useEffect(() => {
    if (!rootEl || !search) return
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      handleFindKey(e, search, () => pageSelectionText(rootEl))
    }
    rootEl.addEventListener('keydown', onKeyDown)
    return () => rootEl.removeEventListener('keydown', onKeyDown)
  }, [rootEl, search])

  const Comp = asChild ? Slot.Root : 'div'
  return (
    <InkContextObject.Provider value={ctx}>
      <MessageStoreContext.Provider value={messageState}>
        <Comp
          ref={setRootEl}
          data-ink-root=""
          data-state={status.state}
          {...rest}
          // A host's `lang` wins; one left undefined keeps the computed one.
          lang={rest.lang ?? lang}
        >
          {typeof children === 'function' ? children({ status, document }) : children}
        </Comp>
      </MessageStoreContext.Provider>
    </InkContextObject.Provider>
  )
}
