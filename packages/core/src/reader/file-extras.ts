// What the document reads from a file beside what the reader lists: the annotations Inkbar saved
// and other programs' redaction marks, the fields of a free text or note PDF.js leaves out, and the
// form details a widget's dictionary adds. The shapes, and the helpers that name objects and fonts.
import type { TabsOrder, WidgetAction } from '../model/form/types'

/** @internal An indirect reference such as `12 0 R`. */
export interface PdfRef {
  kind: 'ref'
  num: number
  gen: number
}

/** @internal */
export interface FontFields {
  fontFamily?: string
  fontWeight?: 'bold'
  fontStyle?: 'italic'
}

export interface FreeTextFields {
  /** Two or three points, tip first. */
  callout?: { x: number; y: number }[]
  fringe?: { left: number; top: number; right: number; bottom: number }
  head?: string
  font?: FontFields
}

/** `12R` → {num:12,gen:0}, `12R3` → {num:12,gen:3}; anything else undefined. */
export function refOfPdfjsId(id: string): PdfRef | undefined {
  const m = /^(\d+)R(\d+)?$/.exec(id)
  if (!m) return undefined
  return { kind: 'ref', num: Number(m[1]), gen: m[2] === undefined ? 0 : Number(m[2]) }
}

/** The id PDF.js gives the object `ref` names: `12R`, or `12R3` at generation 3. */
export function pdfjsIdOfRef(ref: PdfRef): string {
  return ref.gen === 0 ? `${ref.num}R` : `${ref.num}R${ref.gen}`
}

const FAMILIES: [RegExp, string][] = [
  [/^(helvetica|helv)/i, 'Helvetica'],
  [/^(times|tiro)/i, 'Times'],
  [/^cour(ier|$)/i, 'Courier'],
]

/**
 * BaseFont (or bare resource name) → Inkbar font fields; undefined for Symbol and ZapfDingbats.
 * A family matches by prefix, so `HelveticaNeue` reads as Helvetica and `CourierNewPS` as
 * Courier. Any other name keeps its own family, minus a trailing `MT` or `PSMT`.
 * With `knownOnly`, a name outside Helvetica, Times and Courier gives undefined: a bare
 * resource id such as `F1` is not a family.
 */
export function fontFromBaseName(
  name: string,
  knownOnly = false
): FontFields | undefined {
  const bare = name.replace(/^[A-Z]{6}\+/, '')
  if (/^(symbol|zapfdingbats|zadb)/i.test(bare)) return undefined
  const cut = bare.search(/[-,]/)
  const base = cut < 0 ? bare : bare.slice(0, cut)
  const style = cut < 0 ? '' : bare.slice(cut + 1)
  const known = FAMILIES.find(([re]) => re.test(base))
  if (knownOnly && !known) return undefined
  const fontFamily = known ? known[1] : base.replace(/(PS)?MT$/, '')
  if (!fontFamily) return undefined
  const font: FontFields = { fontFamily }
  if (/bold|black|heavy/i.test(style)) font.fontWeight = 'bold'
  if (/italic|oblique/i.test(style)) font.fontStyle = 'italic'
  return font
}

/** @internal An annotation that carries Inkbar's data, as the file has it now. */
export interface SavedAnnotationPlace {
  /** Zero-based page index. */
  page: number
  ref: PdfRef
  /** `/Rect` as left, bottom, right, top; undefined when it is not four numbers. */
  rect: [number, number, number, number] | undefined
  /** `/M` as written, a PDF date string; undefined when there is none. */
  modified: string | undefined
  /**
   * Whether it has a `/Popup` entry. Inkbar writes none on an annotation it creates, so another
   * program added it: such an annotation is never lifted. One of another program's annotations
   * that Inkbar changed in place keeps its pop-up, and its data is still read back in place.
   */
  popup: boolean
  /** `/IC` as written, when it is a list. */
  interior?: readonly (number | null)[]
}

