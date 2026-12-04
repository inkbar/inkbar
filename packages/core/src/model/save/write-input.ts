// What a save hands the engine: each session annotation with the appearance core paints for it
// and the data that brings it back on open, the file's own annotations an edit changed, the file
// copies to remove, and the form values.
import { freeTextBox, type Fringe } from '../annotations/callout'
import {
  asRedrawn,
  describeDrawing,
  dimmingMask,
  multiplied,
} from '../annotations/drawing/describe'
import { paintDrawing, type PaintHelpers } from '../annotations/drawing/pdf/paint'
import { standardMeasure } from '../annotations/drawing/text/measure'
import { customChanged } from '../annotations/file-edits'
import { undrawnFileReply } from '../annotations/file-lock'
import { toGloss } from '../annotations/json'
import { savedDataFor } from '../annotations/saved-data'
import { isReply } from '../annotations/threads'

import type { FieldChange } from './changes'
import type { DrawContext, Drawing, TextMeasure } from '../annotations/drawing/types'
import type { FileSaveFacts } from '../annotations/embedded'
import type { Annotation, FreeTextAnnotation } from '../annotations/types'
import type { FormField } from '../form/types'
import type { Rect } from '../geometry'
import type { PageInfo } from '../pages'
import type {
  AnnotationRef,
  Appearance,
  WriteAnnotation,
  WriteField,
  WriteInput,
} from '@inkbar/engine/bare'
import type { Annotation as GlossAnnotation } from 'gloss-format'

/**
 * One annotation could not be made ready for writing: its drawing needs a helper the save was
 * not given, or could not be painted. `cause` is the failure itself.
 */
export class AnnotationUnwritable extends Error {
  /** The annotation's id. */
  readonly annotation: string

  constructor(annotation: string, cause: unknown) {
    super(`The annotation ${annotation} could not be painted for the file`, { cause })
    this.name = 'AnnotationUnwritable'
    this.annotation = annotation
  }
}

/** The smallest width or height an appearance box is written with, in points. */
const MIN_BOX = 0.01

/**
 * `rect` with a width and a height of at least `MIN_BOX`, grown about its centre. The engine
 * refuses a box with no area, and a drawing can have one: a level line of no width, a stamp
 * dragged to no size, an ink stroke of a single point.
 */
function withArea(rect: Rect): Rect {
  const grow = (from: number, size: number): [number, number] =>
    size >= MIN_BOX ? [from, size] : [from + size / 2 - MIN_BOX / 2, MIN_BOX]
  const [x, width] = grow(rect.x, rect.width)
  const [y, height] = grow(rect.y, rect.height)
  return x === rect.x && y === rect.y && width === rect.width && height === rect.height
    ? rect
    : { x, y, width, height }
}

/**
 * The box a redraw of one of the file's annotations paints `a` in, as `writeFileUpdate` writes it
 * before anchoring it (`anchored`): its drawing's bounds, given an area. Text is clipped to its
 * box, so the box does not depend on how text is measured. Undefined when it has no drawing, or
 * its drawing cannot be described.
 */
export function drawnBounds(a: Annotation, page: DrawContext['page']): Rect | undefined {
  try {
    const drawing = describeDrawing(asRedrawn(a), { page, measure: standardMeasure })
    return drawing ? withArea(drawing.bounds) : undefined
  } catch {
    return undefined
  }
}

/** `appearance` with every box in it, its nested drawings' included, given an area. */
function boxed<T extends Appearance>(appearance: T): T {
  const out = { ...appearance, bounds: withArea(appearance.bounds) }
  if (appearance.forms)
    out.forms = Object.fromEntries(
      Object.entries(appearance.forms).map(([name, form]) => [name, boxed(form)])
    )
  return out
}

