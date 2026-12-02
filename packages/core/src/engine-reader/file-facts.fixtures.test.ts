// Pins what the engine's facts give for every fixture that opens: the annotations Inkbar saved,
// the ids in their saved data, a free text's and a note's embedded fields, and the form details.
// One snapshot entry per fixture, with maps and sets written in sorted order.
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import {
  pdfjsIdOfRef,
  type FormExtras,
  type FreeTextFields,
  type SavedAnnotations,
} from '../reader/file-extras'

import {
  defaultAppearanceText,
  parseDefaultAppearance,
  rectOf,
  refId,
} from './file-values'
import { formExtrasOf } from './form-extras'
import { freeTextFieldsOf, savedAnnotationsOf, savedText, textIconOf } from './saved'

import type { FileDestinationShape, FormFactsShape, PageAnnotationsShape } from './types'
import type { Engine, EngineDocument } from '@inkbar/engine'

const latin1 = (bytes: Uint8Array): string => String.fromCharCode(...bytes)

/** A file as the engine reports it. */
interface Read {
  doc: EngineDocument
  pages: PageAnnotationsShape[]
  form: FormFactsShape
  /** The saved data of each annotation flagged with it, by id. */
  data: Map<string, Uint8Array | undefined>
  /** Every widget with an object, by id. */
  widgetIds: string[]
}

let engine: Engine
/** The documents the running test opened. */
const open: EngineDocument[] = []

beforeAll(async () => {
  const m = await import('@inkbar/engine')
  engine = await m.createEngine({ worker: false })
})

afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()))
})

afterAll(async () => {
  await engine.destroy()
})

const passwordOf = (name: FixtureName) => manifest[name].password

/** The engine's facts about the file `bytes` holds. */
async function read(bytes: Uint8Array, password: string | undefined): Promise<Read> {
  const doc = await engine.open(bytes, password !== undefined ? { password } : {})
  open.push(doc)
  const pages: PageAnnotationsShape[] = []
  const data = new Map<string, Uint8Array | undefined>()
  for (let i = 0; i < doc.pageCount; i++) {
    const facts = await doc.pageAnnotations(i)
    pages.push(facts)
    for (const a of facts.annotations)
      if (a.savedData && a.objectNumber !== undefined) {
        const ref = { objectNumber: a.objectNumber, generation: a.generation ?? 0 }
        data.set(refId(ref), await doc.annotationData(i, ref))
      }
  }
  const form = await doc.formFields()
  const widgetIds = form.fields.flatMap((f) =>
    f.widgets.flatMap((w) =>
      w.objectNumber === undefined
        ? []
        : [refId({ objectNumber: w.objectNumber, generation: w.generation ?? 0 })]
    )
  )
  return { doc, pages, form, data, widgetIds }
}

const readFixture = async (name: FixtureName) =>
  read(await fixtureBytes(name), passwordOf(name))

/** The page a named destination goes to: an explicit one whose page is a page of the file. */
async function pageOfName(doc: EngineDocument, bytes: Uint8Array) {
  const d = await doc.namedDestination(bytes)
  return d && !('name' in d) && d.pageRef && d.page >= 0 ? d.page : undefined
}

/** The named destinations the form's widgets go to, each resolved once. */
async function namedPages(r: Read) {
  const names = new Map<string, number | undefined>()
  const note = async (d: FileDestinationShape | undefined) => {
    if (d && 'name' in d && !names.has(latin1(d.name)))
      names.set(latin1(d.name), await pageOfName(r.doc, d.name))
  }
  for (const f of r.form.fields)
    for (const w of f.widgets) {
      await note(w.destination)
      await note(w.action?.destination)
      for (const a of w.action?.next ?? []) await note(a.destination)
    }
  return (d: FileDestinationShape) =>
    'name' in d ? names.get(latin1(d.name)) : undefined
}

/** What a side reads from a file, keyed by object reference (`12R`). */
interface Side {
  saved: SavedAnnotations
  /** Saved data as text, by the place's id. */
  texts: Record<string, string | undefined>
  freeText: Record<string, FreeTextFields>
  icons: Record<string, string | undefined>
  extras: FormExtras
}

/** Each FreeText and Text annotation of the file with an object, with what reading it needs. */
function notesOf(r: Read) {
  return r.pages.flatMap((p) =>
    p.annotations.flatMap((a) => {
      if (a.objectNumber === undefined) return []
      if (a.subtype !== 'FreeText' && a.subtype !== 'Text') return []
      const ref = { objectNumber: a.objectNumber, generation: a.generation ?? 0 }
      const da = parseDefaultAppearance(
        defaultAppearanceText(a.defaultAppearance, r.form.defaultAppearance)
      )
      return [{ a, id: refId(ref), rect: rectOf(a), daFont: da.fontName || undefined }]
    })
  )
}

async function engineSide(r: Read): Promise<Side> {
  const saved = savedAnnotationsOf(r.pages)
  const texts: Side['texts'] = {}
  for (const p of saved.places) {
    const id = pdfjsIdOfRef(p.ref)
    texts[id] = savedText(r.data.get(id))
  }
  const freeText: Side['freeText'] = {}
  const icons: Side['icons'] = {}
  for (const { a, id, rect } of notesOf(r)) {
    if (a.subtype === 'FreeText')
      freeText[id] = freeTextFieldsOf(a, rect, r.form.defaultAppearance)
    else icons[id] = textIconOf(a)
  }
  const extras = formExtrasOf(r.form, r.pages, r.widgetIds, await namedPages(r))
  return { saved, texts, freeText, icons, extras }
}

/** The id of the annotation a saved text holds, when it holds one. */
function idIn(text: string | undefined): string | null {
  if (text === undefined) return null
  try {
    const data = JSON.parse(text) as { annotation?: { id?: unknown } } | null
    const id = data?.annotation?.id
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

const order = (a: unknown, b: unknown) => {
  const x = JSON.stringify(a)
  const y = JSON.stringify(b)
  return x < y ? -1 : x > y ? 1 : 0
}

/** `value` with each map as its entries and each set as its members, in sorted order. */
function sorted(value: unknown): unknown {
  if (value instanceof Map)
    return {
      map: [...value]
        .map(([k, v]): [unknown, unknown] => [k, sorted(v)])
        .sort(([a], [b]) => order(a, b)),
    }
  if (value instanceof Set) return { set: [...value].map(sorted).sort(order) }
  if (Array.isArray(value)) return value.map(sorted)
  if (value instanceof Uint8Array) return value
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sorted(v)]))
  return value
}

const opening = (Object.keys(manifest) as FixtureName[]).filter((n) => manifest[n].opens)

describe('the file facts the engine gives for every fixture', () => {
  it('covers every fixture that opens', () => {
    expect(opening.length).toBeGreaterThan(150)
  })

  it.each(opening)('read %s', async (name) => {
    const side = await engineSide(await readFixture(name))
    expect(
      sorted({
        saved: side.saved,
        savedIds: Object.fromEntries(
          Object.entries(side.texts).map(([place, text]) => [place, idIn(text)])
        ),
        freeText: side.freeText,
        icons: side.icons,
        extras: side.extras,
      })
    ).toMatchSnapshot()
  })
})
