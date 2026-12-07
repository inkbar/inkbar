/*
 * Writes the fixtures of annotations shaped the way other programs write them into pdf/, and
 * their entries into manifest.json, keeping every other entry. Each file is written byte by byte
 * as plain text objects (no timestamp, no random id, streams left uncompressed), so running it
 * again writes the same bytes.
 *
 *   pnpm --filter @inkbar/fixtures generate:other-programs
 *
 * None of these files was saved by the program it imitates: each is hand-written from what that
 * kind of program is documented, or commonly seen, to write. Real files saved from each program
 * would be the proof.
 *
 * `other-a` is shaped as a desktop editor writes markup: every annotation with a pop-up, /NM,
 * /Subj, dates, rich text holding its plain text in one style, intents, dashed borders, fills,
 * opacity and /RD. `other-b` as a viewer writes it: no pop-ups and no /NM, a private key under a
 * vendor-style prefix on every annotation, /Border arrays in place of /BS, and a note with no
 * appearance. `other-c` as a browser's built-in viewer writes it: only the keys a reader needs,
 * an appearance on each, ink as the only drawing, and highlights whose /QuadPoints run
 * counterclockwise from the bottom left. `other-d` as a browser-based editor writes it: /F,
 * dates, /Border [0 0 0], /CA and a /Rotate entry on each. `other-locked` holds one annotation
 * for each thing that keeps an annotation from being edited, named in its /NM and /T by
 * `LOCK_REASONS` (the manifest's `lockReasons` lists them in order), and `other-replies` a note
 * with replies of three kinds. `other-a` and `other-locked` have AES-256 twins.
 *
 * Every annotation but the bare note, the hidden state reply and the pop-ups draws itself from
 * its normal appearance stream, and the text markups lie over whole words of the page's own
 * text. A free text's /C is its background, so one without a background has no /C.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { PDFDocument, StandardFonts } from 'pdf-lib'
import { format, resolveConfig } from 'prettier'

import { AES_256, writeEncryptedTwin } from './encrypt-file'
import { manifestPath, out } from './generate-paths'

import type { FixtureMeta } from './index'
import type { FixtureName } from './urls'

const measuring = await PDFDocument.create()
const regular = await measuring.embedFont(StandardFonts.Helvetica)
const bold = await measuring.embedFont(StandardFonts.HelveticaBold)

/** A number as a PDF writes it: at most three decimals, no exponent, no `-0`. */
const num = (v: number) => {
  const r = Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? '0' : String(r)
}
const list = (vs: readonly number[]) => `[${vs.map(num).join(' ')}]`

/** A literal string of ASCII text. */
const lit = (s: string) => `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`

/** Left, bottom, right and top, in PDF user space. */
type Box = [number, number, number, number]
type Point = [number, number]
type Rgb = [number, number, number]

const pad = ([l, b, r, t]: Box, by: number): Box => [l - by, b - by, r + by, t + by]
const bounds = (points: readonly Point[]): Box => [
  Math.min(...points.map((p) => p[0])),
  Math.min(...points.map((p) => p[1])),
  Math.max(...points.map((p) => p[0])),
  Math.max(...points.map((p) => p[1])),
]
const rgb = (c: Rgb, op: 'rg' | 'RG') => `${c.map(num).join(' ')} ${op}`

/** A file being written: object n is bodies[n - 1]. */
class Pdf {
  private readonly bodies: string[] = []

  reserve(): number {
    this.bodies.push('')
    return this.bodies.length
  }

  set(n: number, body: string) {
    this.bodies[n - 1] = body
  }

  add(body: string): number {
    this.bodies.push(body)
    return this.bodies.length
  }

  /** A stream object of ASCII `data`, uncompressed. */
  stream(dict: string, data: string): number {
    return this.add(`<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`)
  }

