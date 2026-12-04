// A page's annotations from the facts the engine reports: the annotations PDF.js 6.4.299 listed,
// in its order and with its ids, so ids a host or a saved file holds still match. Their values
// are read as the file writes them, so an annotation can be edited from what it holds.
import { normaliseQuad, quadsFromFlat, type Quad } from '../model/geometry'

import {
  annotationId,
  borderOf,
  defaultAppearanceOperators,
  defaultAppearanceText,
  F_INVISIBLE,
  F_NO_VIEW,
  parseDefaultAppearance,
  rectOf,
  refId,
  rgbOf,
  textOf,
  type Rgb,
} from './file-values'
import { listed } from './links'
import { freeTextFieldsOf, freeTextFontNameOf } from './saved'

import type { AnnotationFactsShape, FileTextShape, PageAnnotationsShape } from './types'
import type { FileAnnotation, FileAnnotationWritten } from '../reader/file'

/** The kinds PDF.js reads as markup: they carry an author, a creation date and replies. */
const MARKUP = new Set([
  'Text',
  'FreeText',
  'Line',
  'Square',
  'Circle',
  'PolyLine',
  'Polygon',
  'Caret',
  'Ink',
  'Highlight',
  'Underline',
  'Squiggly',
  'StrikeOut',
  'Stamp',
  'FileAttachment',
])

/** The kinds ISO 32000 gives `/QuadPoints`: links, text markup and redactions. */
const WITH_QUADS = new Set([
  'Link',
  'Highlight',
  'Underline',
  'Squiggly',
  'StrikeOut',
  'Redact',
])

/**
 * @internal What the form tells the page's widgets: what PDF.js reads along `/Parent` and from
 * `/AcroForm`.
 */
export interface WidgetContext {
  /** `/DA`, inherited, else `/AcroForm /DA`, as `defaultAppearanceText` picks it. */
  defaultAppearance: string
  /**
   * `/AcroForm /NeedAppearances` is true and the field has a value: PDF.js then counts an
   * appearance.
   */
  drawnFromValue: boolean
}

/** @internal What the form gives the page's annotations. */
export interface PageFormContext {
  /** `/AcroForm /DA`, for a FreeText without its own. */
  defaultAppearance?: FileTextShape
  /** The page's widgets by their place in `/Annots`. */
  widgets: ReadonlyMap<number, WidgetContext>
}

/** Whether `/QuadPoints` is a non-empty list of numbers in eights, as PDF.js takes them. */
const quadsOk = (quads: readonly (number | null)[] | undefined): quads is number[] =>
  !!quads && quads.length > 0 && quads.length % 8 === 0 && quads.every((n) => n !== null)

/** @internal Whether PDF.js lists the annotation, by the rule `listed` gives for links. */
export const listedAnnotation = (a: AnnotationFactsShape): boolean =>
  listed({
    subtype: a.subtype,
    flags: a.flags,
    hasQuads: a.quads !== undefined,
    quadsOk: quadsOk(a.quads),
  })

/** The page's annotations by object number, the first of each. */
function byObjectNumber(page: PageAnnotationsShape): Map<number, AnnotationFactsShape> {
  const byObject = new Map<number, AnnotationFactsShape>()
  for (const a of page.annotations)
    if (a.objectNumber !== undefined && !byObject.has(a.objectNumber))
      byObject.set(a.objectNumber, a)
  return byObject
}

/**
 * Whether PDF.js lists a popup its own flags keep off the screen: it takes its parent's flags
 * when those have neither Invisible nor NoView (no `/F` at all included). A parent that is not
 * on the page is taken to have such flags: the engine reports only the page's annotations.
 */
function shownByParent(
  a: AnnotationFactsShape,
  byObject: ReadonlyMap<number, AnnotationFactsShape>
): boolean {
  if (a.subtype !== 'Popup' || a.parent === undefined) return false
  const parent = byObject.get(a.parent.objectNumber)
  return !parent || (parent.flags & (F_INVISIBLE | F_NO_VIEW)) === 0
}

/**
 * @internal The page's annotations in the order PDF.js lists them: the listed ones other than
 * widgets and popups in `/Annots` order, then the widgets, then the popups. A popup is also
 * listed when its parent's flags show it (`shownByParent`).
 */
