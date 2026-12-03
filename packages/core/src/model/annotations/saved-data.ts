// The data Inkbar stores with each annotation it writes into a PDF, under the annotation's
// private `/INKB_Gloss` entry, so that opening the file again brings the annotation back as it
// was rather than as a locked file annotation. The annotation is stored as a Gloss file item,
// the same form `exportAnnotations` writes, and read back the way `importAnnotations` reads one.
import { parsePdfDate } from '../pdf-date'

import { fromGloss, toGloss } from './json'

import type { Annotation } from './types'
import type { Rect } from '../geometry'
import type { Annotation as GlossAnnotation } from 'gloss-format'

/** What Inkbar stores with an annotation it writes, as JSON. */
export interface SavedData {
  v: 1
  /** The annotation as a Gloss file writes it (`toFile` of its export). */
  annotation: GlossAnnotation
  /** The /Rect written: left, bottom, right, top. */
  rect: [number, number, number, number]
  /** Full name of the signature field this annotation signs. */
  signs?: string
  /**
   * One of the file's own lines changed in place: its `/IC` as the file holds it after the
   * change, `null` for none. The update does not own a line's `/IC`, yet Inkbar's drawing fills
   * its closed endings with `/C`, so data that is read back must find the same `/IC` it left.
   */
  ic?: (number | null)[] | null
}

/** How far a /Rect number may be from the stored one and still match, in points. */
const RECT_TOLERANCE = 0.01

/** How far an annotation's own rect may reach outside the /Rect written for it, in points. */
const RECT_MARGIN = 1

/** The prefix of the ids Inkbar gives the file's own annotations: `pdf:<page>:<object>`. */
const FILE_ID_PREFIX = 'pdf:'

/**
 * The data to store with `a`, written with an appearance whose bounds are `bounds` (the /Rect
 * the engine writes). A reply of the session's is written without an appearance and gets its own
 * `rect` as its /Rect, so its data records that and `bounds` is not used. One of the file's own
 * annotations, a reply or not, is changed where it is: `bounds` is the /Rect it has after the
 * change. `signs` is the full name of the signature field `a` signs, if any.
 */
export function savedDataFor(
  a: Annotation,
  bounds: Rect,
  signs?: string,
  interior?: readonly (number | null)[] | null
): string {
  const box = a.inReplyTo === undefined || a.source === 'pdf' ? bounds : a.rect
  const data: SavedData = {
    v: 1,
    annotation: toGloss(a),
    rect: [box.x, box.y, box.x + box.width, box.y + box.height],
    ...(signs === undefined ? {} : { signs }),
    ...(interior === undefined ? {} : { ic: interior === null ? null : [...interior] }),
  }
  return JSON.stringify(data)
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

type Corners = readonly [number, number, number, number]

/** A rect as left, bottom, right, top. */
const corners = (r: Rect): Corners => [r.x, r.y, r.x + r.width, r.y + r.height]

/** Whether `inner` lies within `outer` grown by `RECT_MARGIN`. Both are left, bottom, right, top. */
const within = (inner: Corners, outer: Corners): boolean =>
  inner[0] >= outer[0] - RECT_MARGIN &&
  inner[1] >= outer[1] - RECT_MARGIN &&
  inner[2] <= outer[2] + RECT_MARGIN &&
  inner[3] <= outer[3] + RECT_MARGIN

/**
 * Whether the stored annotation is where the file has it: `written` is the /Rect, the box of
 * its drawing.
 *
 * - A mask is drawn as the whole page dimmed around its rect, so the written rect is the page
 *   and says nothing of where the mask is: not checked.
 * - A reply has no drawing and is written with its own rect, which the stored rect already
 *   matches: not checked.
 * - An ink stroke drawn with pressure tapers, so its drawing can be smaller than the box of its
 *   points, which is its rect: for ink either rect may lie within the other grown by 1 point.
 * - Anything else is drawn over its whole rect, and a stroke or a line ending may reach past
 *   it: its own rect must lie within the written rect grown by 1 point.
 */
function placed(a: Annotation, written: Corners): boolean {
  if (a.type === 'mask' || a.inReplyTo !== undefined) return true
  const own = corners(a.rect)
  return within(own, written) || (a.type === 'ink' && within(written, own))
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Whether the file's /M, a PDF date, is the instant of `modifiedAt` to the second. The engine
 * writes /M from `modifiedAt` without its fraction of a second.
 */
function sameSecond(modifiedAt: string, fileDate: string | undefined): boolean {
  if (fileDate === undefined) return false
  const file = Date.parse(parsePdfDate(fileDate, ''))
  const stored = Date.parse(modifiedAt)
  return (
    Number.isFinite(file) &&
    Number.isFinite(stored) &&
    Math.floor(stored / 1000) * 1000 === file
  )
}

/** What the file holds for an annotation that carries Inkbar's data, as reading it back sees it. */
interface FilePlace {
  /** `/Rect` as left, bottom, right, top. */
  rect: [number, number, number, number]
  /** `/M` as written (a PDF date string); undefined when it has none. */
  modified: string | undefined
  /** The page it is on. */
  page: number
}

/**
 * The data `json` holds when it still matches the file: the JSON parses, `v` is 1, the annotation
 * passes the schema, every number of the stored `rect` is within 0.01 of the file's /Rect, and
 * /M is the annotation's `modifiedAt` to the second. An annotation without /M never matches: the
 * engine always writes one, so another program has removed it. Undefined otherwise; never throws.
 */
function matching(
  json: string,
  file: FilePlace
): { annotation: Annotation; rect: Corners; signs?: string; ic?: unknown } | undefined {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return undefined
  }
  if (!isRecord(data) || data.v !== 1) return undefined
  const { rect, signs } = data
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(finite)) return undefined
  if (rect.some((n, i) => Math.abs(n - file.rect[i]!) > RECT_TOLERANCE)) return undefined
  if (signs !== undefined && typeof signs !== 'string') return undefined
  const parsed = fromGloss(data.annotation)
  if (!parsed.success) return undefined
  if (!sameSecond(parsed.annotation.modifiedAt, file.modified)) return undefined
  const corners = rect as unknown as Corners
  return {
    annotation: parsed.annotation,
    rect: corners,
    ...(signs === undefined ? {} : { signs }),
    ...('ic' in data ? { ic: data.ic } : {}),
  }
}