  bytes(root: number, info: number): Buffer {
    let text = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'
    const offsets: number[] = []
    this.bodies.forEach((body, i) => {
      offsets.push(text.length)
      text += `${i + 1} 0 obj\n${body}\nendobj\n`
    })
    const xref = text.length
    text += `xref\n0 ${this.bodies.length + 1}\n0000000000 65535 f \n`
    for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`
    text += `trailer\n<< /Size ${this.bodies.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\n`
    text += `startxref\n${xref}\n%%EOF\n`
    return Buffer.from(text, 'latin1')
  }
}

const HELVETICA =
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
const HELVETICA_BOLD =
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'

/** A line of the page's own text, in Helvetica (or Helvetica-Bold) with its baseline at y. */
interface TextLine {
  x: number
  y: number
  size: number
  text: string
  bold?: boolean
}

const widthOf = (text: string, size: number, isBold = false) =>
  (isBold ? bold : regular).widthOfTextAtSize(text, size)

/** The content stream that draws `lines`, /F1 Helvetica and /F2 Helvetica-Bold. */
const textContent = (lines: readonly TextLine[]) =>
  lines
    .map(
      (l) =>
        `BT /${l.bold ? 'F2' : 'F1'} ${num(l.size)} Tf ${num(l.x)} ${num(l.y)} Td ${lit(l.text)} Tj ET`
    )
    .join('\n') + '\n'

/**
 * The box of `words`, whole words of `line`, from a little below the descenders to a little above
 * the capitals, as a markup tool sizes it.
 */
function wordsBox(line: TextLine, words: string): Box {
  const at = line.text.indexOf(words)
  const after = line.text[at + words.length]
  if (
    at < 0 ||
    (at > 0 && line.text[at - 1] !== ' ') ||
    (after && !' .,'.includes(after))
  )
    throw new Error(`"${words}" is not whole words of "${line.text}"`)
  const l = line.x + widthOf(line.text.slice(0, at), line.size, line.bold)
  const r = l + widthOf(words, line.size, line.bold)
  return [l, line.y - 0.25 * line.size, r, line.y + 0.9 * line.size]
}

/** A quad in the order most writers use: top left, top right, bottom left, bottom right. */
const quadOf = ([l, b, r, t]: Box) => [l, t, r, t, l, b, r, b]

/** A quad counterclockwise from the bottom left: bottom left, bottom right, top right, top left. */
const quadCounterclockwise = ([l, b, r, t]: Box) => [l, b, r, b, r, t, l, t]

/** The text every page with markups shares: a title and five lines of whole words to mark. */
const TITLE: TextLine = { x: 72, y: 730, size: 18, text: 'A page marked up elsewhere' }
const LINES: TextLine[] = [
  'The quick brown fox jumps over the lazy dog.',
  'Pack my box with five dozen liquor jugs.',
  'How vexingly quick daft zebras jump.',
  'Sphinx of black quartz judge my vow.',
  'Bright vixens jump while dozy fowl quack.',
].map((text, i) => ({ x: 72, y: 690 - i * 26, size: 14, text }))
const [L1, L2, L3, L4, L5] = LINES as [TextLine, TextLine, TextLine, TextLine, TextLine]

/* Drawings, in page space. */

/** Highlight fills, multiplied with the page, from `/GS0`. */
const highlightDraw = (boxes: readonly Box[], color: Rgb) =>
  `/GS0 gs ${rgb(color, 'rg')}\n` +
  boxes
    .map(([l, b, r, t]) => `${num(l)} ${num(b)} ${num(r - l)} ${num(t - b)} re f`)
    .join('\n')
const MULTIPLY = '<< /ExtGState << /GS0 << /Type /ExtGState /BM /Multiply >> >> >>'

const underlineDraw = ([l, b, r]: Box, color: Rgb) =>
  `${rgb(color, 'RG')} 1 w ${num(l)} ${num(b + 1.5)} m ${num(r)} ${num(b + 1.5)} l S`

const strikeDraw = ([l, b, r, t]: Box, color: Rgb) => {
  const y = b + (t - b) * 0.45
  return `${rgb(color, 'RG')} 1 w ${num(l)} ${num(y)} m ${num(r)} ${num(y)} l S`
}

const squigglyDraw = ([l, b, r]: Box, color: Rgb) => {
  const parts = [`${rgb(color, 'RG')} 0.8 w ${num(l)} ${num(b + 1)} m`]
  for (let x = l + 2, up = true; x <= r; x += 2, up = !up)
    parts.push(`${num(x)} ${num(b + (up ? 3 : 1))} l`)
  return `${parts.join(' ')} S`
}

/** A speech-bubble note icon filling `box` (20 x 20). */
const noteDraw = ([l, b, r, t]: Box, fill: Rgb) =>
  [
    `${rgb(fill, 'rg')} 0 G 0.75 w`,
    `${num(l + 1)} ${num(t - 1)} m ${num(r - 1)} ${num(t - 1)} l ${num(r - 1)} ${num(b + 6)} l`,
    `${num(l + 9)} ${num(b + 6)} l ${num(l + 4)} ${num(b + 1)} l ${num(l + 5)} ${num(b + 6)} l`,
    `${num(l + 1)} ${num(b + 6)} l h B`,
    ...[t - 5, t - 9, t - 13].map(
      (y) => `${num(l + 4)} ${num(y)} m ${num(r - 4)} ${num(y)} l S`
    ),
  ].join('\n')

/** An ellipse inside `box`, as four Bézier curves. */
const ellipsePath = ([l, b, r, t]: Box) => {
  const k = 0.5523
  const cx = (l + r) / 2
  const cy = (b + t) / 2
  const rx = (r - l) / 2
  const ry = (t - b) / 2
  const p = (x: number, y: number) => `${num(x)} ${num(y)}`
  return [
    `${p(cx + rx, cy)} m`,
    `${p(cx + rx, cy + k * ry)} ${p(cx + k * rx, cy + ry)} ${p(cx, cy + ry)} c`,
    `${p(cx - k * rx, cy + ry)} ${p(cx - rx, cy + k * ry)} ${p(cx - rx, cy)} c`,
    `${p(cx - rx, cy - k * ry)} ${p(cx - k * rx, cy - ry)} ${p(cx, cy - ry)} c`,
    `${p(cx + k * rx, cy - ry)} ${p(cx + rx, cy - k * ry)} ${p(cx + rx, cy)} c`,
  ].join('\n')
}

/** The two wing points of an arrowhead at `tip`, pointing away from `from`. */
function wings(tip: Point, from: Point, length = 9, half = 4): [Point, Point] {
  const len = Math.hypot(tip[0] - from[0], tip[1] - from[1])
  const dx = (tip[0] - from[0]) / len
  const dy = (tip[1] - from[1]) / len
  const bx = tip[0] - dx * length
  const by = tip[1] - dy * length
  return [
    [bx - dy * half, by + dx * half],
    [bx + dy * half, by - dx * half],
  ]
}
const pt = ([x, y]: Point) => `${num(x)} ${num(y)}`
const openArrow = (tip: Point, from: Point) => {
  const [a, b] = wings(tip, from)
  return `${pt(a)} m ${pt(tip)} l ${pt(b)} l S`
}
/** A closed arrowhead, stroked and filled with the colours in force. */
const closedArrow = (tip: Point, from: Point) => {
  const [a, b] = wings(tip, from)
  return `${pt(a)} m ${pt(tip)} l ${pt(b)} l h B`
}
const polyPath = (points: readonly Point[]) =>
  points.map((p, i) => `${pt(p)} ${i === 0 ? 'm' : 'l'}`).join(' ')

/** The stroke settings: colour, width and dash. */
const strokeSetup = (color: Rgb, width: number, dash: readonly number[] = []) =>
  `${rgb(color, 'RG')} ${num(width)} w [${dash.map(num).join(' ')}] 0 d`

/** Opacity for strokes and fills, from `/GS0`. */
const opacityResources = (opacity: number) =>
  `<< /ExtGState << /GS0 << /Type /ExtGState /CA ${num(opacity)} /ca ${num(opacity)} >> >> >>`

/**
 * A normal appearance for an annotation whose `/Rect` is `rect`, drawing `content` given in page
 * space. With `local`, the form's /BBox starts at 0 0 and the content is moved there, as some
 * writers do; otherwise the /BBox is the /Rect itself.
 */
function appearance(
  pdf: Pdf,
  rect: Box,
  content: string,
  options: { resources?: string; local?: boolean } = {}
): number {
  const [l, b, r, t] = rect
  const resources = options.resources ? ` /Resources ${options.resources}` : ''
  if (options.local)
    return pdf.stream(
      `/Type /XObject /Subtype /Form /BBox ${list([0, 0, r - l, t - b])}${resources}`,
      `1 0 0 1 ${num(-l)} ${num(-b)} cm\n${content}\n`
    )
  return pdf.stream(
    `/Type /XObject /Subtype /Form /FormType 1 /BBox ${list(rect)} /Matrix [1 0 0 1 0 0]${resources}`,
    `${content}\n`
  )
}

/** The page object and its content, Letter size, with /F1 and /F2 to draw its text. */
interface PageFrame {
  pdf: Pdf
  catalog: number
  pages: number
  page: number
  helvetica: number
  helveticaBold: number
}

function startFile(): PageFrame {
  const pdf = new Pdf()
  const catalog = pdf.reserve()
  const pages = pdf.reserve()
  const page = pdf.reserve()
  const helvetica = pdf.add(HELVETICA)
  const helveticaBold = pdf.add(HELVETICA_BOLD)
  pdf.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`)
  return { pdf, catalog, pages, page, helvetica, helveticaBold }
}

function finishFile(
  frame: PageFrame,
  lines: readonly TextLine[],
  annots: readonly string[],
  options: { title: string; catalog?: string; extraContent?: string }
): Buffer {
  const { pdf } = frame
  const contents = pdf.stream('', textContent(lines) + (options.extraContent ?? ''))
  pdf.set(
    frame.page,
    `<< /Type /Page /Parent ${frame.pages} 0 R /MediaBox [0 0 612 792] /Contents ${contents} 0 R /Resources << /Font << /F1 ${frame.helvetica} 0 R /F2 ${frame.helveticaBold} 0 R >> >> /Annots [${annots.join(' ')}] >>`
  )
  pdf.set(
    frame.catalog,
    `<< /Type /Catalog /Pages ${frame.pages} 0 R ${options.catalog ?? ''}>>`
  )
  const info = pdf.add(`<< /Title ${lit(options.title)} /Producer (Inkbar fixtures) >>`)
  return pdf.bytes(frame.catalog, info)
}

const ref = (n: number) => `${n} 0 R`

const entries: Partial<Record<FixtureName, FixtureMeta>> = {}

function write(name: FixtureName, bytes: Buffer, meta: Omit<FixtureMeta, 'file'>) {
  writeFileSync(join(out, `${name}.pdf`), bytes)
  entries[name] = { file: `${name}.pdf`, ...meta }
}

/** The colours the fixtures use. */
const YELLOW: Rgb = [1, 0.9, 0]
const BLUE: Rgb = [0, 0.3, 0.8]
const RED: Rgb = [0.85, 0.1, 0.1]
const GREEN: Rgb = [0.1, 0.6, 0.2]
const PURPLE: Rgb = [0.5, 0.2, 0.7]
const ORANGE: Rgb = [0.95, 0.5, 0.1]
const NAVY: Rgb = [0.1, 0.1, 0.5]
const BLACK: Rgb = [0, 0, 0]
const PALE_YELLOW: Rgb = [1, 1, 0.8]
const PALE_BLUE: Rgb = [0.85, 0.9, 1]
const PALE_PURPLE: Rgb = [0.92, 0.88, 1]

/** Where each kind of annotation sits on the pages of `other-a` and `other-b`. */
const PLACES = {
  highlight: wordsBox(L1, 'quick brown'),
  underline: wordsBox(L2, 'five dozen'),
  strikeOut: wordsBox(L3, 'daft zebras'),
  squiggly: wordsBox(L4, 'black quartz'),
  redact: wordsBox(L5, 'dozy fowl'),
  note: [480, 676, 500, 696] as Box,
  textBox: [72, 490, 272, 540] as Box,
  typewriter: [320, 440, 560, 462] as Box,
  callout: {
    rect: [320, 470, 560, 550] as Box,
    box: [380, 500, 550, 540] as Box,
    leader: [
      [326, 476],
      [350, 520],
      [380, 520],
    ] as Point[],
  },
  square: [72, 340, 192, 430] as Box,
  circle: [220, 340, 340, 430] as Box,
  line: [
    [370, 360],
    [540, 420],
  ] as [Point, Point],
  polygon: [
    [90, 200],
    [170, 300],
    [250, 220],
    [180, 170],
  ] as Point[],
  polyline: [
    [300, 200],
    [360, 290],
    [420, 190],
    [500, 280],
  ] as Point[],
  ink: [
    [
      [90, 100],
      [120, 130],
      [150, 95],
      [180, 135],
      [210, 100],
    ],
    [
      [230, 80],
      [260, 120],
      [290, 80],
    ],
  ] as Point[][],
}

/**
 * Rich text as a desktop editor writes it: an XHTML body whose one paragraph holds `text`, in
 * the one style its body gives.
 */
const RC_STYLE =
  'font-size:12.0pt;text-align:left;color:#000000;font-weight:normal;font-style:normal;font-family:Helvetica,sans-serif;font-stretch:normal'
const plainRichText = (text: string) =>
  `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:spec="2.0.2" style="${RC_STYLE}"><p dir="ltr">${text}</p></body>`
const DEFAULT_STYLE = 'font: Helvetica,sans-serif 12.0pt; text-align:left; color:#000000'
/**
 * The other one-style form: the text in a single span inside the paragraph, the style on the
 * span, and the writer's API version beside the spec version on the body.
 */
const spanRichText = (text: string) =>
  `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Editor:23.6.0" xfa:spec="2.0.2"><p dir="ltr"><span style="${RC_STYLE}">${text}</span></p></body>`

/**
 * `other-a`: every annotation as a desktop editor that writes pop-ups, rich text and `/NM` would
 * write it. Each markup has /NM, /T, /Subj, /CreationDate, /M, /Contents, /RC with that text in
 * one style, and a /Popup listed after it on the page; free text and lines have /IT; shapes have
 * /BS (dashed on the square, polygon and polyline), /IC, /CA and /RD where ISO gives them.
 */
function buildOtherA(): Buffer {
  const frame = startFile()
  const { pdf, page } = frame
  const annots: string[] = []
  let count = 0
  const nm = () => `5f0c2a9e-31d4-4b7a-9e62-${String(++count).padStart(12, '0')}`

  /** Writes one markup and its pop-up, the pop-up's box beside the page's right edge. */
  const markup = (
    subtype: string,
    subject: string,
    rect: Box,
    contents: string,
    keys: string,
    ap: number,
    options: { flags?: number; richText?: string } = {}
  ) => {
    const self = pdf.reserve()
    const popupTop = Math.min(rect[3], 780)
    const popup = pdf.add(
      `<< /Type /Annot /Subtype /Popup /Rect ${list([612, popupTop - 120, 792, popupTop])} /Parent ${ref(self)} /P ${ref(page)} /Open false /F 28 >>`
    )
    pdf.set(
      self,
      `<< /Type /Annot /Subtype /${subtype} /Rect ${list(rect)} /P ${ref(page)} /F ${options.flags ?? 4} /NM ${lit(nm())} /T (Reviewer) /Subj ${lit(subject)} /CreationDate (D:20261201093000Z) /M (D:20261201093512Z) /Contents ${lit(contents)} /RC ${lit(options.richText ?? plainRichText(contents))} ${keys} /Popup ${ref(popup)} /AP << /N ${ref(ap)} >> >>`
    )
    annots.push(ref(self), ref(popup))
    return self
  }

  const markupRect = (box: Box) => pad(box, 1)

  // Text markups.
  {
    const box = PLACES.highlight
    const rect = markupRect(box)
    const ap = appearance(pdf, rect, highlightDraw([box], YELLOW), {
      resources: MULTIPLY,
    })
    markup(
      'Highlight',
      'Highlight',
      rect,
      'Worth keeping',
      `/C ${list(YELLOW)} /CA 1 /QuadPoints ${list(quadOf(box))}`,
      ap
    )
  }
  {
    const box = PLACES.underline
    const rect = markupRect(box)
    const ap = appearance(pdf, rect, underlineDraw(box, BLUE))
    markup(
      'Underline',
      'Underline',
      rect,
      'Check this figure',
      `/C ${list(BLUE)} /CA 1 /QuadPoints ${list(quadOf(box))}`,
      ap
    )
  }
  {
    const box = PLACES.strikeOut
    const rect = markupRect(box)
    const ap = appearance(pdf, rect, strikeDraw(box, RED))
    markup(
      'StrikeOut',
      'Cross-Out',
      rect,
      'Remove these words',
      `/C ${list(RED)} /CA 1 /QuadPoints ${list(quadOf(box))}`,
      ap
    )
  }
  {
    const box = PLACES.squiggly
    const rect = markupRect(box)
    const ap = appearance(pdf, rect, squigglyDraw(box, GREEN))
    markup(
      'Squiggly',
      'Squiggly',
      rect,
      'Spelling?',
      `/C ${list(GREEN)} /CA 1 /QuadPoints ${list(quadOf(box))}`,
      ap
    )
  }
  {
    const box = PLACES.redact
    const rect = markupRect(box)
    const [l, b, r, t] = box
    const ap = appearance(
      pdf,
      rect,
      `${rgb(RED, 'RG')} 1 w ${num(l)} ${num(b)} ${num(r - l)} ${num(t - b)} re S`
    )
    markup(
      'Redact',
      'Redact',
      rect,
      'Private name',
      `/C ${list(RED)} /IC ${list(BLACK)} /QuadPoints ${list(quadOf(box))}`,
      ap
    )
  }

  // A note, and a reply to it with its own pop-up, drawn where the note is.
  {
    const rect = PLACES.note
    const note = markup(
      'Text',
      'Sticky Note',
      rect,
      'Please confirm the date',
      `/C ${list(YELLOW)} /CA 1 /Name /Comment /Open false`,
      appearance(pdf, rect, noteDraw(rect, YELLOW)),
      { flags: 28 }
    )
    markup(
      'Text',
      'Sticky Note',
      rect,
      'Confirmed for the third',
      `/IRT ${ref(note)} /C ${list(YELLOW)} /CA 1 /Name /Comment /Open false`,
      appearance(pdf, rect, noteDraw(rect, YELLOW)),
      { flags: 28 }
    )
  }

  // A text box with a background, a callout without one, and typewriter text. A free text's
  // /C is its background, so one with no background has no /C; /DA gives the text colour with
  // `rg` and the border colour with `RG`.
  const fonts = `<< /Font << /Helv ${ref(frame.helvetica)} >> >>`
  {
    const rect = PLACES.textBox
    const [l, b, r, t] = rect
    const text = 'Approved for the second draft'
    const ap = appearance(
      pdf,
      rect,
      [
        `${strokeSetup(RED, 1)} ${rgb(PALE_YELLOW, 'rg')} ${num(l + 0.5)} ${num(b + 0.5)} ${num(r - l - 1)} ${num(t - b - 1)} re B`,
        `BT /Helv 12 Tf ${rgb(BLACK, 'rg')} ${num(l + 4)} ${num(t - 16)} Td ${lit(text)} Tj ET`,
      ].join('\n'),
      { resources: fonts }
    )
    markup(
      'FreeText',
      'Text Box',
      rect,
      text,
      `/IT /FreeText /C ${list(PALE_YELLOW)} /DA (${rgb(RED, 'RG')} 0 0 0 rg /Helv 12 Tf) /DS ${lit(DEFAULT_STYLE)} /Q 0 /BS << /Type /Border /W 1 /S /S >> /RD [0 0 0 0]`,
      ap
    )
  }
  {
    const { rect, box, leader } = PLACES.callout
    const [l, b, r, t] = box
    const text = 'Move this line up'
    const tip = leader[0] as Point
    const ap = appearance(
      pdf,
      rect,
      [
        `${strokeSetup(BLUE, 1)} ${num(l + 0.5)} ${num(b + 0.5)} ${num(r - l - 1)} ${num(t - b - 1)} re S`,
        `${polyPath(leader)} S`,
        openArrow(tip, leader[1] as Point),
        `BT /Helv 12 Tf ${rgb(BLACK, 'rg')} ${num(l + 4)} ${num(t - 16)} Td ${lit(text)} Tj ET`,
      ].join('\n'),
      { resources: fonts }
    )
    // /RD is the left, top, right and bottom differences, in that order.
    const fringe = [l - rect[0], rect[3] - t, rect[2] - r, b - rect[1]]
    markup(
      'FreeText',
      'Callout',
      rect,
      text,
      `/IT /FreeTextCallout /DA (${rgb(BLUE, 'RG')} 0 0 0 rg /Helv 12 Tf) /DS ${lit(DEFAULT_STYLE)} /Q 0 /CL ${list(leader.flat())} /LE /OpenArrow /BS << /Type /Border /W 1 /S /S >> /RD ${list(fringe)}`,
      ap
    )
  }
  {
    const rect = PLACES.typewriter
    const text = 'Typed straight onto the page'
    const ap = appearance(
      pdf,
      rect,
      `BT /Helv 12 Tf ${rgb(NAVY, 'rg')} ${num(rect[0] + 2)} ${num(rect[1] + 6)} Td ${lit(text)} Tj ET`,
      { resources: fonts }
    )
    markup(
      'FreeText',
      'Typewriter',
      rect,
      text,
      `/IT /FreeTextTypeWriter /DA (${rgb(NAVY, 'rg')} /Helv 12 Tf) /DS ${lit(DEFAULT_STYLE.replace('#000000', '#1A1A80'))} /Q 0`,
      ap
    )
  }

  // Shapes.
  {
    const rect = PLACES.square
    const w = 2
    const [l, b, r, t] = pad(rect, -w / 2)
    const ap = appearance(
      pdf,
      rect,
      `/GS0 gs ${strokeSetup(RED, w, [4, 2])} ${rgb(PALE_YELLOW, 'rg')} ${num(l)} ${num(b)} ${num(r - l)} ${num(t - b)} re B`,
      { resources: opacityResources(0.7) }
    )
    markup(
      'Square',
      'Rectangle',
      rect,
      'Box around the figure',
      `/C ${list(RED)} /IC ${list(PALE_YELLOW)} /CA 0.7 /BS << /Type /Border /W ${w} /S /D /D [4 2] >> /RD [1 1 1 1]`,
      ap,
      { richText: spanRichText('Box around the figure') }
    )
  }
  {
    const rect = PLACES.circle
    const w = 2
    const ap = appearance(
      pdf,
      rect,
      `/GS0 gs ${strokeSetup(BLUE, w)} ${rgb(PALE_BLUE, 'rg')} ${ellipsePath(pad(rect, -w / 2))} B`,
      { resources: opacityResources(0.8) }
    )
    markup(
      'Circle',
      'Oval',
      rect,
      'Ring this',
      `/C ${list(BLUE)} /IC ${list(PALE_BLUE)} /CA 0.8 /BS << /Type /Border /W ${w} /S /S >> /RD [1 1 1 1]`,
      ap
    )
  }
  {
    const [from, to] = PLACES.line
    const rect = pad(bounds([from, to]), 10)
    const ap = appearance(
      pdf,
      rect,
      `${strokeSetup(GREEN, 2)} ${rgb(GREEN, 'rg')} ${pt(from)} m ${pt(to)} l S\n${closedArrow(to, from)}`
    )
    markup(
      'Line',
      'Arrow',
      rect,
      'Points at the total',
      `/IT /LineArrow /L ${list([...from, ...to])} /LE [/None /ClosedArrow] /C ${list(GREEN)} /IC ${list(GREEN)} /CA 1 /BS << /Type /Border /W 2 /S /S >>`,
      ap
    )
  }
  {
    const points = PLACES.polygon
    const rect = pad(bounds(points), 2)
    const ap = appearance(
      pdf,
      rect,
      `/GS0 gs ${strokeSetup(PURPLE, 2, [6, 3])} ${rgb(PALE_PURPLE, 'rg')} ${polyPath(points)} h B`,
      { resources: opacityResources(0.9) }
    )
    markup(
      'Polygon',
      'Polygon',
      rect,
      'This area',
      `/Vertices ${list(points.flat())} /C ${list(PURPLE)} /IC ${list(PALE_PURPLE)} /CA 0.9 /BS << /Type /Border /W 2 /S /D /D [6 3] >>`,
      ap
    )
  }
  {
    const points = PLACES.polyline
    const rect = pad(bounds(points), 2)
    const ap = appearance(
      pdf,
      rect,
      `${strokeSetup(ORANGE, 2, [3, 3])} ${polyPath(points)} S`
    )
    markup(
      'PolyLine',
      'Polygonal Line',
      rect,
      'Follow this path',
      `/Vertices ${list(points.flat())} /C ${list(ORANGE)} /CA 1 /BS << /Type /Border /W 2 /S /D /D [3 3] >>`,
      ap
    )
  }
  {
    const strokes = PLACES.ink
    const rect = pad(bounds(strokes.flat()), 3)
    const ap = appearance(
      pdf,
      rect,
      `/GS0 gs ${strokeSetup(NAVY, 3)} 1 J 1 j\n${strokes.map((s) => `${polyPath(s)} S`).join('\n')}`,
      { resources: opacityResources(0.9) }
    )
    markup(
      'Ink',
      'Pencil',
      rect,
      'Signed off',
      `/InkList [${strokes.map((s) => list(s.flat())).join(' ')}] /C ${list(NAVY)} /CA 0.9 /BS << /Type /Border /W 3 /S /S >>`,
      ap
    )
  }

  return finishFile(frame, [TITLE, ...LINES], annots, {
    title: 'Marked up in a desktop editor',
  })
}

/** The prefix of the private keys `other-b` writes. Made up: no real program's. */
const PRIVATE = 'XVWR'

/**
 * `other-b`: every annotation as a viewer that writes private vendor-prefixed keys and /Border
 * arrays would write it: no pop-ups, no /NM, appearances whose /BBox starts at 0 0, and a note
 * with no appearance at all.
 */
function buildOtherB(): Buffer {
  const frame = startFile()
  const { pdf, page } = frame
  const annots: string[] = []
  let count = 0

  const annot = (
    subtype: string,
    rect: Box,
    contents: string,
    keys: string,
    ap: number | undefined
  ) => {
    count++
    const look = ap === undefined ? '' : ` /AP << /N ${ref(ap)} >>`
    annots.push(
      ref(
        pdf.add(
          `<< /Type /Annot /Subtype /${subtype} /Rect ${list(rect)} /P ${ref(page)} /F 4 /T (Reviewer) /Subj ${lit(subtype)} /CreationDate (D:20261202101500+01'00') /M (D:20261202101742+01'00') /Contents ${lit(contents)} ${keys} /${PRIVATE}_Version (11.2) /${PRIVATE}_Order ${count}${look} >>`
        )
      )
    )
  }
  const local = (rect: Box, content: string, resources?: string) =>
    appearance(pdf, rect, content, { local: true, ...(resources ? { resources } : {}) })

  for (const [subtype, box, color, draw, text] of [
    [
      'Highlight',
      PLACES.highlight,
      YELLOW,
      (b: Box, c: Rgb) => highlightDraw([b], c),
      'Key phrase',
    ],
    ['Underline', PLACES.underline, BLUE, underlineDraw, 'Number to check'],
    ['StrikeOut', PLACES.strikeOut, RED, strikeDraw, 'Cut'],
    ['Squiggly', PLACES.squiggly, GREEN, squigglyDraw, 'Typo'],
  ] as const) {
    const rect = pad(box, 1)
    const ap = local(
      rect,
      draw(box, color),
      subtype === 'Highlight' ? MULTIPLY : undefined
    )
    annot(
      subtype,
      rect,
      text,
      `/C ${list(color)} /QuadPoints ${list(quadOf(box))} /Border [0 0 1]`,
      ap
    )
  }
  {
    const box = PLACES.redact
    const rect = pad(box, 1)
    const [l, b, r, t] = box
    const ap = local(
      rect,
      `${rgb(RED, 'RG')} 1 w ${num(l)} ${num(b)} ${num(r - l)} ${num(t - b)} re S`
    )
    annot(
      'Redact',
      rect,
      'Name to remove',
      `/C ${list(RED)} /IC ${list(BLACK)} /QuadPoints ${list(quadOf(box))} /Border [0 0 1]`,
      ap
    )
  }

  // The note has no appearance: a reader draws its icon from /Name.
  annot(
    'Text',
    PLACES.note,
    'See the appendix',
    `/C ${list(YELLOW)} /Name /Note /Open false`,
    undefined
  )

  const fonts = `<< /Font << /Helv ${ref(frame.helvetica)} >> >>`
  {
    const rect = PLACES.textBox
    const [l, b, r, t] = rect
    const text = 'Typed in a viewer'
    const ap = local(
      rect,
      [
        `${strokeSetup(BLACK, 1)} ${num(l + 0.5)} ${num(b + 0.5)} ${num(r - l - 1)} ${num(t - b - 1)} re S`,
        `BT /Helv 11 Tf ${rgb(NAVY, 'rg')} ${num(l + 4)} ${num(t - 15)} Td ${lit(text)} Tj ET`,
      ].join('\n'),
      fonts
    )
    annot(
      'FreeText',
      rect,
      text,
      `/DA (0 G 0.1 0.1 0.5 rg /Helv 11 Tf) /Q 0 /Border [0 0 1]`,
      ap
    )
  }
  {
    const rect = PLACES.square
    const [l, b, r, t] = pad(rect, -1)
    const ap = local(
      rect,
      `${strokeSetup(RED, 2, [3, 3])} ${rgb(PALE_YELLOW, 'rg')} ${num(l)} ${num(b)} ${num(r - l)} ${num(t - b)} re B`
    )
    annot(
      'Square',
      rect,
      'Boxed',
      `/C ${list(RED)} /IC ${list(PALE_YELLOW)} /Border [0 0 2 [3 3]]`,
      ap
    )
  }
  {
    const rect = PLACES.circle
    const ap = local(rect, `${strokeSetup(BLUE, 2)} ${ellipsePath(pad(rect, -1))} S`)
    annot('Circle', rect, 'Circled', `/C ${list(BLUE)} /Border [0 0 2]`, ap)
  }
  {
    const [from, to] = PLACES.line
    const rect = pad(bounds([from, to]), 10)
    const ap = local(
      rect,
      `${strokeSetup(GREEN, 1)} ${pt(from)} m ${pt(to)} l S\n${openArrow(to, from)}`
    )
    annot(
      'Line',
      rect,
      'This one',
      `/L ${list([...from, ...to])} /LE [/None /OpenArrow] /C ${list(GREEN)} /Border [0 0 1]`,
      ap
    )
  }
  {
    const points = PLACES.polygon
    const rect = pad(bounds(points), 2)
    const ap = local(rect, `${strokeSetup(PURPLE, 2)} ${polyPath(points)} h S`)
    annot(
      'Polygon',
      rect,
      'Region',
      `/Vertices ${list(points.flat())} /C ${list(PURPLE)} /Border [0 0 2]`,
      ap
    )
  }
  {
    const points = PLACES.polyline
    const rect = pad(bounds(points), 2)
    const ap = local(rect, `${strokeSetup(ORANGE, 2, [4, 2])} ${polyPath(points)} S`)
    annot(
      'PolyLine',
      rect,
      'Route',
      `/Vertices ${list(points.flat())} /C ${list(ORANGE)} /Border [0 0 2 [4 2]]`,
      ap
    )
  }
  {
    const strokes = PLACES.ink
    const rect = pad(bounds(strokes.flat()), 3)
    const ap = local(
      rect,
      `${strokeSetup(NAVY, 3)} 1 J 1 j\n${strokes.map((s) => `${polyPath(s)} S`).join('\n')}`
    )
    annot(
      'Ink',
      rect,
      'Initials',
      `/InkList [${strokes.map((s) => list(s.flat())).join(' ')}] /C ${list(NAVY)} /Border [0 0 3] /${PRIVATE}:Name (Reviewer's pen)`,
      ap
    )
  }

  return finishFile(frame, [TITLE, ...LINES], annots, { title: 'Marked up in a viewer' })
}

/**
 * `other-c`: annotations as a browser's built-in viewer that writes only required keys and an
 * appearance would write them: /Type, /Subtype, /Rect, /C (but on the free text, which has no
 * background), the geometry (and /DA on the free text, /BS /W on ink), /AP, and nothing more. Highlights write their /QuadPoints
 * counterclockwise from the bottom left; the second spans two lines.
 */
function buildOtherC(): Buffer {
  const frame = startFile()
  const { pdf } = frame
  const annots: string[] = []
  const add = (body: string) => annots.push(ref(pdf.add(body)))

  {
    const box = wordsBox(L1, 'lazy dog')
    const rect = pad(box, 1)
    const ap = appearance(pdf, rect, highlightDraw([box], YELLOW), {
      resources: MULTIPLY,
    })
    add(
      `<< /Type /Annot /Subtype /Highlight /Rect ${list(rect)} /C ${list(YELLOW)} /QuadPoints ${list(quadCounterclockwise(box))} /AP << /N ${ref(ap)} >> >>`
    )
  }
  {
    const boxes = [wordsBox(L2, 'liquor'), wordsBox(L3, 'How vexingly')]
    const rect = pad(
      bounds(
        boxes.flatMap(
          ([l, b, r, t]) =>
            [
              [l, b],
              [r, t],
            ] as Point[]
        )
      ),
      1
    )
    const ap = appearance(
      pdf,
      rect,
      highlightDraw(boxes, PALE_BLUE.map((c) => c * 0.9) as Rgb),
      {
        resources: MULTIPLY,
      }
    )
    add(
      `<< /Type /Annot /Subtype /Highlight /Rect ${list(rect)} /C ${list(PALE_BLUE.map((c) => c * 0.9))} /QuadPoints ${list(boxes.flatMap(quadCounterclockwise))} /AP << /N ${ref(ap)} >> >>`
    )
  }
  for (const [strokes, color, width] of [
    [PLACES.ink, RED, 2],
    [
      [
        [
          [340, 330],
          [380, 380],
          [420, 340],
          [460, 390],
          [500, 345],
        ],
      ],
      BLUE,
      4,
    ],
  ] as [Point[][], Rgb, number][]) {
    const rect = pad(bounds(strokes.flat()), width)
    const ap = appearance(
      pdf,
      rect,
      `${strokeSetup(color, width)} 1 J 1 j\n${strokes.map((s) => `${polyPath(s)} S`).join('\n')}`
    )
    add(
      `<< /Type /Annot /Subtype /Ink /Rect ${list(rect)} /C ${list(color)} /BS << /W ${width} >> /InkList [${strokes.map((s) => list(s.flat())).join(' ')}] /AP << /N ${ref(ap)} >> >>`
    )
  }
  {
    const rect: Box = [72, 470, 300, 500]
    const text = 'Added in a browser'
    const ap = appearance(
      pdf,
      rect,
      `BT /Helv 14 Tf ${rgb(BLACK, 'rg')} ${num(rect[0] + 2)} ${num(rect[1] + 9)} Td ${lit(text)} Tj ET`,
      { resources: `<< /Font << /Helv ${ref(frame.helvetica)} >> >>` }
    )
    add(
      `<< /Type /Annot /Subtype /FreeText /Rect ${list(rect)} /Contents ${lit(text)} /DA (/Helv 14 Tf 0 0 0 rg) /AP << /N ${ref(ap)} >> >>`
    )
  }

  return finishFile(frame, [TITLE, ...LINES], annots, { title: 'Marked up in a browser' })
}

/**
 * `other-d`: a highlight, an ink drawing and a free text as a browser-based editor would write
 * them: each with /F 4, /CreationDate, /M, /Border [0 0 0] and a /Rotate 0 entry (not an ISO
 * 32000 key, but written in practice), /CA on the highlight and the ink, and an appearance.
 */
function buildOtherD(): Buffer {
  const frame = startFile()
  const { pdf } = frame
  const annots: string[] = []
  const add = (body: string) => annots.push(ref(pdf.add(body)))
  const common =
    "/Type /Annot /F 4 /CreationDate (D:20261202150000+00'00') /M (D:20261202150512+00'00') /Border [0 0 0] /Rotate 0"

  {
    const box = wordsBox(L2, 'box with')
    const rect = pad(box, 1)
    const ap = appearance(pdf, rect, highlightDraw([box], YELLOW), {
      resources: MULTIPLY,
    })
    add(
      `<< ${common} /Subtype /Highlight /Rect ${list(rect)} /C ${list(YELLOW)} /CA 1 /QuadPoints ${list(quadOf(box))} /AP << /N ${ref(ap)} >> >>`
    )
  }
  {
    const strokes: Point[][] = [
      [
        [330, 300],
        [370, 350],
        [410, 310],
        [450, 360],
        [490, 315],
      ],
    ]
    const rect = pad(bounds(strokes.flat()), 3)
    const ap = appearance(
      pdf,
      rect,
      `/GS0 gs ${strokeSetup(GREEN, 3)} 1 J 1 j\n${strokes.map((st) => `${polyPath(st)} S`).join('\n')}`,
      { resources: opacityResources(0.8) }
    )
    add(
      `<< ${common} /Subtype /Ink /Rect ${list(rect)} /C ${list(GREEN)} /CA 0.8 /BS << /W 3 >> /InkList [${strokes.map((st) => list(st.flat())).join(' ')}] /AP << /N ${ref(ap)} >> >>`
    )
  }
  {
    const rect: Box = [72, 470, 280, 490]
    const text = 'Noted in a web editor'
    const ap = appearance(
      pdf,
      rect,
      `BT /Helv 12 Tf ${rgb(BLACK, 'rg')} ${num(rect[0] + 2)} ${num(rect[1] + 5)} Td ${lit(text)} Tj ET`,
      { resources: `<< /Font << /Helv ${ref(frame.helvetica)} >> >>` }
    )
    add(
      `<< ${common} /Subtype /FreeText /Rect ${list(rect)} /Contents ${lit(text)} /DA (/Helv 12 Tf 0 0 0 rg) /AP << /N ${ref(ap)} >> >>`
    )
  }

  return finishFile(frame, [TITLE, ...LINES], annots, {
    title: 'Marked up in a web editor',
  })
}

/**
 * The reasons a file annotation stays locked that a small file can show, each the `/NM` and the
 * `/T` of one annotation of `other-locked`, in the order of its `/Annots`. A page whose annotation report was cut short is a reason too; it
 * needs a page past the report's limits, so it has no annotation here.
 */
const LOCK_REASONS = {
  'private-key': 'a Square with /InventedKey, a key no reader knows',
  'rich-text': 'a FreeText whose /RC has two spans, one bold and one not',
  measure: 'a Line with /Measure',
  cloud: 'a Square with a cloud border, /BE << /S /C /I 1 >>',
  leader: 'a Line with leader lines and a caption, /LL, /LLE and /Cap true',
  intent: 'a Line with /IT /LineDimension',
  'optional-content': 'a Square in an optional content group, /OC',
  'two-states': 'a Square whose /AP /N holds two states, /On and /Off, with /AS /On',
  'read-only': 'a Circle flagged ReadOnly (/F 68)',
  locked: 'a Square flagged Locked (/F 132)',
  'locked-contents': 'a FreeText flagged LockedContents (/F 516)',
  direct: 'a Square written inline in /Annots, a direct object',
  'unknown-ending': 'a Line with /LE [/Wavy /None], an ending Inkbar cannot draw',
  'beveled-border': 'a Square with /BS /S /B',
  'interior-differs':
    'a Line whose /IC (red) differs from its /C (blue), with a closed arrow',
  'opacity-out-of-range': 'a Square with /CA 1.5',
  'wide-border': 'a Square 60 by 40 with /BS /W 24, wider than half its height',
  'polygon-cloud':
    'a Polygon with a cloud border, /BE << /S /C /I 1 >>, and /IT /PolygonCloud',
  'polyline-dimension': 'a PolyLine with /Measure and /IT /PolyLineDimension',
} as const

type LockReason = keyof typeof LOCK_REASONS

/** `other-locked`: one annotation for each of `LOCK_REASONS`, each in a cell of its own. */
function buildOtherLocked(): Buffer {
  const frame = startFile()
  const { pdf, page } = frame
  const annots: string[] = []
  const labels: TextLine[] = [
    {
      x: 40,
      y: 760,
      size: 14,
      text: 'Annotations another program wrote that stay locked',
    },
  ]
  const fonts = `<< /Font << /Helv ${ref(frame.helvetica)} /HeBo ${ref(frame.helveticaBold)} >> >>`
  const ocg = pdf.add('<< /Type /OCG /Name (Review marks) >>')

  const reasons = Object.keys(LOCK_REASONS) as LockReason[]
  /** The drawing area of the cell of `reason`: three columns, 180 by 100 points each. */
  const cell = (reason: LockReason): Box => {
    const i = reasons.indexOf(reason)
    const x = 40 + (i % 3) * 180
    const top = 735 - Math.floor(i / 3) * 100
    labels.push({ x, y: top - 95, size: 9, text: reason })
    order.push(reason)
    return [x, top - 85, x + 160, top]
  }

  const base = (
    reason: LockReason,
    subtype: string,
    rect: Box,
    flags = 4,
    contents: string = LOCK_REASONS[reason]
  ) =>
    `/Type /Annot /Subtype /${subtype} /Rect ${list(rect)} /P ${ref(page)} /F ${flags} /NM ${lit(reason)} /T ${lit(reason)} /M (D:20261203120000Z) /Contents ${lit(contents)}`

  /** The reasons in the order their annotations are listed, checked against the table. */
  const order: LockReason[] = []
  const add = (body: string) => annots.push(ref(pdf.add(body)))

  /** A square in the middle of the cell, drawn with `draw` (in page space) or a plain outline. */
  const square = (
    reason: LockReason,
    options: {
      flags?: number
      color?: Rgb
      width?: number
      style?: string
      keys?: string
      draw?: (box: Box) => string
      resources?: string
      inline?: boolean
      size?: [number, number]
      appearance?: (rect: Box) => string
    } = {}
  ) => {
    const [l, b, r, t] = cell(reason)
    const [w, h] = options.size ?? [100, 60]
    const cx = (l + r) / 2
    const cy = (b + t) / 2
    const rect: Box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]
    const color = options.color ?? RED
    const width = options.width ?? 2
    const inner = pad(rect, -width / 2)
    const draw =
      options.draw ??
      ((box: Box) =>
        `${strokeSetup(color, width)} ${num(box[0])} ${num(box[1])} ${num(box[2] - box[0])} ${num(box[3] - box[1])} re S`)
    const look =
      options.appearance?.(rect) ??
      `/AP << /N ${ref(appearance(pdf, rect, draw(inner), options.resources ? { resources: options.resources } : {}))} >>`
    const body = `<< ${base(reason, 'Square', rect, options.flags)} /C ${list(color)} /BS << /W ${num(width)} /S /${options.style ?? 'S'} >> ${options.keys ?? ''} ${look} >>`
    if (options.inline) annots.push(body)
    else add(body)
  }

