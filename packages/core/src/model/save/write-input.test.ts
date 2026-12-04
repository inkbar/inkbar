import { describe, expect, it } from 'vitest'

import { staticDefaults } from '../annotations/defaults'
import { asRedrawn, describeDrawing } from '../annotations/drawing/describe'
import { paintDrawing, UnpaintableError } from '../annotations/drawing/pdf/paint'
import { measureWith, standardMeasure } from '../annotations/drawing/text/measure'
import { createAnnotationStore } from '../annotations/store'

import {
  AnnotationUnwritable,
  buildWriteInput,
  writeFields,
  writeFileUpdate,
  type FileUpdateSource,
} from './write-input'

import type { Drawing, TextMeasure } from '../annotations/drawing/types'
import type { SavedData } from '../annotations/saved-data'
import type { Annotation, AnnotationInput } from '../annotations/types'
import type { FormField } from '../form/types'
import type { PageInfo } from '../pages'

function make(inputs: (AnnotationInput | ((made: Annotation[]) => AnnotationInput))[]) {
  let n = 0
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
    now: () => '2026-11-17T09:00:00.000Z',
    id: () => `a-${++n}`,
  })
  const made: Annotation[] = []
  for (const input of inputs)
    made.push(store.add(typeof input === 'function' ? input(made) : input))
  return made
}

const page = (index: number): PageInfo => ({
  index,
  box: { x: 0, y: 0, width: 612, height: 792 },
  rotate: 0,
  userUnit: 1,
  width: 612,
  height: 792,
})
const pages = [page(0), page(1)]

const base = { pages, lifted: [], fields: {}, signs: new Map(), helpers: {} }

