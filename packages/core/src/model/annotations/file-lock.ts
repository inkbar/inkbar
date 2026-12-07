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
import { GLYPHS } from './drawing/note'
import { isKnown, LINE_ENDINGS, PDF_NAME } from './pdf-names'

import type { Annotation } from './types'
import type { FileAnnotation, FileAnnotationWritten } from '../../reader/file'

/** What the edit rules read of an annotation. */
type LockState = Pick<
  Annotation,
  'locked' | 'lockReason' | 'deletable' | 'textLocked' | 'source' | 'inReplyTo' | 'type'
>

/**
 * @internal Whether `a` is a reply from the file that is never drawn: one from another program
 * (`inReplyTo`), other than a free text, whose text is its drawing. Only its text and author
 * change (see `fileLock`).
 */
export const undrawnFileReply = (a: LockState): boolean =>
  a.source === 'pdf' && a.inReplyTo !== undefined && a.type !== 'freetext'

/**
 * @internal Whether the viewer refuses to move, resize, restyle or redraw `a`: a locked
 * annotation, and a reply from the file that is never drawn. The same in both of the store's
 * modes: a controlled host's list is held to it too.
 */
export const editsRefused = (a: LockState): boolean =>
  a.locked === true || undrawnFileReply(a)

/**
 * @internal Whether the viewer refuses to change `a`'s text (`contents`) and author. A locked
 * annotation of the session's; one from the file whose text is locked (`textLocked`), or that is
 * locked with no reason yet (each is, until the reads after `ready` settle).
 */
export function textRefused(a: LockState): boolean {
  if (a.source !== 'pdf') return a.locked === true
  return a.textLocked === true || (a.locked === true && a.lockReason === undefined)
}

/**
 * Lock reasons that mean the file's object cannot be addressed by a save at all (the host's
 * lock, a cut page report, an inline annotation): such a reply cannot be removed from the file,
 * so it cannot leave the list with its parent either.
 */
const UNADDRESSABLE: ReadonlySet<string> = new Set(['host', 'cut', 'inline'])

/**
 * @internal Every annotation of `list` whose `inReplyTo` chain leads to `id`, in list order: what
 * goes when `id` is removed. A cycle is followed once.
 */
export function replyChain<T extends Pick<Annotation, 'id' | 'inReplyTo'>>(
  list: readonly T[],
  id: string
): T[] {
  const doomed = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const a of list) {
      if (a.inReplyTo !== undefined && doomed.has(a.inReplyTo) && !doomed.has(a.id)) {
        doomed.add(a.id)
        grew = true
      }
    }
  }
  return list.filter((a) => a.id !== id && doomed.has(a.id))
}

/**
 * Whether reply `r` keeps the thread it is in: one from the file that a save cannot address
 * (`UNADDRESSABLE`), or that its author locked against deletion (ReadOnly or Locked, which lock
 * it and leave it not `deletable`; LockedContents locks only its text, and leaves it unlocked).
 */
const keepsThread = (r: LockState): boolean =>
  r.source === 'pdf' &&
  r.lockReason !== undefined &&
  (UNADDRESSABLE.has(r.lockReason) ||
    (r.lockReason === 'author' && r.locked === true && r.deletable !== true))

/**
 * @internal Whether the viewer refuses to remove `a` from `list`: a locked annotation, but one
 * from the file that may still be deleted (`deletable`); and one whose replies in `list`, which
 * would go with it, include one that keeps its thread (`keepsThread`): one from the file that a
 * save cannot address, or that its author locked. The same in both of the store's modes.
 */
export function removalRefused(
  a: LockState & Pick<Annotation, 'id'>,
  list: readonly (LockState & Pick<Annotation, 'id'>)[]
): boolean {
  if (a.source !== 'pdf' ? a.locked === true : a.locked === true && a.deletable !== true)
    return true
  return replyChain(list, a.id).some(keepsThread)
}

/** Why a file annotation cannot be changed. */
export type LockReason = 'unsupported' | 'author' | 'inline' | 'cut' | 'host' | 'mark'

