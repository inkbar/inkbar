// Changes annotations already in a file where they are: `WriteInput.update` and
// `RedactInput.update`.
import { EngineError } from '../errors.ts'

import {
  ALIGNMENT,
  BORDER_DASHED,
  BORDER_SOLID,
  COLOR,
  DATA_KEY,
  DRAWING_ENTRIES,
  finiteThroughout,
  INTERIOR_COLOR,
  isDashPattern,
  isUpdatable,
  LINE_ENDINGS,
  numbered,
  pdfDate,
  pointFloats,
  quadFloats,
  RICH_TEXT_KEYS,
  rgb,
  standardFont,
  SUBTYPE_NAMES,
  TEXT_ENTRIES,
  type EntryWriter,
  type UpdatableType,
} from './annotation-entries.ts'
import { readPageAnnotations } from './annots.ts'
import { buildAppearance } from './appearance.ts'
import { withBytes, withFloats, withUtf16, withUtf8, type Heap } from './strings.ts'

import type {
  AnnotationFacts,
  AnnotationRef,
  FileText,
  PageAnnotations,
  UpdateAnnotation,
} from '../types.ts'

/** An update checked against the file, with what applying it needs from the page's report. */
export interface CheckedUpdate {
  readonly item: UpdateAnnotation
  readonly type: UpdatableType
  /** Whether `contents` differs from the file's `/Contents`. */
  readonly textChanged: boolean
  /** How far the pop-up window moves, and its rectangle now; absent when it does not move. */
  readonly popup?: { left: number; bottom: number; right: number; top: number }
}

const failure = (id: string, what: string) =>
  new EngineError('write-failed', `Annotation ${id} could not be updated: ${what}.`, {
    annotation: id,
  })

/** `/Rect` as left, bottom, right and top in order, or undefined when it is not four numbers. */
function corners(facts: AnnotationFacts) {
  if (!facts.rectOk || !facts.rect) return undefined
  const [a, b, c, d] = facts.rect as number[]
  return {
    left: Math.min(a!, c!),
    bottom: Math.min(b!, d!),
    right: Math.max(a!, c!),
    top: Math.max(b!, d!),
  }
}

const sameText = (file: FileText | undefined, text: string | undefined) =>
  file === undefined ? text === undefined : typeof file === 'string' && file === text

/**
 * An entry writer that writes nothing and throws for a value the real one could not write, so
 * every update of a call is known to be writable before any is written.
 */
function checkingWriter(fail: (what: string) => EngineError): EntryWriter {
  const color = (value: string | undefined) => {
    if (value !== undefined && !rgb(value))
      throw fail(`its colour ${value} is not #rrggbb`)
  }
  const pdfName = (value: string | undefined) => {
    if (value !== undefined && !/^[^\s()<>[\]{}/%]+$/.test(value))
      throw fail(`the name ${value} cannot be written`)
  }
  return {
    text: () => {},
    date: (_, iso) => {
      if (iso !== undefined && !pdfDate(iso))
        throw fail(`its date ${iso} is not an ISO 8601 date-time`)
    },
    color: (_, value) => color(value),
    opacity: (value) => {
      if (!(value >= 0 && value <= 1))
        throw fail(`its opacity ${value} is not from 0 to 1`)
    },
    name: (_, value) => pdfName(value),
    quads: () => {},
    vertices: (points) => {
      if (points.length < 2) throw fail('it needs at least two vertices')
    },
    line: () => {},
    ink: (strokes) => {
      if (strokes.some((stroke) => stroke.length === 0))
        throw fail('an ink stroke is empty')
    },
    endings: () => {},
    ending: () => {},
    border: (width) => {
      if (!(width >= 0)) throw fail(`its border width ${width} is below 0`)
    },
    textStyle: (style) => {
      color(style?.color)
      if (style?.fontSize !== undefined && !(style.fontSize >= 0))
        throw fail(`its font size ${style.fontSize} is below 0`)
    },
    alignment: () => {},
    callout: (points) => {
      if (points && points.length > 0 && points.length !== 2 && points.length !== 3)
        throw fail('its callout line needs two or three points')
    },
    fringe: (fringe) => {
      if (
        fringe &&
        ![fringe.left, fringe.top, fringe.right, fringe.bottom].every((n) => n >= 0)
      )
        throw fail('its fringe has an inset below 0')
    },
    remove: () => {},
  }
}

