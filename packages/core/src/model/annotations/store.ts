import { v7 as uuidv7 } from 'uuid'

import { isProduction } from '../env'
import { Emitter } from '../events'
import { rectFromQuad, unionRects, type Point, type Rect } from '../geometry'
import { readonly, writable, type Readable } from '../readable'

import { isFileId } from './embedded'
import { withEmbeddedFields } from './embedded-fields'
import { differing, edited } from './file-edits'
import { editsRefused, removalRefused, replyChain, textRefused } from './file-lock'
import {
  AnnotationSchema,
  type Annotation,
  type AnnotationInput,
  type AnnotationPatch,
  type TextOffset,
} from './types'

import type { AnnotationDefaults } from './defaults'
import type { EmbeddedFieldPatch } from './embedded'

export type AnnotationChange =
  | { kind: 'add'; annotation: Annotation }
  | { kind: 'update'; id: string; before: Annotation; after: Annotation }
  | {
      kind: 'remove'
      /** The annotation `remove` was called with. */
      annotation: Annotation
      /** Everything that went: `annotation` first, then the replies removed with it. */
      removed: Annotation[]
    }
  | { kind: 'replace'; reason: 'import' | 'sync' | 'history' | 'redaction' }
  | {
      kind: 'replace'
      /** Fields read from the file after `ready` filled in embedded annotations. */
      reason: 'embedded'
      /** What was merged into each annotation, by id. */
      fields: ReadonlyMap<string, EmbeddedFieldPatch>
    }
  | {
      kind: 'replace'
      /**
       * Annotations Inkbar saved into the file were read back after `ready`: their file copies
       * left the list and they joined it as session annotations.
       */
      reason: 'file'
      /** The annotations that joined, in file order. */
      lifted: readonly Annotation[]
      /** Ids of the embedded annotations that left. */
      removed: readonly string[]
    }

/** The changes `edit` reports: one per `add`, `update` or `remove` call that changed something. */
export type AnnotationEdit = Extract<
  AnnotationChange,
  { kind: 'add' | 'update' | 'remove' }
>

export type StoreMode =
  | { mode: 'uncontrolled'; initial?: Annotation[] }
  | {
      mode: 'controlled'
      initial: Annotation[]
      onChange: (next: Annotation[], change: AnnotationChange) => void
    }