  /** A line across the cell, from left to right and a little up. */
  const line = (
    reason: LockReason,
    options: {
      keys?: string
      color?: Rgb
      draw?: (from: Point, to: Point) => string
    } = {}
  ) => {
    const [l, b, r, t] = cell(reason)
    const from: Point = [l + 20, (b + t) / 2 - 10]
    const to: Point = [r - 20, (b + t) / 2 + 10]
    const color = options.color ?? BLUE
    const rect: Box = [l, b, r, t]
    const draw = options.draw ?? ((f: Point, e: Point) => `${pt(f)} m ${pt(e)} l S`)
    const ap = appearance(pdf, rect, `${strokeSetup(color, 2)}\n${draw(from, to)}`, {
      resources: fonts,
    })
    add(
      `<< ${base(reason, 'Line', rect)} /L ${list([...from, ...to])} /C ${list(color)} /BS << /W 2 /S /S >> ${options.keys ?? ''} /AP << /N ${ref(ap)} >> >>`
    )
  }

  /** A free text box filling the middle of the cell. */
  const freeText = (
    reason: LockReason,
    options: { flags?: number; keys?: string; text: string; draw?: (box: Box) => string }
  ) => {
    const [l, b, r, t] = cell(reason)
    const rect: Box = [l + 5, b + 25, r - 5, t - 25]
    const draw =
      options.draw ??
      (([x0, , , y1]: Box) =>
        `BT /Helv 12 Tf ${rgb(BLACK, 'rg')} ${num(x0 + 4)} ${num(y1 - 16)} Td ${lit(options.text)} Tj ET`)
    const ap = appearance(
      pdf,
      rect,
      `${strokeSetup(BLACK, 1)} ${num(rect[0] + 0.5)} ${num(rect[1] + 0.5)} ${num(rect[2] - rect[0] - 1)} ${num(rect[3] - rect[1] - 1)} re S\n${draw(rect)}`,
      { resources: fonts }
    )
    add(
      `<< ${base(reason, 'FreeText', rect, options.flags, options.text)} /DA (/Helv 12 Tf 0 0 0 rg) /BS << /W 1 /S /S >> ${options.keys ?? ''} /AP << /N ${ref(ap)} >> >>`
    )
  }

