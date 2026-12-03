// The dictionary entries Inkbar owns for each Gloss type, and the values both a new annotation
// and an update write them from.
import type { Annotation as GlossAnnotation, Point, Quad } from 'gloss-format'

/** PDFium's annotation subtype numbers. */
export const SUBTYPE = {
  Text: 1,
  FreeText: 3,
  Line: 4,
  Square: 5,
  Circle: 6,
  Polygon: 7,
  PolyLine: 8,
  Highlight: 9,
  Underline: 10,
  Squiggly: 11,
  StrikeOut: 12,
  Stamp: 13,
  Ink: 15,
  Redact: 28,
} as const

/** Colour kinds for PDFium's colour setter: /C and /IC. */
export const COLOR = 0
export const INTERIOR_COLOR = 1

/**
 * PDFium's border style numbers for /BS /S. Only these two are passed: the setter writes the
 * width before it checks the style, so an unknown style would change the width and then fail.
 */
export const BORDER_SOLID = 1
export const BORDER_DASHED = 2

/**
 * Whether `dashes` draws dashes: at least one length, every one finite and not negative, and not
 * all zero. Anything else is written as a solid border.
 */
export function isDashPattern(
  dashes: readonly number[] | undefined
): dashes is readonly number[] {
  return (
    dashes !== undefined &&
    dashes.length > 0 &&
    dashes.every((d) => Number.isFinite(d) && d >= 0) &&
    dashes.some((d) => d > 0)
  )
}

/** PDFium's line ending numbers, by PDF name. A name not listed is written as None. */
export const LINE_ENDINGS: Record<string, number> = {
  None: 0,
  Square: 1,
  Circle: 2,
  Diamond: 3,
  OpenArrow: 4,
  ClosedArrow: 5,
  Butt: 6,
  ROpenArrow: 7,
  RClosedArrow: 8,
  Slash: 9,
}

/** PDFium's standard font numbers: a family's regular face, then bold, bold italic, italic. */
const FONT_FAMILIES = { Courier: 0, Helvetica: 4, Times: 8 } as const

/** What a font family name says about its family, as Inkbar lays text out on screen. */
const TIMES = /times|serif|roman|georgia|garamond|minion|cambria|palatino/i
const COURIER = /courier|mono|consol|menlo|typewriter|code/i
const SANS = /sans/i

/**
 * PDFium's text alignment numbers: /Q. Justified text, and a name not listed, is written as
 * left-aligned.
 */
export const ALIGNMENT: Record<string, number> = {
  left: 0,
  center: 1,
  right: 2,
  justify: 0,
}

/** The number `table` holds for `name` as its own key, or 0: an inherited key is not a name. */
export const numbered = (
  table: Record<string, number>,
  name: string | undefined
): number =>
  name !== undefined && Object.hasOwn(table, name) ? (table[name] as number) : 0

/** The standard font number nearest to a free text box's style. */
export function standardFont(family: string, bold: boolean, italic: boolean): number {
  const base =
    TIMES.test(family) && !SANS.test(family)
      ? FONT_FAMILIES.Times
      : COURIER.test(family)
        ? FONT_FAMILIES.Courier
        : FONT_FAMILIES.Helvetica
  return base + (bold ? (italic ? 2 : 1) : italic ? 3 : 0)
}

/** `#rrggbb` as three numbers from 0 to 255, or undefined when it is not one. */
export function rgb(color: string): [number, number, number] | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (!match) return undefined
  return [1, 2, 3].map((i) => Number.parseInt(match[i] as string, 16)) as [
    number,
    number,
    number,
  ]
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:(Z)|([+-])(\d{2}):?(\d{2}))$/i

/**
 * An ISO 8601 date-time as a PDF date string, keeping its offset: `2026-11-17T10:45:15+01:00`
 * is `D:20261117104515+01'00'`. Fractions of a second are dropped.
 */
export function pdfDate(iso: string): string | undefined {
  const m = ISO_DATE.exec(iso)
  if (!m) return undefined
  const [, year, month, day, hour, minute, second = '00', zulu, sign, offH, offM] = m
  const zone = zulu ? 'Z' : `${sign}${offH}'${offM}'`
  return `D:${year}${month}${day}${hour}${minute}${second}${zone}`
}

export const quadFloats = (q: Quad) => [
  q.p1.x,
  q.p1.y,
  q.p2.x,
  q.p2.y,
  q.p3.x,
  q.p3.y,
  q.p4.x,
  q.p4.y,
]
export const pointFloats = (points: readonly Point[]) => points.flatMap((p) => [p.x, p.y])

/**
 * Whether every number in `value`, at any depth, is one PDFium can take: finite, and still
 * finite as the 32-bit float it is passed as. Dash lists are left to `isDashPattern`.
 */