/** How to write one annotation. */
export interface WriteAnnotationOptions {
  /** The page it is on. */
  page: DrawContext['page']
  /** Written as a reply: a hidden note, with no appearance. */
  reply: boolean
  /** The file's own annotation it replies to, when its parent is not written with it. */
  replyTo?: AnnotationRef | undefined
  /** Full name of the signature field it signs, if any. */
  signs?: string | undefined
  helpers: Omit<PaintHelpers, 'page'>
  /** What text is laid out with: the screen's measure, or the standard tables when absent. */
  measure?: TextMeasure | undefined
  /** What to paint in place of the annotation's own drawing, such as a mark's overlay. */
  drawing?: Drawing | undefined
  /** The data to store; `savedDataFor` of the annotation when absent. Fixtures only. */
  data?: (bounds: Rect) => string
}

/**
 * `a` as the engine writes it: its Gloss form, the appearance painted from its drawing (none
 * for a reply), and the data stored with it. A drawing with no area is written in a box of
 * 0.01 point on the side it lacks, about its centre, and the data records that box. Rejects with
 * an `UnpaintableError` when the drawing needs a helper `helpers` lacks.
 */
export async function writeAnnotation(
  a: Annotation,
  options: WriteAnnotationOptions
): Promise<WriteAnnotation> {
  const stored = (bounds: Rect) =>
    options.data ? options.data(bounds) : savedDataFor(a, bounds, options.signs)
  const annotation = toGloss(a)
  if (options.replyTo)
    return { page: a.page, annotation, replyTo: options.replyTo, data: stored(a.rect) }
  if (options.reply) return { page: a.page, annotation, data: stored(a.rect) }
  // The engine writes `inReplyTo` as a reply. One whose parent is neither written nor in the
  // file shows on the page, so it is written as what it shows; its data keeps the link.
  delete annotation.inReplyTo
  const drawing =
    options.drawing ??
    describeDrawing(a, {
      page: options.page,
      measure: options.measure ?? standardMeasure,
    })
  if (!drawing) throw new Error(`An annotation of type ${a.type} has no drawing`)
  // The box is settled before the data is made, so the rect stored is the rect written.
  const appearance = boxed(
    await paintDrawing(drawing, { ...options.helpers, page: a.page })
  )
  return { page: a.page, annotation, appearance, data: stored(appearance.bounds) }
}

/**
 * One of the file's own annotations an edit changed, as the engine changes it in place: the
 * engine's `UpdateAnnotation`, by shape.
 */
export interface FileUpdate {
  ref: AnnotationRef
  annotation: GlossAnnotation
  appearance?: Appearance
  data?: string
}

/** One of the file's own annotations that differs from the file's copy, for `writeFileUpdate`. */
export interface FileUpdateSource {
  /** The annotation as the list has it now. */
  annotation: Annotation
  /** The file's copy, as the store first held it (`_fileOriginal`). */
  original: Annotation
  /** Where it is in the file. */
  ref: AnnotationRef
  /** Its drawing differs from the file's (`needsRedraw`): it gets a new appearance. */
  redraw: boolean
  /** What the file holds for it beyond the model. */
  facts: FileSaveFacts
}

/**
 * A text entry an update writes: the text now, when there is any; the empty text when the file
 * had the entry, or the annotation had text it no longer has; otherwise none, so the entry stays
 * absent. The import reads an entry the file does not have as no text, and writing it back empty
 * would add one.
 */
function textEntry(
  now: string | undefined,
  was: string | undefined,
  fileHas: boolean
): string | undefined {
  if (now) return now
  return fileHas || was ? (now ?? '') : undefined
}

/**
 * The `/Rect` an update writes: `bounds`, the drawing's box, grown to hold `rect`, the
 * annotation's own rect, and grown up and to the left to reach `corner`, the top-left corner the
 * `/Rect` should keep (the engine moves an annotation's pop-up as far as that corner moves). A
 * drawing that reaches past `corner` keeps its own edge. Holding `rect` keeps the box Inkbar
 * selects and hit-tests the annotation by inside its `/Rect`: a line's or ink's rect is the box
 * the file first gave it, which may reach past Inkbar's drawing of it.
 */