  square('private-key', { keys: '/InventedKey (a value no reader knows)' })

  freeText('rich-text', {
    text: 'Bold and plain',
    keys: `/DS ${lit(DEFAULT_STYLE)} /RC ${lit(
      `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:spec="2.0.2" style="${RC_STYLE}"><p dir="ltr"><span style="font-weight:bold">Bold</span><span style="font-weight:normal"> and plain</span></p></body>`
    )}`,
    draw: ([x0, , , y1]) =>
      `BT ${rgb(BLACK, 'rg')} /HeBo 12 Tf ${num(x0 + 4)} ${num(y1 - 16)} Td (Bold) Tj /Helv 12 Tf ( and plain) Tj ET`,
  })

  line('measure', {
    keys: '/Measure << /Type /Measure /Subtype /RL /R (1 in = 1 in) /X [<< /Type /NumberFormat /U (in) /C 0.0139 /D 100 >>] /D [<< /Type /NumberFormat /U (in) /C 1 /D 100 >>] /A [<< /Type /NumberFormat /U (sq in) /C 1 /D 100 >>] >>',
  })

  square('cloud', {
    keys: '/BE << /S /C /I 1 >> /RD [5 5 5 5]',
    draw: ([l, b, r, t]) => {
      // Scallops along each edge, 5 pt across, bulging outward.
      const arcs: string[] = []
      const step = 10
      const bump = (x: number, y: number) => {
        const k = 0.5523 * 5
        return `${num(x + 5)} ${num(y)} m ${num(x + 5)} ${num(y + k)} ${num(x + k)} ${num(y + 5)} ${num(x)} ${num(y + 5)} c ${num(x - k)} ${num(y + 5)} ${num(x - 5)} ${num(y + k)} ${num(x - 5)} ${num(y)} c ${num(x - 5)} ${num(y - k)} ${num(x - k)} ${num(y - 5)} ${num(x)} ${num(y - 5)} c ${num(x + k)} ${num(y - 5)} ${num(x + 5)} ${num(y - k)} ${num(x + 5)} ${num(y)} c S`
      }
      const il = l + 5
      const ib = b + 5
      const ir = r - 5
      const it = t - 5
      for (let x = il; x <= ir + 0.01; x += step) arcs.push(bump(x, ib), bump(x, it))
      for (let y = ib + step; y < it - 0.01; y += step)
        arcs.push(bump(il, y), bump(ir, y))
      return `${strokeSetup(RED, 1)}\n${arcs.join('\n')}`
    },
  })

