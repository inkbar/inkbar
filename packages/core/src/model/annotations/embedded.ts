import {
  pointsFromFlat,
  rectFromPoints,
  type Point,
  type Quad,
  type Rect,
} from '../geometry'
import { parsePdfDate } from '../pdf-date'

import { staticDefaults } from './defaults'
import {
  fileLock,
  MULTIPLIED_SUBTYPES,
  strokedBorderColour,
  type FileLock,
} from './file-lock'
import { PDF_NAME } from './pdf-names'
import { AnnotationSchema, type Annotation } from './types'

import type { Fringe } from './callout'
import type { FileAnnotation, FileAnnotationWritten } from '../../reader/file'

export const SUPPORTED_SUBTYPES: ReadonlySet<string> = new Set([
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
  'Text',
  'FreeText',
  'Square',
  'Circle',
  'Line',
  'Polygon',
  'PolyLine',
  'Ink',
  'Redact',
])

/** Subtypes the document reads as links rather than annotations. */
const LINK_SUBTYPES: ReadonlySet<string> = new Set(['Link'])

export interface EmbeddedSummary {
  subtype: string
  count: number
  supported: boolean
}

/** An RGB colour in 0–255 as upper-case `#RRGGBB`; `fallback` when it has fewer than three parts. */
export function pdfColorToHex(
  c: ArrayLike<number> | null | undefined,
  fallback: string
): string {
  if (!c || c.length < 3) return fallback
  const hex = [c[0]!, c[1]!, c[2]!]
    .map((n) => Math.round(n).toString(16).padStart(2, '0'))
    .join('')
  return `#${hex}`.toUpperCase()
}

/** `/Rect` is in user space, but not always ordered; normalise with min/max. */
function rectFromPdf(r: ArrayLike<number>): Rect {
  return rectFromPoints({ x: r[0]!, y: r[1]! }, { x: r[2]!, y: r[3]! })
}

/**
 * A PDF name exactly as the reader gives it (names are case-sensitive), or undefined if
 * invalid.
 */
function pdfName(raw: string | undefined): string | undefined {
  return raw !== undefined && PDF_NAME.test(raw) ? raw : undefined
}

/**
 * `head` and `tail` from a Line's or PolyLine's `/LE`, left out when both are `None`. A name
 * Inkbar does not draw is kept, as the model keeps any PDF name; one that is not a PDF name is
 * `None` here and stays as written on the file annotation.
 */
function lineEndingsOf(
  raw: readonly [string, string] | undefined
): { head: string; tail: string } | Record<string, never> {
  const endings = raw?.map((e) => pdfName(e) ?? 'None')
  return endings && endings.some((e) => e !== 'None')
    ? { head: endings[0]!, tail: endings[1]! }
    : {}
}

/**
 * Imported ids are `pdf:<page>:<pdfjsId>` (page is 0-based, pdfjsId is the annotation's object
 * reference such as `12R`). They are stable across opens of the same file, and `inReplyTo`
 * uses the same scheme so threads resolve.
 */
export function importedId(page: number, pdfjsId: string): string {
  return `pdf:${page}:${pdfjsId}`
}

/** @internal Whether `id` has the form of the file's own annotations' ids (`importedId`). */
export const isFileId = (id: string): boolean => id.startsWith('pdf:')

/**
 * @internal The page and the file copy's id (`12R`, or `p<page>i<index>` for a direct object)
 * of an imported id, as `importedId` made it; undefined for any other id.
 */
export function fileCopyOfId(id: string): { page: number; pdfjsId: string } | undefined {
  const m = /^pdf:(\d+):(.+)$/.exec(id)
  return m ? { page: Number(m[1]), pdfjsId: m[2]! } : undefined
}

/**
 * @internal What a save needs to know of a file annotation beyond the model: how to change it
 * in place, remove it with its pop-up, and leave alone the text entries it does not have.
 */