/**
 * The annotation to lift, or undefined when the JSON is invalid or another program changed it.
 *
 * `file` is what the file holds for the annotation now: its /Rect as left, bottom, right, top;
 * its /M as written (a PDF date string), undefined when it has none; and the page it is on. The
 * annotation is lifted only when the data still matches the file (`matching`: the stored `rect`
 * is the /Rect, and /M is the annotation's `modifiedAt` to the second).
 *
 * The stored annotation must also agree with where the file has it: its own `rect` lies within
 * the written rect grown by 1 point, since what is written is the box of its drawing. Masks and
 * replies are not held to that, and for ink the written rect may lie within its own instead:
 * `placed` says why.
 * And its id must not start with `pdf:`, the ids of the file's own annotations, which a session
 * annotation never has: such data is the file annotation's own, read back in place
 * (`restorable`), never lifted.
 *
 * A lifted annotation is a session annotation, unlocked, with its stored id, on the file's page.
 */
export function liftable(
  json: string,
  file: FilePlace
): { annotation: Annotation; signs?: string } | undefined {
  const found = matching(json, file)
  if (!found) return undefined
  if (found.annotation.id.startsWith(FILE_ID_PREFIX)) return undefined
  if (!placed(found.annotation, found.rect)) return undefined
  const annotation: Annotation = { ...found.annotation, page: file.page }
  return found.signs === undefined ? { annotation } : { annotation, signs: found.signs }
}

/**
 * The file annotation `place` names as Inkbar's data says it was saved, or undefined. Inkbar
 * stores its data with one of the file's own annotations it changed in place, under that
 * annotation's own id (`pdf:<page>:<object>`), so what PDF entries cannot hold (a corner radius,
 * a free text's weight, alignment and family, a host's `custom`) comes back with it. The data is
 * used only when its id is exactly `place.id`, the id the open gives the annotation it is stored
 * with, and it still matches the file by the tests lifting uses (`matching`): the stored `rect` is
 * the /Rect within 0.01 and /M is `modifiedAt` to the second. Lifting's `placed` test is not
 * asked: an update keeps the annotation's own rect, the file's /Rect as first read, while the
 * /Rect it writes is its drawing's box, so one may lie outside the other.
 *
 * The result stays one of the file's annotations (`source: 'pdf'`), on `place.page`, without
 * the viewer's other state, which the caller gives it. Never throws.
 */