  line('leader', {
    keys: '/LL 15 /LLE 5 /Cap true /CP /Top',
    draw: (from, to) => {
      const len = Math.hypot(to[0] - from[0], to[1] - from[1])
      const nx = -(to[1] - from[1]) / len
      const ny = (to[0] - from[0]) / len
      const at = (p: Point, by: number): Point => [p[0] + nx * by, p[1] + ny * by]
      const angle = Math.atan2(to[1] - from[1], to[0] - from[0])
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const mid = at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], 17)
      return [
        `${pt(from)} m ${pt(at(from, 20))} l S`,
        `${pt(to)} m ${pt(at(to, 20))} l S`,
        `${pt(at(from, 15))} m ${pt(at(to, 15))} l S`,
        `BT /Helv 9 Tf ${rgb(BLUE, 'rg')} ${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${num(mid[0] - 25 * cos)} ${num(mid[1] - 25 * sin)} Tm (leader caption) Tj ET`,
      ].join('\n')
    },
  })

  line('intent', {
    keys: '/IT /LineDimension',
    draw: (from, to) => {
      const len = Math.hypot(to[0] - from[0], to[1] - from[1])
      const nx = (-(to[1] - from[1]) / len) * 6
      const ny = ((to[0] - from[0]) / len) * 6
      return [
        `${pt(from)} m ${pt(to)} l S`,
        `${num(from[0] - nx)} ${num(from[1] - ny)} m ${num(from[0] + nx)} ${num(from[1] + ny)} l S`,
        `${num(to[0] - nx)} ${num(to[1] - ny)} m ${num(to[0] + nx)} ${num(to[1] + ny)} l S`,
      ].join('\n')
    },
  })

  square('optional-content', { keys: `/OC ${ref(ocg)}`, color: GREEN })

  square('two-states', {
    color: PURPLE,
    keys: '/AS /On',
    appearance: (rect) => {
      const inner = pad(rect, -1)
      const box = `${num(inner[0])} ${num(inner[1])} ${num(inner[2] - inner[0])} ${num(inner[3] - inner[1])} re`
      const on = appearance(
        pdf,
        rect,
        `${strokeSetup(PURPLE, 2)} ${rgb(PALE_PURPLE, 'rg')} ${box} B`
      )
      const off = appearance(pdf, rect, `${strokeSetup(PURPLE, 2, [2, 2])} ${box} S`)
      return `/AP << /N << /On ${ref(on)} /Off ${ref(off)} >> >>`
    },
  })

  {
    const [l, b, r, t] = cell('read-only')
    const rect: Box = [
      (l + r) / 2 - 50,
      (b + t) / 2 - 30,
      (l + r) / 2 + 50,
      (b + t) / 2 + 30,
    ]
    const ap = appearance(
      pdf,
      rect,
      `${strokeSetup(NAVY, 2)} ${ellipsePath(pad(rect, -1))} S`
    )
    add(
      `<< ${base('read-only', 'Circle', rect, 4 | 64)} /C ${list(NAVY)} /BS << /W 2 /S /S >> /AP << /N ${ref(ap)} >> >>`
    )
  }

  square('locked', { flags: 4 | 128, color: ORANGE })

  freeText('locked-contents', { flags: 4 | 512, text: 'Text kept as written' })

  square('direct', { inline: true, color: NAVY })

  line('unknown-ending', {
    keys: '/LE [/Wavy /None]',
    draw: (from, to) => {
      // A short wave at the start, as a writer that knows the ending would draw it.
      const wave = [-1, 1, -1, 1]
        .map((s, i) => `${num(from[0] - 3 + s * 3)} ${num(from[1] - 6 + i * 4)} l`)
        .join(' ')
      return `${pt(from)} m ${pt(to)} l S\n${num(from[0])} ${num(from[1] - 8)} m ${wave} S`
    },
  })

  square('beveled-border', {
    width: 4,
    style: 'B',
    color: [0.4, 0.4, 0.4],
    draw: ([l, b, r, t]) =>
      [
        `${strokeSetup([0.4, 0.4, 0.4], 4)} ${num(l)} ${num(b)} ${num(r - l)} ${num(t - b)} re S`,
        // The light edges top and left, the dark edges bottom and right, inside the border.
        `${strokeSetup([0.9, 0.9, 0.9], 2)} ${num(l + 3)} ${num(b + 3)} m ${num(l + 3)} ${num(t - 3)} l ${num(r - 3)} ${num(t - 3)} l S`,
        `${strokeSetup([0.2, 0.2, 0.2], 2)} ${num(r - 3)} ${num(t - 3)} m ${num(r - 3)} ${num(b + 3)} l ${num(l + 3)} ${num(b + 3)} l S`,
      ].join('\n'),
  })

  line('interior-differs', {
    keys: `/LE [/None /ClosedArrow] /IC ${list(RED)}`,
    draw: (from, to) =>
      `${rgb(RED, 'rg')} ${pt(from)} m ${pt(to)} l S\n${closedArrow(to, from)}`,
  })

  square('opacity-out-of-range', { keys: '/CA 1.5', color: GREEN })

  square('wide-border', {
    width: 24,
    size: [60, 40],
    color: [0.2, 0.5, 0.8],
  })

  {
    const [l, b, r, t] = cell('polygon-cloud')
    const points: Point[] = [
      [l + 30, b + 10],
      [r - 30, b + 15],
      [r - 15, t - 25],
      [(l + r) / 2, t - 10],
      [l + 20, t - 30],
    ]
    const rect = pad(bounds(points), 6)
    // Scallops 4 pt across along each side, as a cloud border is drawn.
    const arcs: string[] = []
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length] as Point
      const steps = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8))
      for (let k = 0; k < steps; k++) {
        const x = p[0] + ((q[0] - p[0]) * (k + 0.5)) / steps
        const y = p[1] + ((q[1] - p[1]) * (k + 0.5)) / steps
        arcs.push(ellipsePath([x - 4, y - 4, x + 4, y + 4]) + ' S')
      }
    })
    const ap = appearance(pdf, rect, `${strokeSetup(RED, 1)}\n${arcs.join('\n')}`)
    add(
      `<< ${base('polygon-cloud', 'Polygon', rect)} /Vertices ${list(points.flat())} /C ${list(RED)} /BS << /W 1 /S /S >> /BE << /S /C /I 1 >> /IT /PolygonCloud /AP << /N ${ref(ap)} >> >>`
    )
  }

  {
    const [l, b, r, t] = cell('polyline-dimension')
    const points: Point[] = [
      [l + 20, b + 15],
      [(l + r) / 2, t - 15],
      [r - 20, b + 25],
    ]
    const rect = pad(bounds(points), 8)
    const ticks = points
      .map(([x, y]) => `${num(x)} ${num(y - 5)} m ${num(x)} ${num(y + 5)} l S`)
      .join('\n')
    const ap = appearance(
      pdf,
      rect,
      `${strokeSetup(BLUE, 1.5)} ${polyPath(points)} S\n${ticks}`
    )
    add(
      `<< ${base('polyline-dimension', 'PolyLine', rect)} /Vertices ${list(points.flat())} /C ${list(BLUE)} /BS << /W 1.5 /S /S >> /IT /PolyLineDimension /Measure << /Type /Measure /Subtype /RL /R (1 in = 1 in) /X [<< /Type /NumberFormat /U (in) /C 0.0139 /D 100 >>] /D [<< /Type /NumberFormat /U (in) /C 1 /D 100 >>] /A [<< /Type /NumberFormat /U (sq in) /C 1 /D 100 >>] >> /AP << /N ${ref(ap)} >> >>`
    )
  }

  if (order.join() !== reasons.join())
    throw new Error(`other-locked lists ${order.join()}, not the table's order`)
  return finishFile(frame, labels, annots, {
    title: 'Annotations that stay locked',
    catalog: `/OCProperties << /OCGs [${ref(ocg)}] /D << /Order [${ref(ocg)}] /ON [${ref(ocg)}] /OFF [] >> >> `,
  })
}

