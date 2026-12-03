// Which of a file's own annotations Inkbar can change, and why the others stay locked.
//
// An edit that changes how an annotation looks makes Inkbar draw it again from its own model and
// write the model's entries over the file's (the engine's `update`). So an annotation can be
// changed only when the model holds everything its drawing shows: every key of its dictionary is
// one the import reads in full and the update owns, or one the update never writes and that stays
// true whatever Inkbar changes, or one a redraw removes by design; and every value those keys hold
// is one the model can hold. Anything else keeps it locked. A wrong lock is an inconvenience; a
// wrong unlock flattens someone's work, so every rule errs towards locked.
//
// Tables are ISO 32000-2:2020's. The keys an update owns are listed per type in the engine's
// `src/native/annotation-entries.ts`.
import { FILLED_ENDINGS } from './drawing/lines'
import { isKnown, LINE_ENDINGS, PDF_NAME } from './pdf-names'

import type { Annotation } from './types'
import type { FileAnnotation, FileAnnotationWritten } from '../../reader/file'

/**
 * @internal Whether the viewer refuses to move, resize, restyle, retype or delete `a`: a locked
 * annotation, and for now every annotation from the file, whose edits nothing writes to the file
 * yet. An unlocked one (see `fileLock`) is let through once they are.
 */
export const editsRefused = (a: Pick<Annotation, 'locked' | 'source'>): boolean =>
  a.locked === true || a.source === 'pdf'

/** Why a file annotation cannot be changed. */
export type LockReason = 'unsupported' | 'author' | 'inline' | 'cut' | 'host' | 'mark'

/** Whether a file annotation can be changed, and if not, why and what is still allowed. */
export interface FileLock {
  locked: boolean
  /** Present exactly when `locked`. */
  reason?: LockReason
  /** Whether it may be deleted. True for every annotation that is not locked. */
  deletable: boolean
  /** Whether its text (`contents`) may not be changed. */
  textLocked: boolean
}

/** What a file annotation's lock depends on besides the annotation itself. */
export interface FileLockContext {
  /** Its page's annotation report was cut short. */
  cut: boolean
  /** The host's `fileAnnotations` option. */
  host: 'editable' | 'locked'
}

/**
 * The keys every type shares that do not lock an annotation. Table 166 (Entries common to all
 * annotation dictionaries) and Table 172 (Additional entries in an annotation dictionary specific
 * to markup annotations); all thirteen types Inkbar imports are markup annotations.
 */
const COMMON = [
  // Table 166. Always `Annot`; never written.
  'Type',
  // Table 166. The type; the update refuses an object whose subtype is not the annotation's.
  'Subtype',
  // Table 166. Read; a redraw writes it from the new drawing's bounds.
  'Rect',
  // Table 166. Read as text (bytes lock: see `textRule`); the update owns it.
  'Contents',
  // Table 166. The page the annotation is on; never written, and the annotation stays on it.
  'P',
  // Table 166. The annotation's name on its page; never written, and the object keeps its name.
  'NM',
  // Table 166. Set by every update.
  'M',
  // Table 166, with Table 167 (Annotation flags). Never written: see `flagsRule`.
  'F',
  // Table 166, with Table 170 (Entries in an appearance dictionary). A redraw replaces the
  // normal appearance and removes the others by design; one with several states locks (see
  // `appearanceRule`).
  'AP',
  // Table 166. Selects the state of a dictionary of appearances; leaves nothing to lose where
  // there is one state (see `appearanceRule`), and a redraw removes it.
  'AS',
  // Table 166. Its corner radii lock (see `borderRule`). For a type whose update owns the
  // border the width and dash are read; for the others (text markup, notes, redaction marks) a
  // reader draws no border from it and the update leaves it as written.
  'Border',
  // Table 166. Read; the update owns it. Only RGB is held (see `colourRule`).
  'C',
  // Table 166. The annotation's key in the structural parent tree. Never written, and the update
  // keeps the object, so the structure tree still reaches it.
  'StructParent',
  // Table 166 and Table 172. Read; the update owns it. Only 0..1 is held (see `opacityRule`).
  'CA',
  // Table 172. Read as text (bytes lock); the update owns it.
  'T',
  // Table 172. The pop-up's reference; never written, and the pop-up stays the annotation's.
  'Popup',
  // Table 172. Removed by an update that changes the text and by every redraw; let through only
  // when it is the plain text in one style (see `plainRichText`).
  'RC',
  // Table 172. Never written.
  'CreationDate',
  // Table 172. The annotation replied to; never written, and its object keeps its number.
  'IRT',
  // Table 172. Never cleared by an update, and true whatever else changes.
  'Subj',
  // Table 172. Read; the update owns it. Only intents the model draws (see `intentRule`).
  'IT',
  // Table 172. How the annotation relates to the one `/IRT` names; never written. `R`, a reply,
  // stays true whatever Inkbar changes; `Group` locks (see `replyTypeRule`).
  'RT',
  // Not ISO 32000: Table 166 defines no `/Rotate` on an annotation. Browser-based editors write
  // the page's rotation there when the annotation was made, with an appearance already drawn for
  // it, and read it back to place their editor when it is opened again. Never written. Inkbar
  // draws an annotation upright in user space, so after a redraw any rotation but 0 would claim
  // one its drawing no longer has: only 0 is let through (see `rotateRule`).
  'Rotate',
  // Not ISO 32000: Inkbar's own data, which the update owns.
  'INKB_Gloss',
] as const