export function listedInOrder(page: PageAnnotationsShape): AnnotationFactsShape[] {
  const byObject = byObjectNumber(page)
  const shown = page.annotations.filter(
    (a) => listedAnnotation(a) || shownByParent(a, byObject)
  )
  return [
    ...shown.filter((a) => a.subtype !== 'Widget' && a.subtype !== 'Popup'),
    ...shown.filter((a) => a.subtype === 'Widget'),
    ...shown.filter((a) => a.subtype === 'Popup'),
  ]
}

/**
 * `/QuadPoints` as written, each quad's corners put in `Quad`'s order; `undefined` when they are
 * not well formed.
 */
const quadsOf = (flat: readonly (number | null)[] | undefined): Quad[] | undefined =>
  quadsOk(flat) ? quadsFromFlat(flat).map(normaliseQuad) : undefined

/** A list of numbers as PDF.js's `isNumberArray` takes one, in 32-bit floats; else undefined. */
const floats = (list: readonly (number | null)[] | undefined): number[] | undefined =>
  list?.every((n) => n !== null) ? list.map((n) => Math.fround(n ?? 0)) : undefined

/** An ink path as PDF.js reads it: pairs of numbers, a pair with anything else left at 0. */
function inkPath(path: readonly (number | null)[]): number[] {
  const out = new Array<number>(path.length).fill(0)
  for (let j = 0; j < path.length; j += 2) {
    const x = path[j]
    const y = path[j + 1]
    if (typeof x === 'number' && typeof y === 'number') {
      out[j] = Math.fround(x)
      out[j + 1] = Math.fround(y)
    }
  }
  return out
}

/** `/CA` as written; 1, the default, when it is absent or not a number. */
const opacityOf = (a: AnnotationFactsShape): number =>
  typeof a.opacity === 'number' ? a.opacity : 1

/** A list of numbers as written; `undefined` when an entry is not a number. */
const numbersOf = (list: readonly (number | null)[]): number[] | undefined =>
  list.every((n) => n !== null) ? [...list] : undefined

/**
 * The border's style and dash as the file writes them (see `FileAnnotation.border`), beside
 * `width`, the width `borderOf` gives.
 */
function borderFacts(
  a: AnnotationFactsShape,
  width: number
): NonNullable<FileAnnotation['border']> {
  const bs = a.borderStyle
  const written = bs
    ? bs.dash
    : a.border && a.border.length >= 3
      ? a.borderDash
      : undefined
  const dash = written ? numbersOf(written) : undefined
  const style = bs ? (bs.style ?? undefined) : written?.length ? 'D' : undefined
  return {
    width,
    ...(style !== undefined ? { style } : {}),
    ...(dash ? { dash } : {}),
  }
}

const daOf = (text: string) => {
  const da = parseDefaultAppearance(text)
  return { fontSize: da.fontSize, fontName: da.fontName, color: da.color }
}

const stringOf = (text: FileTextShape | undefined): string | undefined =>
  text === undefined ? undefined : textOf(text)

/**
 * @internal The page's annotations as `FileAnnotation`s, in the order PDF.js listed them (see
 * `listedInOrder`). `page` is the page's index; `form` what the form tells its widgets and
 * FreeTexts. A fill (`/IC`), opacity (`/CA`), border style and dash, `/QuadPoints` and `/LE` are
 * read as written. Where nothing edits a value, PDF.js's reading of it is kept:
 *
 * - every annotation has `contents` (empty when it has none) and a border width (`borderOf`);
 * - one that is not markup has black for a missing `/C`; markup has no colour then;
 * - a note with an appearance is given the icon `NoIcon`; a file attachment without `/Name` the
 *   icon `PushPin`;
 * - a popup takes its title, contents, dates and colour from its parent;
 * - an annotation other than a note that has no appearance is given the box PDF.js draws it in.
 */
export function fileAnnotationsFromEngine(
  page: number,
  facts: PageAnnotationsShape,
  form?: PageFormContext
): FileAnnotation[] {
  const byObject = byObjectNumber(facts)
  return listedInOrder(facts).map((a) => ({
    ...fileAnnotationOf(page, a, byObject, form),
    written: writtenOf(a, facts.truncated, form, byObject),
  }))
}