/**
 * `other-replies`: a note with replies another program wrote: a note replying, a Stamp replying
 * (a type Inkbar does not import), and a review state reply (/State and /StateModel), flagged
 * Hidden as such replies are written.
 */
function buildOtherReplies(): Buffer {
  const frame = startFile()
  const { pdf, page } = frame
  const annots: string[] = []
  const lines: TextLine[] = [
    TITLE,
    {
      x: 72,
      y: 690,
      size: 14,
      text: 'This paragraph has a note with replies beside it.',
    },
  ]
  const noteRect: Box = [450, 684, 470, 704]
  const noteAp = (fill: Rgb) => appearance(pdf, noteRect, noteDraw(noteRect, fill))
  const common = (nm: string, author: string, made: string) =>
    `/Type /Annot /P ${ref(page)} /NM ${lit(nm)} /T ${lit(author)} /CreationDate ${lit(made)} /M ${lit(made)}`

  const parent = pdf.add(
    `<< ${common('a1c3e5f7-0001', 'Reviewer', 'D:20261201090000Z')} /Subtype /Text /Rect ${list(noteRect)} /F 28 /Name /Comment /C ${list(YELLOW)} /Contents (Can this paragraph be shorter?) /Open false /AP << /N ${ref(noteAp(YELLOW))} >> >>`
  )
  annots.push(ref(parent))

  annots.push(
    ref(
      pdf.add(
        `<< ${common('a1c3e5f7-0002', 'Second reviewer', 'D:20261201100000Z')} /Subtype /Text /Rect ${list(noteRect)} /F 28 /Name /Comment /C ${list(YELLOW)} /Contents (Yes, by half.) /IRT ${ref(parent)} /Open false /AP << /N ${ref(noteAp(YELLOW))} >> >>`
      )
    )
  )

  {
    const rect: Box = [400, 600, 540, 650]
    const [l, b, r, t] = rect
    const ap = appearance(
      pdf,
      rect,
      [
        `${strokeSetup(GREEN, 3)} ${num(l + 2)} ${num(b + 2)} ${num(r - l - 4)} ${num(t - b - 4)} re S`,
        `BT /HeBo 20 Tf ${rgb(GREEN, 'rg')} ${num(l + 14)} ${num(b + 18)} Td (APPROVED) Tj ET`,
      ].join('\n'),
      { resources: `<< /Font << /HeBo ${ref(frame.helveticaBold)} >> >>` }
    )
    annots.push(
      ref(
        pdf.add(
          `<< ${common('a1c3e5f7-0003', 'Second reviewer', 'D:20261201101500Z')} /Subtype /Stamp /Rect ${list(rect)} /F 4 /Name /Approved /C ${list(GREEN)} /Contents (Approved) /IRT ${ref(parent)} /AP << /N ${ref(ap)} >> >>`
        )
      )
    )
  }

  annots.push(
    ref(
      pdf.add(
        `<< ${common('a1c3e5f7-0004', 'Second reviewer', 'D:20261201102000Z')} /Subtype /Text /Rect ${list(noteRect)} /F 30 /Name /Comment /C ${list(YELLOW)} /Contents (Accepted set by Second reviewer) /IRT ${ref(parent)} /State (Accepted) /StateModel (Review) /Open false /AP << /N ${ref(noteAp(YELLOW))} >> >>`
      )
    )
  )

  return finishFile(frame, lines, annots, { title: 'A note with replies' })
}