function anchored(bounds: Rect, corner: { x: number; top: number }, rect: Rect): Rect {
  const left = Math.min(bounds.x, corner.x, rect.x)
  const bottom = Math.min(bounds.y, rect.y)
  const right = Math.max(bounds.x + bounds.width, rect.x + rect.width)
  const top = Math.max(bounds.y + bounds.height, corner.top, rect.y + rect.height)
  if (
    left === bounds.x &&
    bottom === bounds.y &&
    right === bounds.x + bounds.width &&
    top === bounds.y + bounds.height
  )
    return bounds
  return { x: left, y: bottom, width: right - left, height: top - bottom }
}

/**
 * A free text's `/RD` for the `/Rect` `written`: the insets from it to the text box Inkbar draws
 * (`freeTextBox`), so the file says where its text box is whatever the `/Rect` grew to hold (a
 * callout reaching past the rect). None when the free text has no fringe, its text box is the
 * `/Rect` itself and the file has no `/RD` (`held`) to keep.
 */
function fringeFor(
  a: FreeTextAnnotation,
  written: Rect,
  held: boolean
): Fringe | undefined {
  const box = freeTextBox(a)
  const fringe = {
    left: inset(box.x - written.x),
    top: inset(written.y + written.height - (box.y + box.height)),
    right: inset(written.x + written.width - (box.x + box.width)),
    bottom: inset(box.y - written.y),
  }
  if (a.fringe === undefined && !held && Object.values(fringe).every((n) => n === 0))
    return undefined
  return fringe
}

/**
 * An inset as the engine takes it: never below 0. Edges rebuilt through separate sums can leave
 * one that should be 0 a rounding off, either side, so those count as 0.
 */
function inset(n: number): number {
  return Math.abs(n) <= 1e-9 ? 0 : Math.max(0, n)
}

/**
 * How one of the file's annotations is changed in place. The Gloss form is the annotation as it
 * is drawn (a note in its icon box, at its own opacity; see `asRedrawn`), with `contents` and
 * `author` sent only as `textEntry` says. With `redraw`, the
 * appearance is painted from the same drawing the overlay shows, with the file's `Multiply` when
 * the facts carry it; its bounds, which become the
 * `/Rect`, are grown to hold the annotation's own rect and to keep the file `/Rect`'s top-left
 * corner, moved as far as the annotation moved, so its pop-up moves only as it did (`anchored`).
 * A note's bounds are its 22-point icon box, whose top-left is its `/Rect`'s. A free text's `/RD`
 * is written for that `/Rect` (`fringeFor`). Inkbar's data, keyed by the annotation's file id, goes with every
 * appearance, and with a text-only change of an annotation that carries data from an earlier
 * save or whose `custom` data differs from the file's, recording the `/Rect` it keeps: a host's
 * `custom` is held nowhere else in the file. A reply that is never drawn gets no appearance. Rejects
 * as `writeAnnotation` does when the drawing cannot be painted.
 */