export interface AnnotationStore {
  readonly mode: 'uncontrolled' | 'controlled'
  readonly list: Readable<readonly Annotation[]>
  readonly selection: Readable<readonly string[]>
  /** The colour, fill and opacity defaults new annotations get. */
  readonly defaults: AnnotationDefaults
  get(id: string): Annotation | undefined
  byPage(page: number): Annotation[]
  /**
   * Returns the completed annotation. In controlled mode it is proposed to the host, not
   * applied. Throws an `Error` naming the id when it is already in the list, whether it came
   * from `input.id` or the store's `id` generator.
   */
  add(input: AnnotationInput): Annotation
  /**
   * `id`, `type`, `createdAt`, `source` and `removed` cannot be patched, nor can `locked`,
   * `lockReason`, `deletable`, `textLocked`, `hasAppearance` or `textOffset` on an embedded
   * (`source: 'pdf'`) annotation: those keys are ignored. `modifiedAt` is always bumped. A locked session
   * annotation refuses any patch to its geometry, `page` or `contents`. An embedded one refuses
   * a patch to its `page` or `inReplyTo`; one to its `contents` or `author` when its text is
   * locked (`textLocked`); and one to anything else when it is `locked`, or is a reply from the
   * file other than a free text (never drawn, so only its text changes). The same in both
   * modes: in controlled mode an edit of an embedded one is proposed to the host as an entry of
   * its list under the annotation's id (see `setControlledValue`).
   */
  update(id: string, patch: AnnotationPatch): Annotation | undefined
  /**
   * Removes an annotation and its replies: a reply goes with what it replies to. A locked one is
   * refused, but an embedded one that is `deletable`; so is one whose replies include an
   * embedded one a save cannot address (locked for `host`, `cut` or `inline`), or one its author
   * locked against deletion (ReadOnly or Locked). In controlled mode the deletion of an embedded one is proposed to the
   * host as its entry marked `removed: true`, one for each embedded annotation that goes.
   */
  remove(id: string): boolean
  select(ids: string[]): void
  /**
   * Uncontrolled: embedded annotations survive (the list may edit them like `update` would, but
   * cannot add them), and one removed this session comes back when the list holds it. Only
   * `'history'` may drop one, since a history list is one the store held, and only one `remove`
   * would have taken (see `withEmbedded`); an item marked `removed` is left out of the list.
   * Controlled: `list` is a list in the host's form (see `setControlledValue`), and is proposed
   * to `onChange` without the entries the store would ignore.
   */
  replaceAll(
    list: Annotation[],
    reason: 'import' | 'sync' | 'history' | 'redaction'
  ): void
  /**
   * Controlled mode only: the host pushes its current list. The file's own annotations
   * (`source: 'pdf'`, ids `pdf:<page>:<object>`) are the store's; the host's list holds what was
   * done to them. An entry under one's id is that annotation as edited, and an entry marked
   * `removed: true` is its deletion (with the file's replies to it); no entry means the file's
   * own copy. `list` shows each of the file's annotations in file order as its entry says, then
   * the host's other entries in its order.
   *
   * An entry under a file annotation's id applies only when its `type`, `page` and `inReplyTo`
   * are the file's, and when the lock rules a user's edit goes through let every key it changes
   * change (`update`), or for a marker, when `remove` would let it go. Its viewer state
   * (`source`, `locked`, `lockReason`, `deletable`, `textLocked`, `hasAppearance`,
   * `textOffset`) is the store's, whatever the entry says, and one equal to the file's copy shows that copy. Only the
   * first entry under an id is read. Ignored, and so not shown, not saved and left out of every
   * later proposal: an entry under such an id that does not apply; one under an id of that form
   * that names none of the file's annotations (one lifting took included); any later entry under
   * the same id; and an entry under any other id that is marked `removed` or claims
   * `source: 'pdf'`. Entries under the file's ids are held back, shown as the file's copies and
   * kept in proposals as they are, until the file is read and the reads after `ready` settle
   * (`_setFileLocks`); then they apply in the change the lock state lands in.
   *
   * Every proposal is the host's list with the change made: an edited annotation's entry added
   * or replaced where it is, a deleted one's marked `removed` (one put back exactly loses its
   * entry), and the rest as the host holds them.
   */
  setControlledValue(list: Annotation[]): void
  /**
   * Controlled mode only: the host turns down every change proposed through `onChange` that it
   * has not answered with `setControlledValue`. Its list stands: `list` shows it, an annotation
   * the user moved, edited or deleted is back as the host holds it, one the user added is gone
   * (and out of the selection), and the next proposal builds on the host's list. Call it from
   * `onChange` or later, when a server says no. Nothing is logged for a refused change, and a
   * host's own history gets no step, since its list did not change. With nothing proposed it
   * does nothing. Throws a `TypeError` in uncontrolled mode.
   */
  refuse(): void
  /**
   * @internal Replaces the annotations embedded in the file (`source: 'pdf'`). Applied
   * directly in both modes and never passed to `onChange`; the document calls it once on open.
   */
  _setEmbedded(list: readonly Annotation[]): void
  /**
   * @internal Controlled: the host's list as the next proposal builds on it (the last one
   * proposed, else the host's own), without the entries the store ignores. Uncontrolled: `list`.
   */
  _hostList(): readonly Annotation[]
  /**
   * @internal Why `entry`, under one of the file's annotations' ids, would be ignored as an edit
   * of that annotation (see `setControlledValue`), in either mode; `undefined` when it would
   * apply. A marker (`removed`) is judged as a deletion.
   */
  _fileEntryRefusal(entry: Annotation): string | undefined
  /**
   * @internal Merges fields read from the file into embedded annotations, by id, onto their
   * current version (only ids still present with `source: 'pdf'`; a merge that fails the schema
   * is skipped). A host edit to a read field made before the pass lands is overwritten by the
   * read value. Applied directly in both modes and never passed to `onChange`. Emits
   * `{ kind: 'replace', reason: 'embedded', fields }` when anything changed. Returns the ids it
   * could not merge into the list: gone from it, no longer embedded, or failing the schema.
   */
  _patchEmbedded(fields: ReadonlyMap<string, EmbeddedFieldPatch>): ReadonlySet<string>
  /**
   * @internal Lifts annotations Inkbar saved into the file: removes the embedded annotations
   * `embeddedIds` names (their file copies) and adds `list` as session annotations, in order,
   * after the rest. One whose id is already in the list is not added: the list's copy wins. It
   * is not an undo step. Uncontrolled: applied at once, emitting
   * `{ kind: 'replace', reason: 'file', lifted, removed }`. Controlled: the embedded copies are
   * removed at once (a `'file'` change with nothing lifted), and the host's list plus the
   * lifted annotations is proposed once through `onChange`, with reason `'file'`.
   */
  _setLifted(list: readonly Annotation[], embeddedIds: readonly string[]): void
  /**
   * @internal Gives embedded annotations their lock state, by id: `locked`, `lockReason`,
   * `deletable` and `textLocked` as `locks` says, each absent when it does not hold. Only ids
   * still present with `source: 'pdf'`. Each of them that `restored` holds with an annotation of
   * the same type is replaced by that annotation first (what Inkbar's data says it saved),
   * keeping its `hasAppearance` and `textOffset`. With `offsets`, each then takes its
   * `textOffset` from it, and has none when it holds none for it. Applied directly in both modes and never passed to `onChange`;
   * not an undo step. In controlled mode the host's entries under the file's ids, held back
   * until now, apply in the same change. Emits
   * `{ kind: 'replace', reason: 'file', lifted: [], removed: [] }` when anything changed.
   */
  _setFileLocks(
    locks: ReadonlyMap<string, FileLockState>,
    restored?: ReadonlyMap<string, Annotation>,
    offsets?: ReadonlyMap<string, TextOffset>
  ): void
  /**
   * @internal Like `get`, but in controlled mode it also sees changes proposed to the host and
   * not applied yet: the list `update` and `remove` build on.
   */
  _getProposed(id: string): Annotation | undefined
  /**
   * @internal Pins annotations to what they fill (a signature to its signature field): a
   * pinned annotation takes patches only to `contents` and to `custom` outside its `inkbar`
   * key, and refuses any other (no move, resize, restyle, new image or new author), while
   * `remove` still works. Replaces the whole set.
   */
  _setPinned(ids: ReadonlySet<string>): void
  /** @internal Whether `_setPinned` pinned `id`. */
  _isPinned(id: string): boolean
  /** @internal The pinned ids, for the overlay. */
  readonly _pinned: Readable<ReadonlySet<string>>
  /**
   * @internal The file's own copy of an embedded annotation, as the store first held it with
   * its lock state (`_setFileLocks`), the fields read after `ready` included. Never changed
   * afterwards, whatever is edited, removed, undone or replaced. Undefined before then, and for
   * any other id.
   */
  _fileOriginal(id: string): Annotation | undefined
  /**
   * @internal Ids of the embedded annotations removed this session (a removal, or a reply
   * going with what it replies to), and not put back since. Lifting is not a removal.
   */
  readonly _fileRemoved: Readable<ReadonlySet<string>>
  /**
   * @internal Takes the drawing of the file annotation `id` from the page while a gesture or an
   * editor works on it, before anything about it has changed: the overlay draws it, and the page's
   * renders leave the file's copy out, as for one an edit changed (`_redrawn` on the document).
   * Returns the release, which may be called more than once. Does nothing for any other id.
   */
  _holdDrawing(id: string): () => void
  /** @internal The ids `_holdDrawing` holds now. */
  readonly _held: Readable<ReadonlySet<string>>
  /**
   * Whether the viewer lets the user move, resize, restyle or redraw an annotation: false for a
   * locked one, including each of the file's own until its lock state arrives after `ready`,
   * and for a reply from the file that is never drawn (only its text changes). Takes the
   * annotation, or its id; an id the list does not hold is false. The same in both modes.
   */
  canEdit(annotation: Annotation | string): boolean
  /**
   * Whether the viewer lets the user change an annotation's text (`contents`) and author: false
   * for a locked one of the session's, for one of the file's whose text is locked
   * (`textLocked`), and for one of the file's whose lock state has not arrived yet. Takes the
   * annotation, or its id; an id the list does not hold is false. The same in both modes.
   */
  canEditText(annotation: Annotation | string): boolean
  /**
   * Whether `remove` would take an annotation now: false for a locked one, unless it is one of
   * the file's that is `deletable`, and for one whose replies (which go with it) include one of
   * the file's that a save cannot address (locked for `host`, `cut` or `inline`) or that its
   * author locked against deletion (ReadOnly or Locked). Takes the
   * annotation, or its id; an id the list does not hold is false. The same in both modes.
   */
  canRemove(annotation: Annotation | string): boolean
  completeInput(input: AnnotationInput): Annotation
  on(event: 'change', fn: (change: AnnotationChange) => void): () => void
  /**
   * Fires synchronously for every `add`, `update` and `remove` that changes something, in both
   * modes, before the list is set (uncontrolled) or `onChange` is called (controlled). Never
   * for `replace`.
   */
  on(event: 'edit', fn: (change: AnnotationEdit) => void): () => void
  destroy(): void
}

