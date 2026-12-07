import { isProduction } from '../env'
import { fieldsFromGloss, type GlossRejection } from '../form/gloss'

import { isFileId } from './embedded'
import { edited } from './file-edits'
import { fromFile, toFile } from './gloss-mapping'
import {
  AnnotationDocumentSchema,
  ExportedAnnotationSchema,
  GLOSS_FORMAT,
  GLOSS_VERSION,
  type Annotation,
  type AnnotationDocument,
  type ForeignAnnotation,
} from './types'

import type { AnnotationStore } from './store'
import type { FieldValue, FieldValues, FormField } from '../form/types'
import type { Annotation as GlossAnnotation } from 'gloss-format'

export interface ImportResult {
  imported: number
  /**
   * Items whose `type` this version does not know (they still need a string `id` and a numeric
   * `page`). Keep them and pass them back to exportAnnotations.
   */
  unknown: ForeignAnnotation[]
  errors: { index: number; issues: string[] }[]
  /** The document's `fields` names that were applied, and the ones that were not, with why. */
  fields: { applied: string[]; rejected: GlossRejection[] }
}

export interface ImportOptions {
  /** `replace` drops every session annotation first; `merge` overwrites by id and keeps the rest. */
  mode: 'replace' | 'merge'
}

/**
 * @internal The Gloss types this core parses, taken from its own schemas rather than Gloss's
 * list, so a type a later Gloss adds is still treated as foreign here. Loupes and masks are
 * Inkbar's own types: a file writes them as circles and squares, so a `loupe` or `mask` item is
 * foreign too.
 */
export const KNOWN_TYPES: ReadonlySet<string> = new Set(
  ExportedAnnotationSchema.options
    .flatMap((o) => [...o.shape.type._zod.values] as string[])
    .filter((type) => type !== 'loupe' && type !== 'mask')
)

/**
 * @internal One annotation as a Gloss file writes it: without its viewer state (`source`,
 * `locked`, `lockReason`, `deletable`, `textLocked`, `hasAppearance`, `textOffset`, `removed`),
 * with Inkbar's own data under `custom.inkbar`.
 */
export function toGloss(a: Annotation): GlossAnnotation {
  const {
    source: _source,
    locked: _locked,
    lockReason: _reason,
    deletable: _deletable,
    textLocked: _textLocked,
    hasAppearance: _appearance,
    textOffset: _offset,
    removed: _removed,
    ...rest
  } = a
  return toFile(rest)
}

/**
 * @internal One Gloss file item read back as a session annotation: Inkbar's own data comes back
 * out of `custom.inkbar`, so a circle or square marked there as a loupe or mask becomes one.
 * Unknown keys, including `source`, `locked` and `hasAppearance`, are dropped. On failure,
 * the issues as `path: message`.
 */
export function fromGloss(
  raw: unknown
): { success: true; annotation: Annotation } | { success: false; issues: string[] } {
  const type = (raw as { type?: unknown } | null)?.type
  const { item, lifted } =
    isRecord(raw) && typeof type === 'string'
      ? fromFile(raw)
      : { item: raw, lifted: [] as readonly string[] }
  const parsed = ExportedAnnotationSchema.safeParse(item)
  if (parsed.success)
    return { success: true, annotation: { ...parsed.data, source: 'session' } }
  return {
    success: false,
    // An error in a key Inkbar keeps under custom.inkbar names it where the file has it.
    issues: parsed.error.issues.map((i) => {
      const path = i.path.join('.')
      const own = typeof i.path[0] === 'string' && lifted.includes(i.path[0])
      return `${own ? `custom.inkbar.${path}` : path}: ${i.message}`
    }),
  }
}

/**
 * Session annotations plus any preserved foreign items, and the file's own (`source: 'pdf'`)
 * annotations that were edited, in their current state under their file ids. One untouched, or
 * edited and put back, stays out, and so does one deleted. Viewer state (`source`, `locked` and
 * the rest) is left out.
 *
 * The result is a JSON copy (`JSON.parse(JSON.stringify(...))`), the same data a serialised
 * export would carry: editing it never touches the store, and values JSON cannot hold, such as
 * functions or `undefined` inside `custom`, are left out exactly as `JSON.stringify` would.
 *
 * Gloss has no loupe or mask, pen pressure or free-text border colour, so Inkbar writes these
 * under `custom.inkbar`, with loupes and masks as the circle or square they draw. Every other key
 * under `custom` goes out as it is.
 *
 * `fields`, when given and not empty, goes out as the document's `fields` (see `fieldsToGloss`).
 *
 * The result validates against the Gloss schema (`gloss-format/schema.json`). Foreign items
 * validate as unknown annotations while their type is one Gloss does not define.
 */