describe('buildWriteInput', () => {
  it("gives the engine plain data it can clone, even from a host's proxies", async () => {
    // As a framework hands its state over: every object and array behind a Proxy (Vue's
    // `reactive`, Svelte's `$state`), which `structuredClone` refuses.
    const deep = <T>(value: T): T =>
      value !== null && typeof value === 'object'
        ? new Proxy(value, {
            get: (target, key, receiver): unknown =>
              deep(Reflect.get(target, key, receiver) as unknown),
          })
        : value
    const list = make([
      { type: 'square', page: 0, rect: { x: 10, y: 10, width: 50, height: 40 } },
      {
        type: 'text',
        page: 0,
        rect: { x: 100, y: 100, width: 20, height: 20 },
        contents: 'Hi',
      },
    ]).map(deep)
    expect(() => structuredClone(list)).toThrow()
    const input = await buildWriteInput({
      ...base,
      annotations: list,
      fields: deep({ colours: { value: ['red', 'blue'] } }),
    })
    const copy = structuredClone(input)
    expect(copy.annotations).toHaveLength(2)
    expect(copy.annotations![0]!.annotation).toMatchObject({ type: 'square' })
    expect(copy.fields).toEqual({ colours: { value: ['red', 'blue'] } })
    expect(copy.annotations![0]!.appearance!.bounds).toEqual(
      input.annotations![0]!.appearance!.bounds
    )
  })

  it("writes a page's dimming mask first, the rest in list order", async () => {
    const list = make([
      { type: 'square', page: 0, rect: { x: 10, y: 10, width: 50, height: 40 } },
      {
        type: 'mask',
        page: 0,
        shape: 'rect',
        rect: { x: 100, y: 100, width: 50, height: 50 },
      },
      { type: 'circle', page: 1, rect: { x: 10, y: 10, width: 50, height: 40 } },
      {
        type: 'mask',
        page: 0,
        shape: 'rect',
        rect: { x: 100, y: 600, width: 50, height: 50 },
      },
      { type: 'line', page: 0, start: { x: 0, y: 0 }, end: { x: 50, y: 50 } },
    ])
    const input = await buildWriteInput({ ...base, annotations: list })
    expect(input.annotations?.map((w) => [w.page, w.annotation.id])).toEqual([
      [0, 'a-4'],
      [0, 'a-1'],
      [0, 'a-2'],
      [0, 'a-5'],
      [1, 'a-3'],
    ])
  })

  it('writes a reply with no appearance, after its parent', async () => {
    const list = make([
      (): AnnotationInput => ({
        type: 'text',
        page: 0,
        rect: { x: 500, y: 700, width: 20, height: 20 },
        contents: 'A reply',
        inReplyTo: 'a-2',
      }),
      {
        type: 'text',
        page: 0,
        rect: { x: 500, y: 700, width: 20, height: 20 },
        contents: 'A note',
      },
    ])
    const input = await buildWriteInput({ ...base, annotations: list })
    const [parent, reply] = input.annotations!
    expect(parent!.annotation.id).toBe('a-2')
    expect(parent!.appearance).toBeDefined()
    expect(reply!.annotation.id).toBe('a-1')
    expect(reply!.appearance).toBeUndefined()
    expect((JSON.parse(reply!.data) as SavedData).rect).toEqual([500, 700, 520, 720])
  })

  it('removes the lifted file copies', async () => {
    const lifted = [{ page: 0, objectNumber: 12 }]
    const input = await buildWriteInput({ ...base, annotations: [], lifted })
    expect(input.remove).toEqual(lifted)
  })

  it('keeps a signature out of the fields and stores it with its annotation', async () => {
    const [stamp] = make([
      {
        type: 'stamp',
        page: 0,
        subject: 'Signature',
        rect: { x: 72, y: 100, width: 200, height: 40 },
        imagedata:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      },
    ])
    const formFields = [
      { name: 'sig', type: 'signature' },
      { name: 'name', type: 'text' },
      { name: 'agree', type: 'checkbox' },
      { name: 'colours', type: 'list' },
    ] as FormField[]
    const { fields, signs } = writeFields(
      {
        sig: { value: { signature: stamp!.id } },
        name: { value: 'Ada', text: 'ADA' },
        agree: { value: null },
        colours: { value: null },
      },
      formFields
    )
    expect(fields).toEqual({
      name: { value: 'Ada', text: 'ADA' },
      agree: { value: 'Off' },
      colours: { value: [] },
    })
    const input = await buildWriteInput({ ...base, annotations: [stamp!], fields, signs })
    expect(input.fields).toEqual(fields)
    expect((JSON.parse(input.annotations![0]!.data) as SavedData).signs).toBe('sig')
  })

  it('lays text out with the measure it is given, as the screen does', async () => {
    // Cyrillic is outside the tables: the standard measure charges it half a size a letter,
    // this one a whole size, so the box wraps it into more lines.
    const wide = measureWith((run, _font, size) => [...run].length * size)
    const list = make([
      {
        type: 'freetext',
        page: 0,
        rect: { x: 100, y: 100, width: 200, height: 120 },
        defaultStyle: { textAlign: 'center' },
        contents: 'Привет мир, как дела сегодня',
      },
    ])
    const textPicture = () =>
      Promise.resolve({ png: new Uint8Array([1]), width: 10, ascent: 9, descent: 3 })
    const written = await buildWriteInput({
      ...base,
      annotations: list,
      helpers: { textPicture },
      measure: wide,
    })
    const context = { page: { box: page(0).box, rotate: 0 as const, userUnit: 1 } }
    const appearance = async (measure: TextMeasure) =>
      (
        await paintDrawing(describeDrawing(list[0]!, { ...context, measure })!, {
          page: 0,
          textPicture,
        })
      ).content
    const linesOf = (d: Drawing | undefined) =>
      JSON.stringify(
        d?.items.flatMap((i) =>
          i.kind === 'group'
            ? i.items.flatMap((t) => (t.kind === 'text' ? t.lines : []))
            : []
        )
      )
    expect(written.annotations![0]!.appearance!.content).toEqual(await appearance(wide))
    expect(written.annotations![0]!.appearance!.content).not.toEqual(
      await appearance(standardMeasure)
    )
    // The two measures do lay the text out differently, so the test can tell them apart.
    expect(linesOf(describeDrawing(list[0]!, { ...context, measure: wide }))).not.toBe(
      linesOf(describeDrawing(list[0]!, { ...context, measure: standardMeasure }))
    )
  })

  it('rejects a text box it cannot set without a text picture, naming the annotation', async () => {
    const list = make([
      { type: 'square', page: 0, rect: { x: 10, y: 10, width: 20, height: 20 } },
      {
        type: 'freetext',
        page: 0,
        rect: { x: 100, y: 100, width: 200, height: 40 },
        contents: '你好，世界',
      },
    ])
    const failed = await buildWriteInput({ ...base, annotations: list }).catch(
      (e: unknown) => e
    )
    expect(failed).toBeInstanceOf(AnnotationUnwritable)
    expect((failed as AnnotationUnwritable).annotation).toBe(list[1]!.id)
    expect((failed as AnnotationUnwritable).cause).toBeInstanceOf(UnpaintableError)
  })

  it('gives a drawing with no area a box, and stores that box with it', async () => {
    const [stamp] = make([
      {
        type: 'stamp',
        page: 0,
        subject: 'Approved',
        rect: { x: 300, y: 380, width: 0, height: 40 },
        imagedata:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        opacity: 0.5,
      },
    ])
    const written = await buildWriteInput({ ...base, annotations: [stamp!] })
    const { appearance, data } = written.annotations![0]!
    // 0.01 point wide about the centre; the height it had is kept.
    expect(appearance!.bounds.x).toBeCloseTo(299.995, 6)
    expect(appearance!.bounds.width).toBeCloseTo(0.01, 6)
    expect(appearance!.bounds.y).toBe(380)
    expect(appearance!.bounds.height).toBe(40)
    // The see-through group inside it gets a box too.
    for (const form of Object.values(appearance!.forms ?? {})) {
      expect(form.bounds.width).toBeGreaterThan(0)
      expect(form.bounds.height).toBeGreaterThan(0)
    }
    const { x, y, width, height } = appearance!.bounds
    expect((JSON.parse(data) as { rect: number[] }).rect).toEqual([
      x,
      y,
      x + width,
      y + height,
    ])
  })
})