/** @internal One annotation's `/IRT`: `from` replies to `to`. Both are references into the file. */
export interface ReplyLink {
  from: PdfRef
  to: PdfRef
}

/** @internal A Redact annotation with no Inkbar data: another program's unapplied mark. */
export interface ForeignMarkPlace {
  /** Zero-based page index. */
  page: number
  ref: PdfRef
  /**
   * `/QuadPoints` in groups of eight numbers, as stored; undefined when absent, empty, not a
   * multiple of eight, or not all finite.
   */
  quadPoints: number[][] | undefined
  /** `/IC` as its 1, 3 or 4 numbers; undefined otherwise. */
  fill: number[] | undefined
  /** The `/Popup` reference, when it has one. */
  popup: PdfRef | undefined
  /**
   * Whether that pop-up can go with the mark: a reference in the same page's `/Annots` to a
   * dictionary with `/Subtype /Popup` whose `/Parent` is a reference to this mark. False when
   * there is no pop-up, or when it is anything else, such as another annotation or a pop-up
   * that belongs to another.
   */
  popupListed: boolean
  /** `/OverlayText`; undefined when absent, empty or not a text string. */
  overlayText: string | undefined
}

/** @internal What a file's pages hold that lifting reads. */
export interface SavedAnnotations {
  /** The annotations that carry Inkbar's data, in page order and then `/Annots` order. */
  places: SavedAnnotationPlace[]
  /** Every `/IRT` among the pages' annotations, whoever wrote the reply. */
  replies: ReplyLink[]
  /** In page order and then `/Annots` order. */
  marks: ForeignMarkPlace[]
}

/** @internal What a widget's dictionary holds that PDF.js does not report. */
export interface WidgetExtras {
  /** A checkbox or radio widget's on state: the first `/AP /N` key that is not `Off`. */
  onState?: string
  /** A checkbox or radio widget's `/AP /N` has an `Off` appearance. */
  offAppearance?: true
  /** A checkbox or radio field's `/V` state name, which PDF.js reports as an export value. */
  state?: string
  /** A checkbox or radio field's `/DV` state name. */
  defaultState?: string
  /** The `/DA` font, resolved through `/DR` to its `/BaseFont`. */
  font?: FontFields
  /** `/MK /CA`. */
  caption?: string
  /** The field has `/PMD`, which marks a barcode field. */
  barcode?: true
  /** `/TU` from the widget or its terminal field; PDF.js reads only the widget's. */
  tooltip?: string
}

/** @internal Form details worked out from the facts the engine reports of the file. */
export interface FormExtras {
  /** SubmitForm actions, by widget id. */
  submits: Map<string, WidgetAction>
  /** Names of fields holding a certificate signature. */
  signed: Set<string>
  /** Fields a signature's `/Lock` or FieldMDP transform makes read-only. */
  lockedFields: Set<string>
  /** DocMDP with P 1: no changes at all. */
  lockAll: boolean
  /** Page `/Tabs`, by page index, for pages that set one. */
  tabs: Map<number, TabsOrder>
  /** What each widget's own dictionary adds, by PDF.js widget id (`12R`). */
  widgets: Map<string, WidgetExtras>
  /**
   * The page a widget's GoTo goes to, by widget id: from its `/A`, or its `/Dest` when it has no
   * `/A`. A named destination is in when the engine finds the name and it goes to a page of the file.
   */
  destPages: Map<string, number>
  /** Widgets whose own `/A` is a JavaScript action (not one that only has JavaScript in `/Next`). */
  scriptActions: Set<string>
  /**
   * The GoTo, URI, Named, ResetForm and SubmitForm actions in each widget `/A`'s `/Next` chain,
   * in order, by widget id.
   */
  next: Map<string, WidgetAction[]>
}

export function emptyFormExtras(): FormExtras {
  return {
    submits: new Map(),
    signed: new Set(),
    lockedFields: new Set(),
    lockAll: false,
    tabs: new Map(),
    widgets: new Map(),
    destPages: new Map(),
    scriptActions: new Set(),
    next: new Map(),
  }
}