export interface FileSaveFacts {
  /** The file id of its own pop-up (`13R`), when its page lists one (see `FileAnnotation`). */
  popup?: string
  /** `/Rect` as written; absent when it is not four numbers. */
  rect?: Rect
  /** Whether it carries Inkbar's data (`/INKB_Gloss`). */
  savedData: boolean
  /** `/IC` as written, when it is a list: a line's, which an update leaves, is recorded. */
  interior?: readonly (number | null)[]
  /** `/Border`'s first three entries, when it is a list: its corner radius. */
  border?: readonly (number | null)[]
  /** `/CreationDate` as written, when it has one. */
  created?: string
  /** Whether it has `/Contents`, empty or not. */
  contents: boolean
  /** Whether it has `/T`, empty or not. */
  author: boolean
  /** Whether it has `/RD`, a free text's fringe, even one of zeros. */
  fringe: boolean
  /** `multiply` for text markup whose appearance the file drew with `Multiply` (`fileBlend`). */
  blend?: 'multiply'
  /** A free text's: where its appearance starts its first text (`appearanceTextOrigin`). */
  textOrigin?: readonly [number, number]
}

/**
 * How Inkbar puts its redraw of `d` onto the page: `multiply` for text markup whose appearance
 * the file drew with `Multiply`, as most programs draw a highlight, so the text under it stays as
 * dark as the file's copy kept it; else the normal way. Inkbar's own markup is drawn the normal
 * way, and an appearance Inkbar saved with `Multiply` reports it again, so later redraws keep it.
 */
export function fileBlend(d: FileAnnotation): 'multiply' | undefined {
  return MULTIPLIED_SUBTYPES.has(d.subtype) &&
    d.written?.appearanceBlend?.includes('Multiply') === true
    ? 'multiply'
    : undefined
}

/** What a save needs of `d` (see `FileSaveFacts`). */
function saveFactsOf(d: FileAnnotation): FileSaveFacts {
  const w = d.written
  const keys = new Set(w?.keys ?? [])
  const blend = fileBlend(d)
  return {
    ...(w?.popup !== undefined ? { popup: w.popup } : {}),
    ...(w?.rect ? { rect: rectFromPdf(w.rect) } : {}),
    savedData: w?.savedData === true,
    ...(w?.interiorColor ? { interior: w.interiorColor } : {}),
    ...(w?.border ? { border: w.border } : {}),
    ...(d.created !== undefined ? { created: d.created } : {}),
    contents: keys.has('Contents'),
    author: keys.has('T'),
    fringe: keys.has('RD'),
    ...(blend ? { blend } : {}),
    ...(d.subtype === 'FreeText' && w?.appearanceTextOrigin
      ? { textOrigin: w.appearanceTextOrigin }
      : {}),
  }
}

/**
 * @internal An imported annotation whose fields PDF.js leaves out, to be read from the file itself once
 * the document is ready: a FreeText's `/CL`, `/RD`, `/LE` and `/DA` font, or a note's `/Name`
 * when PDF.js reports `NoIcon`.
 */
export interface EmbeddedTarget {
  /** The imported id, `pdf:<page>:<pdfjsId>`. */
  id: string
  subtype: 'FreeText' | 'Text'
  /** The annotation's `/Rect` as the reader gives it, `[x1, y1, x2, y2]`. */
  rect: readonly number[]
}

/**
 * The fields read from the file for one embedded annotation: what PDF.js left out. They merge
 * onto the annotation as it is when they land, so edits made in between are kept.
 */
export interface EmbeddedFieldPatch {
  /** FreeText `/CL`: the tip, an optional bend, and where the line meets the box. */
  callout?: Point[]
  /** FreeText `/RD`. */
  fringe?: Fringe
  /** FreeText `/LE`. */
  head?: string
  /** Text `/Name`. */
  icon?: string
  /** FreeText `/DA` font, merged into `defaultStyle`. */
  font?: { fontFamily?: string; fontWeight?: 'bold'; fontStyle?: 'italic' }
}