/**
 * Table 168 (Entries in a border style dictionary), an entry of the types whose border the
 * update owns: read (width, style, dash; see `borderRule`) and written by a redraw.
 */
const BORDER_STYLE = 'BS'

/** Table 182 (Additional entries specific to text markup annotations). */
const TEXT_MARKUP = [
  // Read as written, each quad's corners in order; the update owns it.
  'QuadPoints',
] as const

/** Per subtype, the keys whose presence does not lock the annotation. */
export const SAFE_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  Highlight: new Set([...COMMON, ...TEXT_MARKUP]),
  Underline: new Set([...COMMON, ...TEXT_MARKUP]),
  StrikeOut: new Set([...COMMON, ...TEXT_MARKUP]),
  Squiggly: new Set([...COMMON, ...TEXT_MARKUP]),
  // Table 175 (Additional entries specific to a text annotation).
  Text: new Set([
    ...COMMON,
    // Whether the pop-up starts open; never written, and true whatever changes.
    'Open',
    // The icon; read (see `iconRule`) and owned by the update.
    'Name',
    // A review state, on a reply: never written, and a reply is never redrawn.
    'State',
    'StateModel',
  ]),
  // Table 177 (Additional entries specific to a free text annotation).
  FreeText: new Set([
    ...COMMON,
    // Read for the text's size, colour and font; owned. Only what the model holds (see
    // `defaultAppearanceRule`).
    'DA',
    // Owned; the import does not read it, so only left alignment (see `alignmentRule`).
    'Q',
    // The default style of the rich text: removed with it, so let through only beside plain
    // rich text (see `richTextRule`).
    'DS',
    // The callout line, read after `ready`; owned (see `calloutRule`).
    'CL',
    // The text's inset, read after `ready`; owned (see `fringeRule`).
    'RD',
    BORDER_STYLE,
    // The callout's ending, read after `ready`; owned (see `lineEndingsRule`).
    'LE',
  ]),
  // Table 180 (Additional entries specific to a square or circle annotation).
  Square: new Set([...COMMON, BORDER_STYLE, 'IC', 'RD']),
  Circle: new Set([...COMMON, BORDER_STYLE, 'IC', 'RD']),
  // Table 178 (Additional entries specific to a line annotation).
  Line: new Set([
    ...COMMON,
    // The line's ends; read and owned.
    'L',
    BORDER_STYLE,
    // Read and owned (see `lineEndingsRule`).
    'LE',
    // The endings' fill. Not owned by the update, so a redraw leaves it as written: see
    // `lineFillRule`.
    'IC',
  ]),
  // Table 181 (Additional entries specific to a polygon or polyline annotation).
  Polygon: new Set([...COMMON, 'Vertices', BORDER_STYLE, 'IC']),
  PolyLine: new Set([...COMMON, 'Vertices', BORDER_STYLE, 'IC', 'LE']),
  // Table 185 (Additional entries specific to an ink annotation).
  Ink: new Set([...COMMON, 'InkList', BORDER_STYLE]),
  // Table 195 (Additional entries specific to a redaction annotation). `/DA` and `/Q` (how the
  // overlay text is set), `/RO` and `/Repeat` are not read, and lock. A Redact annotation left in
  // the list stays locked anyway: see `fileLock`.
  Redact: new Set([...COMMON, ...TEXT_MARKUP, 'IC', 'OverlayText']),
}
// Not let through, among others:
// - Vendor-prefixed private keys (`/XVWR_Order`, `/XVWR:Name`): their meaning is the vendor's,
//   and may mirror geometry or text a redraw changes.
// - `/BE` (border effect, Table 169), `/Measure`, `/LL`, `/LLE`, `/LLO`, `/Cap`, `/CP`, `/CO`,
//   `/Path`, `/OC`, `/AF`, `/ca`, `/BM`, `/Lang`, `/ExData` (Table 173), `/A`, `/AA`,
//   `/PMD`: the model holds none of them, and a redraw would contradict or drop what they draw
//   or say.