export function finiteThroughout(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(Math.fround(value))
  if (Array.isArray(value)) return value.every(finiteThroughout)
  if (typeof value === 'object' && value !== null)
    // A dash list that is not a pattern is written as a solid border, so it is not checked here.
    return Object.entries(value).every(
      ([key, entry]) => key === 'dashes' || finiteThroughout(entry)
    )
  return true
}

/** The Gloss types an update changes: the thirteen Inkbar reads from a file. */
export type UpdatableType = Exclude<GlossAnnotation['type'], 'stamp'>

/** The `/Subtype` each Gloss type corresponds to. */
export const SUBTYPE_NAMES: Readonly<Record<UpdatableType, string>> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'StrikeOut',
  squiggly: 'Squiggly',
  text: 'Text',
  freetext: 'FreeText',
  square: 'Square',
  circle: 'Circle',
  line: 'Line',
  polyline: 'PolyLine',
  polygon: 'Polygon',
  ink: 'Ink',
  redact: 'Redact',
}

export const isUpdatable = (type: unknown): type is UpdatableType =>
  typeof type === 'string' && Object.hasOwn(SUBTYPE_NAMES, type)

/** The border width Gloss gives a type when the annotation has none. */
const DEFAULT_WIDTH: Partial<Record<UpdatableType, number>> = { freetext: 0, ink: 2 }

type FreeTextStyle = NonNullable<
  Extract<GlossAnnotation, { type: 'freetext' }>['defaultStyle']
>
type Fringe = NonNullable<Extract<GlossAnnotation, { type: 'freetext' }>['fringe']>

/**
 * What an owned entry is written with. Each call sets its key from the value given, or removes
 * the key when the value is undefined (`text`, `color`, `name`, `endings`, `ending`, `callout`,
 * `fringe`); lists replace what was there.
 */
export interface EntryWriter {
  /** A text string. */
  text(key: string, value: string | undefined): void
  /** An ISO 8601 date-time, written as a PDF date. */
  date(key: string, iso: string | undefined): void
  /** `/C` or `/IC` from `#rrggbb`. */
  color(key: 'C' | 'IC', value: string | undefined): void
  /** `/CA`: removed at 1. */
  opacity(value: number): void
  /** `/IT` or `/Name`, a name. */
  name(key: 'IT' | 'Name', value: string | undefined): void
  /** `/QuadPoints`, replaced; removed when there are none. */
  quads(quads: readonly Quad[] | undefined): void
  /** `/Vertices`, replaced. */
  vertices(points: readonly Point[]): void
  /** `/L`. */
  line(start: Point, end: Point): void
  /** `/InkList`, replaced. */
  ink(strokes: readonly (readonly Point[])[]): void
  /** `/LE` as two names, None for the one absent; removed when both are absent. */
  endings(head: string | undefined, tail: string | undefined): void
  /** `/LE` as one name, a free text's callout tip. */
  ending(head: string | undefined): void
  /** `/BS` (`/W`, `/S` solid or dashed, `/D` set or removed) and `/Border` [r r w]. */
  border(width: number, dashes: readonly number[] | undefined, radius: number): void
  /** `/DA`, from a free text's style. */
  textStyle(style: FreeTextStyle | undefined): void
  /** `/Q`. */
  alignment(align: string | undefined): void
  /** `/CL`, two or three points. */
  callout(points: readonly Point[] | undefined): void
  /** `/RD`. */
  fringe(fringe: Fringe | undefined): void
  /** Removes a key. */
  remove(key: string): void
}

/** One entry, or a group of keys written together, that Inkbar owns. */
export interface OwnedEntry {
  /** The dictionary keys it writes or removes, without the slash. */
  readonly keys: readonly string[]
  /** Sets them from the annotation, or removes them when it has no value for them. */
  write(annotation: GlossAnnotation, to: EntryWriter): void
}

/** Reads a property no Gloss type shares with all others. */
const prop = <T>(annotation: GlossAnnotation, key: string): T | undefined =>
  (annotation as unknown as Record<string, T | undefined>)[key]

/**
 * The text entries, written by every update. `/Subj` is written when the annotation has a
 * subject and otherwise left: the engine's report does not give `/Subj`, so a caller cannot
 * know a file's subject to give it back. `/M` is always set: an update without `modifiedAt` is
 * refused before anything is written.
 */
export const TEXT_ENTRIES: readonly OwnedEntry[] = [
  { keys: ['Contents'], write: (a, to) => to.text('Contents', a.contents) },
  { keys: ['T'], write: (a, to) => to.text('T', a.author) },
  {
    keys: ['Subj'],
    write: (a, to) => {
      if (a.subject !== undefined) to.text('Subj', a.subject)
    },
  },
  { keys: ['M'], write: (a, to) => to.date('M', a.modifiedAt) },
]