/**
 * Imports one page's annotations as the reader lists them, each locked. `targets` is @internal:
 * the annotations whose missing fields the document reads from the file after `ready`. `locks`
 * is @internal: whether each can be changed (see `fileLock`), by id, which the document gives
 * them once those reads have settled; `unreadLocks` is @internal: the same for each target,
 * should its fields not be read. `restoredLocks` is @internal: for each annotation that carries
 * Inkbar's data, the lock it takes should that data still match it, given the annotation the
 * data holds (see `FileLockContext.restored`). `host` is the host's `fileAnnotations` option,
 * and `pageRotate` the page's `/Rotate` (see `FileLockContext.pageRotate`).
 */
export function importEmbeddedPage(
  page: number,
  raw: readonly FileAnnotation[],
  importedAt: string,
  host: 'editable' | 'locked' = 'editable',
  pageRotate = 0
): {
  annotations: Annotation[]
  counts: Record<string, number>
  targets: EmbeddedTarget[]
  locks: Map<string, FileLock>
  unreadLocks: Map<string, FileLock>
  restoredLocks: Map<string, (restored: Annotation) => FileLock>
  /** The lock of each free text whose appearance shows text, should that text start outside its box. */
  originLocks: Map<string, FileLock>
  saveFacts: Map<string, FileSaveFacts>
} {
  const counts: Record<string, number> = {}
  const annotations: Annotation[] = []
  const targets: EmbeddedTarget[] = []
  const locks = new Map<string, FileLock>()
  const unreadLocks = new Map<string, FileLock>()
  const restoredLocks = new Map<string, (restored: Annotation) => FileLock>()
  const originLocks = new Map<string, FileLock>()
  const saveFacts = new Map<string, FileSaveFacts>()
  for (const data of raw) {
    counts[data.subtype] = (counts[data.subtype] ?? 0) + 1
    if (!SUPPORTED_SUBTYPES.has(data.subtype)) continue
    const converted = convert(page, data, importedAt)
    if (!converted) continue
    annotations.push(converted)
    const cut = data.written?.pageCut === true
    locks.set(converted.id, fileLock(data, { cut, host, pageRotate }))
    saveFacts.set(converted.id, saveFactsOf(data))
    if (data.subtype === 'FreeText' && data.written?.appearanceTextOrigin)
      originLocks.set(
        converted.id,
        fileLock(data, { cut, host, pageRotate, textUnplaced: true })
      )
    if (data.written?.savedData)
      restoredLocks.set(converted.id, (restored) =>
        fileLock(data, { cut, host, pageRotate, restored })
      )
    const target = targetOf(converted.id, data)
    if (target) {
      targets.push(target)
      unreadLocks.set(
        converted.id,
        fileLock(data, { cut, host, pageRotate, unread: true })
      )
    }
  }
  return {
    annotations,
    counts,
    targets,
    locks,
    unreadLocks,
    restoredLocks,
    originLocks,
    saveFacts,
  }
}

function targetOf(id: string, d: FileAnnotation): EmbeddedTarget | undefined {
  const rect = [...d.rect]
  if (d.subtype === 'Text')
    return d.icon === 'NoIcon' ? { id, subtype: 'Text', rect } : undefined
  if (d.subtype !== 'FreeText') return undefined
  return { id, subtype: 'FreeText', rect }
}

/**
 * The counts of every page added up, by subtype, in subtype order. A subtype whose total is not
 * above 0 is left out: the document passes negative counts for the annotations it lifted.
 */
export function summarise(perPage: Record<string, number>[]): EmbeddedSummary[] {
  const totals = new Map<string, number>()
  for (const counts of perPage) {
    for (const [k, v] of Object.entries(counts)) totals.set(k, (totals.get(k) ?? 0) + v)
  }
  return [...totals.entries()]
    .filter(([, count]) => count > 0)
    .map(([subtype, count]) => ({
      subtype,
      count,
      supported: SUPPORTED_SUBTYPES.has(subtype) || LINK_SUBTYPES.has(subtype),
    }))
    .sort((a, b) => (a.subtype < b.subtype ? -1 : a.subtype > b.subtype ? 1 : 0))
}