/** Whether every entry of a list the file may write is a number. */
const whole = (list: readonly (number | null)[] | undefined): boolean =>
  list === undefined || list.every((n) => n !== null)

/** Rich text as text: bytes that are not text in the file's encodings are read as UTF-8. */
function richTextOf(rc: FileTextShape | undefined): string | undefined {
  if (rc === undefined || typeof rc === 'string') return rc
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(rc.bytes)
  } catch {
    return undefined
  }
}

/**
 * Whether the engine gave text holding an escape (U+001B), which opens a language code the import
 * drops (`textOf`). The engine takes the codes out of the text it gives and names the entries
 * that held one (`textEscapes`); this catches text that still holds one.
 */
const escaped = (text: FileTextShape | undefined): boolean =>
  typeof text === 'string' && text.includes('\x1b')

/** Whether `/Contents` or `/T` held a language code, which an update would write back without. */
const textEscaped = (a: AnnotationFactsShape): boolean =>
  a.textEscapes?.some((key) => key === 'Contents' || key === 'T') === true ||
  escaped(a.contents) ||
  escaped(a.author)

/** The dictionary's entries as written, for `fileLock` (see `FileAnnotationWritten`). */
function writtenOf(
  a: AnnotationFactsShape,
  pageCut: boolean,
  form: PageFormContext | undefined,
  byObject: ReadonlyMap<number, AnnotationFactsShape>
): FileAnnotationWritten {
  const popup = a.popupRef && byObject.get(a.popupRef.objectNumber)
  const ownPopup =
    popup !== undefined &&
    popup.subtype === 'Popup' &&
    (popup.generation ?? 0) === (a.popupRef?.generation ?? 0) &&
    popup.parent !== undefined &&
    popup.parent.objectNumber === a.objectNumber &&
    (popup.parent.generation ?? 0) === (a.generation ?? 0)
  const bs = a.borderStyle
  const borderWidth = bs
    ? bs.width
    : a.border && a.border.length >= 3
      ? a.border[2]
      : undefined
  const richText = richTextOf(a.richText)
  const font =
    a.subtype === 'FreeText'
      ? freeTextFieldsOf(a, rectOf(a), form?.defaultAppearance).font
      : undefined
  const fontName =
    a.subtype === 'FreeText' ? freeTextFontNameOf(a, form?.defaultAppearance) : undefined
  return {
    keys: a.keys ?? [],
    ...(a.truncated || a.keys === undefined ? { truncated: true as const } : {}),
    flags: a.flags,
    ...(a.objectNumber === undefined ? { direct: true as const } : {}),
    ...(pageCut ? { pageCut: true as const } : {}),
    ...(a.savedData ? { savedData: true as const } : {}),
    ...(ownPopup && a.objectNumber !== undefined ? { popup: refId(a.popupRef!) } : {}),
    ...(a.rectOk ? { rect: rectOf(a) } : {}),
    ...(a.contents !== undefined && typeof a.contents !== 'string'
      ? { contentsBytes: true as const }
      : {}),
    ...(a.author !== undefined && typeof a.author !== 'string'
      ? { authorBytes: true as const }
      : {}),
    ...(textEscaped(a) ? { textEscape: true as const } : {}),
    ...(richText !== undefined ? { richText } : {}),
    geometryWhole:
      a.rectOk &&
      // A line's ends: without four numbers the import reads it at the origin.
      (a.subtype !== 'Line' || (a.line?.length === 4 && whole(a.line))) &&
      whole(a.line) &&
      whole(a.vertices) &&
      (a.inkLists ?? []).every((path) => path !== null && whole(path)),
    ...(a.color ? { color: [...a.color] } : {}),
    ...(a.interiorColor ? { interiorColor: [...a.interiorColor] } : {}),
    ...(a.opacity !== undefined ? { opacity: a.opacity } : {}),
    ...(borderWidth !== undefined ? { borderWidth } : {}),
    ...(a.border ? { border: [...a.border] } : {}),
    ...(a.lineEndings ? { lineEndings: [...a.lineEndings] } : {}),
    ...(a.lineEnding !== undefined ? { lineEnding: a.lineEnding } : {}),
    ...(a.icon !== undefined ? { name: a.icon } : {}),
    ...(a.replyType !== undefined ? { replyType: a.replyType } : {}),
    ...(a.rotate !== undefined ? { rotate: a.rotate } : {}),
    ...(a.subtype === 'FreeText'
      ? {
          defaultAppearanceOperators: defaultAppearanceOperators(
            defaultAppearanceText(a.defaultAppearance, form?.defaultAppearance)
          ),
        }
      : {}),
    ...(a.alignment !== undefined ? { alignment: a.alignment } : {}),
    ...(a.callout ? { callout: [...a.callout] } : {}),
    ...(a.fringe ? { fringe: [...a.fringe] } : {}),
    ...(a.appearance ? { appearance: a.appearance } : {}),
    appearanceStates: a.appearance === 'states' ? [...a.appearanceStates] : [],
    ...(a.appearanceState !== undefined ? { appearanceState: a.appearanceState } : {}),
    ...(typeof a.defaultStyle === 'string' ? { defaultStyle: a.defaultStyle } : {}),
    ...(a.appearanceAlpha
      ? {
          appearanceAlpha: {
            ...(a.appearanceAlpha.fill ? { fill: [...a.appearanceAlpha.fill] } : {}),
            ...(a.appearanceAlpha.stroke
              ? { stroke: [...a.appearanceAlpha.stroke] }
              : {}),
          },
        }
      : {}),
    ...(a.appearanceBlend ? { appearanceBlend: [...a.appearanceBlend] } : {}),
    ...(a.appearanceForms ? { appearanceForms: true as const } : {}),
    ...(a.appearanceStroke
      ? {
          appearanceStroke: {
            color: [...a.appearanceStroke.color],
            ...(a.appearanceStroke.rect ? { rect: true as const } : {}),
            ...(a.appearanceStroke.mixed ? { mixed: true as const } : {}),
          },
        }
      : {}),
    ...(a.appearanceText?.font !== undefined
      ? { appearanceFont: a.appearanceText.font }
      : {}),
    ...(a.appearanceText?.fontEmbedded ? { appearanceFontEmbedded: true as const } : {}),
    ...(a.appearanceText?.origin
      ? {
          appearanceTextOrigin: [
            a.appearanceText.origin[0],
            a.appearanceText.origin[1],
          ] as const,
        }
      : {}),
    ...(font ? { font } : {}),
    ...(fontName !== undefined ? { fontName } : {}),
  }
}