/** Table 167's flags. */
const F = {
  INVISIBLE: 1,
  HIDDEN: 2,
  PRINT: 4,
  NO_ZOOM: 8,
  NO_ROTATE: 16,
  NO_VIEW: 32,
  READ_ONLY: 64,
  LOCKED: 128,
  TOGGLE_NO_VIEW: 256,
  LOCKED_CONTENTS: 512,
} as const

/**
 * Flags that leave the annotation editable: Invisible matters only for a type a reader does not
 * know, and Print, NoZoom and NoRotate stay as written and hold for Inkbar's drawing as for the
 * author's. The author's three are judged on their own.
 */
const HARMLESS_FLAGS =
  F.INVISIBLE |
  F.PRINT |
  F.NO_ZOOM |
  F.NO_ROTATE |
  F.READ_ONLY |
  F.LOCKED |
  F.LOCKED_CONTENTS

/** The intents the model draws, by subtype; any other locks. */
const INTENTS: Readonly<Record<string, ReadonlySet<string>>> = {
  FreeText: new Set(['FreeText', 'FreeTextCallout', 'FreeTextTypeWriter']),
  Line: new Set(['LineArrow']),
}

/** The types whose border the update owns, and whose `/BS` and `/Border` width are read. */
const BORDERED = new Set([
  'FreeText',
  'Square',
  'Circle',
  'Line',
  'Polygon',
  'PolyLine',
  'Ink',
])

/** How far a written number may be from the one the import keeps and still count as it. */
const EPSILON = 0.01

/** A test of what the model must hold: true when the annotation passes it. */
type Rule = (a: FileAnnotation, w: FileAnnotationWritten) => boolean

const has = (w: FileAnnotationWritten, key: string) => w.keys.includes(key)

/** A colour the model holds: three numbers in 0..1. */
const rgb = (c: readonly (number | null)[] | undefined): boolean =>
  c !== undefined && c.length === 3 && c.every((n) => n !== null && n >= 0 && n <= 1)

/** A list of exactly `lengths` numbers. */
const numbers = (
  list: readonly (number | null)[] | undefined,
  ...lengths: number[]
): list is readonly number[] =>
  list !== undefined && lengths.includes(list.length) && list.every((n) => n !== null)

/**
 * The rules, in the order they are tried. Each returns true when the annotation passes it;
 * `unsupportedBy` names the first that fails.
 */
const RULES: readonly (readonly [string, Rule])[] = [
  // The facts were cut, so the keys or a value may be missing.
  ['cut', (_, w) => !w.truncated],
  ['key', (a, w) => w.keys.every((k) => SAFE_KEYS[a.subtype]?.has(k) === true)],
  ['flags', flagsRule],
  ['geometry', (_, w) => w.geometryWhole],
  ['text', (_, w) => !w.contentsBytes && !w.authorBytes],
  ['rich-text', richTextRule],
  ['appearance', appearanceRule],
  ['colour', colourRule],
  [
    'opacity',
    (_, w) =>
      !has(w, 'CA') ||
      (typeof w.opacity === 'number' && w.opacity >= 0 && w.opacity <= 1),
  ],
  ['border', borderRule],
  ['line-endings', lineEndingsRule],
  ['intent', intentRule],
  // `/RT` a reply (`R`). `Group` makes the annotation one of a group, not a reply in a thread,
  // which Inkbar does not model; one that is not a name cannot be told.
  ['reply-type', (_, w) => !has(w, 'RT') || w.replyType === 'R'],
  // `/Rotate` 0, which a redraw drawn upright does not contradict; any other, or one that is not
  // a number, locks.
  ['rotate', (_, w) => !has(w, 'Rotate') || w.rotate === 0],
  ['line-fill', lineFillRule],
  ['fringe', fringeRule],
  ['default-appearance', defaultAppearanceRule],
  ['alignment', (a, w) => a.subtype !== 'FreeText' || !has(w, 'Q') || w.alignment === 0],
  ['callout', calloutRule],
  [
    'icon',
    (a, w) =>
      a.subtype !== 'Text' ||
      !has(w, 'Name') ||
      (w.name !== undefined && PDF_NAME.test(w.name)),
  ],
]