export async function writeFileUpdate(
  source: FileUpdateSource,
  options: {
    page: DrawContext['page']
    helpers: Omit<PaintHelpers, 'page'>
    measure?: TextMeasure | undefined
  }
): Promise<FileUpdate> {
  const { annotation: a, original, ref, facts } = source
  const redraw = source.redraw && !undrawnFileReply(a)
  const drawn = redraw ? asRedrawn(a) : a
  const {
    contents: _contents,
    author: _author,
    ...rest
  } = toGloss(drawn) as GlossAnnotation & { contents?: string; author?: string }
  const contents = textEntry(a.contents, original.contents, facts.contents)
  const author = textEntry(a.author, original.author, facts.author)
  const annotation = {
    ...rest,
    ...(contents !== undefined ? { contents } : {}),
    ...(author !== undefined ? { author } : {}),
  } as GlossAnnotation
  const fileRect = facts.rect ?? original.rect
  // A line's `/IC`, which the update leaves as it is, recorded so the data is read back only
  // while the file still holds it.
  const interior = a.type === 'line' ? (facts.interior ?? null) : undefined
  if (!redraw)
    return facts.savedData || customChanged(original, a)
      ? { ref, annotation, data: savedDataFor(a, fileRect, undefined, interior) }
      : { ref, annotation }
  const described = describeDrawing(drawn, {
    page: options.page,
    measure: options.measure ?? standardMeasure,
  })
  // Text markup the file drew with `Multiply` is drawn with it again.
  const drawing = described && facts.blend ? multiplied(described) : described
  if (!drawing) throw new Error(`An annotation of type ${a.type} has no drawing`)
  const painted = boxed(await paintDrawing(drawing, { ...options.helpers, page: a.page }))
  const corner = {
    x: fileRect.x + (a.rect.x - original.rect.x),
    top:
      fileRect.y +
      fileRect.height +
      (a.rect.y + a.rect.height - (original.rect.y + original.rect.height)),
  }
  const appearance = { ...painted, bounds: anchored(painted.bounds, corner, drawn.rect) }
  const fringe =
    drawn.type === 'freetext'
      ? fringeFor(drawn, appearance.bounds, facts.fringe)
      : undefined
  const { fringe: _fringe, ...unfringed } = annotation as GlossAnnotation & {
    fringe?: Fringe
  }
  const written =
    drawn.type === 'freetext'
      ? ({ ...unfringed, ...(fringe ? { fringe } : {}) } as GlossAnnotation)
      : annotation
  return {
    ref,
    annotation: written,
    appearance,
    data: savedDataFor(drawn, appearance.bounds, undefined, interior),
  }
}

/**
 * The form values to write, and the signature links, by annotation id, to store with their
 * annotations. A signature is never a field value in the file. An emptied field is written as
 * its empty value: `''`, `'Off'` or no options.
 */
export function writeFields(
  changes: Readonly<Record<string, FieldChange>>,
  fields: readonly FormField[]
): { fields: Record<string, WriteField>; signs: Map<string, string> } {
  const types = new Map(fields.map((f) => [f.name, f.type]))
  const out: Record<string, WriteField> = {}
  const signs = new Map<string, string>()
  for (const [name, { value, text }] of Object.entries(changes)) {
    const type = types.get(name)
    if (type === undefined || type === 'button' || type === 'signature') {
      if (value !== null && typeof value === 'object' && !Array.isArray(value))
        signs.set((value as { signature: string }).signature, name)
      continue
    }
    let written: string | readonly string[]
    if (value === null)
      written =
        type === 'list' ? [] : type === 'checkbox' || type === 'radio' ? 'Off' : ''
    else if (typeof value === 'string' || Array.isArray(value))
      written = value as string | readonly string[]
    else continue
    out[name] = text === undefined ? { value: written } : { value: written, text }
  }
  return { fields: out, signs }
}

/**
 * Everything one save writes. Per page, in page order: the page's dimming mask first, under
 * everything, then its other annotations in list order, each reply after the note it replies
 * to. `lifted` are the file copies of the annotations lifted at open, removed first.
 * `fileParents` are the file's own annotations a reply can hang from (notes and text markup
 * that stay in the file, locked), by id: a reply to one of them is written linked to it.
 * `fileEdits` are the file's own annotations the session changed, each changed in place
 * (`writeFileUpdate`), and those it deleted, removed with the lifted copies, each object once.
 * Rejects with an `AnnotationUnwritable` naming the annotation whose drawing could not be
 * painted.
 */