/** Whether a file annotation can be changed, and if not, why and what is still allowed. */
export interface FileLock {
  locked: boolean
  /**
   * Why it, or part of it, cannot be changed: present when `locked`, and on an annotation whose
   * author locked only its text (LockedContents), which is not `locked` but `textLocked`.
   */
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
  /**
   * The fields only the read after `ready` gives (a free text's callout, inset, ending and font,
   * a note's icon) were not read: a redraw would lose them.
   */
  unread?: boolean
  /**
   * The annotation as Inkbar's data, stored with it when Inkbar last changed it in place and
   * still matching it and agreeing with the import's reading of its entries, says it was saved
   * (`restorable`, `agrees`): the model is read from that data, and
   * the file holds what Inkbar's own redraw wrote. The rules that would lock Inkbar's own output
   * let it through (see `RESTORED_PASSES`).
   */
  restored?: Annotation
  /**
   * The page's `/Rotate`: 0, 90, 180 or 270 (0 when not given). Inkbar draws an annotation for the
   * page as it is displayed, so on a turned page a redraw can turn what the file drew.
   */
  pageRotate?: number
  /**
   * No text offset redraws a free text's words where its appearance has them (`fileTextOffset`):
   * it starts them outside the text box, or Inkbar's layout of them with the offset does not
   * start where the file's does or leaves the box. Known only once the fields read after `ready`
   * give the box and the text. A redraw would move the text.
   */
  textUnplaced?: boolean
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
    // `defaultAppearanceRule` and `fontRule`).
    'DA',
    // The text's alignment: read into the style's `textAlign`; owned (see the `alignment` rule).
    'Q',
    // The default style of the rich text, CSS, which the free text's text takes: removed by a
    // redraw, so let through only when it sets nothing the model does not hold (see
    // `defaultStyleRule`).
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
//   or say. Those in `FEATURE_KEYS` say nothing about the text, so a text-only update leaves
//   them true.

/**
 * Keys ISO 32000 defines that the model does not hold, and that a change of the annotation's text
 * alone leaves true: they lock a redraw, but not its text (see `fileLock`). Any other key outside
 * `SAFE_KEYS` may say something about the text (a private key may mirror it, `/Cap` repeats it as
 * a caption, `/Lang` names its language) and locks the text too.
 */
const FEATURE_KEYS: ReadonlySet<string> = new Set([
  'BE', // Table 169
  'Measure', // Tables 178, 181
  'LL', // Table 178
  'LLE', // Table 178
  'LLO', // Table 178
  'CP', // Table 178
  'CO', // Table 178
  'Path', // Tables 181, 185
  'OC', // Table 166
  'AF', // Table 166
  'ca', // Table 166
  'BM', // Table 166
  'PMD', // ISO 32000-2 paper metadata
])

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
 * author's (NoRotate on an upright page only: see the `no-rotate` rule). The author's three are
 * judged on their own.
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

/**
 * The blend modes Inkbar's drawing matches. Inkbar draws every type in the normal blend mode, and
 * text markup in `Multiply` too: one the file drew with `Multiply` is redrawn with it, on screen
 * and in the appearance a save writes (`fileBlend`).
 */
const DRAWN_BLENDS: ReadonlySet<string> = new Set(['Normal', 'Compatible'])

/** Text markup may also be drawn with `Multiply`, as most programs draw a highlight. */
const MARKUP_BLENDS: ReadonlySet<string> = new Set([...DRAWN_BLENDS, 'Multiply'])

/**
 * @internal The subtypes whose `Multiply` Inkbar redraws: text markup. The lock allows `Multiply`
 * on these alone, and the redraw multiplies these alone (`fileBlend`).
 */
export const MULTIPLIED_SUBTYPES: ReadonlySet<string> = new Set([
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
])

/** How far a written number may be from the one the import keeps and still count as it. */
const EPSILON = 0.01

/**
 * A test of what the model must hold: true when the annotation passes it. `restored` is the
 * annotation read back from Inkbar's matching data, when it was, and `pageRotate` its page's
 * `/Rotate` (see `FileLockContext`).
 */
type Rule = (
  a: FileAnnotation,
  w: FileAnnotationWritten,
  restored: Annotation | undefined,
  pageRotate: number
) => boolean

const has = (w: FileAnnotationWritten, key: string) => w.keys.includes(key)

/** A colour the model holds: three numbers in 0..1, or one, a grey, which is RGB of equal parts. */
const rgb = (c: readonly (number | null)[] | undefined): boolean =>
  c !== undefined &&
  (c.length === 3 || c.length === 1) &&
  c.every((n) => n !== null && n >= 0 && n <= 1)

/** A list of exactly `lengths` numbers. */
const numbers = (
  list: readonly (number | null)[] | undefined,
  ...lengths: number[]
): list is readonly number[] =>
  list !== undefined && lengths.includes(list.length) && list.every((n) => n !== null)

/**
 * What a rule that fails holds back. `text`: what it guards may say something about the text, or
 * be lost by a change of the text alone, so the text is locked too, and a reply, never redrawn,
 * is judged by it. `drawing`: it guards only what a redraw would lose, so a reply is not judged
 * by it, and the text of any annotation but a free text may still change.
 */
type RuleKind = 'text' | 'drawing'

/**
 * The rules, in the order they are tried. Each returns true when the annotation passes it;
 * `unsupportedBy` names the first that fails.
 */
const RULES: readonly (readonly [string, RuleKind, Rule])[] = [
  // The facts were cut, so the keys or a value may be missing.
  ['cut', 'text', (_, w) => !w.truncated],
  [
    'key',
    'text',
    (a, w) =>
      w.keys.every((k) => SAFE_KEYS[a.subtype]?.has(k) === true || FEATURE_KEYS.has(k)),
  ],
  // Text the model holds as it is written: not bytes, and no language code, which the import
  // drops and an update would then write back without.
  ['text', 'text', (_, w) => !w.contentsBytes && !w.authorBytes && !w.textEscape],
  ['rich-text', 'text', richTextRule],
  ['default-style', 'text', defaultStyleRule],
  // `/RT` a reply (`R`). `Group` makes the annotation one of a group, not a reply in a thread,
  // which Inkbar does not model; one that is not a name cannot be told.
  ['reply-type', 'text', (_, w) => !has(w, 'RT') || w.replyType === 'R'],
  [
    'feature',
    'drawing',
    (a, w) =>
      w.keys.every((k) => SAFE_KEYS[a.subtype]?.has(k) === true || !FEATURE_KEYS.has(k)),
  ],
  ['flags', 'drawing', flagsRule],
  ['geometry', 'drawing', (_, w) => w.geometryWhole],
  ['appearance', 'drawing', appearanceRule],
  ['colour', 'drawing', colourRule],
  [
    'opacity',
    'drawing',
    (_, w) =>
      !has(w, 'CA') ||
      (typeof w.opacity === 'number' && w.opacity >= 0 && w.opacity <= 1),
  ],
  // The blend modes of the appearance and of every form it paints. Text markup that multiplies,
  // inside a form or not, is redrawn multiplied (`fileBlend`).
  [
    'blend',
    'drawing',
    (a, w) =>
      (w.appearanceBlend ?? []).every((b) =>
        (MULTIPLIED_SUBTYPES.has(a.subtype) ? MARKUP_BLENDS : DRAWN_BLENDS).has(b)
      ),
  ],
  ['alpha', 'drawing', alphaRule],
  ['border', 'drawing', borderRule],
  ['line-endings', 'drawing', lineEndingsRule],
  ['intent', 'drawing', intentRule],
  // `/Rotate` 0, which a redraw drawn upright does not contradict; any other, or one that is not
  // a number, locks.
  ['rotate', 'drawing', (_, w) => !has(w, 'Rotate') || w.rotate === 0],
  // NoRotate on a turned page. Inkbar draws the annotation for the page as displayed and never
  // writes `/F`, and a viewer turns a NoRotate annotation back about its top-left corner, so the
  // saved file would show the redraw turned and moved.
  [
    'no-rotate',
    'drawing',
    (_, w, _r, pageRotate) =>
      pageRotate % 360 === 0 ||
      !Number.isInteger(w.flags) ||
      ((w.flags >>> 0) & F.NO_ROTATE) === 0,
  ],
  // A free text on a turned page. Inkbar lays its words upright for the page as displayed, and no
  // fact says which way the file's appearance runs.
  [
    'rotated-free-text',
    'drawing',
    (a, _w, _r, pageRotate) => a.subtype !== 'FreeText' || pageRotate % 360 === 0,
  ],
  ['line-fill', 'drawing', lineFillRule],
  ['fringe', 'drawing', fringeRule],
  ['default-appearance', 'drawing', defaultAppearanceRule],
  ['border-colour', 'drawing', borderColourRule],
  ['font', 'drawing', fontRule],
  // `/Q` as the import reads it: 0, 1 or 2.
  [
    'alignment',
    'drawing',
    (a, w) =>
      a.subtype !== 'FreeText' ||
      !has(w, 'Q') ||
      w.alignment === 0 ||
      w.alignment === 1 ||
      w.alignment === 2,
  ],
  ['callout', 'drawing', calloutRule],
  ['icon', 'drawing', iconRule],
]

/**
 * Rules an annotation read back from Inkbar's matching data passes whatever the file says, each
 * because Inkbar's own redraw writes a file state the rule would otherwise lock:
 *
 * - `line-fill`: Inkbar fills a line's, polyline's or free text callout's closed endings with
 *   their stroke colour and the update does not own a line's `/IC` (it writes a polyline's from
 *   the model, and a free text has none): after a recolour `/IC` is left behind, different from
 *   `/C`, or absent. The data holds the model the redraw drew from, so the next redraw draws the
 *   same: it is read back only when its colour and endings agree with `/C` and `/LE` as the file
 *   holds them, and a line's only when `/IC` is the one it recorded (`agrees`, `restorable`), so
 *   another program's change to any of them since leaves the rule asked.
 *
 * - `border-colour`: Inkbar writes a free text's `/DA` with its text colour alone (`rg`), and its
 *   border colour only in the appearance and in its data, so its own bordered free text with
 *   coloured text states no border colour. The data holds the border colour the redraw drew
 *   with, so the next redraw draws the same, whatever the rule reads of the appearance: the
 *   model is the data's, not the import's, and takes no border colour from the stroke.
 *
 * Every other rule was checked against what an update with an appearance writes, and is still
 * asked: the keys it writes are on each type's list; `/C` and `/IC` are RGB; `/CA` is in 0..1 and
 * the graphics states of the appearance set `/ca` and `/CA` to that same value, the forms it
 * paints included (below full opacity an underline, strikeout, squiggly or any drawing of
 * several items is a group painted as a form under that one opacity, `paintGroup`), and none
 * sets a `/BM` but the `Multiply` of text markup the file drew with it; the appearance is one
 * stream; `/BS /S` is S or D with the width the model holds; the line endings are names Inkbar
 * draws; `/IT` is the model's; `/Rotate`, `/F` and `/RT` are never written; a square's `/RD` is
 * removed and a free text's written to fit; a free text's `/DA` is a standard face, its size and
 * an `rg` colour, and its appearance shows the text in that same face, which is never embedded;
 * `/Q` is 0, 1 or 2, `/RC` and `/DS` are removed; a note's `/Name` is the model's icon and its
 * `/Rect` is its 22-point box, which no rule reads. The corner radius a square's or free text's
 * `/Border` carries is let through by `borderRule` when it is the restored annotation's own. One
 * whose read after `ready` did not land is never restored: its data has nothing to be compared
 * with.
 */
const RESTORED_PASSES: ReadonlySet<string> = new Set(['line-fill', 'border-colour'])

/**
 * Flags Table 167 defines and the model can live with. Hidden locks an annotation (Inkbar's
 * drawing would show what the file hides). NoView is never imported; ToggleNoView, and bits ISO
 * 32000 does not define, lock. A reply is not judged by this: it is never drawn.
 */
function flagsRule(_: FileAnnotation, w: FileAnnotationWritten): boolean {
  // `/F` is 32 bits. A whole number of 32 bits written negative is read unsigned: it sets the
  // top bit, which ISO 32000 does not define, and locks. Any other number has no 32 bits to read
  // (`>>> 0` would drop what lies past them), and locks.
  if (!Number.isInteger(w.flags) || w.flags < -(2 ** 31) || w.flags > 2 ** 32 - 1)
    return false
  return ((w.flags >>> 0) & ~HARMLESS_FLAGS) === 0
}

/**
 * `/RC` only when it is the contents in one plain style (see `plainRichText`). A redraw, and an
 * update that changes the text, remove it. On a free text, whose drawing the style sets, that
 * style must also be the model's font and size (see `fitsFreeText`).
 */
function richTextRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'RC')) return true
  if (w.richText === undefined) return false
  const freeText = a.subtype === 'FreeText'
  const style = readPlainRichText(w.richText, a.contents ?? '', freeText)
  if (style === false) return false
  // As written, so a later declaration overrides an earlier one, as CSS reads them.
  const set = declarations(style)
  return set !== undefined && (!freeText || fitsFreeText(a, w, set))
}