/**
 * Flags Table 167 defines and the model can live with. Hidden locks an annotation (Inkbar's
 * drawing would show what the file hides) but not a reply, which Inkbar never draws and whose
 * review state another program writes hidden. NoView is never imported; ToggleNoView, and bits
 * ISO 32000 does not define, lock.
 */
function flagsRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!Number.isInteger(w.flags) || w.flags < 0) return false
  const allowed = HARMLESS_FLAGS | (a.inReplyTo !== undefined ? F.HIDDEN : 0)
  return (w.flags & ~allowed) === 0
}

/**
 * `/RC` only when it is the contents in one plain style; `/DS` only beside such an `/RC`. A
 * redraw, and an update that changes the text, remove both.
 */
function richTextRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'RC')) return !has(w, 'DS')
  return w.richText !== undefined && plainRichText(w.richText, a.contents ?? '')
}

/** One normal appearance: a stream, or a dictionary of one state. */
function appearanceRule(_: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'AP')) return true
  return (
    w.appearance === 'stream' || (w.appearance === 'states' && w.appearanceStates === 1)
  )
}

/**
 * `/C` in RGB, as the update writes it; a grey or CMYK colour, or a count a reader refuses,
 * locks. With no `/C` the model gives the type's default colour, so only a free text, whose `/C`
 * is its background, may have none (or an empty one). `/IC` in RGB, or empty for no fill.
 */
function colourRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  const freeText = a.subtype === 'FreeText'
  const color = has(w, 'C')
    ? rgb(w.color) || (freeText && w.color?.length === 0)
    : freeText
  const interior = !has(w, 'IC') || rgb(w.interiorColor) || w.interiorColor?.length === 0
  return color && interior
}

/**
 * The border as the model holds it: a solid or dashed `/BS /S`; the width other readers draw
 * (as written, else ISO 32000's default of 1) read as it is (the import reads a width over half
 * the rect as 1, one with a dash it refuses as 0, and none at all where neither `/BS` nor
 * `/Border` is written, where a free text has none but a shape's default is 1); and a `/Border`
 * of three entries with no corner radius.
 */
function borderRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  const style = a.border?.style
  if (style !== undefined && style !== 'S' && style !== 'D') return false
  if (BORDERED.has(a.subtype)) {
    const drawn =
      typeof w.borderWidth === 'number'
        ? w.borderWidth
        : w.borderWidth === null || has(w, 'BS') || has(w, 'Border')
          ? 1
          : undefined
    if (drawn === undefined) {
      if (a.subtype !== 'FreeText') return false
    } else if (Math.abs(drawn - (a.border?.width ?? 1)) > EPSILON) return false
  }
  if (has(w, 'Border')) {
    const b = w.border
    if (!b || b.length !== 3 || b[0] !== 0 || b[1] !== 0) return false
  }
  return true
}

/**
 * Endings Inkbar draws, written as the update writes them: two names on a line or polyline, one
 * on a free text's callout. Anything else is written as None by a redraw.
 */
function lineEndingsRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'LE')) return true
  const known = (e: string | null | undefined) =>
    typeof e === 'string' && isKnown(LINE_ENDINGS, e)
  if (a.subtype === 'FreeText') return w.lineEndings === undefined && known(w.lineEnding)
  return w.lineEndings?.length === 2 && w.lineEndings.every(known)
}

/** `/IT` a name the model draws for its type. */
function intentRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'IT')) return true
  return a.intent !== undefined && INTENTS[a.subtype]?.has(a.intent) === true
}