function fileAnnotationOf(
  page: number,
  a: AnnotationFactsShape,
  byObject: ReadonlyMap<number, AnnotationFactsShape>,
  form: PageFormContext | undefined
): FileAnnotation {
  const kind = a.subtype
  const markup = MARKUP.has(kind)
  const rect = rectOf(a)
  const border = borderOf(a, rect)
  let hasAppearance = a.hasAppearance
  let color: Rgb | null = rgbOf(a.color, [0, 0, 0])
  let contents = stringOf(a.contents) ?? ''
  let author: string | undefined
  let created: string | undefined
  let modified = stringOf(a.modified)
  let icon: string | undefined
  let defaultAppearance: FileAnnotation['defaultAppearance']
  const interiorColor = rgbOf(a.interiorColor, null)

  if (markup) {
    if (a.color === undefined) color = null
    author = stringOf(a.author) ?? ''
    created = stringOf(a.created)
  }
  if (kind === 'Popup') {
    // PDF.js reads a popup's text from the annotation it belongs to.
    const parent =
      a.parent === undefined ? undefined : byObject.get(a.parent.objectNumber)
    if (parent) {
      color = parent.color === undefined ? null : rgbOf(parent.color, [0, 0, 0])
      author = stringOf(parent.author) ?? ''
      contents = stringOf(parent.contents) ?? ''
      created = stringOf(parent.created) ?? ''
      modified = stringOf(parent.modified)
    }
  }
  if (kind === 'Text') icon = hasAppearance ? 'NoIcon' : (a.icon ?? 'Note')
  if (kind === 'FileAttachment') icon = a.icon === undefined ? 'PushPin' : textOf(a.icon)
  if (kind === 'Widget') {
    const widget = form?.widgets.get(a.index)
    if (widget?.drawnFromValue) hasAppearance = true
    defaultAppearance = daOf(
      widget
        ? widget.defaultAppearance
        : defaultAppearanceText(a.defaultAppearance, form?.defaultAppearance)
    )
  }
  if (kind === 'FreeText') {
    const da = daOf(defaultAppearanceText(a.defaultAppearance, form?.defaultAppearance))
    // PDF.js sizes the text of a FreeText it draws itself at 10 when `/DA` sets no size.
    if (!hasAppearance) da.fontSize ||= 10
    else {
      // With an appearance, the size and colour it draws with win over `/DA`'s.
      const drawn = a.appearanceText
      if (
        typeof drawn?.fontSize === 'number' &&
        drawn.fontSize > 0 &&
        Number.isFinite(drawn.fontSize)
      )
        da.fontSize = drawn.fontSize
      const drawnColor = drawn?.color
      if (
        drawnColor &&
        [1, 3, 4].includes(drawnColor.length) &&
        drawnColor.every((n) => Number.isFinite(n))
      )
        da.color = rgbOf(drawnColor, null) ?? da.color
    }
    defaultAppearance = da
  }

  const quads = WITH_QUADS.has(kind) ? quadsOf(a.quads) : undefined
  const line =
    kind === 'Line'
      ? a.line?.length === 4 && a.line.every((n) => n !== null)
        ? rectOf({ rect: a.line, rectOk: true })
        : ([0, 0, 0, 0] as [number, number, number, number])
      : undefined
  const lineEndings =
    kind === 'Line' || kind === 'PolyLine' ? lineEndingsOf(a.lineEndings) : undefined
  const vertices =
    kind === 'PolyLine' || kind === 'Polygon' ? floats(a.vertices) : undefined
  const inkLists =
    kind === 'Ink'
      ? (a.inkLists ?? []).flatMap((path) => (path ? [inkPath(path)] : []))
      : undefined
  const drawn = hasAppearance
    ? undefined
    : drawnBox(kind, {
        rect,
        borderWidth: border.width,
        filled: interiorColor !== null,
        quads,
        line,
        vertices,
        inkLists,
      })
  if (drawn) rect.splice(0, 4, ...drawn)

  return {
    id: annotationId(page, a),
    subtype: kind,
    rect,
    hasAppearance,
    ...(quads ? { quads } : {}),
    ...(color ? { color } : {}),
    ...(interiorColor ? { interiorColor } : {}),
    opacity: opacityOf(a),
    contents,
    ...(author !== undefined ? { author } : {}),
    ...(created !== undefined ? { created } : {}),
    ...(modified !== undefined ? { modified } : {}),
    ...(icon !== undefined ? { icon } : {}),
    ...(markup && a.inReplyTo ? { inReplyTo: refId(a.inReplyTo) } : {}),
    ...(a.intent !== undefined ? { intent: a.intent } : {}),
    ...(line ? { line } : {}),
    ...(lineEndings ? { lineEndings } : {}),
    ...(vertices ? { vertices } : {}),
    ...(inkLists ? { inkLists } : {}),
    border: borderFacts(a, border.width),
    ...(defaultAppearance ? { defaultAppearance } : {}),
  }
}

