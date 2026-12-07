// A page's annotations and their structure order, as the module's `INK_Annots_Page` and
// `INK_Struct_Order` reports give them.
import { EngineError } from '../errors.ts'

import {
  array,
  bad,
  boolean,
  count,
  fail,
  fileText,
  name,
  number,
  numberOrNull,
  numbers,
  object,
  objectId,
  oneOf,
  onlyTrue,
  parse,
  present,
  ref,
  takeJson,
  type Json,
} from './report.ts'

import type {
  AnnotationFacts,
  AppearanceFacts,
  PageAnnotations,
  StructureOrder,
} from '../types.ts'
import type { Heap } from './strings.ts'

const APPEARANCES = ['stream', 'states'] as const

/**
 * A name the report writes as `null` only when its budget ran out. Then the entry says
 * `truncated` (`cut`), and the name is left out.
 */
export function cutName(
  item: Json,
  key: string,
  what: string,
  cut = item.truncated === true
): string | undefined {
  const value = item[key]
  if (value !== null) return name(value, what, key)
  if (!cut) throw bad(what, key, 'a name, or null in a cut entry')
  return undefined
}

/** A dash as written: its numbers, or `null` when the file's entry is not a list. */
const dash = (value: unknown, what: string, key: string): (number | null)[] | null =>
  value === null ? null : numbers(value, what, key)

/** The keys an annotation and a widget share, written alike for both. */
export function appearanceFacts(item: Json, what: string): AppearanceFacts {
  const facts: AppearanceFacts = {
    rect: item.rect === null ? null : numbers(item.rect, what, 'rect'),
    rectOk: boolean(item.rectOk, what, 'rectOk'),
    flags: number(item.flags, what, 'flags'),
    hasAppearance: boolean(item.hasAppearance, what, 'hasAppearance'),
    appearanceStates: present(item.states)
      ? array(item.states, what, 'states').map((s) => name(s, what, 'states'))
      : [],
  }
  if (facts.rect && facts.rect.length > 4) throw bad(what, 'rect', 'four numbers at most')
  if (!('appearance' in item)) throw bad(what, 'appearance', 'stream, states or null')
  if (item.appearance !== null)
    facts.appearance = oneOf(APPEARANCES, item.appearance, what, 'appearance')
  if (present(item.states) !== (facts.appearance === 'states'))
    throw bad(what, 'states', 'a list exactly when the appearance is states')
  if ('as' in item) {
    const state = cutName(item, 'as', what)
    if (state !== undefined) facts.appearanceState = state
  }
  if (present(item.borderStyle)) {
    const style = object(item.borderStyle, what, 'borderStyle')
    facts.borderStyle = {
      width: numberOrNull(style.width, what, 'borderStyle.width'),
      style: style.style === null ? null : name(style.style, what, 'borderStyle.style'),
    }
    if ('dash' in style)
      facts.borderStyle.dash = dash(style.dash, what, 'borderStyle.dash')
  }
  if (present(item.border)) facts.border = numbers(item.border, what, 'border')
  if ('borderDash' in item) {
    if (!facts.border) throw bad(what, 'borderDash', 'a dash only beside border')
    facts.borderDash = dash(item.borderDash, what, 'borderDash')
  }
  return facts
}