/** An entry writer on one annotation's handle. */
function nativeWriter(
  heap: Heap,
  annot: number,
  fail: (what: string) => EngineError
): EntryWriter {
  const { fn } = heap
  const check = (ok: number, what: string) => {
    if (ok !== 1) throw fail(`${what} could not be written`)
  }
  const remove = (key: string) => {
    if (withUtf8(heap, key, (k) => fn.INK_Annot_RemoveKey(annot, k)) < 0)
      throw fail(`/${key} could not be removed`)
  }
  const text = (key: string, value: string | undefined) => {
    if (value === undefined) return remove(key)
    check(
      withUtf8(heap, key, (k) =>
        withUtf16(heap, value, (v) => fn.FPDFAnnot_SetStringValue(annot, k, v))
      ),
      `/${key}`
    )
  }
  // PDFium's setters for /C, /IC, /L, /Vertices, /LE, /CL and /BS change the array or
  // dictionary already there in place, following a reference: a file may share that object with
  // other annotations. Each is removed first, so the setter makes a new one on this annotation.
  const setEndings = (head: string | undefined, tail: string | undefined) => {
    remove('LE')
    check(
      fn.EPDFAnnot_SetLineEndings(
        annot,
        numbered(LINE_ENDINGS, head),
        numbered(LINE_ENDINGS, tail)
      ),
      '/LE'
    )
  }
  return {
    text,
    date: (key, iso) => text(key, iso === undefined ? undefined : pdfDate(iso)),
    color: (key, value) => {
      remove(key)
      if (value === undefined) return
      check(
        fn.EPDFAnnot_SetColor(
          annot,
          key === 'C' ? COLOR : INTERIOR_COLOR,
          ...rgb(value)!
        ),
        `/${key}`
      )
    },
    opacity: (value) => check(fn.EPDFAnnot_SetOpacity(annot, value), '/CA'),
    name: (key, value) => {
      if (value === undefined) return remove(key)
      check(
        withUtf8(heap, value, (n) =>
          key === 'IT' ? fn.EPDFAnnot_SetIntent(annot, n) : fn.EPDFAnnot_SetName(annot, n)
        ),
        `/${key}`
      )
    },
    quads: (quads) => {
      remove('QuadPoints')
      for (const quad of quads ?? [])
        check(
          withFloats(heap, quadFloats(quad), (q) =>
            fn.FPDFAnnot_AppendAttachmentPoints(annot, q)
          ),
          '/QuadPoints'
        )
    },
    vertices: (points) => {
      remove('Vertices')
      check(
        withFloats(heap, pointFloats(points), (p) =>
          fn.EPDFAnnot_SetVertices(annot, p, points.length)
        ),
        '/Vertices'
      )
    },
    line: (start, end) => {
      remove('L')
      check(
        withFloats(heap, pointFloats([start]), (s) =>
          withFloats(heap, pointFloats([end]), (e) => fn.EPDFAnnot_SetLine(annot, s, e))
        ),
        '/L'
      )
    },
    ink: (strokes) => {
      remove('InkList')
      for (const stroke of strokes)
        check(
          withFloats(heap, pointFloats(stroke), (p) =>
            fn.FPDFAnnot_AddInkStroke(annot, p, stroke.length) >= 0 ? 1 : 0
          ),
          '/InkList'
        )
    },
    endings: (head, tail) => {
      if (head === undefined && tail === undefined) return remove('LE')
      setEndings(head, tail)
    },
    ending: (head) => {
      if (head === undefined) return remove('LE')
      setEndings(undefined, head)
    },
    border: (width, dashes, radius) => {
      // This setter removes /AP; the update installs its appearance afterwards.
      check(fn.FPDFAnnot_SetBorder(annot, radius, radius, width), '/Border')
      const dashed = isDashPattern(dashes)
      remove('BS')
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
      else check(fn.EPDFAnnot_SetBorderDashPattern(annot, 0, 0), '/BS /D')
    },
    textStyle: (style) =>
      check(
        fn.EPDFAnnot_SetDefaultAppearance(
          annot,
          standardFont(
            style?.fontFamily ?? 'Helvetica',
            style?.fontWeight === 'bold',
            style?.fontStyle === 'italic'
          ),
          style?.fontSize ?? 12,
          ...rgb(style?.color ?? '#000000')!
        ),
        '/DA'
      ),
    alignment: (align) =>
      check(fn.EPDFAnnot_SetTextAlignment(annot, numbered(ALIGNMENT, align)), '/Q'),
    callout: (points) => {
      remove('CL')
      if (!points || points.length === 0) return
      check(
        withFloats(heap, pointFloats(points), (p) =>
          fn.EPDFAnnot_SetCalloutLine(annot, p, points.length)
        ),
        '/CL'
      )
    },
    fringe: (fringe) => {
      if (!fringe) return remove('RD')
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
    },
    remove,
  }
}

