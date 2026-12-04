// What the reader tells the document about the file itself: its annotations and form fields as
// they stand in the file, and the facts of its trailer and Info dictionary.
import type { Quad } from '../model/geometry'

/**
 * @internal One annotation of a page that is listed (see `listed` in engine-reader/links.ts).
 * Colours are RGB, each 0–255.
 */
export interface FileAnnotation {
  /** The object reference as core writes it: `12R`, `12R3`. Invented for a direct object. */
  id: string
  subtype: string
  /** `/Rect` in user space, lower-left corner first; all 0 when it is not four numbers. */
  rect: [number, number, number, number]
  hasAppearance: boolean
  /** `/QuadPoints` as written, each quad's corners put in `Quad`'s order. */
  quads?: Quad[]
  color?: [number, number, number]
  /** `/IC`, converted as `/C` is. */
  interiorColor?: [number, number, number]
  /** `/CA` as written, on every kind; 1 when it is absent or not a number. */
  opacity?: number
  contents?: string
  author?: string
  /** `/CreationDate` as written. */
  created?: string
  /** `/M` as written. */
  modified?: string
  /**
   * A note's `/Name`. PDF.js gives `Note` when there is none and `NoIcon` when the note has an
   * appearance stream, whatever its `/Name`.
   */
  icon?: string
  /** The id of the annotation `/IRT` names. */
  inReplyTo?: string
  /** `/IT`. */
  intent?: string
  /** A Line's `/L`. */
  line?: [number, number, number, number]
  /** A Line's or PolyLine's `/LE`: its two names as written, known to Inkbar or not. */
  lineEndings?: [string, string]
  /** A Polygon's or PolyLine's `/Vertices`, flat. */
  vertices?: number[]
  /** `/InkList`, each path flat. */
  inkLists?: number[][]
  /**
   * The border, from `/BS`, else `/Border`. `width` is the width a reader draws (see `borderOf`).
   * `style` is `/BS /S` as written, or `D` for a `/Border` with a dash that is not empty; absent
   * when neither says. `dash` is `/BS /D`, else `/Border`'s dash, as written; absent when there
   * is none or an entry is not a number.
   */
  border?: { width: number; style?: string; dash?: number[] }
  /** What `/DA` sets. */
  defaultAppearance?: {
    fontSize: number
    fontName?: string
    color?: [number, number, number]
  }
  /**
   * What the dictionary holds as written, beside the values read from it above: what tells
   * whether Inkbar's model holds everything the annotation's drawing shows (see
   * `model/annotations/file-lock.ts`). Absent when the reader gives none; the annotation then
   * stays locked.
   */
  written?: FileAnnotationWritten
}

/**
 * @internal An annotation dictionary's entries as written, for working out whether it can be
 * changed. A number the file writes as something else is `null`; a key not described here is
 * still named in `keys`.
 */
