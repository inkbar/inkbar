// Applying redactions: what the engine is given, what it says it did, and the check of the bytes
// it saved. The open document is never touched: the redacted state exists only in the bytes.
import { asRedrawn } from '../annotations/drawing/describe'
import { InkError } from '../errors'
import { rectFromQuads } from '../geometry'
import {
  AnnotationUnwritable,
  buildWriteInput,
  plainData,
  writeAnnotation,
  writeFields,
  type FileUpdateSource,
} from '../save/write-input'

import { redactionOverlay } from './overlay'
import { overlapsMark, planRedaction, type RedactionPlan } from './plan'

import type { RedactionPreview, RedactionResult } from './types'
import type { PaintHelpers } from '../annotations/drawing/pdf/paint'
import type { TextMeasure } from '../annotations/drawing/types'
import type { Annotation } from '../annotations/types'
import type { FieldValues, FormField } from '../form/types'
import type { Rect } from '../geometry'
import type { PageInfo } from '../pages'
import type { FieldChange } from '../save/changes'
import type { RedactionCandidate, SaveInput, Saver } from '../save/saver'

/** An annotation in the file, by its page and object number. */
type FileRef = NonNullable<SaveInput['remove']>[number]

/** What the session holds, as `planRedaction` and the preview read it. */
export interface RedactionState {
  /** The annotations as a save sees them, the file's own locked ones included. */
  annotations: readonly Annotation[]
  formFields: readonly FormField[]
  /** The form's values. */
  values: FieldValues
  /** The form values that differ from the file's. */
  fieldChanges: Readonly<Record<string, FieldChange>>
  /**
   * The file's own annotations whose drawing an edit changed (`needsRedraw`), which a save or an
   * apply writes with a new appearance and `/Rect` before the marks: a note's is its icon box.
   */
  redrawn?: ReadonlySet<string>
}

/** Everything one apply needs besides the session. */
export interface RedactionContext extends RedactionState {
  pages: readonly PageInfo[]
  /** The file copies of the annotations lifted at open, removed first, as a save removes them. */
  lifted: readonly FileRef[]
  /**
   * The file's own annotations the session changed, changed in place before the marks so a mark
   * covers them where they are now, and those it deleted, removed first, as a save writes them.
   */
  fileEdits?: { updated: readonly FileUpdateSource[]; removed: readonly FileRef[] }
  fileParents: ReadonlyMap<string, FileRef>
  helpers: Omit<PaintHelpers, 'page'>
  measure?: TextMeasure | undefined
  saver: Saver
}

/** Each signed signature field's widgets, by the id of the annotation that signs it. */
function signedFieldRects(
  state: RedactionState
): Map<string, { page: number; rect: Rect }[]> {
  const out = new Map<string, { page: number; rect: Rect }[]>()
  for (const field of state.formFields) {
    if (field.type !== 'signature' || field.widgets.length === 0) continue
    const value = state.fieldChanges[field.name]?.value ?? state.values[field.name]
    if (value !== null && typeof value === 'object' && 'signature' in value)
      out.set(
        value.signature,
        field.widgets.map((w) => ({ page: w.page, rect: w.rect }))
      )
  }
  return out
}

/**
 * The annotations where the engine finds them when it applies the marks: a redrawn file note in
 * the icon box its update writes as its `/Rect` (`asRedrawn`), every other one as it is.
 */
function asWritten(state: RedactionState): readonly Annotation[] {
  const redrawn = state.redrawn
  if (!redrawn || redrawn.size === 0) return state.annotations
  return state.annotations.map((a) => (redrawn.has(a.id) ? asRedrawn(a) : a))
}

function plan(state: RedactionState): RedactionPlan {
  return planRedaction(asWritten(state), { fieldRects: signedFieldRects(state) })
}

/** The counts a confirmation shows, from what core knows without the engine. */
export function redactionPreview(state: RedactionState): RedactionPreview {
  const p = plan(state)
  // The engine removes the file's own annotations a mark overlaps; other programs' marks stay.
  // It judges a redrawn one where its update put it (`asWritten`).
  const fileOverlapped = asWritten(state).filter(
    (a) => a.source === 'pdf' && a.type !== 'redact' && overlapsMark(p, a)
  ).length
  return {
    // A mark with no area is skipped by the apply, so it is not counted, as `pages` leaves it out.
    marks: p.regions.filter((r) => r.quads.length > 0).length,
    pages: p.pages,
    overlapped: p.removed.length + fileOverlapped,
    signed: state.formFields.some((f) => f.signed === 'certificate'),
  }
}