/** ISO 32000's dash when a dashed border gives none: 3 on, 3 off. */
const DEFAULT_DASH = [3]

/**
 * `dashes` for a border the file draws dashed: its dash, else ISO 32000's default. None for any
 * other style, Inkbar drawing only solid and dashed strokes, for a border of width 0, or for a
 * dash the model cannot hold (empty, negative, or all 0), which stays on the file annotation.
 */
function dashesOf(border: FileAnnotation['border']): { dashes?: number[] } {
  if (border?.style !== 'D' || border.width === 0) return {}
  const dash = border.dash ?? DEFAULT_DASH
  const ok = dash.length > 0 && dash.every((n) => n >= 0) && dash.some((n) => n > 0)
  return ok ? { dashes: [...dash] } : {}
}

/** The most key names a report lists for one annotation. */
const KEY_LIMIT = 256

/**
 * Whether `w.keys` names every key of the dictionary. A cut report (`truncated`) may have cut
 * the list: at its limit, or on a page whose report ran out. `truncated` is also set when the
 * engine could not follow the whole appearance (a soft mask, a pattern, a Type 3 font), which
 * cuts no list: one shorter than the limit, on a page read to its end, is then still whole.
 */
function keysComplete(w: FileAnnotationWritten): boolean {
  if (!w.truncated) return true
  return !w.pageCut && w.keys.length > 0 && w.keys.length < KEY_LIMIT
}