export function exportAnnotations(
  store: AnnotationStore,
  preserved: readonly ForeignAnnotation[] = [],
  documentKey?: string,
  fields: Readonly<Record<string, FieldValue>> = {}
): AnnotationDocument {
  const changedFromFile = (a: Annotation): boolean => {
    const original = a.source === 'pdf' ? store._fileOriginal(a.id) : undefined
    return original !== undefined && edited(original, a)
  }
  const session: GlossAnnotation[] = store.list
    .get()
    .filter((a) => a.source === 'session' || changedFromFile(a))
    .map(toGloss)
  return {
    format: GLOSS_FORMAT,
    version: GLOSS_VERSION,
    ...(documentKey === undefined ? {} : { documentKey }),
    annotations: JSON.parse(JSON.stringify([...session, ...preserved])) as Array<
      GlossAnnotation | ForeignAnnotation
    >,
    ...(Object.keys(fields).length === 0
      ? {}
      : { fields: JSON.parse(JSON.stringify(fields)) as Record<string, FieldValue> }),
  }
}

/** @internal A validated import that has not touched the store yet. */
export interface ImportPlan {
  result: ImportResult
  /** Every id the payload brings in, known or foreign. */
  ids: ReadonlySet<string>
  /** The `fields` values that suit the form, for the document to apply. */
  fieldValues: FieldValues
  /** Applies the plan to the store (one `replaceAll(..., 'import')`). */
  apply(): void
}

/**
 * Validates the envelope (throws a TypeError when it is not a gloss v1 document),
 * then each item on its own. An item whose id is one of the file's own annotations' (`pdf:...`)
 * is an edit of that annotation: applied when its type, page and reply link are the file's and
 * the annotation's lock state lets everything it changes change, as a user's edit or a controlled
 * host's entry (`setControlledValue`); otherwise it is reported in `errors` and skipped, as is
 * one that names none of the file's annotations. Other items become session annotations. In
 * controlled mode the result is proposed to the host. With no form to apply them to, every
 * `fields` name is reported as unknown; `InkDocument.importAnnotations` applies them to the
 * document's form.
 */
export function importAnnotations(
  store: AnnotationStore,
  data: AnnotationDocument | string,
  opts: ImportOptions
): ImportResult {
  const plan = planImport(store, data, opts)
  plan.apply()
  return plan.result
}

/**
 * @internal Validation half of `importAnnotations`, so the document can record foreign items
 * before the store publishes the change.
 *
 * Ids are unique across the payload: the first item with an id claims it, and later ones (known
 * or foreign) are reported in `errors`, even when the first was itself rejected. A foreign item
 * whose id matches an embedded annotation is rejected. A known item under a file id applies as an
 * edit of that annotation or is rejected (see `importAnnotations`); `replace` keeps what was done
 * to the file's other annotations. In `merge` mode an incoming item replaces whatever session
 * annotation has its id, whether the incoming item is known or foreign, and comes after the
 * session annotations kept.
 *
 * `documentKey` is the open document's key: when the payload names a different one, it was
 * exported from another document, and every item under a file id is rejected, since the ids
 * name that document's annotations.
 */