function annotation(raw: unknown, what: string): AnnotationFacts {
  const item = object(raw, what, 'annots')
  const entry: AnnotationFacts = {
    index: count(item.index, what, 'index'),
    subtype: cutName(item, 'subtype', what) ?? '',
    ...objectId(item, what),
    ...appearanceFacts(item, what),
    keys: [],
  }
  for (const key of ['quads', 'color', 'interiorColor', 'line', 'vertices'] as const)
    if (present(item[key])) entry[key] = numbers(item[key], what, key)
  if (present(item.opacity)) entry.opacity = number(item.opacity, what, 'opacity')
  else if (item.opacity === null) entry.opacity = null
  for (const key of ['contents', 'author', 'created', 'modified'] as const)
    if (present(item[key])) entry[key] = fileText(item[key], what, key)
  for (const key of ['icon', 'intent'] as const)
    if (key in item) {
      const value = cutName(item, key, what)
      if (value !== undefined) entry[key] = value
    }
  if (present(item.inReplyTo)) entry.inReplyTo = ref(item.inReplyTo, what, 'inReplyTo')
  if (present(item.replyType)) entry.replyType = name(item.replyType, what, 'replyType')
  if (present(item.rotate)) entry.rotate = number(item.rotate, what, 'rotate')
  if (present(item.lineEndings))
    entry.lineEndings = array(item.lineEndings, what, 'lineEndings').map((n) =>
      n === null ? null : name(n, what, 'lineEndings')
    )
  if (present(item.inkLists))
    entry.inkLists = array(item.inkLists, what, 'inkLists').map((path) =>
      path === null ? null : numbers(path, what, 'inkLists')
    )
  if (present(item.da)) entry.defaultAppearance = fileText(item.da, what, 'da')
  if ('q' in item) entry.alignment = numberOrNull(item.q, what, 'q')
  if (onlyTrue(item.pmd, what, 'pmd')) entry.paperMetadata = true
  if (present(item.parent)) entry.parent = ref(item.parent, what, 'parent')
  if (onlyTrue(item.savedData, what, 'savedData')) entry.savedData = true
  if (onlyTrue(item.popup, what, 'popup')) entry.popup = true
  if (present(item.popupRef)) entry.popupRef = ref(item.popupRef, what, 'popupRef')
  if (present(item.overlayText))
    entry.overlayText = fileText(item.overlayText, what, 'overlayText')
  for (const key of ['callout', 'fringe'] as const)
    if (present(item[key])) entry[key] = numbers(item[key], what, key)
  if (present(item.lineEnding))
    entry.lineEnding = name(item.lineEnding, what, 'lineEnding')
  if (present(item.defaultAppearanceFont))
    entry.defaultAppearanceFont = name(
      item.defaultAppearanceFont,
      what,
      'defaultAppearanceFont'
    )
  if (present(item.appearanceText))
    entry.appearanceText = appearanceText(item.appearanceText, what)
  if (present(item.appearanceStroke))
    entry.appearanceStroke = appearanceStroke(item.appearanceStroke, what)
  if (present(item.richText)) entry.richText = fileText(item.richText, what, 'richText')
  if (present(item.defaultStyle))
    entry.defaultStyle = fileText(item.defaultStyle, what, 'defaultStyle')
  if (present(item.appearanceAlpha))
    entry.appearanceAlpha = appearanceAlpha(item.appearanceAlpha, what)
  if (present(item.appearanceBlend))
    entry.appearanceBlend = array(item.appearanceBlend, what, 'appearanceBlend').map(
      (n) => name(n, what, 'appearanceBlend')
    )
  if (onlyTrue(item.appearanceForms, what, 'appearanceForms'))
    entry.appearanceForms = true
  if (present(item.textEscapes))
    entry.textEscapes = array(item.textEscapes, what, 'textEscapes').map((n) =>
      name(n, what, 'textEscapes')
    )
  entry.keys = array(item.keys, what, 'keys').map((key) => name(key, what, 'keys'))
  if (onlyTrue(item.truncated, what, 'truncated')) entry.truncated = true
  return entry
}

/** `appearanceAlpha`: each list of finite numbers, absent when the stream sets none. */
function appearanceAlpha(
  raw: unknown,
  what: string
): NonNullable<AnnotationFacts['appearanceAlpha']> {
  const item = object(raw, what, 'appearanceAlpha')
  const alpha: NonNullable<AnnotationFacts['appearanceAlpha']> = {}
  for (const key of ['fill', 'stroke'] as const)
    if (present(item[key]))
      alpha[key] = array(item[key], what, `appearanceAlpha.${key}`).map((n) =>
        number(n, what, `appearanceAlpha.${key}`)
      )
  return alpha
}