/**
 * A free text's `/DS`, the CSS default style its rich text inherits: read as text, every
 * declaration one a plain style may set (the `font` shorthand read as its style, weight, size
 * and family), and its face and size the model's. A redraw removes it.
 */
function defaultStyleRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (!has(w, 'DS')) return true
  if (w.defaultStyle === undefined) return false
  const freeText = a.subtype === 'FreeText'
  const set = declarations(w.defaultStyle)
  if (!set || !plainDeclarations(set, freeText)) return false
  return !freeText || fitsFreeText(a, w, set)
}

/** One of the twelve faces the model holds: a family, upright or slanted, regular or bold. */
interface Face {
  family: 'Helvetica' | 'Times' | 'Courier'
  bold: boolean
  italic: boolean
}

/** Rows of a table of faces: the family, bold, slanted, and the names the face goes by. */
type FaceRows = readonly (readonly [
  Face['family'],
  boolean,
  boolean,
  readonly string[],
])[]

/** A table of names for the face each stands for; with `lower`, each name lower case. */
const faces = (rows: FaceRows, lower = true): ReadonlyMap<string, Face> =>
  new Map(
    rows.flatMap(([family, bold, italic, names]) =>
      names.map(
        (name) => [lower ? name.toLowerCase() : name, { family, bold, italic }] as const
      )
    )
  )