/** Runs the entries an update writes, in order, against `to`. */
function writeEntries(checked: CheckedUpdate, to: EntryWriter): void {
  const { annotation, appearance } = checked.item
  for (const entry of TEXT_ENTRIES) entry.write(annotation, to)
  if (appearance)
    for (const entry of DRAWING_ENTRIES[checked.type]) entry.write(annotation, to)
}

/**
 * Checks every update of a call against the document before anything is written, and returns
 * what applying them needs. An update is refused, with `write-failed` naming its annotation, when
 * its type is not one of the thirteen, its `ref` names no annotation on its page (or one that
 * `removed` takes away, or one an earlier update of the call already names), the object's
 * `/Subtype` does not correspond to its type, it has no `modifiedAt`, its entry in the page's
 * report was cut, an appearance would have to move an annotation its page lists twice, or one
 * of its values cannot be written.
 */
export function checkUpdates(
  heap: Heap,
  doc: number,
  updates: readonly UpdateAnnotation[],
  removed: readonly AnnotationRef[]
): CheckedUpdate[] {
  const reports = new Map<number, PageAnnotations>()
  const report = (page: number) => {
    let read = reports.get(page)
    if (!read) {
      read = readPageAnnotations(heap, doc, page)
      reports.set(page, read)
    }
    return read
  }
  const seen = new Set<number>()
  return updates.map((item) => {
    const { ref, annotation, appearance } = item
    const id = annotation.id
    const fail = (what: string) => failure(id, what)
    if (!isUpdatable(annotation.type))
      throw fail(`the type ${String(annotation.type)} is not one an update changes`)
    const type = annotation.type
    const where = `object ${ref.objectNumber} on page ${ref.page}`
    if (removed.some((r) => r.page === ref.page && r.objectNumber === ref.objectNumber))
      throw fail(`the same call removes ${where}`)
    if (seen.has(ref.objectNumber))
      throw fail(
        `another update of the same call already changes object ${ref.objectNumber}`
      )
    seen.add(ref.objectNumber)
    const page = report(ref.page)
    const listed = page.annotations.filter((a) => a.objectNumber === ref.objectNumber)
    const facts = listed[0]
    if (!facts) throw fail(`${where} is not an annotation of that page`)
    if (facts.truncated) throw fail(`the report of ${where} was cut short`)
    if (facts.subtype !== SUBTYPE_NAMES[type])
      throw fail(
        `${where} is a ${facts.subtype || 'dictionary with no subtype'}, not a ${type} annotation`
      )
    if (appearance && listed.length > 1)
      throw fail(`page ${ref.page} lists ${where} more than once, so it cannot be moved`)
    if (annotation.modifiedAt === undefined)
      throw fail('it has no modifiedAt, and an update sets /M')
    if (!finiteThroughout(annotation))
      throw fail('one of its numbers is not finite, or is too large to write')
    const popup = appearance && popupMove(page, facts, appearance.bounds)
    const checked: CheckedUpdate = {
      item,
      type,
      textChanged: !sameText(facts.contents, annotation.contents),
      ...(popup && { popup }),
    }
    writeEntries(checked, checkingWriter(fail))
    return checked
  })
}

