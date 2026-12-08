import { ArgumentError, EngineError } from './errors.ts'
import { createInThreadTransport } from './transport/in-thread.ts'
import { createWorkerTransport } from './transport/worker.ts'
import { crossOriginHint, ownScriptHint, workerStart } from './worker-start.ts'

import type { Request, Transport } from './protocol.ts'
import type {
  AnnotationRenderOptions,
  CheckRedactionOptions,
  DocumentFacts,
  FileDestination,
  FontKey,
  FormFacts,
  OpenOptions,
  Outline,
  ObjectRef,
  PageAnnotations,
  PageInfo,
  PageLinks,
  PageText,
  PageTextOptions,
  RedactInput,
  RedactionFindings,
  RedactResult,
  WriteResult,
  RenderedAnnotations,
  RenderedPage,
  RenderOptions,
  SaveOptions,
  ScriptFacts,
  StructureOrder,
  WriteInput,
} from './types.ts'
/** A whole number the module takes as an `int`. */
const isInt32 = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 0x7fffffff

/** Options for `createEngine`. */
export interface EngineOptions {
  /**
   * URL or bytes of `inkbar-pdfium.wasm`. Default: the file beside this module. In Node the
   * default is read from disk; elsewhere it is fetched.
   */
  wasm?: string | URL | Uint8Array
  /**
   * URL of the worker script, a Worker, or false to run in the calling thread. Default: a worker
   * in a browser, false elsewhere. The engine takes ownership of a `Worker` passed in: it
   * terminates it if start-up or the worker fails, and on `destroy()`.
   */
  worker?: string | URL | Worker | false
  /**
   * Where to get a font for text whose own font is not in the file. A URL (or, in Node, a file
   * path) or the bytes, per key. A font is fetched the first time a page needs it, once per engine.
   * Bytes are read then too, so leave them unchanged. With none, nothing is fetched.
   */
  fallbackFonts?: Partial<Record<FontKey, string | URL | Uint8Array>>
}

/**
 * An open PDF. It holds engine memory until `close()` or the engine's `destroy()`. Calls on all
 * documents of one engine share one queue and run one at a time, in the order they were made.
 */
