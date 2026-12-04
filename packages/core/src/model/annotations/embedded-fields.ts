import { pdfjsIdOfRef, refOfPdfjsId } from '../../reader/file-extras'
import { hasArea, normaliseQuad, quadsFromFlat, rectFromQuads } from '../geometry'

import { importedId, pdfColorToHex } from './embedded'
import { liftable, restorable } from './saved-data'
import { AnnotationSchema, type Annotation } from './types'

import type { EmbeddedFieldPatch, EmbeddedTarget } from './embedded'
import type { ForeignMarkPlace, PdfRef, SavedAnnotations } from '../../reader/file-extras'

/**
 * `a` with `fields` merged in: `callout`, `fringe`, `head` and the font keys of `defaultStyle`
 * on a FreeText, `icon` on a note. Undefined when `a` is not embedded, the fields do not fit its
 * type, or the result fails the schema.
 */
export function withEmbeddedFields(
  a: Annotation,
  fields: EmbeddedFieldPatch
): Annotation | undefined {
  if (a.source !== 'pdf') return undefined
  const { callout, fringe, head, icon, font } = fields
  let candidate: Record<string, unknown>
  if (a.type === 'text') {
    if (icon === undefined || callout || fringe || head !== undefined || font)
      return undefined
    candidate = { ...a, icon }
  } else if (a.type === 'freetext') {
    if (icon !== undefined) return undefined
    candidate = {
      ...a,
      ...(callout ? { callout } : {}),
      ...(fringe ? { fringe } : {}),
      ...(head !== undefined ? { head } : {}),
      defaultStyle: { ...a.defaultStyle, ...font },
    }
  } else {
    return undefined
  }
  const parsed = AnnotationSchema.safeParse(candidate)
  return parsed.success ? parsed.data : undefined
}

/**
 * Reads every target once with `read`, by its page, its object and its `/Rect`, and returns the
 * fields read, by id. A target that names no annotation in `annotations`, or names none by an
 * object reference, is not read. A target the file adds nothing to, or whose fields would fail
 * the schema, is left out. Never throws: a read that fails leaves its annotation as it is.
 *
 * `unread`, when given, collects the ids of the targets whose fields the model may lack: a read
 * that failed or gave nothing, a target named by no object reference or missing from
 * `annotations`, and fields the annotation could not take.
 */
export async function readEmbeddedFields(
  annotations: readonly Annotation[],
  targets: readonly EmbeddedTarget[],
  read: (
    page: number,
    ref: PdfRef,
    rect: readonly number[]
  ) => Promise<EmbeddedFieldPatch | undefined>,
  unread?: Set<string>
): Promise<Map<string, EmbeddedFieldPatch>> {
  const patched = new Map<string, EmbeddedFieldPatch>()
  const byId = new Map(annotations.map((a) => [a.id, a]))
  for (const target of targets) {
    const current = byId.get(target.id)
    const [, page, pdfjsId] = target.id.split(':')
    const ref = refOfPdfjsId(pdfjsId ?? '')
    if (!current || !ref) {
      unread?.add(target.id)
      continue
    }
    try {
      const fields = await read(Number(page), ref, target.rect)
      if (fields && withEmbeddedFields(current, fields)) patched.set(current.id, fields)
      else if (!fields || Object.values(fields).some((v) => v !== undefined))
        unread?.add(target.id)
    } catch {
      // One annotation that cannot be read does not stop the others.
      unread?.add(target.id)
    }
  }
  return patched
}

/** A file annotation that joins the session: one Inkbar wrote, or another program's mark. */
export interface LiftedAnnotation {
  /** The annotation as it was saved or imported, a session annotation on the file's page. */
  annotation: Annotation
  /** Full name of the signature field it signs, if any. */
  signs?: string
  /** The id PDF.js gives the file's copy, which renders leave out. */
  pdfjsId: string
  /** The id the file's copy has when imported as an embedded annotation. */
  embeddedId: string
  /** The PDF.js id of the file copy's pop-up, removed and hidden with it. Adopted marks only. */
  popupId?: string
}

/**
 * The annotations the file holds that Inkbar wrote and nothing has changed since, in file
 * order: page by page, each in `/Annots` order, followed by the file's other Redact annotations
 * that `marks` holds, adopted as session marks. Calls `saved` once, then `data` for each place
 * that may lift; a place whose data cannot be read, its page blocked or the engine stopped,
 * lifts nothing, and the places read before and after it stand. When two carry the same id, the
 * first is lifted. A reply is lifted only with the annotation it replies to, or when it replies to
 * one of `inFile`: the ids of the file's own annotations that take replies, which stay in the list
 * locked.
 *
 * A save removes a lifted annotation's object and writes a new one, so an annotation that
 * something staying in the file points at is not lifted: one with a `/Popup`, which Inkbar never
 * writes, or one that an annotation not lifted names in its `/IRT`, such as a reply another
 * program added. It stays an ordinary locked file annotation, and so do Inkbar's own replies to
 * it. Never throws.
 *
 * `marks` is the file's Redact annotations as imported (`source: 'pdf'`), by id. Without an entry
 * for a mark, it stays in the file.
 *
 * `restored`, when given, collects the file's own annotations whose data says how Inkbar saved
 * them (`restorable`), by id: data stored with an annotation Inkbar changed in place, under its
 * own file id, which lifting never takes. Their places are read too, those with a `/Popup`
 * included. Without it, a place with a `/Popup` is not read.
 */