/**
 * Where the pop-up window goes when the annotation's rectangle becomes `bounds`: moved as far as
 * the top-left corner of the annotation's `/Rect` moves from the old rectangle to `bounds`, the
 * new one. The engine cannot tell a move from a change of padding round the drawing; the caller
 * can, and gives bounds to match. Undefined when it does not move: a move of less than 0.01 pt
 * either way, no pop-up on the page whose `/Parent` is this annotation (a pop-up another
 * annotation owns stays where it is), or a rectangle that is not four numbers.
 */
function popupMove(
  page: PageAnnotations,
  facts: AnnotationFacts,
  bounds: { x: number; y: number; width: number; height: number }
): CheckedUpdate['popup'] {
  const ref = facts.popupRef
  const was = corners(facts)
  if (!ref || !was) return undefined
  const popups = page.annotations.filter((a) => a.objectNumber === ref.objectNumber)
  const popup = popups[0]
  if (
    popups.length !== 1 ||
    !popup ||
    popup.subtype !== 'Popup' ||
    popup.parent?.objectNumber !== facts.objectNumber
  )
    return undefined
  const rect = corners(popup)
  if (!rect) return undefined
  const dx = bounds.x - was.left
  const dy = bounds.y + bounds.height - was.top
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return undefined
  return {
    left: rect.left + dx,
    bottom: rect.bottom + dy,
    right: rect.right + dx,
    top: rect.top + dy,
  }
}

/**
 * Applies one checked update to the annotation on `page`. Nothing but what the rules of
 * `UpdateAnnotation` name is written. A failure is `write-failed` naming the annotation; the
 * document may be half written, so the caller discards it.
 */
export function applyUpdate(
  heap: Heap,
  doc: number,
  page: number,
  checked: CheckedUpdate
): void {
  const { fn } = heap
  const { ref, annotation, appearance, data } = checked.item
  const fail = (what: string) => failure(annotation.id, what)
  const annot = fn.EPDFPage_GetAnnotByObjectNumber(page, ref.objectNumber)
  if (annot === 0)
    throw fail(`object ${ref.objectNumber} on page ${ref.page} could not be found`)
  try {
    const to = nativeWriter(heap, annot, fail)
    // Some setters also change the appearance (/Border removes it, /QuadPoints resizes its
    // box), and the stream may be another annotation's too: take it off first.
    if (appearance) to.remove('AP')
    writeEntries(checked, to)
    if (appearance || checked.textChanged)
      for (const key of RICH_TEXT_KEYS) to.remove(key)
    if (appearance) {
      // Installing takes the appearance whether or not it works. It sets /Rect and removes /AS.
      const built = buildAppearance(heap, doc, appearance, fail)
      if (!fn.INK_Annot_SetAppearance(annot, built))
        throw fail('its appearance could not be set')
    }
    if (data !== undefined)
      if (
        !withBytes(heap, new TextEncoder().encode(data), (bytes, length) =>
          fn.INK_Annot_SetData(annot, bytes, length)
        )
      )
        throw fail(`/${DATA_KEY} could not be written`)
    if (checked.popup) {
      const popup = fn.INK_Annot_Popup(page, annot)
      if (popup !== 0)
        try {
          const { left, top, right, bottom } = checked.popup
          // FS_RECTF: left, top, right, bottom.
          if (
            !withFloats(heap, [left, top, right, bottom], (r) =>
              fn.FPDFAnnot_SetRect(popup, r)
            )
          )
            throw fail("its pop-up's /Rect could not be written")
        } finally {
          if (!heap.stopped) fn.FPDFPage_CloseAnnot(popup)
        }
    }
    if (appearance && fn.INK_Annot_MoveToEnd(page, annot) !== 1)
      throw fail(`it could not be moved to the end of page ${ref.page}'s annotations`)
  } finally {
    if (!heap.stopped) fn.FPDFPage_CloseAnnot(annot)
  }
}