function convert(
  page: number,
  d: FileAnnotation,
  importedAt: string
): Annotation | undefined {
  const created = parsePdfDate(d.created, parsePdfDate(d.modified, importedAt))
  const { author, contents } = d
  // ISO 32000's border is 1 wide when neither `/BS` nor `/Border` says otherwise (Table 166's
  // default `/Border`); the reader gives 0 there, as PDF.js reads it, so a shape, line or ink is
  // given the default. A free text with neither has no border.
  const keys = d.written && keysComplete(d.written) ? d.written.keys : undefined
  const stroke =
    keys && !keys.includes('BS') && !keys.includes('Border') ? 1 : (d.border?.width ?? 1)
  const quads: Quad[] = d.quads ?? []
  const optional = (v: unknown) => v !== undefined && v !== ''
  const withColor = (type: Annotation['type'], source = d.color) =>
    pdfColorToHex(source, staticDefaults.color(type))
  const intent = pdfName(d.intent)
  const base = (type: Annotation['type'], color = withColor(type)) => ({
    id: importedId(page, d.id),
    page,
    rect: rectFromPdf(d.rect),
    color,
    // A `/CA` outside 0 to 1 is not an opacity the model holds: it stays on the file annotation.
    opacity: d.opacity !== undefined && d.opacity >= 0 && d.opacity <= 1 ? d.opacity : 1,
    ...(optional(author) ? { author } : {}),
    ...(optional(contents) ? { contents } : {}),
    ...(d.inReplyTo ? { inReplyTo: importedId(page, d.inReplyTo) } : {}),
    ...(intent !== undefined ? { intent } : {}),
    createdAt: created,
    modifiedAt: parsePdfDate(d.modified, created),
    source: 'pdf' as const,
    locked: true,
    hasAppearance: d.hasAppearance,
  })
  const fillOf = (c: FileAnnotation['interiorColor']) =>
    c ? { interiorColor: pdfColorToHex(c, '#FFFFFF') } : {}
  const dashes = dashesOf(d.border)

  let candidate: Record<string, unknown>
  switch (d.subtype) {
    case 'Highlight':
    case 'Underline':
    case 'StrikeOut':
    case 'Squiggly': {
      if (quads.length === 0) return undefined
      const type =
        d.subtype === 'StrikeOut' ? 'strikeout' : (d.subtype.toLowerCase() as 'highlight')
      candidate = { ...base(type), type, quads }
      break
    }
    case 'Text': {
      // PDF.js reports `NoIcon` for any note with an appearance stream, hiding its `/Name`.
      // Leave the icon out then, as when there is no `/Name`, so the default `Note` applies.
      const icon = d.icon === 'NoIcon' ? undefined : pdfName(d.icon)
      candidate = {
        ...base('text'),
        type: 'text',
        ...(icon !== undefined ? { icon } : {}),
      }
      break
    }
    case 'FreeText': {
      // XFDF and PDF agree: `/C` is the box's fill, `/DA` the text's colour and size.
      const da = d.defaultAppearance
      const { color: _stroke, ...rest } = base('freetext')
      // The colour the file's appearance strokes the border in, a grey as RGB of equal parts.
      const stroked = strokedBorderColour(d)
      const borderColor =
        stroked &&
        pdfColorToHex(
          (stroked.length === 1 ? [stroked[0]!, stroked[0]!, stroked[0]!] : stroked).map(
            (n) => n * 255
          ),
          '#000000'
        )
      candidate = {
        ...rest,
        ...(d.color ? { color: pdfColorToHex(d.color, '#FFFFFF') } : {}),
        type: 'freetext',
        contents: contents ?? '',
        width: d.border?.width ?? 0,
        ...dashes,
        ...(borderColor ? { borderColor } : {}),
        defaultStyle: {
          color: pdfColorToHex(da?.color, staticDefaults.color('freetext')),
          ...(da && da.fontSize > 0 ? { fontSize: da.fontSize } : {}),
          // `/Q`: 0 left, the default, 1 centred, 2 right.
          ...(d.written?.alignment === 1
            ? { textAlign: 'center' }
            : d.written?.alignment === 2
              ? { textAlign: 'right' }
              : {}),
        },
      }
      break
    }
    case 'Square':
    case 'Circle': {
      const type = d.subtype.toLowerCase() as 'square' | 'circle'
      candidate = {
        ...base(type),
        type,
        width: stroke,
        ...dashes,
        ...fillOf(d.interiorColor),
      }
      break
    }
    case 'Line': {
      const l = d.line ?? d.rect
      candidate = {
        ...base('line'),
        type: 'line',
        start: { x: l[0], y: l[1] },
        end: { x: l[2], y: l[3] },
        width: stroke,
        ...dashes,
        ...lineEndingsOf(d.lineEndings),
      }
      break
    }
    case 'Polygon':
    case 'PolyLine': {
      const type = d.subtype === 'Polygon' ? 'polygon' : 'polyline'
      const vertices = d.vertices ? pointsFromFlat(d.vertices) : []
      if (vertices.length < 2) return undefined
      candidate = {
        ...base(type),
        type,
        vertices,
        width: stroke,
        ...dashes,
        ...fillOf(d.interiorColor),
        ...(type === 'polyline' ? lineEndingsOf(d.lineEndings) : {}),
      }
      break
    }
    case 'Ink': {
      const inklist: Point[][] = (d.inkLists ?? [])
        .map((p) => pointsFromFlat(p))
        .filter((p) => p.length > 0)
      if (inklist.length === 0) return undefined
      candidate = { ...base('ink'), type: 'ink', inklist, width: stroke, ...dashes }
      break
    }
    case 'Redact':
      // `/OverlayText` is read when another program's mark is adopted (see embedded-fields.ts).
      candidate = {
        ...base('redact'),
        type: 'redact',
        interiorColor: pdfColorToHex(d.interiorColor, staticDefaults.fill()),
        ...(quads.length > 0 ? { quads } : {}),
      }
      break
    default:
      return undefined
  }
  const parsed = AnnotationSchema.safeParse(candidate)
  return parsed.success ? parsed.data : undefined
}