export interface EngineDocument {
  /** Number of pages. Always at least 1. */
  readonly pageCount: number
  /**
   * Size and rotation of a page. `index` counts from 0. An index that is not a whole number
   * from 0 to `pageCount - 1` rejects with a `RangeError`.
   */
  pageInfo(index: number): Promise<PageInfo>
  /**
   * The characters of a page, in the order the page's text is read, with their boxes, origins,
   * sizes, matrices and fonts, in user space before /Rotate. `index` counts from 0. A page with
   * no text gives `count` 0 and empty arrays. An index that is not a whole number from 0 to
   * `pageCount - 1` rejects with a `RangeError`. The arrays belong to the caller. Reading text
   * does not change what `save` writes. It first fetches the fallback fonts the page needs, as
   * `renderPage` does, so the characters come from the fonts the page is drawn with. Options
   * that are not an object reject with a `RangeError`.
   */
  pageText(index: number, options?: PageTextOptions): Promise<PageText>
  /**
   * What the file says about a page's annotations and links: one entry for every annotation
   * dictionary, and the facts of each Link, with the destination and actions as the file gives
   * them. `index` counts from 0. An index that is not a whole number from 0 to `pageCount - 1`
   * rejects with a `RangeError`. A JavaScript action's source comes back as text and is never run.
   */
  pageLinks(index: number): Promise<PageLinks>
  /**
   * What the file's trailer and `/Info` say: its title, author, whether it is encrypted and which
   * password opened it.
   */
  documentFacts(): Promise<DocumentFacts>
  /**
   * What the file says about each annotation dictionary of a page's `/Annots`, in order, whatever
   * its kind, hidden ones and widgets included. `index` counts from 0. An index that is not a
   * whole number from 0 to `pageCount - 1` rejects with a `RangeError`. The engine decides
   * nothing about the entries: it reports what the dictionaries hold. Reading them loads no font
   * and does not change what `save` writes.
   */
  pageAnnotations(index: number): Promise<PageAnnotations>
  /**
   * The saved data of an annotation Inkbar wrote: its `/INKB_Gloss` stream, decoded. `ref` names
   * an entry of the page's `/Annots` written as a reference, as `objectNumber` and `generation`
   * of its `pageAnnotations` entry give it. Resolves `undefined` when the page has no such
   * annotation, the entry is not a stream, it uses a filter or predictor the engine cannot
   * undo, or it inflates to more than 8 MB (8,388,608 bytes). A stream with no filter gives its
   * stored bytes, and one in an encrypted file is decrypted first. The bytes are not checked as
   * text. `index` counts from 0; one that is not a whole number from 0 to `pageCount - 1`
   * rejects with a `RangeError`. Reading does not change what `save` writes.
   */
  annotationData(index: number, ref: ObjectRef): Promise<Uint8Array | undefined>
  /**
   * The file's form: each field with its value, options and widgets, and each widget's place,
   * appearance states, look, actions and JavaScript sources, which are never run. A form of more
   * than 50,000 fields is refused with `tooLarge` and no fields. Reading it does not change what
   * `save` writes.
   */
  formFields(): Promise<FormFacts>
  /**
   * The file's JavaScript outside its form fields: the `/Names /JavaScript` scripts, the
   * catalog's open action and additional actions, and each page's additional actions, as source
   * text that is never run. A file with none gives empty lists. Whether a file has any
   * JavaScript at all also depends on its fields' scripts, in `formFields`. Reading them does
   * not change what `save` writes.
   */
  scripts(): Promise<ScriptFacts>
  /**
   * The object numbers of a page's annotations in the order its structure tree reaches them.
   * Annotations the tree does not reach are not listed. `index` counts from 0. An index that is
   * not a whole number from 0 to `pageCount - 1` rejects with a `RangeError`.
   */
  structureOrder(index: number): Promise<StructureOrder>
  /**
   * The document outline, nested, with each item's destination and actions as the file gives
   * them. A file with no outline gives no items. `truncated` is true when a loop, a nesting
   * depth past 64 or more than 100,000 items cut it short.
   */
  outline(): Promise<Outline>
  /**
   * The destination the file's name tree or catalog gives `name`, a name's bytes as the file
   * has them. Resolves `undefined` when the file has no such name. Names are not decoded.
   */
  namedDestination(name: Uint8Array): Promise<FileDestination | undefined>
  /**
   * Renders a page, or the `region` of it, to an RGBA bitmap in displayed orientation, after
   * /Rotate and `rotation`. The bitmap is `size`, or else `ceil(width × scale)` by
   * `ceil(height × scale)` pixels, where width and height are the region's displayed size in
   * user-space units. A bad index, scale, size, region, rotation or `hide` list, or a bitmap
   * above 268,435,456 pixels, rejects with a `RangeError`. The returned data belongs to the
   * caller.
   */
  renderPage(index: number, options?: RenderOptions): Promise<RenderedPage>
  /**
   * Draws the annotations listed, each alone in its normal appearance, onto a transparent bitmap
   * of `size` pixels showing `region` after /Rotate and `rotation`. With the same region, size
   * and rotation, each lands on the pixels `renderPage` gives it, so laid over a page rendered
   * without them it gives the page rendered with them, except for an annotation flagged NoView,
   * or of an unknown type flagged Invisible, which this draws and `renderPage` skips. Pixels
   * past the page box are left transparent. `drawn` says which were drawn; an entry
   * with nothing to draw is left out of it, and the call still resolves. Nothing is written to
   * the document: a widget with no appearance is drawn from its field's value or not at all, and
   * a later `save` is as it would have been. A bad index, list, state, region, size or rotation
   * rejects with a `RangeError`, as does a bitmap above 268,435,456 pixels. The returned data
   * belongs to the caller.
   */
  renderAnnotations(
    index: number,
    options: AnnotationRenderOptions
  ): Promise<RenderedAnnotations>
  /**
   * Writes form values and annotations into the document: sets each of `fields` and redraws its
   * widgets, removes the annotations in `remove`, changes each of `update` where it is in the
   * file (see `UpdateAnnotation`: drawing entries are written only with an appearance), then
   * appends each of `annotations` to its page, in order, with its dictionary written from its
   * Gloss form, the appearance given and its data.
   * Each call starts from the document as it was opened, so writing again replaces the last write
   * rather than adding to it. `save` then gives the result. The file's permission flags do not
   * stop a write: a file that forbids annotating or filling its form takes both.
   *
   * The engine copies the input when `write` is called, so the caller keeps its arrays. A page
   * index outside the document, a resource name in an appearance that is not made of A-Z, a-z
   * and 0-9, an appearance whose bounds have no area, or a field value that is not a string or
   * a list of strings, rejects with a `RangeError`. A part that cannot be written rejects with `write-failed`, naming the
   * annotation or field; the document is then as it was opened.
   *
   * After a `redact`, `write` rejects with a `RangeError`: starting again from the opened bytes
   * would undo the redaction. Save the document and open the redacted bytes as a new document to
   * write to them.
   */
  write(input: WriteInput): Promise<WriteResult>
  /**
   * Applies redaction marks: removes the text, image samples and drawing under each mark and the
   * annotations a mark overlaps, leaves the mark's appearance in its place as part of the page,
   * and removes the file's metadata, attached files, scripts, thumbnails and private application
   * data. In order: removes `remove`, makes the `update`s, writes the marks, applies them page by
   * page, writes `annotations`, writes `fields`, and sanitises. Like `write`, each call starts
   * from the document as it was opened. `save` then gives the result, always by rewriting the file.
   *
   * A mark with no area, or wholly outside its page's box, is skipped. Only the marks given are
   * applied: Redact annotations already in the file are left in place and counted. Bad input
   * rejects with a `RangeError` as `write` does, as does a mark that is not a `redact`
   * annotation, has no appearance, or has neither quads of finite corners nor a finite `rect`. A
   * mark or page that cannot be applied rejects with `redaction-failed`, naming the page and,
   * when one mark was the cause, the mark; an annotation or field that cannot be written rejects
   * with `write-failed`. The document is then as it was opened.
   *
   * A second `redact` is allowed and starts again from the document as opened. A `write` after a
   * `redact` rejects with a `RangeError`.
   */
  redact(input: RedactInput): Promise<RedactResult>
  /**
   * Writes the document to a new buffer that belongs to the caller. `'rewrite'` writes a
   * complete file. `'incremental'` returns the original bytes with the changes appended, so a
   * signature over them can still be verified. With no mode, a document that holds a digital
   * signature is saved incrementally and any other is rewritten; an empty signature field, still
   * to be signed, does not count. A document whose form is `tooLarge`, or whose form's report
   * could not be read, is saved incrementally too, as it may hold a signature nothing read.
   * After a `redact`, it always rewrites, and `'incremental'`
   * rejects with a `RangeError`: the earlier revision would keep what was removed. Saving keeps
   * the document's encryption.
   */
  save(options?: SaveOptions): Promise<Uint8Array>
  /**
   * Frees the document's engine memory. Later calls on it reject with `engine-failure`.
   * Closing twice, or after the engine is destroyed or has stopped, resolves.
   */
  close(): Promise<void>
}