const IMITATION =
  'Hand-written to imitate, not saved by, the program it describes; a real file from such a program would be the proof'

const otherA = buildOtherA()
const otherAMeta = {
  pages: 1,
  opens: true,
  annotations: {
    Highlight: 1,
    Underline: 1,
    StrikeOut: 1,
    Squiggly: 1,
    Redact: 1,
    Text: 2,
    FreeText: 3,
    Square: 1,
    Circle: 1,
    Line: 1,
    Polygon: 1,
    PolyLine: 1,
    Ink: 1,
    Popup: 16,
  },
}
write('other-a', otherA, {
  ...otherAMeta,
  describes: `Annotations of all thirteen types shaped as a desktop editor that writes pop-ups, rich text and /NM would write them: each has /NM, /T, /Subj, /CreationDate, /M, a /Popup listed after it, and /RC holding its /Contents in one style (the square's in a single span, with xfa:APIVersion on the body; the rest with the style on the body); the note has a reply (/IRT) with its own pop-up; the free texts have /DS and /IT (/FreeText, /FreeTextCallout with /CL, /FreeTextTypeWriter with no border and no background), /C only where there is a background (the text box), and /DA giving the text colour with rg and the border colour with RG; the line has /IT /LineArrow; the square, polygon and polyline have dashed /BS, the shapes /IC, /CA and /RD where ISO gives them. Text markups lie over whole words of the page text. ${IMITATION}`,
})
writeEncryptedTwin(join(out, 'other-a-encrypted.pdf'), otherA, AES_256)
entries['other-a-encrypted'] = {
  file: 'other-a-encrypted.pdf',
  ...otherAMeta,
  password: 'inkbar',
  describes:
    'other-a AES-256 encrypted by qpdf, user password "inkbar" and owner password "owner-secret"',
}

