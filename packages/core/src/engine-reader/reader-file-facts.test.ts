// The reader's saved annotations, saved data, embedded fields and form details, read from real
// files through the engine, against the same facts read from the engine's own document.
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { pdfjsIdOfRef, type PdfRef } from '../reader/file-extras'

import { fileAnnotationsFromEngine } from './annotations'
import { rectOf, refId } from './file-values'
import { formExtrasOf } from './form-extras'
import { createEngineReader, type EngineDocumentReader } from './reader'
import { freeTextFieldsOf, savedAnnotationsOf, savedText, textIconOf } from './saved'

import type { FileDestinationShape, PageAnnotationsShape } from './types'
import type { EmbeddedFieldPatch } from '../model/annotations/embedded'
import type { Engine, EngineDocument } from '@inkbar/engine'

let engine: Engine
/** How many times the reader's engines were asked for annotation data. */
let dataCalls = 0
const readers: EngineDocumentReader[] = []
const docs: EngineDocument[] = []

beforeAll(async () => {
  const m = await import('@inkbar/engine')
  engine = await m.createEngine({ worker: false })
})

afterEach(async () => {
  await Promise.all(readers.splice(0).map((r) => r.destroy()))
  await Promise.all(docs.splice(0).map((d) => d.close()))
  dataCalls = 0
})

afterAll(async () => {
  await engine.destroy()
})

/** A reader over `name`, whose engine counts the annotation data it is asked for. */
async function readerOf(name: FixtureName): Promise<EngineDocumentReader> {
  const { password } = manifest[name]
  const bytes = await fixtureBytes(name)
  const reader = await createEngineReader({
    start: async () => {
      const made = await (await import('@inkbar/engine')).createEngine({ worker: false })
      const opening = made.open.bind(made)
      made.open = async (...args) => {
        const doc = await opening(...args)
        const read = doc.annotationData.bind(doc)
        doc.annotationData = (...a) => {
          dataCalls++
          return read(...a)
        }
        return doc
      }
      return made
    },
    bytes: () => Promise.resolve(bytes),
    password,
    warn: () => undefined,
  })
  readers.push(reader)
  return reader
}

/** The engine's own document for `name`, with its page facts. */
async function factsOf(name: FixtureName) {
  const { password } = manifest[name]
  const doc = await engine.open(
    await fixtureBytes(name),
    password === undefined ? {} : { password }
  )
  docs.push(doc)
  const pages: PageAnnotationsShape[] = []
  for (let i = 0; i < doc.pageCount; i++) pages.push(await doc.pageAnnotations(i))
  return { doc, pages, form: await doc.formFields() }
}

const refOf = (a: { objectNumber?: number; generation?: number }): PdfRef | undefined =>
  a.objectNumber === undefined
    ? undefined
    : { kind: 'ref', num: a.objectNumber, gen: a.generation ?? 0 }

const latin1 = (b: Uint8Array) => String.fromCharCode(...b)

/** Named destinations, each resolved once to the page it goes to. */
async function namedPages(
  doc: EngineDocument,
  form: Awaited<ReturnType<typeof factsOf>>['form']
) {
  const names = new Map<string, number | undefined>()
  const note = async (d: FileDestinationShape | undefined) => {
    if (d && 'name' in d && !names.has(latin1(d.name))) {
      const found = await doc.namedDestination(d.name)
      names.set(
        latin1(d.name),
        found && !('name' in found) && found.pageRef && found.page >= 0
          ? found.page
          : undefined
      )
    }
  }
  for (const f of form.fields)
    for (const w of f.widgets) {
      await note(w.destination)
      await note(w.action?.destination)
      for (const a of w.action?.next ?? []) await note(a.destination)
    }
  return (d: FileDestinationShape) =>
    'name' in d ? names.get(latin1(d.name)) : undefined
}

const SAVED: FixtureName[] = [
  'saved-annotations',
  'saved-annotations-encrypted',
  'saved-odd-data',
  'redact-foreign-mark',
]

describe('saved annotations and saved data', () => {
  it.each(SAVED)('reads %s as the engine facts give it', async (name) => {
    const reader = await readerOf(name)
    const { doc, pages } = await factsOf(name)
    const expected = savedAnnotationsOf(pages)
    const saved = await reader.savedAnnotations()
    expect(saved).toStrictEqual(expected)
    // Listing the places fetched no data.
    expect(dataCalls).toBe(0)
    for (const place of expected.places) {
      const data = await doc.annotationData(place.page, {
        objectNumber: place.ref.num,
        generation: place.ref.gen,
      })
      expect(await reader.savedData(place.page, place.ref), pdfjsIdOfRef(place.ref)).toBe(
        savedText(data)
      )
    }
    expect(dataCalls).toBe(expected.places.length)
  })

  it('finds a file with saved annotations to hold some', async () => {
    const reader = await readerOf('saved-annotations')
    expect((await reader.savedAnnotations()).places.length).toBeGreaterThan(0)
  })

  it('keeps an annotation with saved data it cannot give, and gives the others theirs', async () => {
    const reader = await readerOf('saved-odd-data')
    const { places } = await reader.savedAnnotations()
    expect(places).toHaveLength(4)
    const texts = await Promise.all(places.map((p) => reader.savedData(p.page, p.ref)))
    expect(texts[0]).toEqual(expect.any(String))
    // A string, data past the limit, and bytes that are not UTF-8.
    expect(texts.slice(1)).toEqual([undefined, undefined, undefined])
  })

  it('asks for no saved data of a file with no flagged annotation', async () => {
    for (const name of [
      'text-simple',
      'standard-callout',
      'redact-foreign-mark',
    ] as const) {
      const reader = await readerOf(name)
      const saved = await reader.savedAnnotations()
      expect(saved.places, name).toEqual([])
      await reader.form()
    }
    expect(dataCalls).toBe(0)
  })
})