export interface FileAnnotationWritten {
  /** The names of the dictionary's own keys, without the slash: at most 256. */
  keys: readonly string[]
  /**
   * Present when the report on it was cut: more than 256 keys, a string or a list past its cap,
   * or the report's budget spent; and when the engine could not follow the whole of its normal
   * appearance (a stream or painted form past its bounds, a pattern, a Type 3 font, a soft mask),
   * so the file may draw something the facts below do not give.
   */
  truncated?: true
  /** `/F`, 0 when absent. */
  flags: number
  /** Written inline in `/Annots`, with no object of its own. */
  direct?: true
  /** The page's annotation report was cut short. */
  pageCut?: true
  /** The dictionary has `/INKB_Gloss`, whatever it holds. */
  savedData?: true
  /**
   * The id of its pop-up (`12R`): the `/Popup` reference, when the same page lists a Popup under
   * it whose `/Parent` is this annotation. Absent for any other `/Popup`: one that is missing,
   * off the page, or another's.
   */
  popup?: string
  /** `/Rect` as written, left, bottom, right, top; absent when it is not four numbers. */
  rect?: [number, number, number, number]
  /** `/Contents` is bytes that are not text. */
  contentsBytes?: true
  /** `/T` is bytes that are not text. */
  authorBytes?: true
  /**
   * `/Contents` or `/T` held an escape (U+001B) opening a language code, as the engine reports
   * (`textEscapes`) or as its text still shows: the import drops it from the model's text.
   */
  textEscape?: true
  /** `/RC` as text; absent when there is none, or the reader could not read it as text. */
  richText?: string
  /** `/DS` as text; absent when there is none, or it is not a text string. */
  defaultStyle?: string
  /**
   * The distinct `/ca` (`fill`) and `/CA` (`stroke`) the graphics states of the normal appearance
   * stream set, and those of every form it paints, when `/AP /N` is one stream.
   */
  appearanceAlpha?: {
    readonly fill?: readonly number[]
    readonly stroke?: readonly number[]
  }
  /** The distinct `/BM` names of those graphics states. */
  appearanceBlend?: readonly string[]
  /**
   * That stream paints a form XObject. What the form's graphics states set is in
   * `appearanceAlpha` and `appearanceBlend`.
   */
  appearanceForms?: true
  /**
   * A FreeText's: the colour its normal appearance strokes its first path in, by its components
   * as set (one a grey, three RGB, four CMYK), the forms it paints included; `rect` when that
   * path is one closed rectangle along the axes and nothing else, as a box's border is and an
   * underline or a leader line is not; `mixed` when a later stroke is in another colour. Absent when it strokes nothing, or in a colour the engine cannot
   * give.
   */
  appearanceStroke?: {
    readonly color: readonly number[]
    readonly rect?: true
    readonly mixed?: true
  }
  /**
   * A FreeText's: the `/BaseFont` of the font its normal appearance shows its first text in.
   * Absent when it shows none, or the engine found no name for the font.
   */
  appearanceFont?: string
  /**
   * A FreeText's: where its normal appearance starts the first text it shows, the origin of the
   * first glyph in the page's user space. Absent when it shows none.
   */
  appearanceTextOrigin?: readonly [number, number]
  /** A FreeText's: that font holds a font program of its own. */
  appearanceFontEmbedded?: true
  /**
   * A FreeText's: the font its `/DA` names, as the read after `ready` gives the model it (the
   * `/BaseFont` in `/DR`, else a standard font's resource name). Absent when it names none Inkbar
   * maps.
   */
  font?: { fontFamily?: string; fontWeight?: 'bold'; fontStyle?: 'italic' }
  /**
   * A FreeText's: the name of the font its `/DA` names, as written: the `/BaseFont` found for it
   * in `/DR`, else the font's resource name in the `/DA`. Absent when the `/DA` names no font.
   */
  fontName?: string
  /**
   * Whether `/Rect` is four numbers, a Line's `/L` four numbers, and every entry of `/L`,
   * `/Vertices` and `/InkList` (and of each `/InkList` path) is a number.
   */
  geometryWhole: boolean
  /** `/C` as written, when it is a list. */
  color?: readonly (number | null)[]
  /** `/IC` as written, when it is a list. */
  interiorColor?: readonly (number | null)[]
  /** `/CA` as written. */
  opacity?: number | null
  /**
   * The border width as written: `/BS /W` when there is a `/BS`, else `/Border`'s third entry;
   * `null` when that is not a number, absent when neither gives one.
   */
  borderWidth?: number | null
  /** `/Border`'s first three entries, when it is a list. */
  border?: readonly (number | null)[]
  /** `/LE` when it is a list: each entry, `null` when it is not a name. */
  lineEndings?: readonly (string | null)[]
  /** `/LE` when it is one name. */
  lineEnding?: string
  /** `/Name`, when it is a name. */
  name?: string
  /** `/RT`, when it is a name (`keys` still names `RT` when it is not). */
  replyType?: string
  /** The annotation's own `/Rotate`, when it is a number (`keys` still names it when not). */
  rotate?: number
  /**
   * A FreeText's: the operators of the `/DA` it is drawn with (its own, else `/AcroForm`'s), in
   * order, each once for each time it is used.
   */
  defaultAppearanceOperators?: readonly string[]
  /** `/Q` as written. */
  alignment?: number | null
  /** `/CL` as written. */
  callout?: readonly (number | null)[]
  /** `/RD` as written. */
  fringe?: readonly (number | null)[]
  /** How `/AP /N` is written: one stream, or a dictionary of states. Absent when it is neither. */
  appearance?: 'stream' | 'states'
  /** The names of the states `/AP /N` holds when it is a dictionary of states; none otherwise. */
  appearanceStates: readonly string[]
  /** `/AS`, when it is a name. */
  appearanceState?: string
}

/** @internal What a widget's actions hold, as the file says it. */
export interface FileWidgetActions {
  /**
   * JavaScript sources by event name (`Action`, `Keystroke`, `Format`, `Validate`, `Calculate`,
   * …).
   */
  scripts?: Record<string, string[]>
  /**
   * Present, and true, when the widget's one date or time Keystroke script is given after its one
   * date or time Format script under `Format`, and not under `Keystroke`, as PDF.js gives them for
   * its own date input.
   */
  keystrokeInFormat?: true
  /** A URI action's address, or the one a JavaScript `/A` opens with `app.launchURL`. */
  url?: string
  /** The `app.launchURL` call that gave `url` asks for a new window. */
  newWindow?: boolean
  /** A Named action's name. */
  named?: string
  /** A ResetForm action: field names, field object ids, and whether they are the ones reset. */
  resetForm?: { fields: string[]; refs: string[]; include: boolean }
}