export function planImport(
  store: AnnotationStore,
  data: AnnotationDocument | string,
  opts: ImportOptions,
  formFields: readonly FormField[] = [],
  documentKey?: string
): ImportPlan {
  const raw: unknown = typeof data === 'string' ? JSON.parse(data) : data
  const envelope = AnnotationDocumentSchema.safeParse(raw)
  if (!envelope.success) {
    throw new TypeError(
      `Expected a ${GLOSS_FORMAT} v${GLOSS_VERSION} document: ${envelope.error.issues
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ')}`
    )
  }
  const embeddedIds = new Set(
    store.list
      .get()
      .filter((a) => a.source === 'pdf')
      .map((a) => a.id)
  )
  const otherDocument =
    documentKey !== undefined &&
    envelope.data.documentKey !== undefined &&
    envelope.data.documentKey !== documentKey
  const fields = fieldsFromGloss(envelope.data.fields, formFields)
  const result: ImportResult = {
    imported: 0,
    unknown: [],
    errors: [],
    fields: { applied: Object.keys(fields.values), rejected: fields.rejected },
  }
  const incoming: Annotation[] = []
  /** Incoming edits of the file's own annotations, by id. */
  const fileEdits = new Map<string, Annotation>()
  /** id -> index of the first item that used it, whether that item was accepted or not. */
  const seen = new Map<string, number>()
  /** Ids the import actually brings in. */
  const accepted = new Set<string>()
  /**
   * Reserves `id` for the item at `index`. Later items with the same id are duplicates even
   * when this one is rejected for reusing an embedded id.
   */
  const claim = (id: string, index: number, edit?: Annotation): boolean => {
    const first = seen.get(id)
    if (first !== undefined) {
      result.errors.push({
        index,
        issues: [`id: duplicate id "${id}", already used by item ${first}`],
      })
      return false
    }
    seen.set(id, index)
    if (edit && otherDocument) {
      result.errors.push({
        index,
        issues: [
          `id: belongs to another document's annotations (the export's documentKey is not this document's)`,
        ],
      })
      return false
    }
    if (edit) {
      const refusal = store._fileEntryRefusal(edit)
      if (refusal !== undefined) {
        result.errors.push({ index, issues: [`id: ${refusal}`] })
        return false
      }
    } else if (embeddedIds.has(id)) {
      result.errors.push({
        index,
        issues: [
          'id: matches an annotation embedded in the PDF, which import never replaces',
        ],
      })
      return false
    }
    accepted.add(id)
    return true
  }

  envelope.data.annotations.forEach((raw, index) => {
    const type = (raw as { type?: unknown } | null)?.type
    if (typeof type === 'string' && !KNOWN_TYPES.has(type)) {
      if (!isForeign(raw)) {
        result.errors.push({
          index,
          issues: [
            `type: unknown type "${type}" needs a string id and a numeric page to be preserved`,
          ],
        })
      } else if (claim(raw.id, index)) {
        result.unknown.push(raw)
      }
      return
    }
    const parsed = fromGloss(raw)
    if (!parsed.success) {
      result.errors.push({ index, issues: parsed.issues })
      return
    }
    const id = parsed.annotation.id
    const edit = isFileId(id)
      ? { ...parsed.annotation, source: 'pdf' as const }
      : undefined
    if (!claim(id, index, edit)) return
    if (edit) fileEdits.set(id, edit)
    incoming.push(edit ?? parsed.annotation)
    result.imported++
  })

  if (result.unknown.length > 0 && !isProduction()) {
    const types = [...new Set(result.unknown.map((u) => u.type))]
    console.warn(
      `[inkbar] importAnnotations kept ${result.unknown.length} annotation(s) of unknown type ` +
        `(${types.join(', ')}). They are not shown, and exportAnnotations writes them back out.`
    )
  }

  const ids: ReadonlySet<string> = accepted
  return {
    result,
    ids,
    fieldValues: fields.values,
    apply() {
      if (store.mode === 'controlled') {
        // The host's list: what it holds for the file's annotations stays, but where an
        // incoming edit takes its place; its session annotations stay only in `merge` mode,
        // where, as in uncontrolled mode, an incoming item with one's id comes after the rest.
        const kept = store
          ._hostList()
          .filter((a) =>
            isFileId(a.id)
              ? !fileEdits.has(a.id)
              : opts.mode === 'merge' && !ids.has(a.id)
          )
        store.replaceAll([...kept, ...incoming], 'import')
        return
      }
      const current = store.list.get()
      // The file's annotations as they are, an incoming edit in place of each it edits, and one
      // removed this session back, edited.
      const embedded = current
        .filter((a) => a.source === 'pdf')
        .map((a) => fileEdits.get(a.id) ?? a)
      const held = new Set(embedded.map((a) => a.id))
      const back = [...fileEdits.values()].filter((a) => !held.has(a.id))
      const session = incoming.filter((a) => !fileEdits.has(a.id))
      if (opts.mode === 'replace') {
        store.replaceAll([...embedded, ...back, ...session], 'import')
        return
      }
      const byId = new Map(
        current
          .filter((a) => a.source === 'session' && !ids.has(a.id))
          .map((a) => [a.id, a])
      )
      for (const a of session) byId.set(a.id, a)
      store.replaceAll([...embedded, ...back, ...byId.values()], 'import')
    },
  }
}

function isRecord(item: unknown): item is Record<string, unknown> {
  return typeof item === 'object' && item !== null && !Array.isArray(item)
}

function isForeign(item: unknown): item is ForeignAnnotation {
  if (!isRecord(item)) return false
  const { type, id, page } = item
  return typeof type === 'string' && typeof id === 'string' && typeof page === 'number'
}