/** `appearanceText`: a key is absent when the stream gave no answer. */
function appearanceText(
  raw: unknown,
  what: string
): NonNullable<AnnotationFacts['appearanceText']> {
  const item = object(raw, what, 'appearanceText')
  const text: NonNullable<AnnotationFacts['appearanceText']> = {}
  if (present(item.fontSize))
    text.fontSize = number(item.fontSize, what, 'appearanceText.fontSize')
  if (present(item.color))
    text.color = array(item.color, what, 'appearanceText.color').map((n) =>
      number(n, what, 'appearanceText.color')
    )
  if (present(item.origin)) {
    const [x, y, ...rest] = array(item.origin, what, 'appearanceText.origin').map((n) =>
      number(n, what, 'appearanceText.origin')
    )
    if (x === undefined || y === undefined || rest.length > 0)
      throw bad(what, 'appearanceText.origin', 'two numbers')
    text.origin = [x, y]
  }
  if (present(item.font)) text.font = name(item.font, what, 'appearanceText.font')
  if (onlyTrue(item.fontEmbedded, what, 'appearanceText.fontEmbedded'))
    text.fontEmbedded = true
  return text
}

/** `appearanceStroke`: the colour of the first stroke, and whether a later one differs. */
function appearanceStroke(
  raw: unknown,
  what: string
): NonNullable<AnnotationFacts['appearanceStroke']> {
  const item = object(raw, what, 'appearanceStroke')
  const stroke: NonNullable<AnnotationFacts['appearanceStroke']> = {
    color: array(item.color, what, 'appearanceStroke.color').map((n) =>
      number(n, what, 'appearanceStroke.color')
    ),
  }
  if (onlyTrue(item.rect, what, 'appearanceStroke.rect')) stroke.rect = true
  if (onlyTrue(item.mixed, what, 'appearanceStroke.mixed')) stroke.mixed = true
  return stroke
}

/** The JSON `INK_Annots_Page` returns. */
export function parsePageAnnotations(text: string): PageAnnotations {
  const what = "A page's annotations"
  const root = object(parse(text, what), what, 'root')
  const truncated = boolean(root.truncated, what, 'truncated')
  const result: PageAnnotations = {
    annotations: array(root.annots, what, 'annots').map((raw) => annotation(raw, what)),
    truncated,
  }
  if (!('tabs' in root)) throw bad(what, 'tabs', 'a name or null')
  if (root.tabs !== null) result.tabs = name(root.tabs, what, 'tabs')
  return result
}

export function readPageAnnotations(
  heap: Heap,
  doc: number,
  index: number
): PageAnnotations {
  return parsePageAnnotations(
    takeJson(heap, heap.fn.INK_Annots_Page(doc, index), "A page's annotations")
  )
}

/** The JSON `INK_Struct_Order` returns. */
export function parseStructureOrder(text: string): StructureOrder {
  const what = "A page's structure order"
  const root = object(parse(text, what), what, 'root')
  return {
    order: array(root.order, what, 'order').map((n) => {
      const objectNumber = count(n, what, 'order')
      if (objectNumber === 0) throw bad(what, 'order', 'object numbers from 1')
      return objectNumber
    }),
    truncated: boolean(root.truncated, what, 'truncated'),
  }
}

export function readStructureOrder(
  heap: Heap,
  doc: number,
  index: number
): StructureOrder {
  return parseStructureOrder(
    takeJson(heap, heap.fn.INK_Struct_Order(doc, index), "A page's structure order")
  )
}

/**
 * An annotation's saved data, as `INK_Annot_SavedData` returns it: the decoded `/INKB_Gloss`
 * stream, copied out of engine memory, or `undefined` when the module gives none.
 */
export function readAnnotationData(
  heap: Heap,
  doc: number,
  index: number,
  objectNumber: number,
  generation: number
): Uint8Array | undefined {
  const fn = heap.fn
  const size = fn.malloc(4)
  if (size === 0) throw new EngineError('out-of-memory', 'The engine ran out of memory.')
  try {
    new DataView(heap.native.HEAPU8.buffer).setInt32(size, 0, true)
    const pointer = fn.INK_Annot_SavedData(doc, index, objectNumber, generation, size)
    if (pointer === 0) return undefined
    try {
      const length = new DataView(heap.native.HEAPU8.buffer).getInt32(size, true)
      if (length < 0) throw fail("An annotation's saved data")
      // A copy: the view on engine memory is gone once the block is freed.
      return heap.native.HEAPU8.slice(pointer, pointer + length)
    } finally {
      if (!heap.stopped) fn.INK_Json_Free(pointer)
    }
  } finally {
    if (!heap.stopped) fn.free(size)
  }
}