/**
 * The names a `/DA` font may have: the PostScript names of the twelve standard faces of
 * Helvetica, Times and Courier (ISO 32000-2, 9.6.2.2), and the three resource names programs
 * give the regular ones in `/AcroForm /DR`. A redraw writes `/DA` with the standard face, so the
 * drawn font is the same one only when it is one of these. A name is matched whole and in
 * its case: a PDF name is case-sensitive, so `HELVETICA` is not the standard font. One that only
 * starts as a standard one does (`HelveticaNeue-Light`, `TimesTen-Roman`), a subset of an
 * embedded font (`ABCDEF+Helvetica`) and any other font are not on it.
 */
const STANDARD_ROWS: FaceRows = [
  ['Helvetica', false, false, ['Helvetica', 'Helv']],
  ['Helvetica', true, false, ['Helvetica-Bold']],
  ['Helvetica', false, true, ['Helvetica-Oblique']],
  ['Helvetica', true, true, ['Helvetica-BoldOblique']],
  ['Times', false, false, ['Times-Roman', 'TiRo']],
  ['Times', true, false, ['Times-Bold']],
  ['Times', false, true, ['Times-Italic']],
  ['Times', true, true, ['Times-BoldItalic']],
  ['Courier', false, false, ['Courier', 'Cour']],
  ['Courier', true, false, ['Courier-Bold']],
  ['Courier', false, true, ['Courier-Oblique']],
  ['Courier', true, true, ['Courier-BoldOblique']],
]
const STANDARD_FACES = faces(STANDARD_ROWS, false)

/**
 * The names a CSS family (in `/RC` or `/DS`) may have: those of `STANDARD_FACES`, the families'
 * plain names, and the names of Arial, Times New Roman and Courier New, which stand in for the
 * standard three. Matched whole after `familyName` tidies it; any other family is refused.
 */
const CSS_FACES: ReadonlyMap<string, Face> = new Map([
  ...faces(STANDARD_ROWS),
  ...faces([
    ['Helvetica', false, false, ['Arial', 'ArialMT']],
    ['Helvetica', true, false, ['Arial-BoldMT']],
    ['Helvetica', false, true, ['Arial-ItalicMT']],
    ['Helvetica', true, true, ['Arial-BoldItalicMT']],
    [
      'Times',
      false,
      false,
      ['Times', 'Times New Roman', 'TimesNewRomanPS', 'TimesNewRomanPSMT'],
    ],
    ['Times', true, false, ['TimesNewRomanPS-BoldMT']],
    ['Times', false, true, ['TimesNewRomanPS-ItalicMT']],
    ['Times', true, true, ['TimesNewRomanPS-BoldItalicMT']],
    ['Courier', false, false, ['Courier New', 'CourierNew', 'CourierNewPSMT']],
    ['Courier', true, false, ['CourierNewPS-BoldMT']],
    ['Courier', false, true, ['CourierNewPS-ItalicMT']],
    ['Courier', true, true, ['CourierNewPS-BoldItalicMT']],
  ]),
])

/** The `font-weight` and `font-style` values a face may be written with; any other is refused. */
const WEIGHTS: Readonly<Record<string, boolean>> = {
  normal: false,
  '400': false,
  bold: true,
  '700': true,
}
const SLANTS: Readonly<Record<string, boolean>> = {
  normal: false,
  italic: true,
  oblique: true,
}

/** Whether `face` is the font the model holds, in family, weight and slant. */
const sameFace = (face: Face, model: FileAnnotationWritten['font']): boolean =>
  model !== undefined &&
  model.fontFamily === face.family &&
  (model.fontWeight === 'bold') === face.bold &&
  (model.fontStyle === 'italic') === face.italic

/**
 * The `/BaseFont` names of the twelve standard faces: `STANDARD_FACES` without the resource names
 * programs give the regular ones, which are names in `/DR`, not fonts.
 */
const BASE_FONT_FACES = faces(
  STANDARD_ROWS.map(([family, bold, italic, names]) => [
    family,
    bold,
    italic,
    names.slice(0, 1),
  ]),
  false
)

/**
 * A free text's `/DA` font one of the twelve standard faces by its exact name (see
 * `STANDARD_FACES`), and the model's font that same face. Any other (a custom or embedded font,
 * a lighter or narrower cut of a standard family) would be drawn in a standard face on the first
 * redraw, which rewrites `/DA`.
 *
 * The font its appearance shows its text in, when the engine names it, must be that face too, by
 * its exact `/BaseFont`, and hold no font program: a redraw draws the text in the standard face
 * `/DA` names, so an appearance set in another face, in a subset (`ABCDEF+Helvetica`) or in an
 * embedded font, whatever its name, would change its letters. An appearance whose font the engine
 * does not name (it shows no text, or its font has no `/BaseFont`) is judged by `/DA` alone.
 */
function fontRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'FreeText') return true
  const face = w.fontName === undefined ? undefined : STANDARD_FACES.get(w.fontName)
  if (face === undefined || !sameFace(face, w.font)) return false
  if (w.appearanceFontEmbedded) return false
  if (w.appearanceFont === undefined) return true
  const drawn = BASE_FONT_FACES.get(w.appearanceFont)
  return drawn !== undefined && sameFace(drawn, w.font)
}

/**
 * The first family of a CSS `font-family` value, as it is looked up in `CSS_FACES`: without the
 * quotes around it when they match, its spaces single, lower case.
 */
