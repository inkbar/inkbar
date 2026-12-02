// Reads every fixture both ways, through the engine's facts and through core's own PDF object
// reader, and requires the same saved annotations, saved data, free text and note fields and
// form details. A file the object reader cannot open is held to its plain twin.
import { readFile } from 'node:fs/promises'

import { fixtureBytes, fixturePath, manifest, type FixtureName } from '@inkbar/fixtures'
import { qpdfAvailable, qpdfQdf, requireQpdfInCi } from '@inkbar/fixtures/qpdf'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { readLifted, type LiftedAnnotation } from '../model/annotations/embedded-fields'
import { liftable } from '../model/annotations/saved-data'
import {
  readFreeTextFields,
  readInkbarData,
  readSavedAnnotations,
  readTextIcon,
} from '../pdf/annotation-fields'
import { readFormExtras } from '../pdf/form-fields'
import { openPdfObjects, type PdfObjects } from '../pdf/objects'
import {
  emptyFormExtras,
  pdfjsIdOfRef,
  refOfPdfjsId,
  type FormExtras,
  type FreeTextFields,
  type PdfRef,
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
import type { Annotation } from '../model/annotations/types'
import type { WidgetAction } from '../model/form/types'
import type { Engine, EngineDocument } from '@inkbar/engine'

/**
 * The twin each file the object reader cannot open is held to: a plain file, with `page` when
 * only that page of it is the file's; the annotations Inkbar saved into it (`json`); the file as
 * qpdf decrypts it (`decrypted`); or, for a file that holds no annotation and no form, nothing
 * (`empty`), which any reader reads as nothing.
 */
const TWINS: Partial<
  Record<
    FixtureName,
    { file: FixtureName; page?: number } | 'json' | 'decrypted' | 'empty'
  >
> = {
  'callout-encrypted': { file: 'standard-callout' },
  'callout-bad-xref': { file: 'standard-callout' },
  'saved-encrypted': 'json',
  'saved-annotations-encrypted': { file: 'saved-annotations' },
  'saved-annotations-rc4': { file: 'saved-annotations' },
  'redact-foreign-encrypted': { file: 'redact-foreign-mark', page: 1 },
  'redact-foreign-mark-encrypted': { file: 'redact-foreign-mark' },
  'signed-encrypted': { file: 'signed' },
  'form-actions-encrypted': { file: 'form-actions' },
  // A copy of text-simple without its cross-reference table.
  'malformed-missing-xref': { file: 'text-simple' },
  // Encrypted with no plain copy kept.
  'form-restricted': 'decrypted',
  'encrypted-aes': 'empty',
  'encrypted-rc4': 'empty',
  'redact-file-encrypted': 'empty',
  // A file PDFium's own tests repair.
  'corpus-bug-42270471': 'empty',
}

requireQpdfInCi()

const latin1 = (bytes: Uint8Array): string => String.fromCharCode(...bytes)
const latin1Bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0))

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
    if (a.subtype === 'FreeText') freeText[id] = freeTextFieldsOf(a, rect)
    else icons[id] = textIconOf(a)
  }
  const extras = formExtrasOf(r.form, r.pages, r.widgetIds, await namedPages(r))
  return { saved, texts, freeText, icons, extras }
}

async function objectSide(r: Read, objs: PdfObjects): Promise<Side> {
  const saved = await readSavedAnnotations(objs)
  const texts: Side['texts'] = {}
  for (const p of saved.places)
    texts[pdfjsIdOfRef(p.ref)] = await readInkbarData(objs, p.ref)
  const freeText: Side['freeText'] = {}
  const icons: Side['icons'] = {}
  for (const { a, id, rect, daFont } of notesOf(r)) {
    const ref = refOfPdfjsId(id)!
    if (a.subtype === 'FreeText')
      freeText[id] = await readFreeTextFields(objs, ref, rect, daFont)
    else icons[id] = await readTextIcon(objs, ref)
  }
  const extras = await readFormExtras(objs, r.widgetIds, {
    destinationPage: (name) => pageOfName(r.doc, latin1Bytes(name)),
  })
  return { saved, texts, freeText, icons, extras }
}

/**
 * `side` with each object named by its page and place in `/Annots` (`p0i3`), so a file and its
 * twin compare though their object numbers differ. With `page`, only that page is kept, as page
 * 0. An object no page lists keeps its number.
 */