/**
 * A line's or polyline's filled endings. ISO 32000 fills a closed ending with `/IC`; Inkbar
 * fills it with `/C`. Where they differ and an ending is filled, the first redraw would change
 * the fill, so it locks. A line Inkbar has redrawn already fills with `/C`, so one whose stored
 * data still matches it must not lock again after Inkbar's own recolour leaves `/IC` behind:
 * that exemption comes with the test that reads such data back in place.
 */
function lineFillRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'Line' && a.subtype !== 'PolyLine') return true
  if (!has(w, 'IC') || !a.interiorColor) return true
  const filled = (w.lineEndings ?? []).some(
    (e) => typeof e === 'string' && (FILLED_ENDINGS as ReadonlySet<string>).has(e)
  )
  const same = (x: readonly number[], y: readonly number[] | undefined) =>
    !!y && x.every((n, i) => Math.round(n) === Math.round(y[i]!))
  return !filled || same(a.interiorColor, a.color)
}

/**
 * `/RD`. A free text's is read (after `ready`) when it is four numbers from 0 whose insets fit
 * in the rect; any other is dropped, and a redraw would move the text. A square's or circle's is
 * removed by a redraw, which draws the shape inset by half its border from `/Rect`: so up to half
 * the border on each side, the shape moves by less than its own stroke; more than that, it
 * locks.
 */
function fringeRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'RD')) return true
  const rd = w.fringe
  if (!numbers(rd, 4) || rd.some((n) => n < 0)) return false
  if (a.subtype === 'FreeText') {
    const [left, top, right, bottom] = rd as [number, number, number, number]
    const width = Math.abs(a.rect[2] - a.rect[0])
    const height = Math.abs(a.rect[3] - a.rect[1])
    return left + right < width && top + bottom < height
  }
  const half = (a.border?.width ?? 1) / 2
  return rd.every((n) => n <= half + EPSILON)
}

/**
 * A free text's `/DA`: a font and size (`Tf`) and a text colour, which the model holds, and
 * nothing else. The colour may be RGB (`rg`) or grey (`g`), which the model holds as RGB of equal
 * parts and draws the same. A stroke colour (`RG`, `G`, `K`: a border colour), a CMYK colour,
 * text state (`Tc`, `Tw`, `TL`, `Tz`, `Tr`, `Ts`) and the rest would be lost when a redraw
 * rewrites `/DA` with a standard font.
 */
function defaultAppearanceRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'FreeText') return true
  const ops = w.defaultAppearanceOperators
  return (
    ops !== undefined &&
    ops.includes('Tf') &&
    ops.every((op) => op === 'Tf' || op === 'rg' || op === 'g')
  )
}

/** A free text's `/CL`: four or six numbers, read only with the callout intent. */
function calloutRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'FreeText' || !has(w, 'CL')) return true
  return numbers(w.callout, 4, 6) && a.intent === 'FreeTextCallout'
}

/**
 * @internal The first rule of what the model must hold that `a` fails, by name: `key` for a
 * key outside its type's `SAFE_KEYS`, and so on (see `RULES`). Undefined when it passes them
 * all. The reasons that are not about the model (the host, the author's flags, an inline or cut
 * annotation, a Redact annotation) are `fileLock`'s.
 */
export function unsupportedBy(a: FileAnnotation): string | undefined {
  const w = a.written
  if (!w) return 'facts'
  return RULES.find(([, rule]) => !rule(a, w))?.[0]
}

/**
 * Whether `a` can be changed, given its page and the host's option. A reason that holds is one
 * of the design's: the host locks every annotation; a page whose report was cut and an annotation
 * written inline cannot be addressed by the update; the author's ReadOnly locks it fully, Locked
 * forbids moving, resizing and deleting it but not changing its text, LockedContents forbids
 * changing its text but not deleting it; a Redact annotation still in the list was not adopted as
 * a mark (editing it would make a mark "Apply redactions" never applies); and one that fails
 * `unsupportedBy` carries something a redraw would lose. When several hold, `reason` is the
 * first of host, cut, inline, author, mark, unsupported, and each of `deletable` and `textLocked`
 * takes the strictest answer among them. Every locked annotation's text is locked, but for the
 * author's Locked alone.
 *
 * A reply (`inReplyTo`) is judged like any annotation, but for Hidden, which its review state is
 * written with. It is never redrawn: an unlocked reply takes text-only updates, and the tasks
 * that edit must read `inReplyTo` to keep it so.
 */
