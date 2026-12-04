// What lifting and the embedded field patches read from a file, built from the engine's
// annotation facts: the annotations Inkbar saved, every reply link, other programs' redaction
// marks, a free text's callout, fringe, head and font, and a note's icon. Pure: the caller asks
// the engine.
import { PDF_NAME } from '../model/annotations/pdf-names'
import {
  fontFromBaseName,
  type ForeignMarkPlace,
  type FreeTextFields,
  type PdfRef,
  type ReplyLink,
  type SavedAnnotationPlace,
  type SavedAnnotations,
} from '../reader/file-extras'

import { defaultAppearanceText, parseDefaultAppearance, rectOf } from './file-values'
import { pdfString } from './targets'

import type {
  AnnotationFactsShape,
  FileTextShape,
  ObjectRefShape,
  PageAnnotationsShape,
} from './types'

/**
 * A text string: the engine's text, else its bytes decoded by their byte-order mark or as
 * PDFDocEncoding.
 */
export const fileText = (t: FileTextShape): string =>
  typeof t === 'string' ? t : pdfString(t.bytes)

const pdfRef = (r: ObjectRefShape): PdfRef => ({
  kind: 'ref',
  num: r.objectNumber,
  gen: r.generation,
})

/** The annotation's own reference; undefined for one written as a direct object. */
const refOf = (a: AnnotationFactsShape): PdfRef | undefined =>
  a.objectNumber === undefined
    ? undefined
    : pdfRef({ objectNumber: a.objectNumber, generation: a.generation ?? 0 })

/** `list` when it has one of `counts` entries, every one a finite number. */
function numbers(
  list: readonly (number | null)[] | undefined,
  counts: readonly number[]
): number[] | undefined {
  if (!list || !counts.includes(list.length)) return undefined
  return list.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? (list as number[])
    : undefined
}

/** `/QuadPoints` in groups of eight; undefined unless a non-empty multiple of eight, all finite. */
function quadPoints(quads: readonly (number | null)[] | undefined) {
  if (!quads || quads.length === 0 || quads.length % 8 !== 0) return undefined
  const all = numbers(quads, [quads.length])
  if (!all) return undefined
  const groups: number[][] = []
  for (let i = 0; i < all.length; i += 8) groups.push(all.slice(i, i + 8))
  return groups
}

/**
 * Every annotation of the pages the engine flags as carrying Inkbar's saved data, in page order
 * and then `/Annots` order, with its `/Rect`, its `/M` and whether it has the key `/Popup`; every
 * `/IRT`; and every Redact annotation without saved data, as a mark. A mark's pop-up is listed
 * when the same page's `/Annots` holds a Popup under that reference whose `/Parent` is the mark.
 * An annotation written as a direct object has no id to hide it by and is left out. A page whose
 * report was cut short gives its replies and no place or mark: a reply past the cut could name
 * any of its annotations.
 *
 * Whether a place's data lifts it or is read back in place cannot be told before its data is
 * read: data under the annotation's own file id is the file annotation's own, which lifting
 * refuses (`liftable`) and the open reads back in place (`restorable`).
 */