export async function readLifted(
  saved: () => Promise<SavedAnnotations>,
  /** The saved text of the annotation `ref` names on `page`. */
  data: (page: number, ref: PdfRef) => Promise<string | undefined>,
  inFile: ReadonlySet<string> = new Set(),
  /** The file's Redact annotations as imported (`source: 'pdf'`), by id. */
  marks: ReadonlyMap<string, Annotation> = new Map(),
  restored?: Map<string, Annotation>
): Promise<LiftedAnnotation[]> {
  const found: LiftedAnnotation[] = []
  /** Every `/IRT` in the file, as PDF.js ids. */
  let links: { from: string; to: string }[] = []
  try {
    const ids = new Set<string>()
    const { places, replies, marks: foreign } = await saved()
    links = replies.map((r) => ({ from: pdfjsIdOfRef(r.from), to: pdfjsIdOfRef(r.to) }))
    for (const place of places) {
      // Another program's pop-up names this object as its parent: it is not lifted, though it
      // may be one of the file's own that Inkbar changed in place.
      if (!place.rect || (place.popup && !restored)) continue
      const json = await data(place.page, place.ref).catch(() => undefined)
      if (json === undefined) continue
      const file = { rect: place.rect, modified: place.modified, page: place.page }
      const pdfjsId = pdfjsIdOfRef(place.ref)
      const embeddedId = importedId(place.page, pdfjsId)
      const own =
        restored &&
        restorable(json, { ...file, id: embeddedId, interior: place.interior })
      if (own) {
        restored.set(embeddedId, own)
        continue
      }
      if (place.popup) continue
      const lifted = liftable(json, file)
      if (!lifted || ids.has(lifted.annotation.id)) continue
      ids.add(lifted.annotation.id)
      found.push({
        ...lifted,
        pdfjsId,
        embeddedId,
      })
    }
    for (const place of foreign) {
      const adopted = adoptedMark(place, marks)
      if (!adopted || ids.has(adopted.annotation.id)) continue
      ids.add(adopted.annotation.id)
      found.push(adopted)
    }
  } catch {
    // What was read before the failure stands.
  }
  return withParents(found, inFile, links)
}

/**
 * `found` without the annotations that one staying in the file names in its `/IRT`, and without
 * the replies whose parent is neither among those kept nor in `inFile`. Each removal can strand
 * another, so both rules run until nothing more goes.
 */
function withParents(
  found: LiftedAnnotation[],
  inFile: ReadonlySet<string>,
  links: readonly { from: string; to: string }[]
): LiftedAnnotation[] {
  let kept = found
  for (;;) {
    const ids = new Set(kept.map((f) => f.annotation.id))
    const objects = new Set(kept.map((f) => f.pdfjsId))
    const named = new Set(links.filter((l) => !objects.has(l.from)).map((l) => l.to))
    const next = kept.filter(
      (f) =>
        !named.has(f.pdfjsId) &&
        (f.annotation.inReplyTo === undefined ||
          ids.has(f.annotation.inReplyTo) ||
          inFile.has(f.annotation.inReplyTo))
    )
    if (next.length === kept.length) return kept
    kept = next
  }
}

/**
 * Another program's Redact annotation as a session mark: the imported one with its quads, fill
 * and overlay text read from the file, unlocked, and opaque. Its quads have their corners put in `Quad`'s
 * order, and its `rect` is then their bounding box, as a mark Inkbar makes from text has it.
 * Undefined when `marks` lacks the imported annotation, its pop-up cannot go with it (see
 * `ForeignMarkPlace.popupListed`), or the result fails the schema.
 */
function adoptedMark(
  m: ForeignMarkPlace,
  marks: ReadonlyMap<string, Annotation>
): LiftedAnnotation | undefined {
  const pdfjsId = pdfjsIdOfRef(m.ref)
  const embeddedId = importedId(m.page, pdfjsId)
  const imported = marks.get(embeddedId)
  if (!imported || (m.popup && !m.popupListed)) return undefined
  const {
    locked: _locked,
    lockReason: _reason,
    deletable: _deletable,
    textLocked: _textLocked,
    hasAppearance: _appearance,
    ...withQuads
  } = imported
  const { quads: _quads, ...rest } = withQuads as typeof withQuads & { quads?: unknown }
  const quads = m.quadPoints
    ? quadsFromFlat(m.quadPoints.flat()).filter(hasArea).map(normaliseQuad)
    : []
  const candidate = {
    ...rest,
    id: `redact-${pdfjsId}`,
    source: 'session',
    // A mark is drawn opaque, as Inkbar's own are, whatever the file's `/CA`.
    opacity: 1,
    ...(quads.length > 0 ? { quads, rect: rectFromQuads(quads) } : {}),
    ...(m.fill ? { interiorColor: fillHex(m.fill, imported) } : {}),
  }
  const parse = (c: object) => {
    const parsed = AnnotationSchema.safeParse(c)
    return parsed.success ? parsed.data : undefined
  }
  // Overlay text the schema does not take is left out, and the mark adopted without it.
  const annotation =
    (m.overlayText !== undefined &&
      parse({ ...candidate, overlayText: m.overlayText })) ||
    parse(candidate)
  if (!annotation) return undefined
  return {
    annotation,
    pdfjsId,
    embeddedId,
    ...(m.popup ? { popupId: pdfjsIdOfRef(m.popup) } : {}),
  }
}

/**
 * `/IC` (grey, RGB or CMYK, each 0..1) as `#RRGGBB`. A component outside 0..1 is taken as the
 * nearer end, so `[255 0 0]` is red.
 */
function fillHex(c: readonly number[], imported: Annotation): string {
  const n = c.map((v) => Math.min(1, Math.max(0, v)))
  const rgb =
    n.length === 1
      ? [n[0]!, n[0]!, n[0]!]
      : n.length === 4
        ? [0, 1, 2].map((i) => 1 - Math.min(1, n[i]! + n[3]!))
        : n
  return pdfColorToHex(
    rgb.map((n) => n * 255),
    imported.type === 'redact' ? imported.interiorColor : '#000000'
  )
}