function byPlace(r: Read, side: Side, page?: number): unknown {
  const places = new Map<string, { page: number; index: number }>()
  r.pages.forEach((p, i) => {
    for (const a of p.annotations)
      if (a.objectNumber !== undefined) {
        const id = refId({ objectNumber: a.objectNumber, generation: a.generation ?? 0 })
        if (!places.has(id)) places.set(id, { page: i, index: a.index })
      }
  })
  const pageOf = (n: number) => (page === undefined ? n : n - page)
  const kept = (n: number | undefined) => page === undefined || n === page
  const placeOf = (id: string) => places.get(id)
  const name = (id: string) => {
    const p = placeOf(id)
    return p ? `p${pageOf(p.page)}i${p.index}` : `object ${id}`
  }
  const ref = (r: PdfRef) => name(pdfjsIdOfRef(r))
  const keys = <T>(rec: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(rec)
        .filter(([id]) => kept(placeOf(id)?.page))
        .map(([id, v]) => [name(id), v])
    )
  const map = <T>(m: Map<string, T>, value: (v: T) => unknown = (v) => v) =>
    new Map(
      [...m]
        .filter(([id]) => kept(placeOf(id)?.page))
        .map(([id, v]) => [name(id), value(v)])
    )
  const action = (a: WidgetAction) =>
    a.kind === 'goto' ? { ...a, page: pageOf(a.page) } : a
  const { saved, extras } = side
  return {
    saved: {
      places: saved.places
        .filter((p) => kept(p.page))
        .map((p) => ({ ...p, page: pageOf(p.page), ref: ref(p.ref) })),
      replies: saved.replies
        .filter((l) => kept(placeOf(pdfjsIdOfRef(l.from))?.page))
        .map((l) => ({ from: ref(l.from), to: ref(l.to) })),
      marks: saved.marks
        .filter((m) => kept(m.page))
        .map((m) => ({
          ...m,
          page: pageOf(m.page),
          ref: ref(m.ref),
          popup: m.popup && ref(m.popup),
        })),
    },
    texts: keys(side.texts),
    freeText: keys(side.freeText),
    icons: keys(side.icons),
    extras: {
      ...extras,
      submits: map(extras.submits),
      tabs: new Map(
        [...extras.tabs].filter(([p]) => kept(p)).map(([p, t]) => [pageOf(p), t])
      ),
      widgets: map(extras.widgets),
      destPages: map(extras.destPages, pageOf),
      scriptActions: new Set(
        [...extras.scriptActions].filter((id) => kept(placeOf(id)?.page)).map(name)
      ),
      next: map(extras.next, (list) => list.map(action)),
    },
  }
}

/**
 * The annotations the places lift, as `readLifted` lifts them before it looks at marks and
 * replies: in order, the first of an id, none with a pop-up.
 */
function liftedOf(saved: SavedAnnotations, texts: Side['texts']): Annotation[] {
  const out: Annotation[] = []
  for (const p of saved.places) {
    const json = texts[pdfjsIdOfRef(p.ref)]
    if (!p.rect || p.popup || json === undefined) continue
    const lifted = liftable(json, { rect: p.rect, modified: p.modified, page: p.page })
    if (lifted && !out.some((a) => a.id === lifted.annotation.id))
      out.push(lifted.annotation)
  }
  return out
}

/** The annotations the fixture script wrote into `name`, as the session had them. */
async function written(name: FixtureName): Promise<Annotation[]> {
  const path = fixturePath(name).replace(/\.pdf$/, '.annotations.json')
  return JSON.parse(await readFile(path, 'utf8')) as Annotation[]
}

const objectsOf = (bytes: Uint8Array) => openPdfObjects(bytes).catch(() => undefined)

const opening = (Object.keys(manifest) as FixtureName[]).filter((n) => manifest[n].opens)

