// The data Inkbar stores with each annotation it writes into a PDF, under the annotation's
// private `/INKB_Gloss` entry, so that opening the file again brings the annotation back as it
// was rather than as a locked file annotation. The annotation is stored as a Gloss file item,
// the same form `exportAnnotations` writes, and read back the way `importAnnotations` reads one.
import { parsePdfDate } from '../pdf-date'

import { freeTextBox } from './callout'
import { resolveFont } from './drawing/text/measure'
import { isBubble } from './edit'
import { fromGloss, toGloss } from './json'

import type { Annotation, FreeTextAnnotation } from './types'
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
 * a free text's CSS family, a host's `custom`) comes back with it. The data is
 * used only when its id is exactly `place.id`, the id the open gives the annotation it is stored
 * with, and it still matches the file by the tests lifting uses (`matching`): the stored `rect` is
 * the /Rect within 0.01 and /M is `modifiedAt` to the second. Lifting's `placed` test is not
 * asked: an update keeps the annotation's own rect, the file's /Rect as first read, while the
 * /Rect it writes is its drawing's box, so one may lie outside the other.
 *
 * The result stays one of the file's annotations (`source: 'pdf'`), on `place.page`, without
 * the viewer's other state, which the caller gives it. It has no `subject`: the import does not
 * read `/Subj`, so the data's could not be checked against the file's, and an update writes the
 * model's subject whenever it has one, over the file's. Never throws.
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
  const { subject: _subject, ...annotation } = found.annotation
  return { ...annotation, source: 'pdf', page: place.page }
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
/** The family and size the engine writes in a free text's `/DA` when its style gives none. */
const DEFAULT_FONT_FAMILY = 'Helvetica'
const DEFAULT_FONT_SIZE = 12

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

/** What the file holds for one of its annotations beside the import's reading of it. */
export interface FileReading {
  /** `/Rect`. */
  rect: Rect
  /**
   * The box a redraw of the annotation the data holds paints: its drawing's bounds with an area,
   * as a save writes them before anchoring them (`drawnBounds` in `model/save/write-input.ts`).
   * Undefined when it has no drawing.
   */
  drawn?: Rect | undefined
  /** `/Border`'s first three entries, when it has one. */
  border?: readonly (number | null)[] | undefined
  /** `/CreationDate` as written, when it has one. */
  created?: string | undefined
}

/**
 * The annotation's points: a mark's quads, a line's ends, vertices and ink strokes. None for a
 * type whose geometry is its rect.
 */
function pointsOf(a: Annotation): readonly Point[] {
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
    case 'redact':
      return (a.quads ?? []).flatMap((q) => [q.p1, q.p2, q.p3, q.p4])
    case 'line':
      return [a.start, a.end]
    case 'polyline':
    case 'polygon':
      return a.vertices
    case 'ink':
      return a.inklist.flat()
    default:
      return []
  }
}

/**
 * Whether `a`'s drawing may reach past the top or left of its rect: one drawn from its points
 * (whose rect is the box the file first gave it, moved and scaled with it, or one refitted to a
 * line's ends), and a free text with a callout, whose line or wedge runs outside its box.
 */
const reachesPast = (a: Annotation) =>
  pointsOf(a).length > 0 || (a.type === 'freetext' && a.callout !== undefined)

/**
 * Whether the data's rect is one Inkbar's own save leaves beside the file's `/Rect`
 * (`file.rect`), by the relation each type's save keeps, within 0.01 throughout.
 *
 * - An update that does not redraw leaves the `/Rect` as it is, and the data records the model's
 *   rect, which is that `/Rect` as the import read it: all four edges are the `/Rect`'s.
 * - An update that redraws writes `anchored` (`model/save/write-input.ts`): the drawing's box
 *   grown to hold the rect, and grown left and up only to the top-left corner the `/Rect` had
 *   before, moved as the rect moved. So the right and bottom edges are the farther of the
 *   drawing's and the rect's, exactly, and the left and top lie at or past both: the rect is
 *   always inside the `/Rect`.
 * - A note, square, circle, free text without a callout or redaction mark without quads draws
 *   within its rect's top-left (a border wider than a square reaches past it on every side, and
 *   its drawing's box is then the `/Rect`), so the corner the `/Rect` keeps is always its rect's
 *   own: the left and top are the farther of the drawing's and the rect's, exactly.
 * - Any other (`reachesPast`) may have reached further at an earlier save, and the corner keeps
 *   that reach, by any amount. One drawn from its points must hold them all in its rect, as the
 *   model's own edits keep it, or it could lie away from its drawing; a free text with a callout
 *   is held by its text box instead (see `agrees`).
 *
 * Measured on every type's own save of `other-a`, recoloured, widened, dashed, moved, scaled, an
 * end moved, given a corner radius, a callout or a bubble, endings, faded or only custom data,
 * saved once and again after reopening: every relation held with 0 to within 0.001.
 */