describe('embedded fields', () => {
  it.each(['standard-callout', 'note-icon-ap', 'saved-annotations'] as const)(
    'reads %s as the engine facts give it',
    async (name) => {
      const reader = await readerOf(name)
      const { pages, form } = await factsOf(name)
      let checked = 0
      for (const [page, facts] of pages.entries())
        for (const a of facts.annotations) {
          const ref = refOf(a)
          if (!ref || (a.subtype !== 'FreeText' && a.subtype !== 'Text')) continue
          const rect = rectOf(a)
          let expected: EmbeddedFieldPatch | undefined
          if (a.subtype === 'Text') {
            const icon = textIconOf(a)
            expected = icon === undefined ? undefined : { icon }
          } else {
            const fields = freeTextFieldsOf(a, rect, form.defaultAppearance)
            expected = Object.keys(fields).length > 0 ? fields : undefined
          }
          expect(
            await reader.embeddedFields(page, ref, rect),
            refId({ objectNumber: ref.num, generation: ref.gen })
          ).toStrictEqual(expected)
          checked++
        }
      if (name !== 'saved-annotations') expect(checked).toBeGreaterThan(0)
    }
  )
})

describe('form details', () => {
  it.each(['form-actions', 'toggle-two-states', 'signed', 'text-simple'] as const)(
    'reads %s as the engine facts give it',
    async (name) => {
      const reader = await readerOf(name)
      const { doc, pages, form } = await factsOf(name)
      const widgetIds = form.fields.flatMap((f) =>
        f.widgets.flatMap((w) =>
          w.objectNumber === undefined
            ? []
            : [refId({ objectNumber: w.objectNumber, generation: w.generation ?? 0 })]
        )
      )
      const expected = formExtrasOf(form, pages, widgetIds, await namedPages(doc, form))
      const got = await reader.formExtras(widgetIds)
      expect(got).toStrictEqual(expected)
      if (name !== 'form-actions') return
      // What the fixture holds, as its generator writes it.
      expect(got.submits.get('9R')).toEqual({
        kind: 'submit',
        url: 'https://example.com/submit-uf',
        format: 'html',
        method: 'POST',
        include: true,
        fields: ['amount'],
      })
      // goto-named, through the name chapter-2, and goto-page both go to the second page.
      expect(got.destPages.get('10R')).toBe(1)
      expect(got.destPages.get('11R')).toBe(1)
      expect(got.next.get('12R')?.map((a) => a.kind)).toEqual(['uri', 'named', 'reset'])
      expect(got.lockedFields).toEqual(new Set(['amount']))
    }
  )
})

describe('a free text read from a file', () => {
  it('reports the size and colour its appearance draws with', async () => {
    const { pages } = await factsOf('saved-annotations')
    const freeTexts = pages.flatMap((facts, i) =>
      fileAnnotationsFromEngine(i, facts).filter((a) => a.subtype === 'FreeText')
    )
    expect(freeTexts.map((a) => a.defaultAppearance)).toEqual([
      { fontName: 'Helv', fontSize: 12, color: [21, 24, 32] },
    ])
  })

  it("keeps the engine's drawn style over a /DA that disagrees", async () => {
    const { pages } = await factsOf('saved-annotations')
    const read: unknown[] = []
    let checked = 0
    for (const [i, facts] of pages.entries()) {
      const changed = {
        ...facts,
        annotations: facts.annotations.map((a) => {
          if (a.subtype !== 'FreeText') return a
          checked++
          expect(typeof a.appearanceText?.fontSize).toBe('number')
          expect(Array.isArray(a.appearanceText?.color)).toBe(true)
          return { ...a, defaultAppearance: '/Helv 10 Tf 1 0 0 rg' }
        }),
      }
      read.push(
        ...fileAnnotationsFromEngine(i, changed)
          .filter((a) => a.subtype === 'FreeText')
          .map((a) => a.defaultAppearance)
      )
    }
    expect(checked).toBe(1)
    expect(read).toEqual([{ fontName: 'Helv', fontSize: 12, color: [21, 24, 32] }])
  })
})