/**
 * A PDF engine: one PDFium instance, in a worker or in the calling thread.
 *
 * Engine memory grows to fit the largest work it has done and does not shrink. Closing a
 * document lets the engine reuse its memory. Only `destroy()` returns all of it.
 *
 * Errors are `EngineError`s. A `RangeError` means a bad page index or render option, a render larger
 * than 268,435,456 pixels, a bad resource name or a box with no area in an appearance given
 * to `write`, or a region `checkRedaction` cannot use. After an
 * internal error in PDFium the engine stops. Every later call rejects with `engine-failure`,
 * except `close()` and `destroy()`, which still resolve. Create a new engine to go on.
 */
export interface Engine {
  /**
   * Opens a PDF. The engine copies `bytes` when `open` is called, so the caller keeps its array
   * and may change it at once. `signal` cancels the call while it waits in the queue.
   */
  open(
    bytes: Uint8Array,
    options?: OpenOptions & { signal?: AbortSignal }
  ): Promise<EngineDocument>
  /**
   * Checks what is left under redactions in a file, by its objects rather than by how it looks,
   * so content hidden under an opaque box counts. With `regions` it checks each region given, and
   * each is clean only when no text, image samples that are not one flat value, or drawing lies
   * under it. Without regions it looks for candidates itself: Redact annotations, opaque filled
   * boxes in the page content, and Square, Highlight and Stamp annotations drawn as opaque boxes.
   * It also reports what the file carries besides its pages.
   *
   * With `regions` the check trusts the `/INKB_Overlay` tag an apply puts on its overlays and
   * counts nothing inside a tagged form, so it proves nothing about a file the engine did not
   * just produce. Check a file from elsewhere without regions, and on an engine of its own: the
   * check runs to the end on the shared queue, so a hostile file can hold up or stop the engine
   * for every open document.
   *
   * The engine copies `bytes` when the call is made, loads them on their own, and closes them
   * before it resolves; documents the engine has open are not touched. The findings hold places,
   * counts and flags, never text from the file. A candidate that is not `clean` is a finding,
   * not an error.
   *
   * It rejects with `password-required`, `password-incorrect`, `invalid-pdf` or
   * `unsupported-security` as `open` does, with `check-failed` when a page or the file could not
   * be inspected, and with a `RangeError` for a region on a page the file does not have, with no
   * quads, or with a number that is not finite as a 32-bit float.
   */
  checkRedaction(
    bytes: Uint8Array,
    options?: CheckRedactionOptions
  ): Promise<RedactionFindings>
  /**
   * Rejects queued calls with `aborted`, stops a running page render or annotation render, and a
   * `pageText`, `write` or `redact` waiting on a fallback font, each of which rejects with
   * `aborted`, then closes every document and frees the engine. Any other running call is
   * waited for: in a worker for up to two seconds, then the worker is terminated and the call
   * rejects with `aborted`; in the calling thread until it finishes. Later calls reject with
   * `engine-failure`; a later `destroy()` or document `close()` resolves.
   */
  destroy(): Promise<void>
}