export function fileLock(a: FileAnnotation, context: FileLockContext): FileLock {
  const holds: { reason: LockReason; deletable: boolean; textLocked: boolean }[] = []
  const hold = (reason: LockReason, deletable: boolean, textLocked = true) =>
    holds.push({ reason, deletable, textLocked })
  if (context.host === 'locked') hold('host', false)
  if (context.cut || a.written?.pageCut) hold('cut', false)
  if (a.written?.direct) hold('inline', false)
  const flags = a.written?.flags ?? 0
  if (Number.isInteger(flags) && flags > 0) {
    if (flags & F.READ_ONLY) hold('author', false)
    if (flags & F.LOCKED) hold('author', false, false)
    if (flags & F.LOCKED_CONTENTS) hold('author', true)
  }
  if (a.subtype === 'Redact') hold('mark', true)
  if (unsupportedBy(a) !== undefined) hold('unsupported', true)
  if (holds.length === 0) return { locked: false, deletable: true, textLocked: false }
  const order: readonly LockReason[] = [
    'host',
    'cut',
    'inline',
    'author',
    'mark',
    'unsupported',
  ]
  const first = order.find((r) => holds.some((h) => h.reason === r))!
  return {
    locked: true,
    reason: first,
    deletable: holds.every((h) => h.deletable),
    textLocked: holds.some((h) => h.textLocked),
  }
}

/** The CSS properties one plain style may set, each with the values it may take. */
const PLAIN_STYLE: Readonly<Record<string, RegExp>> = {
  'font-size': /^[\d.]+\s*(pt|px)?$/,
  'font-family': /^[^;]+$/,
  color: /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))$/,
  'text-align': /^(left|start)$/,
  'font-weight': /^(normal|400)$/,
  'font-style': /^normal$/,
  'font-stretch': /^normal$/,
  'text-decoration': /^none$/,
}

/** Attributes plain markup may carry, by element; any other makes it not plain. */
const PLAIN_ATTRIBUTES: Readonly<
  Record<string, (name: string, value: string) => boolean>
> = {
  body: (name, value) =>
    name === 'xmlns' ||
    name.startsWith('xmlns:') ||
    name === 'xfa:spec' ||
    name === 'xfa:APIVersion' ||
    name === 'xfa:contentType' ||
    name === 'style' ||
    (name === 'dir' && value === 'ltr'),
  p: (name, value) => name === 'style' || (name === 'dir' && value === 'ltr'),
  span: (name, value) => name === 'style' || (name === 'dir' && value === 'ltr'),
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

/** Text with its character references read; undefined for a reference XML does not define. */
function unescaped(text: string): string | undefined {
  let bad = false
  const out = text.replace(/&([^;&\s]*);?/g, (match, name: string) => {
    if (!match.endsWith(';')) {
      bad = true
      return match
    }
    const code = /^#x([0-9a-f]+)$/i.exec(name)
      ? Number.parseInt(name.slice(2), 16)
      : /^#(\d+)$/.exec(name)
        ? Number.parseInt(name.slice(1), 10)
        : undefined
    if (code !== undefined) {
      if (code > 0x10ffff) bad = true
      return code > 0x10ffff ? match : String.fromCodePoint(code)
    }
    if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name]!
    bad = true
    return match
  })
  return bad ? undefined : out
}

/** Whether a style attribute sets only what one plain style may. */
function plainStyle(style: string): boolean {
  return style
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d !== '')
    .every((declaration) => {
      const colon = declaration.indexOf(':')
      if (colon < 0) return false
      const name = declaration.slice(0, colon).trim().toLowerCase()
      const value = declaration
        .slice(colon + 1)
        .trim()
        .toLowerCase()
      return Object.hasOwn(PLAIN_STYLE, name) && PLAIN_STYLE[name]!.test(value)
    })
}

/** Whitespace as markup shows it: every run one space, none at the ends. */
const collapsed = (s: string) => s.replace(/[ \t\r\n]+/g, ' ').trim()

/** A style attribute's declarations in one order, so two that set the same compare equal. */
const styleKey = (style: string): string =>
  style
    .split(';')
    .map((d) =>
      d
        .trim()
        .toLowerCase()
        .replace(/\s*:\s*/, ':')
    )
    .filter((d) => d !== '')
    .sort()
    .join(';')