export async function buildWriteInput(state: {
  annotations: readonly Annotation[]
  pages: readonly PageInfo[]
  lifted: readonly AnnotationRef[]
  fileEdits?:
    | {
        updated: readonly FileUpdateSource[]
        removed: readonly AnnotationRef[]
      }
    | undefined
  fields: Readonly<Record<string, WriteField>>
  signs: ReadonlyMap<string, string>
  helpers: Omit<PaintHelpers, 'page'>
  /** What text is laid out with; the standard tables when absent. */
  measure?: TextMeasure | undefined
  fileParents?: ReadonlyMap<string, AnnotationRef> | undefined
}): Promise<WriteInput> {
  const { annotations } = state
  const writtenIds = new Set(annotations.map((a) => a.id))
  const fileParentOf = (a: Annotation): AnnotationRef | undefined =>
    a.inReplyTo === undefined || writtenIds.has(a.inReplyTo)
      ? undefined
      : state.fileParents?.get(a.inReplyTo)
  const byPage = new Map<number, Annotation[]>()
  for (const a of annotations) {
    const list = byPage.get(a.page)
    if (list) list.push(a)
    else byPage.set(a.page, [a])
  }
  const ordered: Annotation[] = []
  for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
    const list = byPage.get(page)!
    const mask = dimmingMask(list)
    ordered.push(...(mask ? [mask, ...list.filter((a) => a !== mask)] : list))
  }

  // A reply waits for its parent: the engine links it to one already written.
  const replies = new Set(annotations.filter((a) => isReply(a, annotations)))
  const waiting = new Map<string, Annotation[]>()
  const done = new Set<string>()
  const order: { a: Annotation; reply: boolean }[] = []
  const emit = (a: Annotation, reply: boolean) => {
    order.push({ a, reply })
    done.add(a.id)
    const children = waiting.get(a.id) ?? []
    waiting.delete(a.id)
    for (const child of children) emit(child, true)
  }
  for (const a of ordered) {
    if (!replies.has(a) || done.has(a.inReplyTo!)) {
      emit(a, replies.has(a))
      continue
    }
    const list = waiting.get(a.inReplyTo!)
    if (list) list.push(a)
    else waiting.set(a.inReplyTo!, [a])
  }
  // Replies in a loop, with no parent outside it, are written as what they are on their own.
  for (const list of waiting.values())
    for (const a of list) order.push({ a, reply: false })

  const written: WriteAnnotation[] = []
  for (const { a, reply } of order) {
    const page = state.pages[a.page]
    if (!page) throw new RangeError(`Page ${a.page} does not exist`)
    written.push(
      await writeAnnotation(a, {
        page: { box: page.box, rotate: page.rotate, userUnit: page.userUnit },
        reply,
        replyTo: fileParentOf(a),
        signs: state.signs.get(a.id),
        helpers: state.helpers,
        measure: state.measure,
      }).catch((cause: unknown) => {
        throw new AnnotationUnwritable(a.id, cause)
      })
    )
  }
  const update: FileUpdate[] = []
  for (const source of state.fileEdits?.updated ?? []) {
    const { annotation: a } = source
    const page = state.pages[a.page]
    if (!page) throw new RangeError(`Page ${a.page} does not exist`)
    update.push(
      await writeFileUpdate(source, {
        page: { box: page.box, rotate: page.rotate, userUnit: page.userUnit },
        helpers: state.helpers,
        measure: state.measure,
      }).catch((cause: unknown) => {
        throw new AnnotationUnwritable(a.id, cause)
      })
    )
  }
  const seen = new Set<string>()
  const remove = [...state.lifted, ...(state.fileEdits?.removed ?? [])].filter((r) => {
    const key = `${r.page}:${r.objectNumber}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return plainData({
    remove,
    ...(update.length > 0 ? { update } : {}),
    annotations: written,
    fields: state.fields,
  })
}

/**
 * `value` rebuilt from plain objects and arrays, for the engine to clone. A host's annotations
 * and field values may be a framework's proxies (Vue's `reactive`, Svelte's `$state`), which
 * `structuredClone` refuses. Binary data and anything else that is not a plain object or an
 * array is kept as it is.
 */
export function plainData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(plainData) as T
  if (value === null || typeof value !== 'object') return value
  const proto = Object.getPrototypeOf(value) as unknown
  if (proto !== Object.prototype && proto !== null) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) out[k] = plainData(v)
  return out as T
}
