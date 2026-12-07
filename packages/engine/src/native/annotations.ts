import { EngineError } from '../errors.ts'

import {
  ALIGNMENT,
  BORDER_DASHED,
  BORDER_SOLID,
  COLOR,
  finiteThroughout,
  INTERIOR_COLOR,
  isDashPattern,
  LINE_ENDINGS,
  numbered,
  pdfDate,
  pointFloats,
  quadFloats,
  rgb,
  standardFont,
  SUBTYPE,
} from './annotation-entries.ts'
import { buildAppearance } from './appearance.ts'
import { withBytes, withFloats, withUtf16, withUtf8, type Heap } from './strings.ts'

import type { WriteAnnotation } from '../types.ts'
import type { Annotation as GlossAnnotation, Quad } from 'gloss-format'

/** Annotation flags. */
const HIDDEN = 2
const PRINT = 4

/** Inkbar's own kind of a circle or square (`custom.inkbar.type`): a loupe or a mask. */
function inkbarKind(annotation: GlossAnnotation): 'loupe' | 'mask' | undefined {
  if (annotation.type !== 'circle' && annotation.type !== 'square') return undefined
  const inkbar = annotation.custom?.inkbar
  const kind =
    typeof inkbar === 'object' && inkbar !== null && 'type' in inkbar
      ? inkbar.type
      : undefined
  return kind === 'loupe' || kind === 'mask' ? kind : undefined
}

/** Whether an annotation is a mask: a circle or square marked as one in `custom.inkbar`. */
export const isMask = (annotation: GlossAnnotation): boolean =>
  inkbarKind(annotation) === 'mask'

/**
 * The annotations of `list` that are the first on their page and a mask, and the rest, each in
 * the order given. Inkbar writes a page's dimming mask first among the page's annotations, so it
 * lies under everything else on the page.
 */
export function leadingMasks<T extends { page: number; annotation: GlossAnnotation }>(
  list: readonly T[]
): { masks: T[]; rest: T[] } {
  const seen = new Set<number>()
  const masks: T[] = []
  const rest: T[] = []
  for (const item of list) {
    const first = !seen.has(item.page)
    seen.add(item.page)
    if (first && isMask(item.annotation)) masks.push(item)
    else rest.push(item)
  }
  return { masks, rest }
}

/** The PDF subtype an annotation is written as. A loupe or a mask is a stamp; a reply a note. */
function subtypeOf(annotation: GlossAnnotation, reply: boolean): number | undefined {
  if (reply) return SUBTYPE.Text
  if (inkbarKind(annotation) !== undefined) return SUBTYPE.Stamp
  const subtypes: Record<GlossAnnotation['type'], number> = {
    highlight: SUBTYPE.Highlight,
    underline: SUBTYPE.Underline,
    strikeout: SUBTYPE.StrikeOut,
    squiggly: SUBTYPE.Squiggly,
    text: SUBTYPE.Text,
    freetext: SUBTYPE.FreeText,
    square: SUBTYPE.Square,
    circle: SUBTYPE.Circle,
    line: SUBTYPE.Line,
    polyline: SUBTYPE.PolyLine,
    polygon: SUBTYPE.Polygon,
    ink: SUBTYPE.Ink,
    stamp: SUBTYPE.Stamp,
    redact: SUBTYPE.Redact,
  }
  return Object.hasOwn(subtypes, annotation.type) ? subtypes[annotation.type] : undefined
}

/**
 * Writes one annotation on `page` and returns its handle, which the caller closes. A reply is
 * linked to `target`, the handle of the file annotation its `replyTo` names (0 when the page has
 * none), or else to its parent's handle in `parents`, by Gloss id: the annotations written
 * earlier in the same call. On failure the annotation's
 * handle is closed and a `write-failed` error naming its id is thrown; the annotation may be
 * left half written in the document, so the caller discards the document.
 */