function placedAsWritten(a: Annotation, file: FileReading): boolean {
  const own = corners(a.rect)
  const written = corners(file.rect)
  if (own.every((n, i) => near(n, written[i]!))) return true
  if (!file.drawn) return false
  const [left, bottom, right, top] = written
  const drawn = corners(file.drawn)
  const leftmost = Math.min(drawn[0], own[0])
  const bottommost = Math.min(drawn[1], own[1])
  const rightmost = Math.max(drawn[2], own[2])
  const topmost = Math.max(drawn[3], own[3])
  if (!near(right, rightmost) || !near(bottom, bottommost)) return false
  if (left > leftmost + GEOMETRY_TOLERANCE || top < topmost - GEOMETRY_TOLERANCE)
    return false
  if (!reachesPast(a)) return near(left, leftmost) && near(top, topmost)
  return pointsOf(a).every(
    (p) =>
      p.x >= own[0] - GEOMETRY_TOLERANCE &&
      p.x <= own[2] + GEOMETRY_TOLERANCE &&
      p.y >= own[1] - GEOMETRY_TOLERANCE &&
      p.y <= own[3] + GEOMETRY_TOLERANCE
  )
}

/** The types whose update writes `/Border` [r r w], and so a corner radius. */
const BORDERED_TYPES: ReadonlySet<string> = new Set([
  'freetext',
  'square',
  'circle',
  'line',
  'polyline',
  'polygon',
  'ink',
])

/**
 * Whether the corner radius the data holds is the file's: a redraw writes `/Border` with the
 * square's or free text's `cornerRadius` (0 for none, and for every other type), so a radius the
 * file's `/Border` does not carry, or one the file has and the data does not, disagrees.
 */
function sameRadius(a: Annotation, border: FileReading['border']): boolean {
  if (!BORDERED_TYPES.has(a.type)) return true
  const radius = a.type === 'square' || a.type === 'freetext' ? (a.cornerRadius ?? 0) : 0
  if (border === undefined) return radius === 0
  const corner = (n: number | null | undefined) =>
    typeof n === 'number' && near(n, radius)
  return corner(border[0]) && corner(border[1])
}

/**
 * Whether a free text's data draws its callout as the import's reading does: a speech bubble (a
 * wedge from a rounded box, `isBubble`) or a leader line. The import reads no radius, so it never
 * reads a bubble; Inkbar's own bubble writes its radius into `/Border`, so data whose bubble has
 * a radius above 0 there (which `sameRadius` holds to the data's) agrees.
 */
function sameShape(
  restored: Annotation,
  imported: Annotation,
  border: FileReading['border']
): boolean {
  if (isBubble(restored) === isBubble(imported)) return true
  const radius = border?.[0]
  return typeof radius === 'number' && radius > 0 && border?.[1] === radius
}

/**
 * Whether the data's `createdAt` is the file's `/CreationDate`, to the second. The update never
 * writes it, so a file without one, or with one that is not a date, cannot hold it, and the data's
 * stands.
 */
function sameCreation(createdAt: string, created: string | undefined): boolean {
  if (created === undefined || !Number.isFinite(Date.parse(parsePdfDate(created, ''))))
    return true
  return sameSecond(createdAt, created)
}

type FreeTextStyle = Extract<Annotation, { type: 'freetext' }>['defaultStyle']

/**
 * The standard face the engine writes in `/DA` for a style, as family, bold and italic: the
 * family's class by its name (`resolveFont`, the mapping the engine's `standardFont` makes), so
 * `Georgia` is written, and agrees with, a Times face. Undefined when the style names no family.
 */
function faceOf(style: FreeTextStyle, fallback?: string): string | undefined {
  const family = style.fontFamily ?? fallback
  if (family === undefined) return undefined
  const face = resolveFont(
    family,
    style.fontWeight === 'bold',
    style.fontStyle === 'italic'
  )
  return `${face.family} ${face.bold} ${face.italic}`
}

/** The size the engine writes in `/DA`, as the import reads it back: none for 0. */
function writtenSize(style: FreeTextStyle): number | undefined {
  const size = style.fontSize ?? DEFAULT_FONT_SIZE
  return size > 0 ? size : undefined
}

/**
 * Whether a free text's text box (its rect inset by its fringe, `freeTextBox`) is the file's: the
 * `/Rect` inset by `/RD`, as the import reads them, each edge within 0.01. A redraw writes `/RD`
 * for the `/Rect` it writes (`fringeFor` in `model/save/write-input.ts`), so the two are the same
 * box however far a callout grew the `/Rect` past the rect.
 */