/** How a controlled host's entry under a file id applies, or why it is ignored. */
type Judgement = { applies: Annotation | typeof REMOVED } | { ignored: string }

/** @internal Whether a file annotation can be changed: `FileLock`, as the store takes it. */
type FileLockState = {
  locked: boolean
  reason?: Annotation['lockReason']
  deletable: boolean
  textLocked: boolean
}

export interface StoreOptions {
  mode: StoreMode
  defaults: AnnotationDefaults
  now?: () => string
  id?: () => string
}

/** Keys a locked session annotation refuses to change. */
const LOCKED_KEYS = new Set([
  'page',
  'rect',
  'quads',
  'inklist',
  'start',
  'end',
  'vertices',
  'callout',
  'contents',
  'imagedata',
  'rotation',
])

/**
 * Keys a pinned annotation still takes: its comment and the host's own data. Geometry, style,
 * its image or ink, its author (who signed), subject, rotation and lock are refused.
 */
const PINNED_KEYS = new Set(['contents', 'custom'])

/**
 * Whether `patch` changes nothing a pinned annotation keeps: only `PINNED_KEYS`, and a
 * `custom` that leaves Inkbar's own `custom.inkbar` (which can carry ink pressure) as it was.
 */
function pinnedAccepts(before: Annotation, patch: Record<string, unknown>): boolean {
  if (Object.keys(patch).some((k) => !PINNED_KEYS.has(k))) return false
  if (!('custom' in patch)) return true
  const inkbar = (c: unknown) => (c as { inkbar?: unknown } | undefined)?.inkbar
  return deepEqual(inkbar(patch.custom), inkbar(before.custom))
}

function keepKey(target: Record<string, unknown>, from: Annotation, key: string): void {
  if (Object.prototype.hasOwnProperty.call(from, key))
    target[key] = (from as Record<string, unknown>)[key]
  else delete target[key]
}

/** The viewer state the file and the document own on an embedded annotation. */
const FILE_STATE = [
  'locked',
  'lockReason',
  'deletable',
  'textLocked',
  'hasAppearance',
  'textOffset',
]

/** Keys a patch never sets: the store's own, overwritten whatever the patch says. */
const STORE_KEYS = new Set(['id', 'type', 'createdAt', 'source', 'modifiedAt'])

/** A controlled host's marker of a deletion: viewer state no annotation in `list` carries. */
const REMOVED = 'removed'

/**
 * Where an embedded annotation is and what it answers: the update never writes its page or its
 * reply link (`/P`, `/IRT`), so neither changes.
 */
const FILE_PLACE = new Set(['page', 'inReplyTo'])

/** An annotation's text: its `contents` and, by the same rule, its `author`. */
const TEXT_KEYS = new Set(['contents', 'author'])

/**
 * Whether `a` refuses a patch to `key`. The one rule every patch, every replacement
 * (`replaceAll`, undo, redo) and every entry of a controlled host's list goes through, in both
 * modes:
 *
 * - A session annotation refuses `LOCKED_KEYS` when `locked`.
 * - An embedded one refuses its place (`FILE_PLACE`); its text (`TEXT_KEYS`) by `textRefused`;
 *   and anything else by `editsRefused` (locked, or a reply that is never drawn).
 *
 * `STORE_KEYS` and an embedded annotation's `FILE_STATE` are never asked: they are ignored.
 */
function refusesKey(a: Annotation, key: string): boolean {
  if (a.source !== 'pdf') return a.locked === true && LOCKED_KEYS.has(key)
  if (FILE_PLACE.has(key)) return true
  if (TEXT_KEYS.has(key)) return textRefused(a)
  return editsRefused(a)
}

/**
 * `a` with the lock state `lock` gives it: each key absent when it does not hold. A lock on its
 * text alone gives `lockReason` and `textLocked` without `locked`.
 */
function withLock(a: Annotation, lock: FileLockState): Annotation {
  const {
    locked: _locked,
    lockReason: _reason,
    deletable: _deletable,
    textLocked: _textLocked,
    ...rest
  } = a
  return {
    ...rest,
    ...(lock.locked ? { locked: true } : {}),
    ...(lock.reason ? { lockReason: lock.reason } : {}),
    ...(lock.locked && lock.deletable ? { deletable: true } : {}),
    ...(lock.textLocked ? { textLocked: true } : {}),
  }
}

/**
 * `a` with the text offset the document worked out for it from the file (see `textOffset` on the
 * annotation), and without one when the file gives none: whatever `a` came with is dropped.
 */
function withTextOffset(a: Annotation, offset: TextOffset | undefined): Annotation {
  const { textOffset: _offset, ...rest } = a
  return offset && a.type === 'freetext' ? { ...rest, textOffset: offset } : rest
}

/**
 * `proposed` as a replacement for embedded `current` (uncontrolled), with what the file owns
 * kept from `current`, and each key `current` refuses a patch to (`refusesKey`) kept as well.
 */
function guardEmbedded(current: Annotation, proposed: Annotation): Annotation {
  if (proposed === current) return current
  if (proposed.type !== current.type) return current
  const candidate: Record<string, unknown> = {
    ...proposed,
    id: current.id,
    createdAt: current.createdAt,
    source: 'pdf',
  }
  for (const key of FILE_STATE) keepKey(candidate, current, key)
  for (const key of new Set([...Object.keys(current), ...Object.keys(proposed)]))
    if (!STORE_KEYS.has(key) && !FILE_STATE.includes(key) && refusesKey(current, key))
      keepKey(candidate, current, key)
  const parsed = AnnotationSchema.safeParse(candidate)
  return parsed.success ? parsed.data : current
}