export function savedAnnotationsOf(
  pages: readonly PageAnnotationsShape[]
): SavedAnnotations {
  const places: SavedAnnotationPlace[] = []
  const replies: ReplyLink[] = []
  const marks: ForeignMarkPlace[] = []
  pages.forEach((facts, page) => {
    const same = (a: AnnotationFactsShape | ObjectRefShape | undefined, r: PdfRef) =>
      a?.objectNumber === r.num && (a.generation ?? 0) === r.gen
    /** Whether the page lists `popup` as a Popup whose `/Parent` is `parent`. */
    const listed = (popup: PdfRef, parent: PdfRef) =>
      facts.annotations.some(
        (a) => same(a, popup) && a.subtype === 'Popup' && same(a.parent, parent)
      )
    for (const a of facts.annotations) {
      const ref = refOf(a)
      if (!ref) continue
      if (a.inReplyTo) replies.push({ from: ref, to: pdfRef(a.inReplyTo) })
      if (facts.truncated) continue
      if (a.savedData) {
        places.push({
          page,
          ref,
          rect: a.rectOk ? rectOf(a) : undefined,
          modified: a.modified === undefined ? undefined : fileText(a.modified),
          popup: a.popup === true,
          ...(a.interiorColor ? { interior: [...a.interiorColor] } : {}),
        })
      } else if (a.subtype === 'Redact') {
        const popup = a.popupRef && pdfRef(a.popupRef)
        marks.push({
          page,
          ref,
          quadPoints: quadPoints(a.quads),
          fill: numbers(a.interiorColor, [1, 3, 4]),
          popup,
          popupListed: popup !== undefined && listed(popup, ref),
          overlayText: (a.overlayText && fileText(a.overlayText)) || undefined,
        })
      }
    }
  })
  return { places, replies, marks }
}

/** `name` when it is a PDF name Inkbar keeps. */
const pdfName = (name: string | null | undefined): string | undefined =>
  typeof name === 'string' && PDF_NAME.test(name) ? name : undefined

/**
 * A free text's `/CL`, `/RD`, `/LE` and `/DA` font. `rect` is its `/Rect` as `[x1, y1, x2, y2]`:
 * a fringe that leaves no box inside it is dropped. The `/DA` is its own, else
 * `formDefaultAppearance` (`/AcroForm /DA`), as the import reads it. When that names a font, the
 * font is the `/BaseFont` the engine found for it, else the font's resource name when it is a
 * standard family.
 */
export function freeTextFieldsOf(
  a: AnnotationFactsShape,
  rect: readonly number[],
  formDefaultAppearance?: FileTextShape
): FreeTextFields {
  const fields: FreeTextFields = {}

  const cl = numbers(a.callout, [4, 6])
  if (cl) {
    fields.callout = []
    for (let i = 0; i < cl.length; i += 2)
      fields.callout.push({ x: cl[i]!, y: cl[i + 1]! })
  }

  const rd = numbers(a.fringe, [4])
  if (rd && rect.length === 4 && rd.every((n) => n >= 0)) {
    const [left, top, right, bottom] = rd as [number, number, number, number]
    const width = Math.abs(rect[2]! - rect[0]!)
    const height = Math.abs(rect[3]! - rect[1]!)
    if (left + right < width && top + bottom < height)
      fields.fringe = { left, top, right, bottom }
  }

  const head = pdfName(a.lineEnding ?? a.lineEndings?.[0])
  if (head !== undefined) fields.head = head

  const daFont = parseDefaultAppearance(
    defaultAppearanceText(a.defaultAppearance, formDefaultAppearance)
  ).fontName
  if (daFont) {
    const font =
      a.defaultAppearanceFont === undefined
        ? fontFromBaseName(daFont, true)
        : fontFromBaseName(a.defaultAppearanceFont)
    if (font) fields.font = font
  }
  return fields
}

/**
 * The name of the font a free text's `/DA` names, as written: the `/BaseFont` the engine found
 * for it, else its resource name in the `/DA` (its own, else `formDefaultAppearance`). Undefined
 * when the `/DA` names no font. This is the name `freeTextFieldsOf` maps to the model's font.
 */
export function freeTextFontNameOf(
  a: AnnotationFactsShape,
  formDefaultAppearance?: FileTextShape
): string | undefined {
  const daFont = parseDefaultAppearance(
    defaultAppearanceText(a.defaultAppearance, formDefaultAppearance)
  ).fontName
  if (!daFont) return undefined
  return a.defaultAppearanceFont ?? daFont
}

/** A note's `/Name`, when it is a PDF name Inkbar keeps. */
export function textIconOf(a: AnnotationFactsShape): string | undefined {
  return pdfName(a.icon)
}

/** Saved data as text: undefined when there is none or it is not UTF-8. */
export function savedText(data: Uint8Array | undefined): string | undefined {
  if (!data) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return undefined
  }
}