const failure = (message: string) => new EngineError('engine-failure', message)

class Session {
  destroyed = false
  constructor(readonly transport: Transport) {}

  call<T>(
    request: Request,
    signal?: AbortSignal,
    options?: { background?: boolean }
  ): Promise<T> {
    if (this.destroyed) return Promise.reject(failure('The engine is destroyed.'))
    return this.transport.call<T>(request, signal, options)
  }
}

class Document implements EngineDocument {
  #closed = false

  constructor(
    private readonly session: Session,
    private readonly id: number,
    readonly pageCount: number
  ) {}

  pageInfo(index: number): Promise<PageInfo> {
    return this.#call({ op: 'pageInfo', doc: this.id, index })
  }

  async pageText(index: number, options: PageTextOptions = {}): Promise<PageText> {
    if (typeof options !== 'object' || options === null)
      throw new ArgumentError('text options must be an object')
    return this.#call({ op: 'pageText', doc: this.id, index }, options.signal)
  }

  pageLinks(index: number): Promise<PageLinks> {
    return this.#call({ op: 'pageLinks', doc: this.id, index })
  }

  documentFacts(): Promise<DocumentFacts> {
    return this.#call({ op: 'documentFacts', doc: this.id })
  }

  pageAnnotations(index: number): Promise<PageAnnotations> {
    return this.#call({ op: 'pageAnnotations', doc: this.id, index })
  }

  formFields(): Promise<FormFacts> {
    return this.#call({ op: 'formFields', doc: this.id })
  }

  scripts(): Promise<ScriptFacts> {
    return this.#call({ op: 'scripts', doc: this.id })
  }

  structureOrder(index: number): Promise<StructureOrder> {
    return this.#call({ op: 'structureOrder', doc: this.id, index })
  }