/** `/LE` as written when it is two names; `undefined` otherwise. */
function lineEndingsOf(
  raw: readonly (string | null)[] | undefined
): [string, string] | undefined {
  const [head, tail] = raw ?? []
  return raw?.length === 2 && typeof head === 'string' && typeof tail === 'string'
    ? [head, tail]
    : undefined
}

type Box = [number, number, number, number]

/**
 * The rect PDF.js gives an annotation it draws itself, having no appearance: the box of what it
 * draws (its `_setDefaultAppearance`), from the rect or each text markup quad's bounding box, in
 * 32-bit floats.
 * A line, polyline or ink drawing whose own box misses the rect is drawn in that box instead.
 * `undefined` for a kind PDF.js does not draw this way, or one it draws nothing of: a square or
 * circle with no border and no fill, a polyline or polygon without vertices, text markup
 * without quads.
 */
function drawnBox(
  kind: string,
  d: {
    rect: Box
    borderWidth: number
    filled: boolean
    quads: Quad[] | undefined
    line: Box | undefined
    vertices: number[] | undefined
    inkLists: number[][] | undefined
  }
): Box | undefined {
  let rect = d.rect
  const width = d.borderWidth || 1
  const reach = 2 * width
  /** The rect, else `box` when the rect misses it. */
  const within = (box: Box): Box => (intersects(rect, box) ? rect : box)
  let corners: (points: number[]) => number[]
  switch (kind) {
    case 'Line': {
      const l = d.line!
      rect = within([l[0] - reach, l[1] - reach, l[2] + reach, l[3] + reach])
      corners = (p) => [p[0]! - width, p[7]! - width, p[2]! + width, p[3]! + width]
      break
    }
    case 'Square':
    case 'Circle':
      if (d.borderWidth === 0 && !d.filled) return undefined
      corners = (p) => [p[0]!, p[7]!, p[2]!, p[3]!]
      break
    case 'PolyLine':
    case 'Polygon': {
      if (!d.vertices) return undefined
      const box = boxOf(d.vertices, reach)
      if (box) rect = within(box)
      corners = (p) => [p[0]!, p[7]!, p[2]!, p[3]!]
      break
    }
    case 'Ink': {
      const box = boxOf(d.inkLists!.flat(), reach)
      if (box) rect = within(box)
      corners = (p) => [p[0]!, p[7]!, p[2]!, p[3]!]
      break
    }
    case 'Highlight':
    case 'Underline':
    case 'StrikeOut':
      if (!d.quads) return undefined
      corners = (p) => [p[0]!, p[7]!, p[2]!, p[3]!]
      break
    case 'Squiggly':
      if (!d.quads) return undefined
      corners = (p) => {
        const dy = (p[1]! - p[5]!) / 6
        return [p[4]!, p[5]! - 2 * dy, p[6]!, p[5]! + 2 * dy]
      }
      break
    default:
      return undefined
  }
  const points = (
    d.quads
      ? d.quads.flatMap(boxOf4)
      : [rect[0], rect[3], rect[2], rect[3], rect[0], rect[1], rect[2], rect[1]]
  ).map(Math.fround)
  const out: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < points.length; i += 8) {
    const [x0, y0, x1, y1] = corners(points.slice(i, i + 8))
    out[0] = Math.min(out[0], x0!, x1!)
    out[1] = Math.min(out[1], y0!, y1!)
    out[2] = Math.max(out[2], x0!, x1!)
    out[3] = Math.max(out[3], y0!, y1!)
  }
  return out
}