function familyName(value: string): string {
  const first = value.split(',')[0]!.trim()
  const quoted = /^(["'])(.*)\1$/.exec(first)
  return (quoted ? quoted[2]! : first).trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Whether a plain style's face and size are the free text's. The first family it names must be
 * on `CSS_FACES`, and the model's family; a generic family, or one not on the list, is refused,
 * and what follows the first is a fallback that is not read. Its weight and slant are those of
 * the face named, or of `font-weight` and `font-style` (bold, or slanted, when either says so),
 * and must be the model's whenever the style names a family, a weight or a slant. Its size, when
 * it gives one, is the model's within 0.01. The colour need not be the model's: the drawn one is
 * read from the appearance.
 */
function fitsFreeText(
  a: FileAnnotation,
  w: FileAnnotationWritten,
  set: ReadonlyMap<string, string>
): boolean {
  const family = set.get('font-family')
  const weight = set.get('font-weight')
  const slant = set.get('font-style')
  if (family !== undefined || weight !== undefined || slant !== undefined) {
    const model = w.font
    if (!model) return false
    const named = family === undefined ? undefined : CSS_FACES.get(familyName(family))
    if (family !== undefined && (!named || named.family !== model.fontFamily))
      return false
    if (weight !== undefined && !Object.hasOwn(WEIGHTS, weight)) return false
    if (slant !== undefined && !Object.hasOwn(SLANTS, slant)) return false
    const bold = named?.bold === true || (weight !== undefined && WEIGHTS[weight]!)
    const italic = named?.italic === true || (slant !== undefined && SLANTS[slant]!)
    if (bold !== (model.fontWeight === 'bold')) return false
    if (italic !== (model.fontStyle === 'italic')) return false
  }
  const size = set.get('font-size')
  if (size !== undefined) {
    const points = /^([\d.]+)\s*pt$/.exec(size)
    const model = a.defaultAppearance?.fontSize
    const given = points ? Number(points[1]) : Number.NaN
    if (!model || !Number.isFinite(given) || Math.abs(given - model) > EPSILON)
      return false
  }
  return true
}

/**
 * One normal appearance, written as a stream. A dictionary of states locks, whatever `/AS`
 * selects: with two or more a redraw would drop the others, and even with one the engine reports
 * the opacities and blend modes of an appearance written as one stream only, so what it draws
 * with cannot be told.
 */
function appearanceRule(_: FileAnnotation, w: FileAnnotationWritten): boolean {
  return !has(w, 'AP') || w.appearance === 'stream'
}

/**
 * `/C` in RGB or grey, as the update writes it (a grey becomes RGB of equal parts, each rounded to 8 bits as any colour is);
 * CMYK, or a count a reader refuses, locks. With no `/C` the model gives the type's default
 * colour, so only a free text, whose `/C` is its background, may have none (or an empty one).
 * `/IC` in RGB or grey, or empty for no fill.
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
 * The opacities the graphics states of the appearance set (`/ca` for fills, `/CA` for strokes),
 * those of every form it paints included, each the annotation's `/CA` (1 when absent) within
 * 0.001: Inkbar draws fill and stroke at that one opacity. With `/CA` below 1, an appearance of
 * its own that sets no opacity at all locks too: the file draws it opaque,
 * and a redraw would draw it at `/CA`. (Inkbar's own redraw always sets `/CA`'s opacity in its
 * appearance.) One with no appearance of its own is drawn by a reader at `/CA`, as Inkbar draws
 * it.
 */
function alphaRule(_: FileAnnotation, w: FileAnnotationWritten): boolean {
  const opacity = typeof w.opacity === 'number' ? w.opacity : 1
  const all = [...(w.appearanceAlpha?.fill ?? []), ...(w.appearanceAlpha?.stroke ?? [])]
  if (all.length === 0) return opacity >= 1 || !has(w, 'AP')
  return all.every((n) => Math.abs(n - opacity) <= 0.001)
}

/**
 * The border as the model holds it: a solid or dashed `/BS /S`, a dash one the model draws (not
 * empty, none negative, not all 0; none given is ISO 32000's default); the width other readers draw
 * (as written, else ISO 32000's default of 1) read as it is (the import reads a width over half
 * the rect as 1, and one with a dash it refuses as 0); and a `/Border` of three entries with no
 * corner radius. Where neither `/BS` nor `/Border` is written, the import gives a shape, line or
 * ink the default width of 1 and a free text none, as other readers draw them. A square or free
 * text read back from Inkbar's matching data may have the corner radius that data holds: the
 * update writes its `cornerRadius` there, which the import does not read. Data whose radius is not
 * the `/Border`'s is never read back (`agrees`), so for such an annotation the radius test here
 * repeats that one; the rule still asks for three entries, and exactly 0 for any other.
 */
function borderRule(
  a: FileAnnotation,
  w: FileAnnotationWritten,
  restored: Annotation | undefined
): boolean {
  const style = a.border?.style
  if (style !== undefined && style !== 'S' && style !== 'D') return false
  // A dash the model cannot hold (empty, negative, or all 0) is imported solid.
  const dash = a.border?.dash
  if (
    style === 'D' &&
    (a.border?.width ?? 0) > 0 &&
    dash !== undefined &&
    !(dash.length > 0 && dash.every((n) => n >= 0) && dash.some((n) => n > 0))
  )
    return false
  if (BORDERED.has(a.subtype) && (has(w, 'BS') || has(w, 'Border'))) {
    const drawn = typeof w.borderWidth === 'number' ? w.borderWidth : 1
    if (Math.abs(drawn - (a.border?.width ?? 1)) > EPSILON) return false
  }
  if (has(w, 'Border')) {
    const b = w.border
    const radius =
      restored && (restored.type === 'square' || restored.type === 'freetext')
        ? restored.cornerRadius
        : undefined
    // No radius but the restored annotation's own, which the update wrote: else exactly 0.
    const corner = (n: number | null | undefined) =>
      radius === undefined
        ? n === 0
        : typeof n === 'number' && Math.abs(n - radius) <= EPSILON
    if (!b || b.length !== 3 || !corner(b[0]) || !corner(b[1])) return false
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
 * A line's, polyline's or free text callout's filled endings. ISO 32000 fills a closed ending
 * (ClosedArrow, RClosedArrow, Circle, Square, Diamond) with `/IC`, and leaves it hollow without
 * one. Inkbar fills a line's with `/C`, and a callout's with the colour its line is stroked in:
 * the box's border colour, else the text colour (`calloutStroke` in `callout.ts`), which for an
 * imported free text is the text colour. So with a filled ending the first redraw would change
 * the fill unless `/IC` is there and is that colour: absent, empty or different, it locks. (ISO
 * 32000 gives a free text no `/IC`, so on a free text it locks by its key as well.) With no filled
 * ending, `/IC` draws nothing. A line Inkbar has redrawn already fills with `/C`, so one whose
 * stored data still matches it does not lock again after Inkbar's own recolour leaves `/IC`
 * behind or without one (see `RESTORED_PASSES`).
 */
function lineFillRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  const freeText = a.subtype === 'FreeText'
  if (a.subtype !== 'Line' && a.subtype !== 'PolyLine' && !freeText) return true
  const endings = freeText ? [w.lineEnding] : (w.lineEndings ?? [])
  const filled = endings.some(
    (e) => typeof e === 'string' && (FILLED_ENDINGS as ReadonlySet<string>).has(e)
  )
  if (!filled) return true
  const fill = freeText ? a.defaultAppearance?.color : a.color
  if (!has(w, 'IC') || !a.interiorColor || !fill) return false
  return a.interiorColor.every((n, i) => Math.round(n) === Math.round(fill[i]!))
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

/**
 * @internal The colour the file's appearance strokes a bordered free text's border in, as one or
 * three numbers in 0..1 (a grey, or RGB): the engine's `appearanceStroke`, when the first path
 * the appearance strokes is a rectangle and nothing else (`rect`), every stroke of it is in that
 * one colour and the model can hold it. Undefined for any other annotation, a free text with no
 * border, an appearance that strokes nothing, one whose first stroke is something else (an
 * underline, a strike, a callout's leader line over a border drawn as a filled frame: the colour
 * is then not known to be the border's), one that strokes in two colours (`mixed`), and a CMYK
 * colour. The import gives the model this as its `borderColor`, so a redraw
 * strokes the border as the file did; the `border-colour` rule passes on it.
 */
export function strokedBorderColour(a: FileAnnotation): readonly number[] | undefined {
  if (a.subtype !== 'FreeText' || (a.border?.width ?? 0) <= 0) return undefined
  const stroke = a.written?.appearanceStroke
  if (!stroke || !stroke.rect || stroke.mixed || !rgb(stroke.color)) return undefined
  return stroke.color
}

/**
 * A bordered free text's border colour, where the file does not state it. The model draws the
 * border in its border colour, else the text colour. When the appearance strokes in one colour
 * the import reads that as the border colour (`strokedBorderColour`), and a redraw keeps it.
 * Without that (nothing stroked, a first stroke that is not a rectangle, or strokes in two
 * colours, where which is the border's cannot be told) a `/DA` with no stroke colour (one with one is the `default-appearance` rule's) leaves
 * the border in the text colour on the first redraw, whatever the file's appearance drew. Black
 * text is let through, a reader stroking in black where nothing says otherwise, unless the
 * appearance says otherwise itself: it strokes in a colour that is not black, or in two, and
 * that colour was not taken as the border's. A redraw in black could then change the border (a
 * callout whose leader line is stroked first, in the border's red).
 *
 * A free text with no border (a width of 0) fails when its appearance strokes a rectangle first
 * all the same: the file draws a border its entries do not state, and a redraw would draw none.
 */
function borderColourRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'FreeText') return true
  // No border in the file's entries, and one in its drawing: a redraw would draw none.
  if ((a.border?.width ?? 0) <= 0) return w.appearanceStroke?.rect !== true
  const ops = w.defaultAppearanceOperators ?? []
  if (ops.some((op) => op === 'RG' || op === 'G' || op === 'K')) return true
  if (strokedBorderColour(a) !== undefined) return true
  const color = a.defaultAppearance?.color
  if (color === undefined || !color.every((n) => Math.round(n) === 0)) return false
  const stroke = w.appearanceStroke
  return !stroke || (!stroke.mixed && isBlack(stroke.color))
}

/**
 * Whether a colour of numbers in 0..1 is black, as eight bits hold it: a grey or RGB colour of
 * zeros, or a CMYK colour whose black is whole, whatever its other inks.
 */
const isBlack = (color: readonly number[]): boolean =>
  color.length === 4
    ? Math.round(color[3]! * 255) === 255
    : (color.length === 1 || color.length === 3) &&
      color.every((n) => Math.round(n * 255) === 0)

/** A free text's `/CL`: four or six numbers, read only with the callout intent. */
function calloutRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'FreeText' || !has(w, 'CL')) return true
  return numbers(w.callout, 4, 6) && a.intent === 'FreeTextCallout'
}

/**
 * A note's `/Name`: one Inkbar's note drawing has a glyph for (`GLYPHS`). Any other would be
 * drawn as the bare square on the first redraw, as an unknown line ending is drawn as none.
 */
function iconRule(a: FileAnnotation, w: FileAnnotationWritten): boolean {
  if (a.subtype !== 'Text' || !has(w, 'Name')) return true
  return w.name !== undefined && PDF_NAME.test(w.name) && Object.hasOwn(GLYPHS, w.name)
}

/**
 * The rules `a` fails, each with what it holds back; a reply is judged by text rules alone. One
 * read back from Inkbar's matching data (`context.restored`) passes `RESTORED_PASSES`.
 */
function failing(
  a: FileAnnotation,
  context: Pick<
    FileLockContext,
    'unread' | 'restored' | 'pageRotate' | 'textUnplaced'
  > = {}
): { name: string; kind: RuleKind }[] {
  const w = a.written
  if (!w) return [{ name: 'facts', kind: 'text' }]
  const { restored, pageRotate = 0 } = context
  // A reply is never redrawn, but for a free text, whose text is its drawing.
  const reply = a.inReplyTo !== undefined && a.subtype !== 'FreeText'
  const out = RULES.filter(
    ([name, kind, rule]) =>
      !(reply && kind === 'drawing') &&
      !(restored && RESTORED_PASSES.has(name)) &&
      !rule(a, w, restored, pageRotate)
  ).map(([name, kind]) => ({ name, kind }))
  // Fields read only after `ready` that did not arrive: a redraw would lose them.
  if (context.unread && !reply) out.push({ name: 'unread', kind: 'drawing' })
  // A free text whose words Inkbar cannot redraw where the file has them. Inkbar's own save is
  // laid out from its data, which a later resize may have left at odds with it: that is not
  // held against it.
  if (context.textUnplaced && !restored && a.subtype === 'FreeText')
    out.push({ name: 'text-origin', kind: 'drawing' })
  return out
}

/**
 * @internal The first rule of what the model must hold that `a` fails, by name: `key` for a
 * key outside its type's `SAFE_KEYS` that ISO 32000 gives no meaning Inkbar can leave,
 * `feature` for one it can, and so on (see `RULES`), `unread` for a target of the read after
 * `ready` that was not read, and `text-origin` for a free text whose appearance starts its text
 * outside its box. Undefined when it passes them all. A reply is judged only by the
 * rules about its text. The reasons that are not about the model (the host, the author's flags,
 * an inline or cut annotation, a Redact annotation) are `fileLock`'s.
 */
export function unsupportedBy(
  a: FileAnnotation,
  context: Pick<
    FileLockContext,
    'unread' | 'restored' | 'pageRotate' | 'textUnplaced'
  > = {}
): string | undefined {
  return failing(a, context)[0]?.name
}

/**
 * Whether `a` can be changed, given its page and the host's option. A reason that holds is one
 * of the design's: the host locks every annotation; a page whose report was cut and an annotation
 * written inline cannot be addressed by the update; the author's ReadOnly locks it fully and its
 * text, Locked forbids moving, resizing and deleting it but not changing its text, and
 * LockedContents forbids changing its text and nothing else (`locked` stays false then, with
 * `reason: 'author'` and `textLocked`); a Redact annotation still in the list was not adopted as
 * a mark (editing it would make a mark "Apply redactions" never applies); and one that fails a
 * rule of `unsupportedBy` carries something a redraw would lose. When several hold, `reason` is
 * the first of host, cut, inline, author, mark, unsupported among the reasons that lock the
 * annotation, passing over the author's lock of its text alone when another reason locks all of
 * it (LockedContents with an unsupported feature reports `unsupported`); each of `deletable` and
 * `textLocked` takes the strictest answer among them all.
 *
 * An `unsupported` lock locks the text too when the annotation is a free text (its text is its
 * drawing), or when a rule about the text fails: a key that may mirror it, contents or author as
 * bytes, formatted rich text, a cut report. Any other annotation locked only for what a redraw
 * would lose may still take a change of its text, which never redraws it.
 *
 * A reply (`inReplyTo`) other than a free text is never redrawn, so it is judged only by its
 * text: the cut report, its keys, the author's flags, its contents and author, its rich text and
 * its reply type; not by its colour, border, endings, flags such as Hidden, or drawing. A reply
 * that passes is not locked, which does not mean it may be drawn: every caller that edits a file
 * annotation must branch on `inReplyTo` and send such a reply, hidden or not, text-only updates.
 * A free text that replies is judged as any free text is, since its text is its drawing.
 */
export function fileLock(a: FileAnnotation, context: FileLockContext): FileLock {
  /** Each reason that holds; `full` when it locks the annotation, not only its text. */
  const holds: {
    reason: LockReason
    full: boolean
    deletable: boolean
    textLocked: boolean
  }[] = []
  const hold = (reason: LockReason, deletable: boolean, textLocked = true, full = true) =>
    holds.push({ reason, full, deletable, textLocked })
  if (context.host === 'locked') hold('host', false)
  if (context.cut || a.written?.pageCut) hold('cut', false)
  if (a.written?.direct) hold('inline', false)
  const raw = a.written?.flags ?? 0
  if (Number.isInteger(raw)) {
    const flags = raw >>> 0
    if (flags & F.READ_ONLY) hold('author', false)
    if (flags & F.LOCKED) hold('author', false, false)
    if (flags & F.LOCKED_CONTENTS) hold('author', true, true, false)
  }
  if (a.subtype === 'Redact') hold('mark', true)
  const failed = failing(a, context)
  if (failed.length > 0)
    hold(
      'unsupported',
      true,
      a.subtype === 'FreeText' || failed.some((f) => f.kind === 'text')
    )
  if (holds.length === 0) return { locked: false, deletable: true, textLocked: false }
  const order: readonly LockReason[] = [
    'host',
    'cut',
    'inline',
    'author',
    'mark',
    'unsupported',
  ]
  const locked = holds.some((h) => h.full)
  const first = order.find((r) =>
    holds.some((h) => h.reason === r && (h.full || !locked))
  )!
  return {
    locked,
    reason: first,
    deletable: holds.every((h) => h.deletable),
    textLocked: holds.some((h) => h.textLocked),
  }
}

/** The CSS properties one plain style may set, each with the values it may take. */
const PLAIN_STYLE: Readonly<Record<string, RegExp>> = {
  'font-size': /^[\d.]+\s*(pt|px)$/,
  // Each family in the list a name, or a quoted one, none empty: see `FAMILY`.
  'font-family': /^[^;]+$/,
  color: /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))$/,
  'text-align': /^(left|start)$/,
  'font-weight': /^(normal|400)$/,
  'font-style': /^normal$/,
  'font-stretch': /^normal$/,
  'text-decoration': /^none$/,
}