export function restorable(
  json: string,
  place: FilePlace & {
    id: string
    /** `/IC` as the file holds it, as written; undefined when it has none. */
    interior?: readonly (number | null)[] | undefined
  }
): Annotation | undefined {
  const found = matching(json, place)
  if (!found || found.annotation.id !== place.id) return undefined
  if (found.annotation.type === 'line' && !sameInterior(found.ic, place.interior))
    return undefined
  return { ...found.annotation, source: 'pdf', page: place.page }
}

/**
 * Whether the `/IC` a line's data recorded (`ic`: a list, or `null` for none) is the file's now:
 * the same count of numbers, each within 0.001. Data without the record never matches.
 */
function sameInterior(
  recorded: unknown,
  file: readonly (number | null)[] | undefined
): boolean {
  if (recorded === null) return file === undefined
  if (!Array.isArray(recorded) || file === undefined) return false
  return (
    recorded.length === file.length &&
    recorded.every((n, i) => {
      const f = file[i]
      return n === null
        ? f === null
        : finite(n) && typeof f === 'number' && Math.abs(n - f) <= 0.001
    })
  )
}

/** How far a number the import reads may be from the data's and still agree, in points. */
const GEOMETRY_TOLERANCE = 0.01
/** The same for an opacity. */
const OPACITY_TOLERANCE = 0.001

const near = (a: number, b: number, tolerance = GEOMETRY_TOLERANCE) =>
  Math.abs(a - b) <= tolerance

type Point = { x: number; y: number }
const samePoint = (a: Point, b: Point) => near(a.x, b.x) && near(a.y, b.y)
const samePoints = (a: readonly Point[], b: readonly Point[]) =>
  a.length === b.length && a.every((p, i) => samePoint(p, b[i]!))

/** A colour as `#RRGGBB` in upper case, or none: 8 bits a channel, as the import reads one. */
const sameColor = (a: string | undefined, b: string | undefined) =>
  (a === undefined) === (b === undefined) && a?.toUpperCase() === b?.toUpperCase()

/** A line ending, `None` when there is none, as the import leaves it out. */
const ending = (e: string | undefined) => e ?? 'None'

/** A free text's alignment as `/Q` holds it: left, the default, centred or right. */
const alignment = (a: string | undefined) =>
  a === 'center' || a === 'right' ? a : 'left'

/** A note's icon, `Note` when it has none, as both readers draw it. */
const icon = (a: string | undefined) => a ?? 'Note'

/**
 * How far a rect-shaped annotation's own rect may reach outside the `/Rect` its update wrote, in
 * points: 0.01, for the numbers' rounding. Measured on every rect-only type's own save (a note,
 * whose `/Rect` is its 22-point box; a square and circle with borders up to 9 points, dashed or
 * not; a free text with a border, a dash and a corner radius), the rect never reaches past it:
 * the `/Rect` is the drawing's bounds, which hold the rect, grown up and to the left only
 * (`anchored` in `model/save/write-input.ts`).
 */
const RECT_MARGIN_WRITTEN = GEOMETRY_TOLERANCE

const inside = (r: Rect, outer: Rect, margin: number) =>
  r.x >= outer.x - margin &&
  r.y >= outer.y - margin &&
  r.x + r.width <= outer.x + outer.width + margin &&
  r.y + r.height <= outer.y + outer.height + margin

/**
 * Whether `restored`, what Inkbar's data says it saved, agrees with `imported`, the import's
 * reading of the same file annotation, in everything the import reads from the entries an update
 * owns: so the data is trusted only for what PDF entries cannot hold (a corner radius, a free
 * text's weight and family, a host's `custom`). `written` is the file's `/Rect`.
 *
 * - Identity and place: `type`, `page` and `inReplyTo`, exactly.
 * - Text: `contents` and `author`, exactly, an empty one as none (the import reads an empty
 *   entry as none).
 * - Look: the colour, a free text's text colour and the fill to 8 bits a channel (`#RRGGBB`);
 *   opacity within 0.001; the border width within 0.01 and, where it is above 0, the dashes
 *   within 0.01; `intent`; line endings (`None` when there are none); a note's icon (`Note` when
 *   none); a free text's alignment (left, centre, right); a redaction mark's overlay text.
 * - Geometry: quads, a line's ends, vertices, ink strokes and a free text's callout point by point
 *   within 0.01, which covers the import's rounding of vertices and ink to 32-bit floats (an
 *   error under 0.001 point on a page under 10,000 points). A type whose geometry is only its
 *   rect (a note, square, circle, free text, or a mark with no quads) must have its rect inside
 *   `written` grown by `RECT_MARGIN_WRITTEN` (0.01).
 */