describe('the engine reader and the object reader', () => {
  it('covers every fixture that opens, and has a twin only for one the object reader cannot open', async () => {
    expect(opening.length).toBeGreaterThan(150)
    for (const name of Object.keys(TWINS) as FixtureName[]) {
      expect(manifest[name].opens).toBe(true)
      expect(await objectsOf(await fixtureBytes(name)), name).toBeUndefined()
    }
  })

  it.each(opening)('read %s alike', async (name) => {
    const r = await readFixture(name)
    const engineRead = await engineSide(r)
    const objs = await objectsOf(await fixtureBytes(name))

    if (objs) {
      const objectRead = await objectSide(r, objs)
      if (name === 'saved-odd-data') {
        await expectOddDataAlike(name, r, objs, engineRead, objectRead)
        return
      }
      if (name === 'toggle-two-states') onStateTakenFromEngine(r, engineRead, objectRead)
      expect(engineRead).toEqual(objectRead)
      return
    }

    const twin = TWINS[name]
    if (twin === undefined)
      throw new Error(`The object reader cannot open ${name}, and it has no twin`)
    if (twin === 'json') {
      expect(liftedOf(engineRead.saved, engineRead.texts)).toEqual(await written(name))
      return
    }
    if (twin === 'empty') {
      expect(r.pages.every((p) => p.annotations.length === 0)).toBe(true)
      expect(r.form.kind).toBe('none')
      expect(engineRead).toEqual(nothing())
      return
    }
    let twinBytes: Uint8Array
    if (twin === 'decrypted') {
      if (!qpdfAvailable) return
      twinBytes = latin1Bytes(
        await qpdfQdf(await fixtureBytes(name), { password: passwordOf(name) ?? '' })
      )
    } else {
      twinBytes = await fixtureBytes(twin.file)
    }
    const t = await read(twinBytes, undefined)
    const twinObjs = await objectsOf(twinBytes)
    expect(twinObjs, `the object reader opens the twin of ${name}`).toBeDefined()
    expect(byPlace(r, engineRead)).toEqual(
      byPlace(
        t,
        await objectSide(t, twinObjs!),
        typeof twin === 'object' ? twin.page : undefined
      )
    )
  })
})

/** What a file without annotations or a form reads as. */
const nothing = (): Side => ({
  saved: { places: [], replies: [], marks: [] },
  texts: {},
  freeText: {},
  icons: {},
  extras: emptyFormExtras(),
})

/**
 * The one difference allowed: a toggle whose `/AP /N` holds two states besides `Off` takes the
 * engine's on-state, the first in name order, where the object reader took the first in the file.
 * `objectRead` is given the engine's on-state after that is checked.
 */
function onStateTakenFromEngine(r: Read, engineRead: Side, objectRead: Side) {
  expect(r.widgetIds).toHaveLength(1)
  const id = r.widgetIds[0]!
  expect(engineRead.extras.widgets.get(id)?.onState).toBe('Alpha')
  expect(objectRead.extras.widgets.get(id)?.onState).toBe('Zed')
  objectRead.extras.widgets.get(id)!.onState = 'Alpha'
}

/**
 * `saved-odd-data`: the object reader lists a place for each annotation with the key
 * `/INKB_Gloss`; the engine flags only a stream. The second square's entry is a string, so only
 * the object reader lists it, and reads no data from it. Callers take the places only to lift
 * them, so the two must lift the same annotations, and agree on everything else.
 */
async function expectOddDataAlike(
  name: FixtureName,
  r: Read,
  objs: PdfObjects,
  engineRead: Side,
  objectRead: Side
) {
  const squares = r.pages.flatMap((p, page) =>
    p.annotations.map((a) => ({
      page,
      id: refId({ objectNumber: a.objectNumber!, generation: 0 }),
    }))
  )
  expect(squares).toHaveLength(4)
  const stringEntry = squares[1]!.id
  expect(objectRead.saved.places.map((p) => pdfjsIdOfRef(p.ref))).toEqual(
    squares.map((s) => s.id)
  )
  expect(engineRead.saved.places.map((p) => pdfjsIdOfRef(p.ref))).toEqual(
    squares.filter((s) => s.id !== stringEntry).map((s) => s.id)
  )
  expect(objectRead.texts[stringEntry]).toBeUndefined()
  expect(engineRead.texts[squares[2]!.id]).toBeUndefined()
  expect(engineRead.texts[squares[3]!.id]).toBeUndefined()

  const { [stringEntry]: _gone, ...texts } = objectRead.texts
  expect(engineRead).toEqual({
    ...objectRead,
    saved: {
      ...objectRead.saved,
      places: objectRead.saved.places.filter((p) => pdfjsIdOfRef(p.ref) !== stringEntry),
    },
    texts,
  })

  const lifted: LiftedAnnotation[] = await readLifted(() => Promise.resolve(objs))
  const fromEngine = liftedOf(engineRead.saved, engineRead.texts)
  expect(fromEngine).toEqual(lifted.map((l) => l.annotation))
  expect(fromEngine.map((a) => a.id)).toEqual([(await written(name))[0]!.id])
}