/**
 * What a free text's one plain style may set beside those: bold, and a slant, which the model
 * holds for the whole text. `fitsFreeText` then holds them against the model's.
 */
const FACE_STYLE: Readonly<Record<string, RegExp>> = {
  'font-weight': /^(normal|400|bold|700)$/,
  'font-style': /^(normal|italic|oblique)$/,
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

/** Whether XML 1.0 allows the code point as a character (its `Char` production). */
function xmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  )
}

/**
 * Text with its character references read; undefined for a reference XML does not define, or
 * one to a code point XML does not allow.
 */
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
      if (!xmlChar(code)) bad = true
      return xmlChar(code) ? String.fromCodePoint(code) : match
    }
    if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name]!
    bad = true
    return match
  })
  return bad ? undefined : out
}

/** A size the `font` shorthand may give: a number, in points or pixels. */
const SHORTHAND_SIZE = /^(\d+(\.\d*)?|\.\d+)(pt|px)$/
/**
 * One family of a `font-family` list: a name with no quote in it, or one in matching quotes.
 * A list with an empty entry (a trailing or doubled comma) or a stray quote is refused.
 */
const FAMILY = /^([^'",]+|'[^']*'|"[^"]*")$/
const familyList = (value: string): boolean =>
  value.split(',').every((entry) => FAMILY.test(entry.trim()))
/** A word that is not part of a family: one the shorthand's other values are written with. */
const SHORTHAND_WORD =
  /^(normal|italic|oblique|bold|bolder|lighter|[1-9]00|[\d.]+(pt|px|em|%)?|small-caps|.*condensed|.*expanded|.*\/.*)$/

/**
 * A CSS style's declarations, by property, lower case, with the `font` shorthand read as the
 * `font-style`, `font-weight`, `font-size` and `font-family` it sets. The shorthand is read as
 * CSS writes it: `normal`, a slant (`italic`, `oblique`) and a weight (`bold`, `400`, `700`) in
 * any order, then a size, then a family; or, when what follows those words is not a size, a
 * family and then a size as the last word, as a desktop editor writes it. A size carries its
 * unit. Undefined when a declaration cannot be read, or the shorthand has no size or no family,
 * puts anything after the size that follows a family, or holds anything else: small capitals, a
 * width, another weight, a line height after a slash, a system font such as `caption`, or one of
 * those words among the family's, where CSS reads none. Undefined too when the shorthand follows
 * a `font-weight` or `font-style` that is not normal and does not give its own: CSS would reset
 * it, and this does not guess which a writer meant.
 */
function declarations(style: string): Map<string, string> | undefined {
  const out = new Map<string, string>()
  for (const raw of style.split(';')) {
    const declaration = raw.trim()
    if (declaration === '') continue
    const colon = declaration.indexOf(':')
    if (colon < 0) return undefined
    const name = declaration.slice(0, colon).trim().toLowerCase()
    const value = declaration.slice(colon + 1).trim()
    if (name !== 'font') {
      out.set(name, value.toLowerCase())
      continue
    }
    const tokens = value.toLowerCase().split(/\s+/)
    let at = 0
    let slant: string | undefined
    let weight: string | undefined
    for (; at < tokens.length; at++) {
      const t = tokens[at]!
      if (t === 'normal') continue
      if (t === 'italic' || t === 'oblique') slant = t
      else if (t === 'bold' || t === '400' || t === '700') weight = t
      else break
    }
    // A size then a family, as CSS writes it; or, only when what follows the keywords is not a
    // size, a family then a size as the last word, as a desktop editor writes every free text's
    // `/DS` (`font: Helvetica,sans-serif 12.0pt`).
    const first = tokens[at]
    const sizeFirst = first !== undefined && SHORTHAND_SIZE.test(first)
    const size = sizeFirst ? first : tokens.at(-1)
    const words = sizeFirst ? tokens.slice(at + 1) : tokens.slice(at, -1)
    const family = words.join(' ')
    if (size === undefined || !SHORTHAND_SIZE.test(size) || family === '')
      return undefined
    if (words.some((word) => SHORTHAND_WORD.test(word))) return undefined
    const earlier = (property: string, plain: RegExp) => {
      const set = out.get(property)
      return set !== undefined && !plain.test(set)
    }
    if (weight === undefined && earlier('font-weight', /^(normal|400)$/)) return undefined
    if (slant === undefined && earlier('font-style', /^normal$/)) return undefined
    if (slant !== undefined) out.set('font-style', slant)
    if (weight !== undefined) out.set('font-weight', weight)
    out.set('font-size', size)
    out.set('font-family', family)
  }
  return out
}

/**
 * Whether every declaration is one a plain style may set (see `PLAIN_STYLE`); with `face`, a
 * free text's, which may also be bold or slanted (see `FACE_STYLE`).
 */
function plainDeclarations(set: ReadonlyMap<string, string>, face = false): boolean {
  return [...set].every(([name, value]) => {
    const allowed =
      face && Object.hasOwn(FACE_STYLE, name) ? FACE_STYLE[name] : PLAIN_STYLE[name]
    return (
      Object.hasOwn(PLAIN_STYLE, name) &&
      allowed!.test(value) &&
      (name !== 'font-family' || familyList(value))
    )
  })
}

/** Whether a style attribute sets only what one plain style may. */
function plainStyle(style: string, face = false): boolean {
  const set = declarations(style)
  return set !== undefined && plainDeclarations(set, face)
}

/** Whitespace as markup shows it: every run one space, none at the ends. */
const collapsed = (s: string) => s.replace(/[ \t\r\n]+/g, ' ').trim()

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
  return readPlainRichText(richText, contents) !== false
}

/**
 * `plainRichText`, giving the one style the text is in as its first paragraph writes it (`''`
 * for none), or false when the rich text is not plain. Paragraphs are in the same style when they
 * set the same declarations, in any order. With `face`, for a free text, that one style may also
 * be bold or slanted, which the caller holds against the model's font.
 */
function readPlainRichText(
  richText: string,
  contents: string,
  face = false
): string | false {
  let rest = richText.trim().replace(/^<\?xml[^?]*\?>\s*/, '')
  /** Open elements, outermost first. */
  const open: string[] = []
  /** The body's style, and each paragraph's: the style it is in, and its text. */
  let bodyStyle: string | undefined
  let bodies = 0
  const paragraphs: { style: string | undefined; spans: number; text: string }[] = []
  let closed = false
  while (rest.length > 0) {
    if (closed) {
      if (!/^\s*$/.test(rest)) return false
      break
    }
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
          if (!plainStyle(value, face)) return false
          style = value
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
  // What each style sets, a later declaration over an earlier one, compared in one order.
  const key = (style: string | undefined) =>
    style === undefined
      ? ''
      : JSON.stringify([...(declarations(style) ?? new Map<string, string>())].sort())
  if (paragraphs.some((p) => key(p.style) !== key(paragraphs[0]!.style))) return false
  const lines = contents.replace(/\r\n?/g, '\n').split('\n')
  const same =
    lines.length === paragraphs.length &&
    lines.every((line, i) => collapsed(line) === collapsed(paragraphs[i]!.text))
  return same ? (paragraphs[0]!.style ?? '') : false
}