function sameTextBox(a: FreeTextAnnotation, b: FreeTextAnnotation): boolean {
  const mine = corners(freeTextBox(a))
  const theirs = corners(freeTextBox(b))
  return mine.every((n, i) => near(n, theirs[i]!))
}

/**
 * Whether `restored`, what Inkbar's data says it saved, agrees with `imported`, the import's
 * reading of the same file annotation, and with `file`, what the file holds beside it, in
 * everything the file's entries hold: so the data is trusted only for what PDF entries cannot
 * hold (a free text's CSS family within its standard face, its decoration and border colour, a
 * square's or free text's corner radius once `/Border` carries it, ink's pressure, a host's
 * `custom`). `/Subj` is not read by the import, so `restorable` leaves the data's subject out.
 *
 * - Identity and place: `type`, `page` and `inReplyTo`, exactly; `createdAt` and the file's
 *   `/CreationDate` to the second, when the file has one (`sameCreation`).
 * - Text: `contents` and `author`, exactly, an empty one as none (the import reads an empty
 *   entry as none).
 * - Look: the colour, a free text's text colour and the fill to 8 bits a channel (`#RRGGBB`);
 *   opacity within 0.001; the border width within 0.01 and, where it is above 0, the dashes
 *   within 0.01; the corner radius `/Border` carries (`sameRadius`); `intent`; line endings
 *   (`None` when there are none); a note's icon (`Note` when none); a free text's alignment
 *   (left, centre, right), font size within 0.01, standard face (family class, bold, italic),
 *   text box (`/Rect` inset by `/RD`) within 0.01, and callout shape, a speech bubble only where
 *   `/Border` holds a radius above 0 (`sameShape`); a redaction mark's overlay text.
 * - Geometry: quads, a line's ends, vertices, ink strokes and a free text's callout point by point
 *   within 0.01, which covers the import's rounding of vertices and ink to 32-bit floats (an
 *   error under 0.001 point on a page under 10,000 points); and the rect where a save leaves it
 *   beside the `/Rect` (`placedAsWritten`).
 *
 * A free text's font and `/RD` come from the read after `ready`: one whose read did not land has
 * nothing to compare with, and its data is not used (see `model/document.ts`).
 */
export function agrees(
  restored: Annotation,
  imported: Annotation,
  file: FileReading
): boolean {
  const r = restored as Annotation & Record<string, unknown>
  const i = imported as Annotation & Record<string, unknown>
  if (r.type !== i.type || r.page !== i.page || r.inReplyTo !== i.inReplyTo) return false
  if (!sameCreation(r.createdAt, file.created)) return false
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
  if (!sameRadius(restored, file.border)) return false
  if (ending(r.head as string | undefined) !== ending(i.head as string | undefined))
    return false
  if (ending(r.tail as string | undefined) !== ending(i.tail as string | undefined))
    return false
  if (!placedAsWritten(restored, file)) return false
  switch (restored.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
    case 'line':
    case 'polyline':
    case 'polygon':
    case 'ink':
      return (
        samePoints(pointsOf(restored), pointsOf(imported)) &&
        sameStrokes(restored, imported)
      )
    case 'text':
      return imported.type === 'text' && icon(restored.icon) === icon(imported.icon)
    case 'freetext': {
      if (imported.type !== 'freetext') return false
      const mine = restored.defaultStyle
      const theirs = imported.defaultStyle
      const size = writtenSize(mine)
      const read = theirs.fontSize
      return (
        sameColor(mine.color, theirs.color) &&
        alignment(mine.textAlign) === alignment(theirs.textAlign) &&
        (size === undefined
          ? read === undefined
          : read !== undefined && near(size, read)) &&
        theirs.fontFamily !== undefined &&
        faceOf(mine, DEFAULT_FONT_FAMILY) === faceOf(theirs) &&
        sameTextBox(restored, imported) &&
        sameShape(restored, imported, file.border) &&
        (restored.callout === undefined) === (imported.callout === undefined) &&
        samePoints(restored.callout ?? [], imported.callout ?? [])
      )
    }
    case 'redact':
      return (
        imported.type === 'redact' &&
        (restored.overlayText ?? '') === (imported.overlayText ?? '') &&
        samePoints(pointsOf(restored), pointsOf(imported))
      )
    default:
      return true
  }
}

/**
 * Whether two annotations of the same type have their points in the same runs: ink's strokes one
 * for one, a polyline against a polygon not at all.
 */
function sameStrokes(a: Annotation, b: Annotation): boolean {
  if (a.type === 'ink')
    return (
      b.type === 'ink' &&
      a.inklist.length === b.inklist.length &&
      a.inklist.every((s, k) => s.length === b.inklist[k]!.length)
    )
  return a.type === b.type
}