  async annotationData(index: number, ref: ObjectRef): Promise<Uint8Array | undefined> {
    if (typeof ref !== 'object' || ref === null)
      throw new ArgumentError('ref must be an ObjectRef')
    const { objectNumber, generation } = ref
    if (!isInt32(objectNumber) || !isInt32(generation))
      throw new ArgumentError('ref must name an object by whole numbers from 0')
    return this.#call({
      op: 'annotationData',
      doc: this.id,
      index,
      objectNumber,
      generation,
    })
  }

  outline(): Promise<Outline> {
    return this.#call({ op: 'outline', doc: this.id })
  }

  async namedDestination(name: Uint8Array): Promise<FileDestination | undefined> {
    if (!(name instanceof Uint8Array))
      throw new ArgumentError('name must be a Uint8Array')
    // A copy taken now: the call may wait in the queue, and the caller may reuse the array.
    return this.#call({ op: 'namedDestination', doc: this.id, name: name.slice() })
  }

  async renderPage(index: number, options: RenderOptions = {}): Promise<RenderedPage> {
    if (typeof options !== 'object' || options === null)
      throw new ArgumentError('render options must be an object')
    const { signal, background, ...rest } = options
    // A copy taken now, as in `write`, so a region or list the caller changes while the call
    // waits is not used. The core checks the options. Options that cannot be copied reject
    // with the DataCloneError the copy throws.
    const copy = structuredClone(rest)
    return this.#call({ op: 'renderPage', doc: this.id, index, options: copy }, signal, {
      background: background === true,
    })
  }

  async renderAnnotations(
    index: number,
    options: AnnotationRenderOptions
  ): Promise<RenderedAnnotations> {
    if (typeof options !== 'object' || options === null)
      throw new ArgumentError('annotation render options must be an object')
    const { signal, ...rest } = options
    // A copy taken now, as in `renderPage`.
    const copy = structuredClone(rest)
    return this.#call(
      { op: 'renderAnnotations', doc: this.id, index, options: copy },
      signal
    )
  }

  async write(input: WriteInput): Promise<WriteResult> {
    // A copy taken now, so a change the caller makes while the call waits is not written. Input
    // that cannot be copied rejects.
    const copy = structuredClone(input)
    return this.#call({ op: 'write', doc: this.id, input: copy })
  }

  async redact(input: RedactInput): Promise<RedactResult> {
    // A copy taken now, as in `write`. Input that cannot be copied rejects.
    const copy = structuredClone(input)
    return this.#call({ op: 'redact', doc: this.id, input: copy })
  }

  save(options: SaveOptions = {}): Promise<Uint8Array> {
    return this.#call({ op: 'save', doc: this.id, mode: options.mode })
  }

  async close(): Promise<void> {
    if (this.#closed || this.session.destroyed) return
    this.#closed = true
    try {
      await this.session.call({ op: 'close', doc: this.id })
    } catch (error) {
      // destroy() closes every document, so a close it took off the queue has nothing left to do.
      const cutShort =
        this.session.destroyed && error instanceof EngineError && error.code === 'aborted'
      if (!cutShort) throw error
    }
  }

  #call<T>(
    request: Request,
    signal?: AbortSignal,
    options?: { background?: boolean }
  ): Promise<T> {
    if (this.#closed) return Promise.reject(failure('The document is closed.'))
    return this.session.call<T>(request, signal, options)
  }
}

class EngineImpl implements Engine {
  constructor(private readonly session: Session) {}

  async open(
    bytes: Uint8Array,
    options: OpenOptions & { signal?: AbortSignal } = {}
  ): Promise<EngineDocument> {
    const { signal, ...openOptions } = options
    const opened = await this.session.call<{ id: number; pageCount: number }>(
      { op: 'open', bytes: new Uint8Array(bytes), options: openOptions },
      signal
    )
    return new Document(this.session, opened.id, opened.pageCount)
  }

  async checkRedaction(
    bytes: Uint8Array,
    options: CheckRedactionOptions = {}
  ): Promise<RedactionFindings> {
    const { signal, password, regions } = options
    // Copies taken now, as in `open` and `write`.
    return this.session.call<RedactionFindings>(
      {
        op: 'checkRedaction',
        bytes: new Uint8Array(bytes),
        options: {
          ...(password !== undefined && { password }),
          ...(regions !== undefined && { regions: structuredClone(regions) }),
        },
      },
      signal
    )
  }

  #destroying: Promise<void> | undefined

  destroy(): Promise<void> {
    this.session.destroyed = true
    // A later call waits for the first one to finish.
    this.#destroying ??= this.session.transport.destroy()
    return this.#destroying
  }
}

/** Wraps an existing transport. The public entry point is `createEngine`. */
export function engineOver(transport: Transport): Engine {
  return new EngineImpl(new Session(transport))
}

/**
 * Where `createEngine` looks for the files the caller did not name. Only the main entry supplies
 * these: they hold the `new URL('./…', import.meta.url)` forms a bundler follows and copies.
 */
export interface EngineDefaults {
  /** The wasm location, for an engine in a worker, which fetches it. */
  wasmUrl(): URL
  /** The wasm for an engine in the calling thread. */
  readWasm(): Promise<string | URL | Uint8Array>
  /** A worker running the default script. */
  startWorker(): Worker
  /** The default script's URL, for messages. */
  workerHref(): string
}