/** What an apply gives: the redacted bytes, what was done, and the ids of the marks applied. */
export interface AppliedRedactions {
  bytes: Uint8Array
  result: RedactionResult
  /** The session marks the apply took, by id: those to drop from a host's list. */
  _marks: readonly string[]
}

const nothingToRedact = (): InkError =>
  new InkError('NothingToRedact', 'There are no redaction marks to apply')

/**
 * Applies every redaction mark of the session to the file as opened and checks the result. The
 * session's marks go first, each with its overlay as its appearance; the annotations they leave
 * and the changed form values are written after the apply. Rejects with `NothingToRedact` when
 * there is no mark or the engine applied none, and with `RedactionFailed` at `'verify'` when
 * the check finds anything under a mark, with the places in `details.regions`. Redact
 * annotations that stay in the file are never applied: the result counts them in
 * `foreignMarks`.
 */
export async function applyRedactions(
  context: RedactionContext
): Promise<AppliedRedactions> {
  const p = plan(context)
  if (p.marks.length === 0) throw nothingToRedact()
  // A mark with no area is skipped by the apply, so there is nothing under it to check.
  const checked = p.regions.filter((r) => r.quads.length > 0)
  const removed = new Set(p.removed.map((a) => a.id))

  const { bytes, result, findings } = await context.saver.redact(async () => {
    const { fields, signs } = writeFields(context.fieldChanges, context.formFields)
    // A signature that goes with its field takes its link with it.
    for (const id of removed) signs.delete(id)
    const rest = await buildWriteInput({
      annotations: p.kept,
      pages: context.pages,
      lifted: context.lifted,
      fileEdits: context.fileEdits,
      fields,
      signs,
      helpers: context.helpers,
      measure: context.measure,
      fileParents: context.fileParents,
    })
    const marks: Awaited<ReturnType<typeof writeAnnotation>>[] = []
    for (const [i, given] of p.marks.entries()) {
      // A mark goes to the engine with only its quads that have an area. One with none left
      // goes as it is, and the engine skips it.
      const quads = p.regions[i]!.quads
      const mark =
        given.type === 'redact' &&
        given.quads &&
        given.quads.length > 0 &&
        quads.length > 0
          ? { ...given, quads: [...quads] }
          : given
      const page = context.pages[mark.page]
      marks.push(
        await (
          page
            ? writeAnnotation(mark, {
                page: { box: page.box, rotate: page.rotate, userUnit: page.userUnit },
                reply: false,
                helpers: context.helpers,
                measure: context.measure,
                drawing: redactionOverlay(mark),
              })
            : Promise.reject(new RangeError(`Page ${mark.page} does not exist`))
        ).catch((cause: unknown) => {
          throw new AnnotationUnwritable(mark.id, cause)
        })
      )
    }
    return { ...rest, marks: plainData(marks) }
  }, checked)

  const marks = result.pages.reduce((sum, page) => sum + page.marks, 0)
  // Every mark skipped (no area, or off its page): the sanitised copy redacts nothing, and the
  // saver opens the file again for the next write.
  if (marks === 0) throw nothingToRedact()
  // Core is the last gate: every region passed needs an answer, and every answer must be clean.
  // A region the check did not answer counts as one with content under it.
  const failing = checked.flatMap((region, i) => {
    const answers = findings.candidates.filter(
      (c) => c.kind === 'region' && c.region === i
    )
    return answers.length > 0 && answers.every((c) => c.verdict === 'clean')
      ? []
      : [{ page: region.page, rect: rectFromQuads(region.quads) }]
  })
  // Any other answer that is not clean fails too, whatever its kind or index: one that answers
  // a region passed is already counted above.
  const answersRegion = (c: RedactionCandidate) =>
    c.kind === 'region' &&
    c.region !== undefined &&
    Number.isInteger(c.region) &&
    c.region >= 0 &&
    c.region < checked.length
  for (const c of findings.candidates)
    if (c.verdict !== 'clean' && !answersRegion(c))
      failing.push({ page: c.page, rect: { ...c.rect } })
  if (failing.length > 0)
    throw new InkError(
      'RedactionFailed',
      'The redacted file could not be shown clean under every redaction mark',
      { stage: 'verify', regions: failing }
    )

  return {
    bytes,
    result: {
      marks,
      pages: result.pages.length,
      removed: {
        session: p.removed.map((a) => a.id),
        file: result.pages.reduce((sum, page) => sum + page.annotationsRemoved, 0),
      },
      foreignMarks: result.foreignMarks,
      fieldsSkipped: [...result.fieldsSkipped],
      sanitised: { ...result.sanitised },
      hiddenLayers: result.hiddenLayers,
      signed: result.signed,
      findings,
    },
    _marks: p.marks.map((m) => m.id),
  }
}