export function writeAnnotation(
  heap: Heap,
  doc: number,
  page: number,
  item: WriteAnnotation,
  parents: ReadonlyMap<string, number>,
  target?: number
): number {
  const { fn } = heap
  const { annotation } = item
  const failed = (what: string) =>
    new EngineError(
      'write-failed',
      `Annotation ${annotation.id} could not be written: ${what}.`,
      { annotation: annotation.id }
    )
  const check = (ok: number, what: string) => {
    if (!ok) throw failed(`${what} could not be set`)
  }
  const { replyTo } = item
  const reply = replyTo !== undefined || annotation.inReplyTo !== undefined
  const subtype = subtypeOf(annotation, reply)
  if (subtype === undefined)
    throw failed(`the type ${annotation.type} is not one it knows`)
  if (replyTo && !target)
    throw failed(
      `the annotation it replies to, object ${replyTo.objectNumber} on page ${replyTo.page}, is not there`
    )
  const parent = replyTo
    ? target
    : reply
      ? parents.get(annotation.inReplyTo as string)
      : undefined
  if (reply && parent === undefined)
    throw failed(
      `its parent ${annotation.inReplyTo} is not among the annotations written before it in the same call; a parent must come earlier in the list than its replies`
    )
  if (!reply && !item.appearance) throw failed('it has no appearance')
  if (!finiteThroughout(annotation))
    throw failed('one of its numbers is not finite, or is too large to write')

  const annot = fn.FPDFPage_CreateAnnot(page, subtype)
  if (annot === 0) throw failed('it could not be created')
  try {
    const setString = (key: string, value: string | undefined) => {
      if (value === undefined) return
      check(
        withUtf8(heap, key, (k) =>
          withUtf16(heap, value, (v) => fn.FPDFAnnot_SetStringValue(annot, k, v))
        ),
        `/${key}`
      )
    }
    const setColor = (kind: number, color: string | undefined, key: string) => {
      if (color === undefined) return
      const parts = rgb(color)
      if (!parts) throw failed(`its colour ${color} is not #rrggbb`)
      check(fn.EPDFAnnot_SetColor(annot, kind, ...parts), `/${key}`)
    }
    const setDate = (key: string, iso: string | undefined) => {
      if (iso === undefined) return
      const date = pdfDate(iso)
      if (!date) throw failed(`its date ${iso} is not an ISO 8601 date-time`)
      setString(key, date)
    }
    const setName = (setter: (pointer: number) => number, name: string, key: string) => {
      check(
        withUtf8(heap, name, (n) => setter(n)),
        `/${key}`
      )
    }
    const appendQuads = (quads: readonly Quad[] | undefined) => {
      for (const quad of quads ?? [])
        check(
          withFloats(heap, quadFloats(quad), (q) =>
            fn.FPDFAnnot_AppendAttachmentPoints(annot, q)
          ),
          '/QuadPoints'
        )
    }
    // /BS holds the style, the width and the dashes, and viewers read it first. /Border holds
    // the corner radius, which /BS cannot, with the same width for viewers that read only it.
    const setBorder = (
      width: number | undefined,
      dashes: readonly number[] | undefined,
      radius = 0
    ) => {
      if (width === undefined) return
      check(fn.FPDFAnnot_SetBorder(annot, radius, radius, width), '/Border')
      const dashed = isDashPattern(dashes)
      check(
        fn.EPDFAnnot_SetBorderStyle(annot, dashed ? BORDER_DASHED : BORDER_SOLID, width),
        '/BS'
      )
      if (dashed)
        check(
          withFloats(heap, dashes, (pattern, count) =>
            fn.EPDFAnnot_SetBorderDashPattern(annot, pattern, count)
          ),
          '/BS /D'
        )
    }
    const setEndings = (head: string | undefined, tail: string | undefined) => {
      if (head === undefined && tail === undefined) return
      check(
        fn.EPDFAnnot_SetLineEndings(
          annot,
          numbered(LINE_ENDINGS, head),
          numbered(LINE_ENDINGS, tail)
        ),
        '/LE'
      )
    }

    // Entries every annotation carries.
    setString('NM', annotation.id)
    setString('Contents', annotation.contents)
    setString('T', annotation.author)
    setString('Subj', annotation.subject)
    setDate('CreationDate', annotation.createdAt)
    setDate('M', annotation.modifiedAt)
    setColor(COLOR, annotation.color, 'C')
    const opacity = annotation.opacity ?? 1
    if (opacity !== 1) check(fn.EPDFAnnot_SetOpacity(annot, opacity), '/CA')
    if (annotation.intent !== undefined)
      setName((n) => fn.EPDFAnnot_SetIntent(annot, n), annotation.intent, 'IT')

    // Entries of its kind. A loupe or a mask is a stamp and has none.
    if (reply) {
      if (annotation.type === 'text')
        setName((n) => fn.EPDFAnnot_SetName(annot, n), annotation.icon ?? 'Note', 'Name')
    } else if (subtype !== SUBTYPE.Stamp || annotation.type === 'stamp') {
      switch (annotation.type) {
        case 'highlight':
        case 'underline':
        case 'strikeout':
        case 'squiggly':
          appendQuads(annotation.quads)
          break
        case 'text':
          setName(
            (n) => fn.EPDFAnnot_SetName(annot, n),
            annotation.icon ?? 'Note',
            'Name'
          )
          break
        case 'freetext': {
          const style = annotation.defaultStyle
          const text = rgb(style?.color ?? '#000000')
          if (!text) throw failed(`its text colour ${style?.color} is not #rrggbb`)
          check(
            fn.EPDFAnnot_SetDefaultAppearance(
              annot,
              standardFont(
                style?.fontFamily ?? 'Helvetica',
                style?.fontWeight === 'bold',
                style?.fontStyle === 'italic'
              ),
              style?.fontSize ?? 12,
              ...text
            ),
            '/DA'
          )
          check(
            fn.EPDFAnnot_SetTextAlignment(annot, numbered(ALIGNMENT, style?.textAlign)),
            '/Q'
          )
          setBorder(annotation.width, annotation.dashes, annotation.cornerRadius)
          const callout = annotation.callout
          if (callout && callout.length > 0) {
            if (callout.length !== 2 && callout.length !== 3)
              throw failed('its callout line needs two or three points')
            check(
              withFloats(heap, pointFloats(callout), (points) =>
                fn.EPDFAnnot_SetCalloutLine(annot, points, callout.length)
              ),
              '/CL'
            )
            if (annotation.intent === undefined)
              setName((n) => fn.EPDFAnnot_SetIntent(annot, n), 'FreeTextCallout', 'IT')
            // A free text box's /LE is the one ending, at the callout's tip.
            if (annotation.head !== undefined) setEndings(undefined, annotation.head)
          }
          // The text box inside a /Rect that also holds a callout line: without /RD a reader
          // takes the whole /Rect for the box.
          const fringe = annotation.fringe
          if (fringe) {
            if (
              ![fringe.left, fringe.top, fringe.right, fringe.bottom].every((n) => n >= 0)
            )
              throw failed('its fringe has an inset below 0')
            check(
              fn.INK_Annot_SetFringe(
                annot,
                fringe.left,
                fringe.top,
                fringe.right,
                fringe.bottom
              ),
              '/RD'
            )
          }
          break
        }
        case 'square':
        case 'circle':
          setColor(INTERIOR_COLOR, annotation.interiorColor, 'IC')
          setBorder(
            annotation.width,
            annotation.dashes,
            annotation.type === 'square' ? annotation.cornerRadius : undefined
          )
          break
        case 'line':
          check(
            withFloats(heap, pointFloats([annotation.start]), (start) =>
              withFloats(heap, pointFloats([annotation.end]), (end) =>
                fn.EPDFAnnot_SetLine(annot, start, end)
              )
            ),
            '/L'
          )
          setEndings(annotation.head, annotation.tail)
          setBorder(annotation.width, annotation.dashes)
          break
        case 'polyline':
        case 'polygon':
          check(
            withFloats(heap, pointFloats(annotation.vertices), (points) =>
              fn.EPDFAnnot_SetVertices(annot, points, annotation.vertices.length)
            ),
            '/Vertices'
          )
          setColor(INTERIOR_COLOR, annotation.interiorColor, 'IC')
          if (annotation.type === 'polyline') setEndings(annotation.head, annotation.tail)
          setBorder(annotation.width, annotation.dashes)
          break
        case 'ink':
          for (const stroke of annotation.inklist)
            check(
              withFloats(heap, pointFloats(stroke), (points) =>
                fn.FPDFAnnot_AddInkStroke(annot, points, stroke.length) >= 0 ? 1 : 0
              ),
              '/InkList'
            )
          setBorder(annotation.width, annotation.dashes)
          break
        case 'redact':
          appendQuads(annotation.quads)
          setColor(INTERIOR_COLOR, annotation.interiorColor, 'IC')
          setString('OverlayText', annotation.overlayText)
          break
        case 'stamp':
          break
      }
    }

    if (reply) {
      const { x, y, width, height } = annotation.rect
      // FS_RECTF: left, top, right, bottom.
      check(
        withFloats(heap, [x, y + height, x + width, y], (r) =>
          fn.FPDFAnnot_SetRect(annot, r)
        ),
        '/Rect'
      )
      check(
        withUtf8(heap, 'IRT', (key) =>
          fn.EPDFAnnot_SetLinkedAnnot(annot, key, parent as number)
        ),
        '/IRT'
      )
      check(fn.FPDFAnnot_SetFlags(annot, HIDDEN | PRINT), '/F')
    } else {
      check(fn.FPDFAnnot_SetFlags(annot, PRINT), '/F')
      // Installing takes the appearance whether or not it works.
      const appearance = buildAppearance(heap, doc, item.appearance!, failed)
      check(fn.INK_Annot_SetAppearance(annot, appearance), 'its appearance')
    }

    check(
      withBytes(heap, new TextEncoder().encode(item.data), (data, length) =>
        fn.INK_Annot_SetData(annot, data, length)
      ),
      'its data'
    )
    return annot
  } catch (error) {
    if (!heap.stopped) fn.FPDFPage_CloseAnnot(annot)
    throw error
  }
}