/**
 * A quad's bounding box as four corners, top edge first, `x y` each: the quad PDF.js drew a text
 * markup over.
 */
function boxOf4(q: Quad): number[] {
  const xs = [q.p1.x, q.p2.x, q.p3.x, q.p4.x]
  const ys = [q.p1.y, q.p2.y, q.p3.y, q.p4.y]
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)]
  return [x0, y1, x1, y1, x0, y0, x1, y0]
}

/** The box round points `x y x y …`, each grown by `reach`; `undefined` for none. */
function boxOf(flat: readonly number[], reach: number): Box | undefined {
  if (flat.length < 2) return undefined
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 1 < flat.length; i += 2) {
    box[0] = Math.min(box[0], flat[i]! - reach)
    box[1] = Math.min(box[1], flat[i + 1]! - reach)
    box[2] = Math.max(box[2], flat[i]! + reach)
    box[3] = Math.max(box[3], flat[i + 1]! + reach)
  }
  return box
}

/** Whether two boxes meet, as PDF.js's `Util.intersect` tells it. */
function intersects(a: Box, b: Box): boolean {
  const xLow = Math.max(Math.min(a[0], a[2]), Math.min(b[0], b[2]))
  const xHigh = Math.min(Math.max(a[0], a[2]), Math.max(b[0], b[2]))
  if (xLow > xHigh) return false
  const yLow = Math.max(Math.min(a[1], a[3]), Math.min(b[1], b[3]))
  const yHigh = Math.min(Math.max(a[1], a[3]), Math.max(b[1], b[3]))
  return yLow <= yHigh
}