/** A worker the engine started, the URL that names it, and what to free once it has started. */
interface StartedWorker {
  worker: Worker
  url?: string
  /** Set for a script on another origin, started through a module of the page's own. */
  imported?: { release(): void; hint: string }
}

/** The origin the page runs in, which an `about:srcdoc` frame's address does not give. */
const pageOrigin = (): string | undefined =>
  typeof globalThis.origin === 'string' ? globalThis.origin : undefined

function startWorker(worker: string | URL | Worker): StartedWorker {
  if (worker instanceof Worker) return { worker }
  const how = workerStart(worker, globalThis.location?.href, pageOrigin())
  if (how.kind !== 'imported')
    return { worker: new Worker(worker, { type: 'module' }), url: String(worker) }
  // The browser refuses a worker script from another origin, but a module worker of the page's
  // own origin may import one that its origin serves with CORS headers.
  const script = URL.createObjectURL(
    new Blob([`import ${JSON.stringify(how.href)}\n`], { type: 'text/javascript' })
  )
  const release = () => URL.revokeObjectURL(script)
  try {
    return {
      worker: new Worker(script, { type: 'module' }),
      url: String(worker),
      imported: { release, hint: crossOriginHint(how.href) },
    }
  } catch (error) {
    release()
    throw error
  }
}

/**
 * A worker running the engine's own script. Where the engine's module, and so the script beside
 * it, is on another origin than the page, the browser refuses the script as a worker, so it is
 * imported from a module of the page's own, as a script named by the `worker` option is.
 */
function startOwnWorker(defaults: EngineDefaults): StartedWorker {
  const href = defaults.workerHref()
  const how = workerStart(href, globalThis.location?.href, pageOrigin())
  if (how.kind !== 'imported') return { worker: defaults.startWorker(), url: href }
  const started = startWorker(href)
  return started.imported
    ? {
        ...started,
        imported: {
          ...started.imported,
          hint: `${started.imported.hint} ${ownScriptHint()}`,
        },
      }
    : started
}

/**
 * Starts an engine with default file locations for what `options` leaves out. With no defaults,
 * `options.wasm` and `options.worker` are required.
 */
export async function createEngineWith(
  options: EngineOptions,
  defaults?: EngineDefaults
): Promise<Engine> {
  const { worker, fallbackFonts } = options
  if (defaults === undefined) {
    if (options.wasm === undefined)
      throw new TypeError('createEngine needs the `wasm` option: a URL or the bytes.')
    if (worker === undefined)
      throw new TypeError(
        'createEngine needs the `worker` option: a URL, a Worker, or false.'
      )
  }
  if (worker !== false && typeof Worker !== 'undefined') {
    const wasm = options.wasm ?? (defaults as EngineDefaults).wasmUrl()
    let started: StartedWorker
    try {
      started =
        worker === undefined
          ? startOwnWorker(defaults as EngineDefaults)
          : startWorker(worker)
    } catch (cause) {
      const from =
        worker === undefined
          ? ` from ${(defaults as EngineDefaults).workerHref()}`
          : worker instanceof Worker
            ? ''
            : ` from ${String(worker)}`
      const how = workerStart(
        worker ?? (defaults as EngineDefaults).workerHref(),
        globalThis.location?.href,
        pageOrigin()
      )
      const hint =
        how.kind !== 'imported'
          ? ''
          : ` ${crossOriginHint(how.href)}${worker === undefined ? ` ${ownScriptHint()}` : ''}`
      throw new EngineError(
        'engine-failure',
        `Could not start the engine worker${from}.${hint}`,
        {
          cause,
        }
      )
    }
    try {
      return engineOver(
        await createWorkerTransport(started.worker, wasm, {
          url: started.url,
          fallbackFonts,
          ...(started.imported && { hint: started.imported.hint }),
        })
      )
    } finally {
      // The worker has fetched its module, or failed to: its address is no longer needed.
      started.imported?.release()
    }
  }
  const wasm = options.wasm ?? (await (defaults as EngineDefaults).readWasm())
  return engineOver(await createInThreadTransport({ wasm }, { fallbackFonts }))
}