write('other-b', buildOtherB(), {
  pages: 1,
  opens: true,
  annotations: {
    Highlight: 1,
    Underline: 1,
    StrikeOut: 1,
    Squiggly: 1,
    Redact: 1,
    Text: 1,
    FreeText: 1,
    Square: 1,
    Circle: 1,
    Line: 1,
    Polygon: 1,
    PolyLine: 1,
    Ink: 1,
  },
  describes: `Annotations of all thirteen types shaped as a viewer that writes private vendor-prefixed keys and /Border arrays would write them: no pop-ups and no /NM, /${PRIVATE}_Version and /${PRIVATE}_Order on every annotation and /${PRIVATE}:Name on the ink, /Border [0 0 w] (with a dash on the square and polyline) in place of /BS, appearances whose /BBox starts at 0 0, a free text with no background (no /C) whose /DA gives its border colour with RG, and a note with no /AP. Text markups lie over whole words of the page text. ${IMITATION}`,
})

write('other-c', buildOtherC(), {
  pages: 1,
  opens: true,
  annotations: { Highlight: 2, Ink: 2, FreeText: 1 },
  describes: `Annotations shaped as a browser's built-in viewer that writes only required keys and an appearance would write them: /Type, /Subtype, /Rect, /C (not on the free text, which has no background), the geometry, /DA on the free text, /BS /W on ink, and /AP. Ink is the only drawing; the highlights write /QuadPoints counterclockwise from the bottom left, and the second spans two lines. ${IMITATION}`,
})

const otherLocked = buildOtherLocked()
const lockedMeta = {
  pages: 1,
  opens: true,
  annotations: { Square: 10, Circle: 1, Line: 5, FreeText: 2, Polygon: 1, PolyLine: 1 },
  lockReasons: Object.keys(LOCK_REASONS),
}
const reasonList = Object.entries(LOCK_REASONS)
  .map(([name, what]) => `${name}: ${what}`)
  .join('; ')
write('other-locked', otherLocked, {
  ...lockedMeta,
  describes: `One annotation for each reason another program's annotation stays locked, its /NM and /T the reason's name, each labelled on the page; lockReasons lists them in /Annots order. ${reasonList}. A page whose annotation report was cut short is not here: it needs a page past the report's limits. ${IMITATION}`,
})
writeEncryptedTwin(join(out, 'other-locked-encrypted.pdf'), otherLocked, AES_256)
entries['other-locked-encrypted'] = {
  file: 'other-locked-encrypted.pdf',
  ...lockedMeta,
  password: 'inkbar',
  describes:
    'other-locked AES-256 encrypted by qpdf, user password "inkbar" and owner password "owner-secret"',
}

write('other-replies', buildOtherReplies(), {
  pages: 1,
  opens: true,
  annotations: { Text: 3, Stamp: 1 },
  describes: `A note with three replies another program wrote, each with /IRT naming it: a note, a Stamp (a type Inkbar does not import), and a review state reply with /State (Accepted) and /StateModel (Review), flagged Hidden (/F 30) as such replies are written. ${IMITATION}`,
})

write('other-d', buildOtherD(), {
  pages: 1,
  opens: true,
  annotations: { Highlight: 1, Ink: 1, FreeText: 1 },
  describes: `A highlight, an ink drawing and a free text shaped as a browser-based editor would write them: each with /F 4, /CreationDate, /M, /Border [0 0 0], /Rotate 0 (not an ISO 32000 key, but written in practice) and /AP; /CA on the highlight and the ink, /BS /W on the ink, and no /C on the free text, which has no background. ${IMITATION}`,
})

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<
  string,
  FixtureMeta
>
writeFileSync(
  manifestPath,
  await format(JSON.stringify({ ...manifest, ...entries }, null, 2), {
    ...(await resolveConfig(manifestPath)),
    filepath: manifestPath,
  })
)
console.log(
  `wrote ${Object.keys(entries).length} fixtures of other programs' annotations`
)