export function agrees(
  restored: Annotation,
  imported: Annotation,
  written: Rect
): boolean {
  const r = restored as Annotation & Record<string, unknown>
  const i = imported as Annotation & Record<string, unknown>
  if (r.type !== i.type || r.page !== i.page || r.inReplyTo !== i.inReplyTo) return false
  if ((r.contents || undefined) !== (i.contents || undefined)) return false
  if ((r.author || undefined) !== (i.author || undefined)) return false
  if (!sameColor(r.color, i.color)) return false
  if (
    !sameColor(
      r.interiorColor as string | undefined,
      i.interiorColor as string | undefined
    )
  )
    return false
  if (!near(r.opacity, i.opacity, OPACITY_TOLERANCE)) return false
  if (r.intent !== i.intent) return false
  if (typeof r.width === 'number' || typeof i.width === 'number') {
    const rw = typeof r.width === 'number' ? r.width : 0
    const iw = typeof i.width === 'number' ? i.width : 0
    if (!near(rw, iw)) return false
    const rd = rw > 0 ? ((r.dashes as number[] | undefined) ?? []) : []
    const id = iw > 0 ? ((i.dashes as number[] | undefined) ?? []) : []
    if (rd.length !== id.length || rd.some((n, k) => !near(n, id[k]!))) return false
  }
  if (ending(r.head as string | undefined) !== ending(i.head as string | undefined))
    return false
  if (ending(r.tail as string | undefined) !== ending(i.tail as string | undefined))
    return false
  switch (restored.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      if (imported.type !== restored.type) return false
      const a = restored.quads.flatMap((q) => [q.p1, q.p2, q.p3, q.p4])
      const b = imported.quads.flatMap((q) => [q.p1, q.p2, q.p3, q.p4])
      return samePoints(a, b)
    }
    case 'line':
      return (
        imported.type === 'line' &&
        samePoint(restored.start, imported.start) &&
        samePoint(restored.end, imported.end)
      )
    case 'polyline':
    case 'polygon':
      return (
        (imported.type === 'polyline' || imported.type === 'polygon') &&
        samePoints(restored.vertices, imported.vertices)
      )
    case 'ink':
      return (
        imported.type === 'ink' &&
        restored.inklist.length === imported.inklist.length &&
        restored.inklist.every((s, k) => samePoints(s, imported.inklist[k]!))
      )
    case 'text':
      return (
        imported.type === 'text' &&
        icon(restored.icon) === icon(imported.icon) &&
        inside(restored.rect, written, RECT_MARGIN_WRITTEN)
      )
    case 'freetext':
      return (
        imported.type === 'freetext' &&
        sameColor(restored.defaultStyle.color, imported.defaultStyle.color) &&
        alignment(restored.defaultStyle.textAlign) ===
          alignment(imported.defaultStyle.textAlign) &&
        (restored.callout === undefined) === (imported.callout === undefined) &&
        samePoints(restored.callout ?? [], imported.callout ?? []) &&
        inside(restored.rect, written, RECT_MARGIN_WRITTEN)
      )
    case 'redact': {
      if (imported.type !== 'redact') return false
      if ((restored.overlayText ?? '') !== (imported.overlayText ?? '')) return false
      const a = (restored.quads ?? []).flatMap((q) => [q.p1, q.p2, q.p3, q.p4])
      const b = (imported.quads ?? []).flatMap((q) => [q.p1, q.p2, q.p3, q.p4])
      return a.length > 0 || b.length > 0
        ? samePoints(a, b)
        : inside(restored.rect, written, RECT_MARGIN_WRITTEN)
    }
    default:
      return inside(restored.rect, written, RECT_MARGIN_WRITTEN)
  }
}