/** @internal One widget of a field. Colours are RGB, each 0–255. */
export interface FileWidget {
  /** The object reference as core writes it: `12R`, `12R3`. */
  id: string
  page: number
  /** Position among the page's listed annotations; Tab order shares it with links. */
  at: number
  /** `/Rect` in user space, lower-left corner first; all 0 when it is not four numbers. */
  rect: [number, number, number, number]
  /** `/F`, with Hidden also set for a widget the reader hides (PDF.js: a text widget's `/PMD`). */
  flags: number
  hasAppearance: boolean
  /** A checkbox's or radio's on value, mapped through `/Opt`. */
  onValue?: string
  /**
   * A checkbox widget's own value, from its `/AS` (else the field's `/V`): its on value, mapped
   * through `/Opt`, or `Off`. `FileField.value` is its first widget's.
   */
  value?: string
  border?: { width: number; style?: number }
  /** `/MK /BC`. */
  borderColor?: [number, number, number]
  /** `/MK /BG`. */
  backgroundColor?: [number, number, number]
  /** `/MK /R`. */
  rotation?: number
  /** `/Q`: 0 left, 1 centre, 2 right. */
  alignment?: number
  /** The widget's own `/TU`. */
  tooltip?: string
  /** What `/DA` sets. */
  defaultAppearance?: {
    fontSize: number
    fontName?: string
    color?: [number, number, number]
  }
  actions: FileWidgetActions
}

/** @internal */
export type FileFieldKind =
  'text' | 'checkbox' | 'radio' | 'button' | 'combo' | 'list' | 'signature'

/** @internal One terminal field with its widgets in document order. */
export interface FileField {
  /** The full name. */
  name: string
  kind: FileFieldKind
  /** `/Ff`. */
  flags: number
  /** `/V`; a checkbox's or radio's is its export value, mapped through `/Opt`. */
  value?: string | string[]
  /** `/DV`, as `value` is read. */
  defaultValue?: string | string[]
  /** `/Opt` of a choice field. */
  options?: { exportValue: string; displayValue: string }[]
  /** `/MaxLen`. */
  maxLength?: number
  widgets: FileWidget[]
}

/** @internal */
export interface FileFacts {
  title?: string
  author?: string
  encrypted: boolean
}

/** @internal A file's JavaScript, as text. Nothing here is run by a reader. */
export interface FileScripts {
  /** Field names in `/CO` order. */
  calculationOrder: string[]
  /**
   * `/CO` as the kept sandbox takes it: the ids of `sandboxFields()`'s objects, one per entry,
   * entries naming no field object included. Names alone cannot give them back: two fields can
   * share a name, and an entry may name no field.
   */
  calculationOrderIds: string[]
  /** Document-level scripts (the `/Names /JavaScript` tree) in name order. */
  document: { name: string; source: string }[]
  /**
   * Document actions by event: `OpenAction`, `WillClose`, `WillSave`, `DidSave`, `WillPrint`,
   * `DidPrint`.
   */
  documentActions: Record<string, string[]>
  /**
   * The dictionaries a walk of `/AcroForm /Fields` reaches that PDF.js gives the sandbox an object
   * for, grouped by the name the walk gives them, names in the order the walk first reaches each.
   * The walk follows references only, each once, and skips a Link dictionary with what lies under
   * it; a dictionary is named by the names above it in the walk and its own `/T`.
   *
   * One entry for each dictionary with `/Kids` that is not a widget (`id` and `container` given),
   * followed by the ids of the widgets after it under the name; and one entry, with no `id`, for
   * widgets under a name before any such dictionary. A name can repeat: two dictionaries of one
   * full name are two entries. An entry may list no widgets: a parent whose kids are fields. The
   * sandbox's field objects are built from these and the fields' facts.
   */
  fields: {
    name: string
    id?: string
    widgets: string[]
    /** The facts of the dictionary `id` names, present exactly when `id` is. */
    container?: FileFieldContainer
  }[]
}

/**
 * @internal A field-tree dictionary with `/Kids` that is not a widget, as PDF.js reads it for the
 * sandbox. Colours are RGB, each 0–255.
 */
export interface FileFieldContainer {
  /** Its full name: its own `/T` and each `/T` up its `/Parent` chain, an empty one kept. */
  fullName: string
  /** The ids of its `/Kids` entries written as references, in order. */
  kids: string[]
  /** JavaScript by event name: `/AA` merged along `/Parent`, and `Action` for its own `/A`. */
  scripts?: Record<string, string[]>
  /** The page `/P` names, -1 when it names none. */
  page: number
  /** Its own `/MK /BC`. */
  borderColor?: [number, number, number]
  /** Its own `/MK /BG`. */
  backgroundColor?: [number, number, number]
  /** `/MK /R` when it has `/MK`, else `/Rotate`: a whole multiple of 90 in 0–270, else 0. */
  rotation: number
}