/**
 * Whether `richText` (`/RC`) is `contents` and nothing more: a `body` holding one or more `p`,
 * each with its text either directly in it or in a single `span`. Every paragraph is in the same
 * single style, or none: within a paragraph at most one of the body, the `p` and the `span` has a
 * style, and every paragraph ends up with the same one. That style sets nothing that changes the
 * look of the text beyond what the model holds: its size, font and colour, left alignment, and
 * the normal weight, style and stretch. The paragraphs' text, each with its whitespace taken as
 * markup takes it, joined by line breaks, is `contents` with its line breaks (`\r\n`, `\r` or
 * `\n`) as one and its spaces taken the same way. Anything else (bold, italic, underline or
 * alignment on any of it, two styles, a second span in a paragraph, a line break element, a list,
 * a link, a comment, an unknown element, attribute or entity) is formatting, and not plain.
 */
export function plainRichText(richText: string, contents: string): boolean {
  let rest = richText.trim().replace(/^<\?xml[^?]*\?>\s*/, '')
  /** Open elements, outermost first. */
  const open: string[] = []
  /** The body's style, and each paragraph's: the style it is in, and its text. */
  let bodyStyle: string | undefined
  let bodies = 0
  const paragraphs: { style: string | undefined; spans: number; text: string }[] = []
  let closed = false
  while (rest.length > 0) {
    if (closed) return /^\s*$/.test(rest)
    if (rest.startsWith('<')) {
      const end =
        /^<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(
          rest
        )
      if (!end) return false
      const [whole, closing, tag, attributes, selfClosing] = end as unknown as [
        string,
        string,
        string,
        string,
        string,
      ]
      rest = rest.slice(whole.length)
      if (!Object.hasOwn(PLAIN_ATTRIBUTES, tag) || selfClosing) return false
      if (closing) {
        if (open.pop() !== tag) return false
        if (open.length === 0) closed = true
        continue
      }
      // body, then paragraphs inside it, then at most one span inside each.
      const parent = open.at(-1)
      const paragraph = paragraphs.at(-1)
      const fits =
        (tag === 'body' && parent === undefined && ++bodies === 1) ||
        (tag === 'p' && parent === 'body') ||
        (tag === 'span' &&
          parent === 'p' &&
          paragraph !== undefined &&
          paragraph.spans++ === 0 &&
          paragraph.text.trim() === '')
      if (!fits) return false
      let style: string | undefined
      for (const attr of attributes.matchAll(
        /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
      )) {
        const name = attr[1]!
        const value = unescaped(attr[2] ?? attr[3] ?? '')
        if (value === undefined || !PLAIN_ATTRIBUTES[tag]!(name, value)) return false
        if (name === 'style') {
          if (!plainStyle(value)) return false
          style = styleKey(value)
        }
      }
      if (tag === 'body') bodyStyle = style
      else if (tag === 'p') paragraphs.push({ style: bodyStyle, spans: 0, text: '' })
      if (style !== undefined && tag !== 'body') {
        // A second style on one paragraph: the body's, the paragraph's or the span's.
        if (paragraphs.at(-1)!.style !== undefined) return false
        paragraphs.at(-1)!.style = style
      }
      open.push(tag)
      continue
    }
    const next = rest.indexOf('<')
    const chunk = next < 0 ? rest : rest.slice(0, next)
    rest = next < 0 ? '' : rest.slice(next)
    const where = open.at(-1)
    if (where === 'body') {
      // Only the whitespace between elements.
      if (chunk.trim() !== '') return false
      continue
    }
    const paragraph = paragraphs.at(-1)
    if ((where !== 'p' && where !== 'span') || !paragraph) return false
    // Text after a span closed is outside the one run.
    if (where === 'p' && paragraph.spans > 0 && chunk.trim() !== '') return false
    const read = unescaped(chunk)
    if (read === undefined) return false
    paragraph.text += read
  }
  if (!closed || paragraphs.length === 0) return false
  if (paragraphs.some((p) => p.style !== paragraphs[0]!.style)) return false
  const lines = contents.replace(/\r\n?/g, '\n').split('\n')
  return (
    lines.length === paragraphs.length &&
    lines.every((line, i) => collapsed(line) === collapsed(paragraphs[i]!.text))
  )
}
