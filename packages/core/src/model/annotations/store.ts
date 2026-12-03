import { v7 as uuidv7 } from 'uuid'

import { isProduction } from '../env'
import { Emitter } from '../events'
import { rectFromQuad, unionRects, type Point, type Rect } from '../geometry'
import { readonly, writable, type Readable } from '../readable'

import { withEmbeddedFields } from './embedded-fields'
import { editsRefused } from './file-lock'
import {
  AnnotationSchema,
  type Annotation,
  type AnnotationInput,
  type AnnotationPatch,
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
   * `id`, `type`, `createdAt` and `source` cannot be patched, nor can `locked`, `lockReason`,
   * `deletable` or `textLocked` on an embedded (`source: 'pdf'`) annotation: those keys are
   * ignored. `modifiedAt` is always bumped. A locked annotation, and any embedded one, refuses
   * any patch to its geometry, `page` or `contents`.
   */
  update(id: string, patch: AnnotationPatch): Annotation | undefined
  /** Removes an annotation and its replies. A locked one, and any embedded one, is refused. */
  remove(id: string): boolean
  select(ids: string[]): void
  /**
   * Uncontrolled: embedded annotations survive (the list may edit them like `update` would, but
   * cannot drop or add them). Controlled: proposes the list minus embedded items to `onChange`.
   */
  replaceAll(
    list: Annotation[],
    reason: 'import' | 'sync' | 'history' | 'redaction'
  ): void
  /**
   * Controlled mode only: the host pushes its current list. Embedded (`source: 'pdf'`) items
   * belong to the store, so they stay in `list` whatever the host sends; host items that reuse
   * an embedded id are dropped.
   */
  setControlledValue(list: Annotation[]): void
  /**
   * @internal Replaces the annotations embedded in the file (`source: 'pdf'`). Applied
   * directly in both modes and never passed to `onChange`; the document calls it once on open.
   */
  _setEmbedded(list: readonly Annotation[]): void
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
   * still present with `source: 'pdf'`. Applied directly in both modes and never passed to
   * `onChange`; not an undo step. Emits `{ kind: 'replace', reason: 'file', lifted: [],
   * removed: [] }` when anything changed.
   */
  _setFileLocks(locks: ReadonlyMap<string, FileLockState>): void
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

/** Keys a locked annotation refuses to change. */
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
const FILE_STATE = ['locked', 'lockReason', 'deletable', 'textLocked', 'hasAppearance']

/**
 * Whether the store refuses `a`'s geometry, `page` and `contents`, and its removal (see
 * `editsRefused`).
 */
const fixed = editsRefused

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

/** `proposed` as a replacement for embedded `current`, with what the file owns kept from `current`. */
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
  if (fixed(current)) for (const key of LOCKED_KEYS) keepKey(candidate, current, key)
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
  const list = writable<readonly Annotation[]>([...(opts.mode.initial ?? [])])
  const selection = writable<readonly string[]>([])
  const pinned = writable<ReadonlySet<string>>(new Set())
  const emitter = new Emitter<{ change: AnnotationChange; edit: AnnotationEdit }>()
  const controlled = opts.mode.mode === 'controlled' ? opts.mode : undefined
  const pending = new Map<string, Pending>()
  /**
   * Controlled mode: the list as the store last proposed it, embedded items included. Later
   * proposals build on it, so several mutations in a row (one highlight per page, a bulk
   * remove, add then select) all reach the host. It resets to the applied list when the host
   * pushes a value or a pending change's check fires without one.
   */
  let proposed: readonly Annotation[] | undefined
  let destroyed = false

  /** What mutations build on: the pending proposal in controlled mode, else the list. */
  const basis = (): readonly Annotation[] => proposed ?? list.get()
  const findIn = (items: readonly Annotation[], id: string): Annotation | undefined =>
    items.find((a) => a.id === id)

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
    if (pending.size === 0) proposed = undefined
    // A refused add leaves nothing to select. Pruning makes the refusal observable, so a
    // one-shot tool that reported it made returns to ready.
    pruneSelection(basis())
    if (isApplied(entry.change, list.get()) || isProduction()) return
    console.warn(
      `[inkbar] ControlledMutationIgnored: the host did not apply a ${entry.change.kind} for ` +
        `annotation ${entry.id}. In controlled mode, pass the list from onChange back into the store.`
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
      proposed =
        change.kind === 'replace'
          ? [
              ...list.get().filter((a) => a.source === 'pdf'),
              ...next.filter((a) => a.source !== 'pdf'),
            ]
          : next
      // Embedded items are the store's, never the host's.
      controlled.onChange(
        next.filter((a) => a.source !== 'pdf'),
        change
      )
      return
    }
    list.set(next)
    emitter.emit('change', change)
  }

  /**
   * Uncontrolled `replaceAll` cannot drop or forge embedded annotations: every current embedded
   * item stays (taking the list's version of it, guarded like `update`, when the list has one),
   * and items claiming `source: 'pdf'` that the store does not hold are dropped. History
   * snapshots contain the embedded items, so undo and redo of their edits still work.
   */
  function withEmbedded(proposed: readonly Annotation[]): Annotation[] {
    const current = new Map(
      list
        .get()
        .filter((a) => a.source === 'pdf')
        .map((a) => [a.id, a])
    )
    const seen = new Set<string>()
    const out: Annotation[] = []
    for (const a of proposed) {
      const mine = current.get(a.id)
      if (mine) {
        if (!seen.has(a.id)) out.push(guardEmbedded(mine, a))
        seen.add(a.id)
      } else if (a.source !== 'pdf') {
        out.push(a)
      }
    }
    return [...[...current.values()].filter((a) => !seen.has(a.id)), ...out]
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
    byPage: (page) => list.get().filter((a) => a.page === page),
    completeInput,
    add(input) {
      const a = completeInput(input)
      // Covers ids from the input and from the `id` option's generator alike.
      if (findIn(basis(), a.id))
        throw new Error(`An annotation with id ${a.id} already exists`)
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
      if (fixed(before) && Object.keys(patch).some((k) => LOCKED_KEYS.has(k)))
        return undefined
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
      // An embedded annotation's lock and appearance belong to the file: the patch's are ignored.
      if (before.source === 'pdf')
        for (const key of FILE_STATE) keepKey(candidate, before, key)
      const after = AnnotationSchema.parse(candidate)
      const swap = (items: readonly Annotation[]): Annotation[] =>
        items.map((a) => (a.id === id ? after : a))
      const next = swap(basis())
      const change: AnnotationEdit = { kind: 'update', id, before, after }
      if (controlled && before.source === 'pdf') {
        // The host never holds embedded items, so their edits apply here.
        emitter.emit('edit', change)
        list.set(swap(list.get()))
        if (proposed) proposed = next
        emitter.emit('change', change)
      } else {
        commit(next, change)
      }
      return after
    },
    remove(id) {
      const items = basis()
      const target = findIn(items, id)
      if (destroyed || !target || fixed(target)) return false
      const doomed = new Set<string>([id])
      let grew = true
      while (grew) {
        grew = false
        for (const a of items) {
          if (a.inReplyTo !== undefined && doomed.has(a.inReplyTo) && !doomed.has(a.id)) {
            doomed.add(a.id)
            grew = true
          }
        }
      }
      const next = items.filter((a) => !doomed.has(a.id))
      const removed = [target, ...items.filter((a) => a.id !== id && doomed.has(a.id))]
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
    _pinned: readonly(pinned),
    select(ids) {
      const known = new Set(basis().map((a) => a.id))
      selection.set(ids.filter((id) => known.has(id)))
    },
    replaceAll(list, reason) {
      if (destroyed) return
      const next = controlled ? [...list] : withEmbedded(list)
      commit(next, { kind: 'replace', reason })
      if (!controlled) pruneSelection(next)
    },
    setControlledValue(value) {
      if (!controlled)
        throw new TypeError('setControlledValue is only valid in controlled mode')
      if (destroyed) return
      const embedded = list.get().filter((a) => a.source === 'pdf')
      const embeddedIds = new Set(embedded.map((a) => a.id))
      const next = [...embedded, ...value.filter((a) => !embeddedIds.has(a.id))]
      list.set(next)
      proposed = undefined
      for (const [key, entry] of [...pending]) {
        if (isApplied(entry.change, next)) clearPending(key)
      }
      pruneSelection(next)
      emitter.emit('change', { kind: 'replace', reason: 'sync' })
    },
    _setEmbedded(items) {
      if (destroyed) return
      const ids = new Set(items.map((a) => a.id))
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
      const next = merge(list.get())
      if (applied.size === 0) return missed(applied)
      const merged = new Map(applied)
      list.set(next)
      // A pending controlled proposal holds the embedded items too.
      if (proposed) proposed = merge(proposed)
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
          const next = list.get().filter((a) => !gone(a))
          list.set(next)
          if (proposed) proposed = proposed.filter((a) => !gone(a))
          pruneSelection(next)
          emitter.emit('change', { kind: 'replace', reason: 'file', lifted: [], removed })
        }
        const lifted = joining(basis())
        if (lifted.length > 0)
          commit([...basis(), ...lifted], {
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
    _setFileLocks(locks) {
      if (destroyed) return
      let changed = false
      const apply = (items: readonly Annotation[]): Annotation[] =>
        items.map((a) => {
          const lock = a.source === 'pdf' ? locks.get(a.id) : undefined
          if (!lock) return a
          const next = withLock(a, lock)
          if (deepEqual(next, a)) return a
          changed = true
          return next
        })
      const next = apply(list.get())
      if (!changed) return
      list.set(next)
      // A pending controlled proposal holds the embedded items too.
      if (proposed) proposed = apply(proposed)
      emitter.emit('change', { kind: 'replace', reason: 'file', lifted: [], removed: [] })
    },
    on: (event: 'change' | 'edit', fn: (change: never) => void) =>
      emitter.on(event, fn as never),
    destroy() {
      destroyed = true
      proposed = undefined
      for (const key of [...pending.keys()]) clearPending(key)
      emitter.clear()
    },
  }
  return store
}