export function deriveRect(input: AnnotationInput): Rect {
  switch (input.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return unionRects(input.quads.map(rectFromQuad))
    case 'redact':
      if (input.quads) return unionRects(input.quads.map(rectFromQuad))
      break
    case 'ink': {
      const pad = (input.width ?? 2) / 2
      const r = bounds(input.inklist.flat())
      return {
        x: r.x - pad,
        y: r.y - pad,
        width: r.width + pad * 2,
        height: r.height + pad * 2,
      }
    }
    case 'line':
      return bounds([input.start, input.end])
    case 'polyline':
    case 'polygon':
      return bounds(input.vertices)
    default:
      break
  }
  if (input.rect) return input.rect
  throw new TypeError(`rect is required for ${input.type}`)
}

function bounds(pts: readonly Point[]): Rect {
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** `o` without its `undefined` values. */
function withoutUndefined(o: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
}

/**
 * A `defaultStyle` patch merges one level deep into the current one, so changing the weight
 * keeps the font and size. An `undefined` value removes its key.
 */
function mergedStyle(
  before: Annotation,
  patch: AnnotationPatch
): { defaultStyle?: Record<string, unknown> } {
  const next = (patch as { defaultStyle?: unknown }).defaultStyle
  if (before.type !== 'freetext' || next === undefined || next === null) return {}
  return { defaultStyle: withoutUndefined({ ...before.defaultStyle, ...next }) }
}

/** Pending-map key; only annotation changes are tracked, and the prefix keeps ids apart from any other slot. */
function changeKey(change: Exclude<AnnotationChange, { kind: 'replace' }>): string {
  return `annotation:${change.kind === 'update' ? change.id : change.annotation.id}`
}

/** Structural equality for plain JSON values, ignoring `modifiedAt` at the top level. */
function sameIgnoringModifiedAt(a: Annotation, b: Annotation): boolean {
  const { modifiedAt: _a, ...restA } = a
  const { modifiedAt: _b, ...restB } = b
  return deepEqual(restA, restB)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
    return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every(
    (k) =>
      Object.prototype.hasOwnProperty.call(b, k) &&
      deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  )
}

function isApplied(change: AnnotationChange, current: readonly Annotation[]): boolean {
  switch (change.kind) {
    case 'add':
      return current.some((a) => a.id === change.annotation.id)
    case 'remove':
      return !current.some((a) => a.id === change.annotation.id)
    case 'update': {
      const mine = current.find((a) => a.id === change.id)
      if (!mine) return false
      // A host or server may re-stamp modifiedAt, so fall back to a structural match.
      return mine === change.after || sameIgnoringModifiedAt(mine, change.after)
    }
    case 'replace':
      return true
  }
}

interface Pending {
  id: string
  change: AnnotationChange
  timer: ReturnType<typeof setTimeout>
}

export function createAnnotationStore(opts: StoreOptions): AnnotationStore {
  const now = opts.now ?? (() => new Date().toISOString())
  const nextId = opts.id ?? (() => uuidv7())
  const controlled = opts.mode.mode === 'controlled' ? opts.mode : undefined
  /** Controlled: the host's list as it last pushed it (`initial` until then). */
  let hostValue: readonly Annotation[] = [...(opts.mode.initial ?? [])]
  const list = writable<readonly Annotation[]>(
    // Uncontrolled, a marker of a deletion is no annotation; controlled, `list` is derived below.
    controlled ? [] : hostValue.filter((a) => a.removed !== true)
  )
  const selection = writable<readonly string[]>([])
  const pinned = writable<ReadonlySet<string>>(new Set())
  const emitter = new Emitter<{ change: AnnotationChange; edit: AnnotationEdit }>()
  const pending = new Map<string, Pending>()
  /**
   * Controlled mode: the list as the store last proposed it, embedded items included. Later
   * proposals build on it, so several mutations in a row (one highlight per page, a bulk
   * remove, add then select) all reach the host. It resets to the applied list when the host
   * pushes a value or a pending change's check fires without one.
   */
  let proposed: readonly Annotation[] | undefined
  /** Controlled mode: the host's list as the store last proposed it, which `proposed` shows. */
  let proposedHost: readonly Annotation[] | undefined
  let destroyed = false
  /** Controlled mode: the file's own copy of each embedded annotation, in file order. */
  let own: readonly Annotation[] = []
  /** Whether the file's annotations have been given (`_setEmbedded`). */
  let known = false
  /** Whether they have their lock state (`_setFileLocks`): host entries apply from then. */
  let settled = false
  /**
   * How each host entry under a file id was judged, for the host's list now shown or proposed
   * only: forgotten whenever the host pushes a list, the store proposes one, or the file's copies
   * change, since a host may change an entry in place and pass the same object again.
   */
  let judged = new WeakMap<Annotation, Judgement>()
  /** The file's own copy of each embedded annotation, from when its lock state was applied. */
  const originals = new Map<string, Annotation>()
  /** Ids of the file's annotations in the list at the open, less those lifting took. */
  const fileIds = new Set<string>()
  /** The last version the list held of each of the file's annotations, by id. */
  const lastHeld = new Map<string, Annotation>()
  const fileRemoved = writable<ReadonlySet<string>>(new Set())
  /** How many holds each file annotation's drawing has (`_holdDrawing`). */
  const holds = new Map<string, number>()
  const held = writable<ReadonlySet<string>>(new Set())
  /**
   * Follows the list: which of the file's annotations it holds and how, and which it lost. The
   * first subscriber, so whoever follows the list after it reads `_fileRemoved` as it now is.
   */
  const followFile = (items: readonly Annotation[]): void => {
    const held = new Set<string>()
    for (const a of items) {
      if (a.source !== 'pdf' || !fileIds.has(a.id)) continue
      held.add(a.id)
      lastHeld.set(a.id, a)
    }
    const gone = [...fileIds].filter((id) => !held.has(id))
    const now = fileRemoved.get()
    if (gone.length === now.size && gone.every((id) => now.has(id))) return
    fileRemoved.set(new Set(gone))
  }
  list.subscribe(followFile)

  /** What mutations build on: the pending proposal in controlled mode, else the list. */
  const basis = (): readonly Annotation[] => proposed ?? list.get()
  /** The annotation the rules judge: the one given, or the listed one with that id. */
  const ruledOn = (annotation: Annotation | string): Annotation | undefined =>
    typeof annotation === 'string' ? basis().find((a) => a.id === annotation) : annotation
  const findIn = (items: readonly Annotation[], id: string): Annotation | undefined =>
    items.find((a) => a.id === id)
  /** Controlled: the host's list the next proposal builds on. */
  const basisHost = (): readonly Annotation[] => proposedHost ?? hostValue

  /**
   * The file's copy of `id` as an edit is judged against, with its lock state, and the list its
   * removal is judged in: controlled, the store's own copies; uncontrolled, the list (or, for one
   * removed this session, the version it was removed as).
   */
  const fileCopy = (id: string): Annotation | undefined =>
    controlled
      ? own.find((a) => a.id === id)
      : (list.get().find((a) => a.source === 'pdf' && a.id === id) ??
        (fileRemoved.get().has(id) ? lastHeld.get(id) : undefined))

  /**
   * How `entry`, under a file annotation's id, applies (see `setControlledValue`): the annotation
   * to show, the file's copy itself when the entry changes nothing, or `REMOVED`.
   */
  function judge(entry: Annotation): Judgement {
    const cached = judged.get(entry)
    if (cached) return cached
    const verdict = judgeNow(entry)
    judged.set(entry, verdict)
    return verdict
  }
  function judgeNow(entry: Annotation): Judgement {
    const copy = fileIds.has(entry.id) ? fileCopy(entry.id) : undefined
    const original = originals.get(entry.id)
    if (!copy) return { ignored: `matches none of the file's annotations` }
    if (!settled || !original)
      return { ignored: `the file's annotations are still being read` }
    if (entry.type !== copy.type)
      return { ignored: `the file's annotation under this id is a ${copy.type}` }
    // Where it is and what it answers, which no edit changes, must match for a marker too.
    if (entry.page !== original.page || entry.inReplyTo !== original.inReplyTo)
      return {
        ignored: `the file's annotation under this id is on another page or answers another`,
      }
    if (copy.lockReason === 'host')
      return { ignored: `the file's annotations are locked` }
    if (entry.removed === true)
      return removalRefused(copy, controlled ? own : list.get())
        ? { ignored: `the file's annotation under this id cannot be deleted` }
        : { applies: REMOVED }
    const candidate: Record<string, unknown> = {
      ...entry,
      id: copy.id,
      createdAt: copy.createdAt,
      source: 'pdf',
    }
    delete candidate[REMOVED]
    for (const key of FILE_STATE) keepKey(candidate, copy, key)
    const parsed = AnnotationSchema.safeParse(candidate)
    if (!parsed.success)
      return {
        ignored: `does not fit an annotation: ${parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`,
      }
    const keys = differing(original, parsed.data)
    const refused = keys.find((k) => refusesKey(copy, k))
    if (refused !== undefined)
      return {
        ignored: `the file's annotation under this id cannot change its ${refused}`,
      }
    return { applies: keys.length === 0 ? copy : parsed.data }
  }

  /** An entry of the host's list that is not under a file id, and that the store shows. */
  const isSessionEntry = (a: Annotation): boolean =>
    !isFileId(a.id) && a.source !== 'pdf' && a.removed !== true

  /**
   * `host` without the entries the store ignores (see `setControlledValue`). Before the file is
   * read, or before its annotations have their lock state, its entries under the file's ids are
   * kept as they are: they cannot be judged yet.
   */
  function cleaned(host: readonly Annotation[]): Annotation[] {
    const seen = new Set<string>()
    return host.filter((a) => {
      if (!isFileId(a.id)) return isSessionEntry(a)
      if (!known) return true
      if (!fileIds.has(a.id) || seen.has(a.id)) return false
      seen.add(a.id)
      return !settled || 'applies' in judge(a)
    })
  }

  /** What the controlled list shows for the host's list `host` (see `setControlledValue`). */
  function view(host: readonly Annotation[]): Annotation[] {
    const applied = new Map<string, Annotation | typeof REMOVED>()
    if (settled) {
      const seen = new Set<string>()
      for (const a of host) {
        if (!isFileId(a.id) || seen.has(a.id)) continue
        seen.add(a.id)
        const verdict = judge(a)
        if ('applies' in verdict) applied.set(a.id, verdict.applies)
      }
    }
    const session = host.filter(isSessionEntry)
    // A deletion takes its replies with it, as `remove` would: the file's, and the host's own,
    // which stay in the host's list as it holds them but are not shown or saved.
    const gone = new Set<string>()
    const all = [...own, ...session]
    for (const [id, entry] of applied)
      if (entry === REMOVED) {
        gone.add(id)
        for (const r of replyChain(all, id)) gone.add(r.id)
      }
    const files = own.flatMap((a): Annotation[] => {
      if (gone.has(a.id)) return []
      const entry = applied.get(a.id)
      return [entry === undefined || entry === REMOVED ? a : entry]
    })
    return [...files, ...session.filter((a) => !gone.has(a.id))]
  }

  /**
   * The host's list `host` with the change from the shown list `before` to `next` made: each of
   * the file's annotations that changed gets its entry, in place when the host holds one, else
   * at the end (marked `removed` when it went, none when it is the file's copy again), without
   * viewer state but `removed`; the host's shown entries are `next`'s, in its order; the rest
   * (its other entries under the file's ids, and replies a marker hides) stay as it holds them.
   */
  function hostFor(
    host: readonly Annotation[],
    before: readonly Annotation[],
    next: readonly Annotation[]
  ): Annotation[] {
    const files = (items: readonly Annotation[]) =>
      new Map(
        items.filter((a) => a.source === 'pdf' && fileIds.has(a.id)).map((a) => [a.id, a])
      )
    const was = files(before)
    const now = files(next)
    const touched = new Set(
      [...was.keys(), ...now.keys()].filter((id) => was.get(id) !== now.get(id))
    )
    const entryOf = (id: string): Annotation | undefined => {
      const a = now.get(id)
      if (!a) return { ...asEntry(was.get(id)!), removed: true }
      const original = originals.get(id)
      return original && !edited(original, a) ? undefined : asEntry(a)
    }
    const shown = new Set(before.map((a) => a.id))
    // Each entry kept as the host holds it goes after the host's shown entry before it.
    const after = new Map<string | undefined, Annotation[]>()
    let anchor: string | undefined
    for (const a of cleaned(host)) {
      if (!isFileId(a.id)) {
        if (shown.has(a.id)) anchor = a.id
        else after.set(anchor, [...(after.get(anchor) ?? []), a])
        continue
      }
      const entry = touched.has(a.id) ? entryOf(a.id) : a
      touched.delete(a.id)
      if (entry) after.set(anchor, [...(after.get(anchor) ?? []), entry])
    }
    const out = [...(after.get(undefined) ?? [])]
    const placed = new Set<string>()
    for (const a of next) {
      if (a.source === 'pdf') continue
      out.push(a)
      if (placed.has(a.id)) continue
      placed.add(a.id)
      out.push(...(after.get(a.id) ?? []))
    }
    for (const [id, entries] of after)
      if (id !== undefined && !placed.has(id)) out.push(...entries)
    for (const a of own)
      if (touched.has(a.id)) {
        const entry = entryOf(a.id)
        if (entry) out.push(entry)
      }
    return out
  }

  /** Controlled: shows the host's list `host` in `list`. */
  function showHost(): Annotation[] {
    const next = view(hostValue)
    list.set(next)
    if (proposedHost) proposed = view(proposedHost)
    return next
  }

  /** The host's list or the file's copies changed: every judgement is made again. */
  function ownChanged(): void {
    judged = new WeakMap()
  }

  /** `a` as an entry of the host's list: without the viewer's state (`source` and the lock). */
  function asEntry(a: Annotation): Annotation {
    const entry: Record<string, unknown> = { ...a }
    for (const key of ['source', REMOVED, ...FILE_STATE]) delete entry[key]
    return entry as Annotation
  }
  if (controlled) list.set(view(hostValue))

  function completeInput(input: AnnotationInput): Annotation {
    const ts = now()
    const candidate: Record<string, unknown> = {
      ...input,
      id: input.id ?? nextId(),
      rect: input.rect ?? deriveRect(input),
      color: input.color ?? opts.defaults.color(input.type),
      opacity: input.opacity ?? opts.defaults.opacity(input.type),
      createdAt: ts,
      modifiedAt: ts,
      source: 'session',
    }
    delete candidate[REMOVED]
    // The file's alone: a copy of one of its free texts is laid out as any new box is.
    delete candidate.textOffset
    if (input.type === 'freetext') {
      // A box's `color` is its fill, which has no default: the default colour is the text's.
      if (input.color === undefined) delete candidate.color
      candidate.defaultStyle = {
        color: opts.defaults.color('freetext'),
        ...withoutUndefined(input.defaultStyle ?? {}),
      }
    }
    if (input.type === 'redact') {
      if (input.interiorColor === undefined)
        candidate.interiorColor = opts.defaults.fill()
    }
    return AnnotationSchema.parse(candidate)
  }

  function clearPending(key: string): void {
    const entry = pending.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    pending.delete(key)
  }

  function warnIfIgnored(key: string): void {
    const entry = pending.get(key)
    if (!entry) return
    pending.delete(key)
    // Later proposals may still be pending; they keep building on the proposed list.
    if (pending.size === 0) {
      proposed = undefined
      proposedHost = undefined
    }
    // A refused add leaves nothing to select. Pruning makes the refusal observable, so a
    // one-shot tool that reported it made returns to ready.
    pruneSelection(basis())
    if (isApplied(entry.change, list.get()) || isProduction()) return
    console.warn(
      `[inkbar] ControlledMutationIgnored: the host did not apply a ${entry.change.kind} for ` +
        `annotation ${entry.id}. In controlled mode, pass the list from onChange back into the ` +
        `store, or call refuse() to turn the change down.`
    )
  }

  function commit(next: readonly Annotation[], change: AnnotationChange): void {
    if (change.kind !== 'replace') emitter.emit('edit', change)
    if (controlled) {
      if (change.kind !== 'replace') {
        const key = changeKey(change)
        clearPending(key)
        // Two macrotasks. Vue applies the change in a microtask; React may apply it after its
        // scheduler's macrotask plus an effect, so one macrotask warns a host that did apply it.
        const entry: Pending = {
          id: change.kind === 'update' ? change.id : change.annotation.id,
          change,
          timer: setTimeout(() => {
            entry.timer = setTimeout(() => {
              warnIfIgnored(key)
            }, 0)
          }, 0),
        }
        pending.set(key, entry)
      }
      // A `replace` brings a list in the host's form; any other change, the list as shown.
      const before = basis()
      ownChanged()
      const host = cleaned(
        change.kind === 'replace' ? next : hostFor(basisHost(), before, next)
      )
      proposedHost = host
      proposed = view(host)
      controlled.onChange([...host], change)
      return
    }
    list.set(next)
    emitter.emit('change', change)
  }

  /**
   * Uncontrolled `replaceAll` cannot forge embedded annotations: an embedded item the list
   * holds takes the proposed version, guarded like `update`; one removed this session comes
   * back, guarded against the version it was removed as, when the list proposes it with
   * `source: 'pdf'`; any other item claiming `source: 'pdf'` is dropped. A current embedded item
   * the list leaves out stays, ahead of the rest, except for `'history'`: a history list is one
   * the store held, so one it leaves out was removed then (redo of a removal). Since
   * `replaceAll` is public, a history list drops one only as `remove` would have: when the
   * removal rule lets it go, or when it replies, through its chain, to one dropped here. History
   * snapshots contain the embedded items, so undo and redo of their edits and removals work.
   */
  function withEmbedded(
    proposed: readonly Annotation[],
    reason: 'import' | 'sync' | 'history' | 'redaction'
  ): Annotation[] {
    const current = new Map(
      list
        .get()
        .filter((a) => a.source === 'pdf')
        .map((a) => [a.id, a])
    )
    const removed = fileRemoved.get()
    const seen = new Set<string>()
    const out: Annotation[] = []
    for (const a of proposed) {
      // A marker of a deletion is a controlled host's: here the list leaves the annotation out.
      if (a.removed === true) continue
      const mine =
        current.get(a.id) ??
        (removed.has(a.id) && a.source === 'pdf' ? lastHeld.get(a.id) : undefined)
      if (mine) {
        if (!seen.has(a.id)) out.push(guardEmbedded(mine, a))
        seen.add(a.id)
      } else if (a.source !== 'pdf') {
        out.push(a)
      }
    }
    const leftOut = [...current.values()].filter((a) => !seen.has(a.id))
    if (reason !== 'history') return [...leftOut, ...out]
    // A history list leaves out what was removed then; it drops one only as `remove` would
    // have: it may be removed, or it replies, through its chain, to one dropped here.
    const now = list.get()
    const dropped = new Set(
      leftOut.filter((a) => !removalRefused(a, now)).map((a) => a.id)
    )
    let grew = true
    while (grew) {
      grew = false
      for (const a of leftOut)
        if (!dropped.has(a.id) && a.inReplyTo !== undefined && dropped.has(a.inReplyTo)) {
          dropped.add(a.id)
          grew = true
        }
    }
    return [...leftOut.filter((a) => !dropped.has(a.id)), ...out]
  }

  function pruneSelection(next: readonly Annotation[]): void {
    const known = new Set(next.map((a) => a.id))
    const current = selection.get()
    if (current.every((id) => known.has(id))) return
    selection.set(current.filter((id) => known.has(id)))
  }

  const store: AnnotationStore = {
    mode: opts.mode.mode,
    list: readonly(list),
    selection: readonly(selection),
    defaults: opts.defaults,
    get: (id) => list.get().find((a) => a.id === id),
    _getProposed: (id) => findIn(basis(), id),
    _fileOriginal: (id) => originals.get(id),
    _fileRemoved: readonly(fileRemoved),
    _holdDrawing(id) {
      const a = list.get().find((x) => x.id === id)
      if (destroyed || a?.source !== 'pdf') return () => undefined
      holds.set(id, (holds.get(id) ?? 0) + 1)
      if (!held.get().has(id)) held.set(new Set([...held.get(), id]))
      let released = false
      return () => {
        if (released) return
        released = true
        const left = (holds.get(id) ?? 1) - 1
        if (left > 0) {
          holds.set(id, left)
          return
        }
        holds.delete(id)
        if (destroyed) return
        held.set(new Set([...held.get()].filter((x) => x !== id)))
      }
    },
    _held: readonly(held),
    byPage: (page) => list.get().filter((a) => a.page === page),
    completeInput,
    add(input) {
      const a = completeInput(input)
      // Covers ids from the input and from the `id` option's generator alike.
      if (findIn(basis(), a.id))
        throw new Error(`An annotation with id ${a.id} already exists`)
      // The file's own annotations' ids: one added under such an id would pass for one of them.
      if (isFileId(a.id))
        throw new Error(
          `An annotation with id ${a.id} cannot be added: ids starting pdf: are the file's`
        )
      if (destroyed) return a
      // One mask per page: a new one replaces the page's session mask in the same change, so
      // the history step and the host's `onChange` see the swap once.
      const replaced =
        a.type === 'mask'
          ? basis().filter(
              (x) => x.type === 'mask' && x.page === a.page && x.source !== 'pdf'
            )
          : []
      const gone = new Set(replaced.map((x) => x.id))
      for (const x of replaced) clearPending(changeKey({ kind: 'add', annotation: x }))
      commit([...basis().filter((x) => !gone.has(x.id)), a], {
        kind: 'add',
        annotation: a,
      })
      if (!controlled && gone.size > 0) pruneSelection(list.get())
      return a
    },
    update(id, patch) {
      const before = findIn(basis(), id)
      if (destroyed || !before) return undefined
      const keys = Object.keys(patch).filter(
        (k) =>
          !STORE_KEYS.has(k) &&
          k !== REMOVED &&
          !(before.source === 'pdf' && FILE_STATE.includes(k))
      )
      if (keys.some((k) => refusesKey(before, k))) return undefined
      // A pinned annotation is what fills its field, as it is: only keys that leave its look
      // and place alone change.
      if (pinned.get().has(id) && !pinnedAccepts(before, patch)) return undefined
      const candidate: Record<string, unknown> = {
        ...before,
        ...patch,
        ...mergedStyle(before, patch),
        id: before.id,
        type: before.type,
        createdAt: before.createdAt,
        source: before.source,
        modifiedAt: now(),
      }
      delete candidate[REMOVED]
      // An embedded annotation's lock and appearance belong to the file: the patch's are ignored.
      if (before.source === 'pdf')
        for (const key of FILE_STATE) keepKey(candidate, before, key)
      const after = AnnotationSchema.parse(candidate)
      const swap = (items: readonly Annotation[]): Annotation[] =>
        items.map((a) => (a.id === id ? after : a))
      commit(swap(basis()), { kind: 'update', id, before, after })
      return after
    },
    remove(id) {
      const items = basis()
      const target = findIn(items, id)
      if (destroyed || !target || removalRefused(target, items)) return false
      const replies = replyChain(items, id)
      const doomed = new Set<string>([id, ...replies.map((a) => a.id)])
      const next = items.filter((a) => !doomed.has(a.id))
      const removed = [target, ...replies]
      commit(next, { kind: 'remove', annotation: target, removed })
      if (!controlled) pruneSelection(next)
      return true
    },
    _setPinned(ids) {
      const current = pinned.get()
      if (current.size === ids.size && [...ids].every((id) => current.has(id))) return
      pinned.set(new Set(ids))
    },
    _isPinned: (id) => pinned.get().has(id),
    canEdit(annotation) {
      const a = ruledOn(annotation)
      return a !== undefined && !editsRefused(a)
    },
    canEditText(annotation) {
      const a = ruledOn(annotation)
      return a !== undefined && !textRefused(a)
    },
    canRemove(annotation) {
      const a = ruledOn(annotation)
      return a !== undefined && !removalRefused(a, basis())
    },
    _pinned: readonly(pinned),
    select(ids) {
      const known = new Set(basis().map((a) => a.id))
      selection.set(ids.filter((id) => known.has(id)))
    },
    replaceAll(list, reason) {
      if (destroyed) return
      const next = controlled ? [...list] : withEmbedded(list, reason)
      commit(next, { kind: 'replace', reason })
      if (!controlled) pruneSelection(next)
    },
    setControlledValue(value) {
      if (!controlled)
        throw new TypeError('setControlledValue is only valid in controlled mode')
      if (destroyed) return
      hostValue = [...value]
      proposed = undefined
      proposedHost = undefined
      ownChanged()
      const next = showHost()
      for (const [key, entry] of [...pending]) {
        if (isApplied(entry.change, next)) clearPending(key)
      }
      pruneSelection(next)
      emitter.emit('change', { kind: 'replace', reason: 'sync' })
    },
    refuse() {
      if (!controlled) throw new TypeError('refuse is only valid in controlled mode')
      if (destroyed) return
      if (pending.size === 0 && !proposed && !proposedHost) return
      for (const key of [...pending.keys()]) clearPending(key)
      proposed = undefined
      proposedHost = undefined
      ownChanged()
      pruneSelection(showHost())
      emitter.emit('change', { kind: 'replace', reason: 'sync' })
    },
    _hostList: () => (controlled ? cleaned(basisHost()) : list.get()),
    _fileEntryRefusal: (entry) => {
      const verdict = judgeNow(entry)
      return 'ignored' in verdict ? verdict.ignored : undefined
    },
    _setEmbedded(items) {
      if (destroyed) return
      const ids = new Set(items.map((a) => a.id))
      fileIds.clear()
      for (const a of items) if (a.source === 'pdf') fileIds.add(a.id)
      known = true
      if (controlled) {
        own = items.filter((a) => a.source === 'pdf')
        ownChanged()
        proposed = undefined
        proposedHost = undefined
        pruneSelection(showHost())
        emitter.emit('change', { kind: 'replace', reason: 'import' })
        return
      }
      const next = [
        ...items,
        ...list.get().filter((a) => a.source !== 'pdf' && !ids.has(a.id)),
      ]
      proposed = undefined
      list.set(next)
      pruneSelection(next)
      emitter.emit('change', { kind: 'replace', reason: 'import' })
    },
    _patchEmbedded(fields) {
      const missed = (applied: ReadonlyMap<string, unknown>): ReadonlySet<string> =>
        new Set([...fields.keys()].filter((id) => !applied.has(id)))
      if (destroyed) return missed(new Map())
      const applied = new Map<string, EmbeddedFieldPatch>()
      const merge = (items: readonly Annotation[]): Annotation[] =>
        items.map((a) => {
          const f = a.source === 'pdf' ? fields.get(a.id) : undefined
          const merged = f && withEmbeddedFields(a, f)
          if (!merged) return a
          applied.set(a.id, f)
          return merged
        })
      if (controlled) {
        const merged = merge(own)
        if (applied.size === 0) return missed(applied)
        own = merged
        ownChanged()
        showHost()
        emitter.emit('change', {
          kind: 'replace',
          reason: 'embedded',
          fields: new Map(applied),
        })
        return missed(applied)
      }
      const next = merge(list.get())
      if (applied.size === 0) return missed(applied)
      const merged = new Map(applied)
      list.set(next)
      emitter.emit('change', { kind: 'replace', reason: 'embedded', fields: merged })
      return missed(merged)
    },
    _setLifted(items, embeddedIds) {
      if (destroyed) return
      const doomed = new Set(embeddedIds)
      const gone = (a: Annotation) => a.source === 'pdf' && doomed.has(a.id)
      const removed = list
        .get()
        .filter(gone)
        .map((a) => a.id)
      // Lifting is not a removal: the file copies leave for good.
      for (const id of removed) fileIds.delete(id)
      /** `items` not in `current` (nor repeated), the session annotations to add to it. */
      const joining = (current: readonly Annotation[]): Annotation[] => {
        const ids = new Set(current.map((a) => a.id))
        return items.filter((a) => {
          if (ids.has(a.id)) return false
          ids.add(a.id)
          return true
        })
      }
      if (controlled) {
        if (removed.length > 0) {
          own = own.filter((a) => !gone(a))
          ownChanged()
          pruneSelection(showHost())
          emitter.emit('change', { kind: 'replace', reason: 'file', lifted: [], removed })
        }
        const lifted = joining(basis())
        if (lifted.length > 0)
          commit([...basisHost(), ...lifted], {
            kind: 'replace',
            reason: 'file',
            lifted,
            removed: [],
          })
        return
      }
      const kept = list.get().filter((a) => !gone(a))
      const lifted = joining(kept)
      if (removed.length === 0 && lifted.length === 0) return
      const next = [...kept, ...lifted]
      list.set(next)
      pruneSelection(next)
      emitter.emit('change', { kind: 'replace', reason: 'file', lifted, removed })
    },
    _setFileLocks(locks, restored, offsets) {
      if (destroyed) return
      let changed = false
      /** `a` as the data Inkbar stored with it says it was saved, when that is given. */
      const readBack = (a: Annotation): Annotation => {
        const back = restored?.get(a.id)
        if (!back || back.type !== a.type) return a
        const { hasAppearance: _appearance, textOffset: _offset, ...rest } = back
        return {
          ...rest,
          source: 'pdf',
          ...(a.hasAppearance === undefined ? {} : { hasAppearance: a.hasAppearance }),
          ...(a.textOffset === undefined ? {} : { textOffset: a.textOffset }),
        }
      }
      const apply = (items: readonly Annotation[]): Annotation[] =>
        items.map((a) => {
          const lock = a.source === 'pdf' ? locks.get(a.id) : undefined
          if (!lock) return a
          const locked = withLock(readBack(a), lock)
          const next = offsets ? withTextOffset(locked, offsets.get(a.id)) : locked
          if (deepEqual(next, a)) return a
          changed = true
          return next
        })
      if (controlled) {
        own = apply(own)
        for (const a of own)
          if (fileIds.has(a.id) && !originals.has(a.id)) originals.set(a.id, a)
        const was = list.get()
        settled = true
        ownChanged()
        const next = showHost()
        if (!changed && next.length === was.length && next.every((a, i) => a === was[i]))
          return
        pruneSelection(next)
        emitter.emit('change', {
          kind: 'replace',
          reason: 'file',
          lifted: [],
          removed: [],
        })
        return
      }
      const next = apply(list.get())
      // The file's own copy of each, with its lock state: what an edit is measured against.
      for (const a of next)
        if (a.source === 'pdf' && fileIds.has(a.id) && !originals.has(a.id))
          originals.set(a.id, a)
      settled = true
      ownChanged()
      if (!changed) return
      list.set(next)
      emitter.emit('change', { kind: 'replace', reason: 'file', lifted: [], removed: [] })
    },
    on: (event: 'change' | 'edit', fn: (change: never) => void) =>
      emitter.on(event, fn as never),
    destroy() {
      destroyed = true
      proposed = undefined
      proposedHost = undefined
      for (const key of [...pending.keys()]) clearPending(key)
      emitter.clear()
    },
  }
  return store
}