const color: OwnedEntry = { keys: ['C'], write: (a, to) => to.color('C', a.color) }
const opacity: OwnedEntry = { keys: ['CA'], write: (a, to) => to.opacity(a.opacity ?? 1) }
const intent: OwnedEntry = { keys: ['IT'], write: (a, to) => to.name('IT', a.intent) }
const interior: OwnedEntry = {
  keys: ['IC'],
  write: (a, to) => to.color('IC', prop<string>(a, 'interiorColor')),
}
const quadPoints: OwnedEntry = {
  keys: ['QuadPoints'],
  write: (a, to) => to.quads(prop<Quad[]>(a, 'quads')),
}
const border: OwnedEntry = {
  keys: ['BS', 'Border'],
  write: (a, to) =>
    to.border(
      prop<number>(a, 'width') ?? DEFAULT_WIDTH[a.type as UpdatableType] ?? 1,
      prop<number[]>(a, 'dashes'),
      a.type === 'square' || a.type === 'freetext' ? (a.cornerRadius ?? 0) : 0
    ),
}
const endings: OwnedEntry = {
  keys: ['LE'],
  write: (a, to) => to.endings(prop<string>(a, 'head'), prop<string>(a, 'tail')),
}
const vertices: OwnedEntry = {
  keys: ['Vertices'],
  write: (a, to) => to.vertices(prop<Point[]>(a, 'vertices') ?? []),
}
/**
 * A square's or circle's `/RD`. Gloss draws the shape to fill `rect` and has no fringe for it, so
 * a redraw removes it.
 */
const noFringe: OwnedEntry = { keys: ['RD'], write: (_, to) => to.fringe(undefined) }

/** The entries every drawn annotation owns. */
const DRAWN = [color, opacity, intent] as const

/**
 * The drawing entries each type owns, written only by an update with an appearance, in this
 * order. `/AP`, `/Rect` and `/AS` come from the appearance itself.
 */
export const DRAWING_ENTRIES: Readonly<Record<UpdatableType, readonly OwnedEntry[]>> = {
  highlight: [...DRAWN, quadPoints],
  underline: [...DRAWN, quadPoints],
  strikeout: [...DRAWN, quadPoints],
  squiggly: [...DRAWN, quadPoints],
  text: [
    ...DRAWN,
    { keys: ['Name'], write: (a, to) => to.name('Name', prop<string>(a, 'icon')) },
  ],
  freetext: [
    ...DRAWN,
    {
      keys: ['DA'],
      write: (a, to) => to.textStyle(prop<FreeTextStyle>(a, 'defaultStyle')),
    },
    {
      keys: ['Q'],
      write: (a, to) => to.alignment(prop<FreeTextStyle>(a, 'defaultStyle')?.textAlign),
    },
    border,
    { keys: ['CL'], write: (a, to) => to.callout(prop<Point[]>(a, 'callout')) },
    { keys: ['LE'], write: (a, to) => to.ending(prop<string>(a, 'head')) },
    { keys: ['RD'], write: (a, to) => to.fringe(prop<Fringe>(a, 'fringe')) },
  ],
  square: [...DRAWN, interior, border, noFringe],
  circle: [...DRAWN, interior, border, noFringe],
  line: [
    ...DRAWN,
    {
      keys: ['L'],
      write: (a, to) => {
        if (a.type === 'line') to.line(a.start, a.end)
      },
    },
    endings,
    border,
  ],
  polyline: [...DRAWN, vertices, interior, endings, border],
  polygon: [...DRAWN, vertices, interior, border],
  ink: [
    ...DRAWN,
    {
      keys: ['InkList'],
      write: (a, to) => to.ink(prop<Point[][]>(a, 'inklist') ?? []),
    },
    border,
  ],
  redact: [
    ...DRAWN,
    quadPoints,
    interior,
    {
      keys: ['OverlayText'],
      write: (a, to) => to.text('OverlayText', prop<string>(a, 'overlayText')),
    },
  ],
}

/** The rich text, removed when the text changes or the annotation is redrawn. */
export const RICH_TEXT_KEYS = ['RC', 'DS'] as const

/** Where Inkbar's data is stored. */
export const DATA_KEY = 'INKB_Gloss'

/** The keys the appearance itself writes: `/AP` (only `/N`), `/Rect`, and `/AS` removed. */
export const APPEARANCE_KEYS = ['AP', 'Rect', 'AS'] as const

/**
 * Every key an update of `type` may write or remove, without the slash: the text entries, the
 * rich text and the data, and with an appearance the drawing entries and the appearance's own.
 * Every other key of the dictionary is left as it is.
 */
export function ownedKeys(type: UpdatableType, appearance: boolean): string[] {
  const keys = new Set<string>([
    ...TEXT_ENTRIES.flatMap((e) => e.keys),
    ...RICH_TEXT_KEYS,
    DATA_KEY,
  ])
  if (appearance) {
    for (const entry of DRAWING_ENTRIES[type]) for (const key of entry.keys) keys.add(key)
    for (const key of APPEARANCE_KEYS) keys.add(key)
  }
  return [...keys]
}