describe('writeFileUpdate', () => {
  const at = '2026-12-01T09:00:00.000Z'
  const later = '2026-12-03T09:00:00.000Z'
  const options = {
    page: { box: page(0).box, rotate: 0 as const, userUnit: 1 },
    helpers: {},
  }
  const ref = { page: 0, objectNumber: 12 }
  const noFacts = { savedData: false, contents: false, author: false, fringe: false }
  const file = <T extends Annotation>(
    a: Omit<T, 'id' | 'page' | 'source' | 'createdAt' | 'modifiedAt' | 'opacity'> & {
      opacity?: number
    }
  ): T =>
    ({
      id: 'pdf:0:12R',
      page: 0,
      source: 'pdf',
      createdAt: at,
      modifiedAt: at,
      opacity: 1,
      ...a,
    }) as unknown as T
  const square = file({
    type: 'square',
    rect: { x: 100, y: 100, width: 50, height: 40 },
    color: '#FF0000',
    width: 4,
    contents: 'Box',
    author: 'Reviewer',
  } as Annotation)
  const source = (
    original: Annotation,
    annotation: Annotation,
    over: Partial<FileUpdateSource> = {}
  ): FileUpdateSource => ({
    annotation,
    original,
    ref,
    redraw: true,
    facts: { ...noFacts, contents: true, author: true },
    ...over,
  })

  it('redraws with the file id, the data under it and the time of the edit', async () => {
    const now = { ...square, color: '#00FF00', modifiedAt: later }
    const update = await writeFileUpdate(source(square, now), options)
    expect(update.ref).toBe(ref)
    expect(update.annotation).toMatchObject({
      id: 'pdf:0:12R',
      type: 'square',
      color: '#00FF00',
      modifiedAt: later,
      contents: 'Box',
      author: 'Reviewer',
    })
    expect(update.annotation).not.toHaveProperty('source')
    const data = JSON.parse(update.data!) as SavedData
    expect(data.annotation).toMatchObject({ id: 'pdf:0:12R', color: '#00FF00' })
    const b = update.appearance!.bounds
    expect(data.rect).toEqual([b.x, b.y, b.x + b.width, b.y + b.height])
  })

  it("keeps an unmoved shape's /Rect top-left, so its pop-up stays, where the drawing allows", async () => {
    // The file's /Rect reaches 5 points past the shape's box, up and to the left.
    const facts = { ...noFacts, rect: { x: 95, y: 100, width: 55, height: 45 } }
    const now = { ...square, color: '#00FF00' }
    const { appearance } = await writeFileUpdate(source(square, now, { facts }), options)
    const b = appearance!.bounds
    expect([b.x, b.y + b.height]).toEqual([95, 145])
    // Its own drawing, its stroke inside the box, gives the rest.
    expect(b.x + b.width).toBe(150)
    expect(b.y).toBe(100)
    // Moved, the corner moves with it.
    const moved = { ...now, rect: { ...now.rect, x: 130, y: 90 } }
    const after = (await writeFileUpdate(source(square, moved, { facts }), options))
      .appearance!.bounds
    expect([after.x, after.y + after.height]).toEqual([125, 135])
  })

  it('keeps its own edge where its drawing reaches past the /Rect', async () => {
    // Ink is drawn half its width past its points; a /Rect that is their box is tighter.
    const ink = file({
      type: 'ink',
      rect: { x: 100, y: 100, width: 50, height: 40 },
      color: '#FF0000',
      width: 4,
      inklist: [
        [
          { x: 100, y: 100 },
          { x: 150, y: 140 },
        ],
      ],
    } as Annotation)
    const facts = { ...noFacts, rect: ink.rect }
    const now = { ...ink, color: '#00FF00' }
    const b = (await writeFileUpdate(source(ink, now, { facts }), options)).appearance!
      .bounds
    // Its stroke's left edge lies past the /Rect's, and stays: the pop-up moves by that.
    expect(b.x).toBeCloseTo(98, 1)
    expect(b.y + b.height).toBeGreaterThanOrEqual(140)
  })

  it("draws a note in its icon box at its /Rect's top-left", async () => {
    const note = file({
      type: 'text',
      rect: { x: 100, y: 100, width: 40, height: 60 },
      color: '#FFD400',
      opacity: 0.5,
      hasAppearance: true,
    })
    const now = { ...note, color: '#3366FF' }
    const update = await writeFileUpdate(
      source(note, now, { facts: { ...noFacts, rect: note.rect } }),
      options
    )
    expect(update.appearance!.bounds).toEqual({ x: 100, y: 138, width: 22, height: 22 })
    expect(update.annotation).toMatchObject({ opacity: 0.5 })
    const data = JSON.parse(update.data!) as SavedData
    expect(data.rect).toEqual([100, 138, 122, 160])
    expect(data.annotation.rect).toEqual({ x: 100, y: 138, width: 22, height: 22 })
  })

  it('writes a redrawn note with no appearance at its own opacity, as it is drawn', async () => {
    const bare = file({
      type: 'text',
      rect: { x: 100, y: 100, width: 20, height: 20 },
      color: '#FFD400',
      opacity: 0.3,
      hasAppearance: false,
    })
    // Moved: redrawn, so drawn and written at the file's opacity, which it keeps.
    const moved = { ...bare, rect: { ...bare.rect, x: 200 } }
    const first = await writeFileUpdate(source(bare, moved), options)
    expect(first.annotation).toMatchObject({ opacity: 0.3 })
    // Its opacity changed: drawn at it, and written at it.
    const faded = { ...bare, opacity: 0.6 }
    const second = await writeFileUpdate(source(bare, faded), options)
    expect(second.annotation).toMatchObject({ opacity: 0.6 })
    const items = describeDrawing(asRedrawn(faded), {
      page: options.page,
      measure: standardMeasure,
    })!.items
    expect(items).toMatchObject([{ kind: 'group', opacity: 0.6 }])
  })

  it('gives a reply that is never drawn no appearance, whatever changed', async () => {
    const reply = file({
      type: 'text',
      rect: { x: 100, y: 100, width: 20, height: 20 },
      color: '#FFD400',
      inReplyTo: 'pdf:0:11R',
      contents: 'Yes',
    })
    const update = await writeFileUpdate(
      source(reply, { ...reply, color: '#000000', contents: 'No' }),
      options
    )
    expect(Object.keys(update).sort()).toEqual(['annotation', 'ref'])
    expect(update.annotation).toMatchObject({ contents: 'No' })
  })

  it("sends data with a text-only change only when the file carries data or a host's custom data changed, recording its /Rect", async () => {
    const now = { ...square, contents: 'Boxed', modifiedAt: later }
    const plain = await writeFileUpdate(source(square, now, { redraw: false }), options)
    expect(Object.keys(plain).sort()).toEqual(['annotation', 'ref'])
    expect(plain.annotation).toMatchObject({ contents: 'Boxed' })
    const tagged = { ...square, custom: { host: 'checked' }, modifiedAt: later }
    const hosted = await writeFileUpdate(
      source(square, tagged, { redraw: false }),
      options
    )
    expect(hosted.appearance).toBeUndefined()
    expect((JSON.parse(hosted.data!) as SavedData).annotation).toMatchObject({
      custom: { host: 'checked' },
    })
    const rect = { x: 98, y: 98, width: 54, height: 44 }
    const carried = await writeFileUpdate(
      source(square, now, {
        redraw: false,
        facts: { ...noFacts, contents: true, savedData: true, rect },
      }),
      options
    )
    expect(carried.appearance).toBeUndefined()
    const data = JSON.parse(carried.data!) as SavedData
    expect(data.rect).toEqual([98, 98, 152, 142])
    expect(data.annotation).toMatchObject({ contents: 'Boxed', modifiedAt: later })
  })

  it.each([
    ['none before or after: absent', undefined, false, undefined, undefined],
    ['none in the file, some now: written', undefined, false, 'New', 'New'],
    ['some in the file, cleared: empty', 'Old', true, undefined, ''],
    ['an empty entry in the file, none now: kept empty', undefined, true, undefined, ''],
  ] as const)(
    'sends a text entry by what the file had (%s)',
    async (_, was, fileHas, now, sent) => {
      const original = { ...square, contents: was, author: was } as Annotation
      const current = {
        ...original,
        contents: now,
        author: now,
        color: '#000000',
      } as Annotation
      const { annotation } = await writeFileUpdate(
        source(original, current, {
          facts: { ...noFacts, contents: fileHas, author: fileHas },
        }),
        options
      )
      if (sent === undefined) {
        expect(annotation).not.toHaveProperty('contents')
        expect(annotation).not.toHaveProperty('author')
      } else expect(annotation).toMatchObject({ contents: sent, author: sent })
    }
  )

  it('goes into the write with the removals, each object once', async () => {
    const now = { ...square, color: '#00FF00' }
    const input = await buildWriteInput({
      ...base,
      annotations: [],
      lifted: [{ page: 0, objectNumber: 3 }],
      fileEdits: {
        updated: [source(square, now)],
        removed: [
          { page: 0, objectNumber: 3 },
          { page: 0, objectNumber: 4 },
        ],
      },
    })
    expect(input.remove).toEqual([
      { page: 0, objectNumber: 3 },
      { page: 0, objectNumber: 4 },
    ])
    expect(input.update).toEqual([expect.objectContaining({ ref })])
    const none = await buildWriteInput({ ...base, annotations: [] })
    expect(none).not.toHaveProperty('update')
  })

  describe("a free text's /RD, written for the /Rect the update writes", () => {
    /** A fixed-seed generator of plain doubles in [0, 1): mulberry32. */
    function random(seed: number): () => number {
      let a = seed
      return () => {
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    }
    const text = (over: object) =>
      file({
        type: 'freetext',
        rect: { x: 100, y: 100, width: 120, height: 40 },
        contents: 'Hi',
        width: 0,
        defaultStyle: { color: '#000000', fontSize: 12, textAlign: 'left' },
        ...over,
      } as Annotation)
    const fringeOf = (u: { annotation: unknown }) =>
      (u.annotation as { fringe?: Record<string, number> }).fringe

    it('never has an inset below 0, and none when nothing needs one', async () => {
      const next = random(20261204)
      const negative: string[] = []
      const added: string[] = []
      for (let i = 0; i < 3000; i++) {
        // Plain doubles of mixed size, as a move or resize leaves them.
        const width = 1 + next() * 300
        const height = 1 + next() * 300
        const rect = {
          x: (next() - 0.5) * 3000,
          y: (next() - 0.5) * 3000,
          width,
          height,
        }
        // An inset on one side, as another program's /RD [3 0 0 0] is, that fits the rect.
        const side = Math.floor(next() * 4)
        const inset = next() * (Math.min(width, height) / 2)
        const fringe =
          i % 3 === 0
            ? undefined
            : {
                left: side === 0 ? inset : 0,
                top: side === 1 ? inset : 0,
                right: side === 2 ? inset : 0,
                bottom: side === 3 ? inset : 0,
              }
        const callout =
          i % 4 === 1
            ? [
                { x: rect.x - next() * 50, y: rect.y - next() * 50 },
                { x: rect.x, y: rect.y + rect.height / 2 },
              ]
            : undefined
        const original = text({
          rect,
          ...(fringe ? { fringe } : {}),
          ...(callout ? { callout, intent: 'FreeTextCallout' } : {}),
        })
        const dx = (next() - 0.5) * 100
        const dy = (next() - 0.5) * 100
        const moved = {
          ...original,
          rect: { ...rect, x: rect.x + dx, y: rect.y + dy },
          ...(callout
            ? { callout: callout.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
            : {}),
          modifiedAt: later,
        } as Annotation
        const update = await writeFileUpdate(
          source(original, moved, { facts: { ...noFacts, rect } }),
          options
        )
        const written = fringeOf(update)
        if (written && Object.values(written).some((n) => n < 0))
          negative.push(`${i}: ${JSON.stringify(written)}`)
        if (!fringe && !callout && written) added.push(`${i}: ${JSON.stringify(written)}`)
      }
      expect(negative).toEqual([])
      expect(added).toEqual([])
    })

    it('saves a fringe wider than its rect, as the engine took it before', async () => {
      // Left of 150 on a rect 120 wide: the text box starts past the rect's right edge.
      const wide = text({ fringe: { left: 150, top: 0, right: 0, bottom: 0 } })
      const update = await writeFileUpdate(
        source(wide, { ...wide, color: '#FFFF00', modifiedAt: later }),
        options
      )
      expect(Object.values(fringeOf(update)!).every((n) => n >= 0)).toBe(true)
    })

    it("keeps a file's /RD [0 0 0 0] when the free text has no fringe, and adds none", async () => {
      const plain = text({})
      const now = { ...plain, color: '#FFFF00', modifiedAt: later } as Annotation
      const kept = await writeFileUpdate(
        source(plain, now, { facts: { ...noFacts, fringe: true } }),
        options
      )
      expect(fringeOf(kept)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
      const none = await writeFileUpdate(source(plain, now, { facts: noFacts }), options)
      expect(none.annotation).not.toHaveProperty('fringe')
    })
  })
})
