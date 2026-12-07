import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { describe, expect, it, vi } from 'vitest'

import { fileAnnotationsFromEngine } from '../../engine-reader/annotations'
import { nodeAssets } from '../../test-support/node-assets'
import { openDocument } from '../document'

import sample from './__fixtures__/standard-callout.json'
import { importedId, importEmbeddedPage, pdfColorToHex, summarise } from './embedded'
import { unsupportedBy } from './file-lock'

import type { AnnotationFactsShape } from '../../engine-reader/types'
import type { FileAnnotation, FileAnnotationWritten } from '../../reader/file'

const NOW = '2026-10-12T00:00:00.000Z'
const twin = sample.annotations[0]!

function open(name: Parameters<typeof fixtureBytes>[0]) {
  return fixtureBytes(name).then((bytes) => openDocument(bytes, { assets: nodeAssets() }))
}

async function rawAnnotations(name: Parameters<typeof fixtureBytes>[0]) {
  const doc = await openDocument(await fixtureBytes(name), {
    assets: nodeAssets(),
  })
  await doc.ready
  const raw = await doc._reader.annotations(0)
  return { doc, raw }
}

describe('embedded import', () => {
  it('converts colours', () => {
    expect(pdfColorToHex(new Uint8ClampedArray([255, 255, 0]), '#000000')).toBe('#FFFF00')
    expect(pdfColorToHex([0, 128, 0], '#000000')).toBe('#008000')
    expect(pdfColorToHex(null, '#123456')).toBe('#123456')
  })

  it('imports text markup with quads, author, contents and dates', async () => {
    const { doc, raw } = await rawAnnotations('annotated-markup')
    const { annotations, counts } = importEmbeddedPage(0, raw, NOW)
    expect(counts).toEqual({ Highlight: 1, Underline: 1, StrikeOut: 1, Squiggly: 1 })
    const hl = annotations.find((a) => a.type === 'highlight')
    expect(hl).toMatchObject({
      source: 'pdf',
      locked: true,
      author: 'Ed',
      contents: 'highlighted',
      color: '#FFFF00',
      opacity: 0.5,
      modifiedAt: '2026-10-12T12:00:00.000Z',
      createdAt: '2026-10-12T12:00:00.000Z',
      rect: { x: 72, y: 695, width: 328, height: 20 },
    })
    expect(hl!.id).toBe('pdf:0:7R')
    if (hl!.type === 'highlight') {
      expect(hl.quads[0]).toEqual({
        p1: { x: 72, y: 715 },
        p2: { x: 400, y: 715 },
        p3: { x: 72, y: 695 },
        p4: { x: 400, y: 695 },
      })
    }
    expect(annotations.map((a) => a.type).sort()).toEqual([
      'highlight',
      'squiggly',
      'strikeout',
      'underline',
    ])
    // No author or contents on the others: the keys are absent, not empty strings.
    const ul = annotations.find((a) => a.type === 'underline')!
    expect('author' in ul).toBe(false)
    expect('contents' in ul).toBe(false)
    expect(ul.createdAt).toBe(NOW)
    doc.destroy()
  })

  it('imports note threads with inReplyTo pointing at the imported id', async () => {
    const { doc, raw } = await rawAnnotations('annotated-notes-threaded')
    const { annotations } = importEmbeddedPage(0, raw, NOW)
    const root = annotations.find((a) => a.contents === 'Root note')!
    const replies = annotations.filter((a) => a.inReplyTo === root.id)
    expect(replies.map((r) => r.contents).sort()).toEqual(['First reply', 'Second reply'])
    expect(root.type === 'text' && root.icon).toBe('Comment')
    expect(root.createdAt).toBe('2026-10-12T11:00:00.000Z')
    expect(root.inReplyTo).toBeUndefined()
    // Ids are deterministic across opens.
    const again = importEmbeddedPage(0, raw, NOW).annotations.map((a) => a.id)
    expect(again).toEqual(annotations.map((a) => a.id))
    doc.destroy()
  })

  it('imports redactions', async () => {
    const red = await rawAnnotations('annotated-redact')
    const r = importEmbeddedPage(0, red.raw, NOW)
    expect(r.annotations).toHaveLength(2)
    expect(r.annotations.every((a) => a.type === 'redact')).toBe(true)
    expect(r.annotations[0]).toMatchObject({
      rect: { x: 72, y: 671, width: 228, height: 20 },
      interiorColor: '#000000',
      locked: true,
      source: 'pdf',
    })
    expect(r.counts).toEqual({ Redact: 2 })
    red.doc.destroy()
  })

  it('imports every shape subtype', async () => {
    const shapes = await rawAnnotations('annotated-shapes')
    const s = importEmbeddedPage(0, shapes.raw, NOW)
    expect(s.annotations.map((a) => a.type).sort()).toEqual([
      'circle',
      'freetext',
      'ink',
      'line',
      'polygon',
      'square',
    ])
    const by = (t: string) => s.annotations.find((a) => a.type === t)!
    expect(by('square')).toMatchObject({ width: 3, color: '#FF0000' })
    expect(by('line')).toMatchObject({
      start: { x: 72, y: 400 },
      end: { x: 400, y: 450 },
      width: 2,
    })
    expect(by('polygon')).toMatchObject({
      vertices: [
        { x: 72, y: 250 },
        { x: 300, y: 250 },
        { x: 186, y: 380 },
      ],
    })
    const ink = by('ink')
    if (ink.type === 'ink') {
      expect(ink.inklist).toHaveLength(1)
      expect(ink.inklist[0]).toHaveLength(5)
      expect(ink.inklist[0]![1]).toEqual({ x: 400, y: 380 })
    }
    // `/DA` carries the text colour and size; `/C` is the box's fill.
    expect(by('freetext')).toMatchObject({
      contents: 'Free text box',
      color: '#FFFFFF',
      defaultStyle: { fontSize: 12, color: '#000000' },
    })
    expect(by('freetext')).not.toHaveProperty('fontSize')
    shapes.doc.destroy()
  })

  it('counts unsupported subtypes without importing them', async () => {
    const red = await rawAnnotations('annotated-redact')
    const r = importEmbeddedPage(0, red.raw, NOW)
    const un = await rawAnnotations('annotated-unsupported')
    const u = importEmbeddedPage(0, un.raw, NOW)
    expect(u.annotations).toEqual([])
    expect(u.counts).toEqual({ Link: 1, Stamp: 1, FileAttachment: 1 })
    expect(summarise([u.counts, r.counts])).toEqual([
      { subtype: 'FileAttachment', count: 1, supported: false },
      { subtype: 'Link', count: 1, supported: true },
      { subtype: 'Redact', count: 2, supported: true },
      { subtype: 'Stamp', count: 1, supported: false },
    ])
    red.doc.destroy()
    un.doc.destroy()

    const form = await rawAnnotations('acroform-basic')
    const f = importEmbeddedPage(0, form.raw, NOW)
    expect(f.annotations).toEqual([])
    expect(f.counts.Widget).toBeGreaterThan(0)
    form.doc.destroy()
  })

  it('skips Popup annotations but still counts them', () => {
    const { annotations, counts } = importEmbeddedPage(
      0,
      [
        { id: '1R', subtype: 'Popup', rect: [0, 0, 1, 1], hasAppearance: false },
        { id: '2R', subtype: 'Popup', rect: [0, 0, 1, 1], hasAppearance: true },
      ],
      NOW
    )
    expect(annotations).toEqual([])
    expect(counts).toEqual({ Popup: 2 })
  })

  it('normalises a reversed rect', () => {
    const { annotations } = importEmbeddedPage(
      2,
      [{ id: '5R', subtype: 'Square', rect: [200, 300, 50, 100], hasAppearance: false }],
      NOW
    )
    expect(annotations[0]).toMatchObject({
      id: 'pdf:2:5R',
      page: 2,
      rect: { x: 50, y: 100, width: 150, height: 200 },
      color: '#C0392B',
      width: 1,
    })
  })
})

describe('embedded import across the fixtures', () => {
  const opening = (Object.keys(manifest) as FixtureName[]).filter(
    (n) => manifest[n].opens
  )

  it.each(opening)(
    "imports every fixture page from the engine reader's data: %s",
    async (name) => {
      const doc = await openDocument(await fixtureBytes(name), {
        assets: nodeAssets(),
        password: manifest[name].password,
      })
      try {
        await doc.ready
        const pages = []
        /** Whether each can be changed, and if not why, with the rule that fails. */
        const locks: Record<string, string> = {}
        for (let i = 0; i < doc.pages.length; i++) {
          // As the document reads them: a page whose annotations cannot be read has none.
          const raw = await doc._reader.annotations(i).catch(() => [])
          const {
            locks: byId,
            unreadLocks: _unread,
            restoredLocks: _restored,
            originLocks: _origins,
            saveFacts: _facts,
            ...page
          } = importEmbeddedPage(i, raw, NOW, 'editable', doc.pages[i]!.rotate)
          pages.push(page)
          for (const [id, lock] of byId) {
            const rule = unsupportedBy(
              raw.find((d) => importedId(i, d.id) === id)!,
              {
                pageRotate: doc.pages[i]!.rotate,
              }
            )
            locks[id] = lock.reason
              ? [
                  ...(lock.locked ? [] : ['text only']),
                  lock.reason,
                  lock.deletable ? 'deletable' : 'not deletable',
                  lock.textLocked ? 'text locked' : 'text may change',
                  ...(rule ? [rule] : []),
                ].join(', ')
              : 'editable'
          }
        }
        expect(pages).toMatchSnapshot()
        expect(locks).toMatchSnapshot('locks')
      } finally {
        doc.destroy()
      }
    },
    30_000
  )
})

describe('embedded import of PDF names and callouts', () => {
  const at = (subtype: string, extra: Partial<FileAnnotation> = {}): FileAnnotation => ({
    id: '9R',
    subtype,
    rect: [50, 500, 300, 700],
    hasAppearance: false,
    ...extra,
  })
  const one = (d: FileAnnotation) => {
    const { annotations } = importEmbeddedPage(0, [d], NOW)
    expect(annotations).toHaveLength(1)
    return annotations[0]!
  }
  /** What the dictionary holds, as the reader gives it. */
  const written = (keys: string[], extra: object = {}): FileAnnotationWritten => ({
    keys,
    flags: 4,
    geometryWhole: true,
    appearanceStates: [],
    ...extra,
  })

  it("reads a free text's /Q as its alignment", () => {
    const aligned = (alignment: number) =>
      one(at('FreeText', { written: written(['Q'], { alignment }) }))
    expect(aligned(0)).toHaveProperty('defaultStyle.textAlign', 'left')
    expect(aligned(1)).toHaveProperty('defaultStyle.textAlign', 'center')
    expect(aligned(2)).toHaveProperty('defaultStyle.textAlign', 'right')
  })

  it('gives a shape, line or ink with neither /BS nor /Border the default width of 1', () => {
    const square = (keys: string[], width: number) =>
      one(at('Square', { border: { width }, written: written(keys) }))
    expect(square(['Rect', 'C'], 0)).toHaveProperty('width', 1)
    expect(square(['Rect', 'C', 'BS'], 0)).toHaveProperty('width', 0)
    const line = one(
      at('Line', {
        line: [60, 510, 200, 600],
        border: { width: 0 },
        written: written([]),
      })
    )
    expect(line).toHaveProperty('width', 1)
    // A free text with neither has no border.
    expect(
      one(at('FreeText', { border: { width: 0 }, written: written([]) }))
    ).toHaveProperty('width', 0)
  })

  const quad = [
    {
      p1: { x: 72, y: 715 },
      p2: { x: 400, y: 715 },
      p3: { x: 72, y: 695 },
      p4: { x: 400, y: 695 },
    },
  ]

  it.each([
    ['Highlight', { quads: quad }, 'Custom'],
    ['Underline', { quads: quad }, 'Custom'],
    ['StrikeOut', { quads: quad }, 'Custom'],
    ['Squiggly', { quads: quad }, 'Custom'],
    ['Text', { icon: 'Comment' }, 'Custom'],
    ['FreeText', {}, 'FreeTextTypeWriter'],
    ['Square', {}, 'Custom'],
    ['Circle', {}, 'Custom'],
    ['Line', { line: [60, 520, 200, 600] }, 'LineArrow'],
    ['Polygon', { vertices: [0, 0, 10, 0, 5, 10] }, 'PolygonCloud'],
    ['PolyLine', { vertices: [0, 0, 10, 0, 5, 10] }, 'PolyLineDimension'],
    ['Ink', { inkLists: [[0, 0, 10, 10]] }, 'Custom'],
    ['Redact', {}, 'Custom'],
  ] satisfies [string, Partial<FileAnnotation>, string][])(
    'passes /IT through on %s',
    (subtype, extra, intent) => {
      expect(one(at(subtype, { ...extra, intent }))).toMatchObject({ intent })
    }
  )

  it('leaves intent out when there is no /IT', () => {
    expect(one(at('Square'))).not.toHaveProperty('intent')
  })

  it('imports note icons by their exact PDF name', () => {
    expect(one(at('Text', { icon: 'Comment' }))).toMatchObject({ icon: 'Comment' })
    // A name Inkbar does not know is kept.
    expect(one(at('Text', { icon: 'Check' }))).toMatchObject({ icon: 'Check' })
    // PDF names are case-sensitive: `/comment` is not `/Comment`.
    expect(one(at('Text', { icon: 'comment' }))).toMatchObject({ icon: 'comment' })
  })

  it('imports a note with no /Name, or a NoIcon one, with the default icon', () => {
    // PDF.js reports `NoIcon` for any note with an appearance stream; it is never stored.
    expect(one(at('Text', { icon: 'NoIcon' }))).toMatchObject({ icon: 'Note' })
    expect(one(at('Text'))).toMatchObject({ icon: 'Note' })
  })

  it('imports line endings as given', () => {
    expect(
      one(
        at('Line', {
          line: [60, 520, 200, 600],
          lineEndings: ['ROpenArrow', 'Slash'],
        })
      )
    ).toMatchObject({ head: 'ROpenArrow', tail: 'Slash' })
    // Unknown and differently cased names are kept, not matched to a known one.
    expect(
      one(
        at('Line', {
          line: [60, 520, 200, 600],
          lineEndings: ['openarrow', 'Wavy'],
        })
      )
    ).toMatchObject({ head: 'openarrow', tail: 'Wavy' })
  })

  it('imports polyline endings as lines do, and none on a polygon', () => {
    const vertices = [0, 0, 10, 0, 5, 10]
    expect(
      one(at('PolyLine', { vertices, lineEndings: ['OpenArrow', 'Wavy'] }))
    ).toMatchObject({ type: 'polyline', head: 'OpenArrow', tail: 'Wavy' })
    const plain = one(at('PolyLine', { vertices, lineEndings: ['None', 'None'] }))
    expect(plain).not.toHaveProperty('head')
    expect(plain).not.toHaveProperty('tail')
    const polygon = one(at('Polygon', { vertices, lineEndings: ['OpenArrow', 'None'] }))
    expect(polygon).not.toHaveProperty('head')
  })

  it('drops a name that is not a valid PDF name', () => {
    // `a b` holds whitespace, so it is not kept; the note takes the default icon.
    expect(one(at('Text', { icon: 'a b' }))).toMatchObject({ icon: 'Note' })
    expect(one(at('Square', { intent: 'a b' }))).not.toHaveProperty('intent')
    expect(
      one(
        at('Line', {
          line: [60, 520, 200, 600],
          lineEndings: ['a b', 'Slash'],
        })
      )
    ).toMatchObject({ head: 'None', tail: 'Slash' })
  })

  // PDF.js 6.4 passes FreeText /IT but not /CL, /RD or /LE: they are read from the file after ready.
  it('standard-callout imports callout, fringe and head after ready', async () => {
    const doc = await open('standard-callout')
    await doc.ready
    const callout = () => doc.annotations.list.get().find((a) => a.type === 'freetext')
    await vi.waitFor(() =>
      expect(callout()).toMatchObject({
        callout: sample.annotations[0]!.callout,
        fringe: sample.annotations[0]!.fringe,
        head: sample.annotations[0]!.head,
      })
    )
    // Loading the file, fields included, is not an undoable step.
    expect(doc.history.canUndo.get()).toBe(false)
    doc.destroy()
  })

  it('destroy right after ready stops the fill without throwing', async () => {
    const doc = await open('standard-callout')
    await doc.ready
    const before = doc.annotations.list.get()
    expect(() => doc.destroy()).not.toThrow()
    await new Promise((r) => setTimeout(r, 200))
    expect(doc.annotations.list.get()).toBe(before)
    expect(before[0]).not.toHaveProperty('callout')
  })

  it('an embedded annotation gone before the fill lands stays gone, through a replace import', async () => {
    const doc = await open('standard-callout')
    await doc.ready
    const [callout] = doc.annotations.list.get()
    expect(callout).toMatchObject({ type: 'freetext', source: 'pdf' })
    const patch = vi.spyOn(doc.annotations, '_patchEmbedded')
    // Nothing public removes an embedded annotation, so drop it through the store's own hook.
    doc.annotations._setEmbedded([])
    doc.importAnnotations({ format: 'gloss', version: 1, annotations: [] })
    await vi.waitFor(() => expect(patch).toHaveBeenCalled())
    // The fill was for the dropped callout, and it does not bring it back.
    expect([...patch.mock.calls[0]![0].keys()]).toEqual([callout!.id])
    expect(doc.annotations.list.get()).toEqual([])
    doc.destroy()
  })

  it('refuses an edit before the fill lands, and keeps one made after it, and its undo', async () => {
    // A free text another program wrote, editable once its late fields are read. (The fill
    // itself is the standard callout's, below.)
    const doc = await open('other-a')
    await doc.ready
    const id = 'pdf:0:34R'
    const original = doc.annotations.get(id)!
    expect(original).toMatchObject({ type: 'freetext', source: 'pdf' })
    // Locked until the reads after `ready` settle: the fill would overwrite an edit.
    expect(doc.annotations.update(id, { color: '#00FF00' })).toBeUndefined()
    await doc._liftSettled
    const read = doc.annotations.get(id)!
    if (read.type !== 'freetext') throw new Error('not a free text')
    const filled = { defaultStyle: read.defaultStyle }
    expect(read.locked).toBeUndefined()
    doc.annotations.update(id, { color: '#00FF00' })
    expect(doc.annotations.get(id)).toMatchObject({ ...filled, color: '#00FF00' })
    doc.history.undo()
    expect(doc.annotations.get(id)).toMatchObject(filled)
    expect(doc.annotations.get(id)?.color).toBe(original.color)
    doc.history.redo()
    expect(doc.annotations.get(id)).toMatchObject({ ...filled, color: '#00FF00' })
    doc.destroy()
  })

  it.each([
    'standard-callout',
    'callout-xref-stream',
    'callout-incremental',
    'callout-encrypted',
    'callout-bad-xref',
  ] as const)(
    'opens %s editable once its fields are read, its border in the colour the file stroked it',
    async (name) => {
      const doc = await open(name)
      await doc.ready
      const [original] = doc.annotations.list.get()
      await doc._liftSettled
      const callout = doc.annotations.get(original!.id)!
      expect(callout).toMatchObject({
        type: 'freetext',
        source: 'pdf',
        // The incremental copy's update rewrites `/CL` to start further along.
        ...(name === 'callout-incremental' ? {} : { callout: twin.callout }),
        fringe: twin.fringe,
        head: twin.head,
        // The appearance strokes its border and leader line in the text's red.
        borderColor: '#D00000',
        defaultStyle: { color: '#D00000' },
      })
      expect(callout.locked).toBeUndefined()
      expect(callout.lockReason).toBeUndefined()
      expect(callout.textLocked).toBeUndefined()
      doc.destroy()
    }
  )

  it('keeps the border colour of a callout through a change of its text colour and a save', async () => {
    const doc = await open('standard-callout')
    await doc.ready
    await doc._liftSettled
    const [callout] = doc.annotations.list.get()
    if (callout?.type !== 'freetext') throw new Error('not a free text')
    doc.annotations.update(callout.id, {
      defaultStyle: { ...callout.defaultStyle, color: '#1F5FD6' },
    })
    const back = await openDocument(await doc.save(), { assets: nodeAssets() })
    await back.ready
    await back._liftSettled
    const again = back.annotations.get(callout.id)!
    expect(again).toMatchObject({
      source: 'pdf',
      borderColor: '#D00000',
      defaultStyle: { color: '#1F5FD6' },
    })
    expect(again.locked).toBeUndefined()
    // What the saved appearance draws: blue words, and every stroke still in the file's red.
    const [raw] = await back._reader.annotations(0)
    expect(raw!.defaultAppearance?.color).toEqual([0x1f, 0x5f, 0xd6])
    // Inkbar draws the leader line first, so the first stroke is no rectangle: the border
    // colour of its own save comes back from its data, not from the stroke.
    expect(raw!.written?.appearanceStroke).toEqual({ color: [0.8157, 0, 0] })
    back.destroy()
    doc.destroy()
  })

  it('imports the standard callout fixture with its intent', async () => {
    const { doc, raw } = await rawAnnotations('standard-callout')
    const { annotations } = importEmbeddedPage(0, raw, NOW)
    expect(annotations).toHaveLength(1)
    expect(annotations[0]).toMatchObject({
      type: 'freetext',
      intent: 'FreeTextCallout',
      contents: 'Standard callout',
      // The JSON twin of the fixture has the same border.
      width: sample.annotations[0]!.width,
    })
    doc.destroy()
  })
})

describe('embedded import of what the file holds', () => {
  /** One annotation's facts as the engine reports them, printable and drawn, over 10 10 50 50. */
  const facts = (over: Partial<AnnotationFactsShape>): AnnotationFactsShape => ({
    index: 0,
    objectNumber: 9,
    generation: 0,
    subtype: 'Square',
    rect: [10, 10, 50, 50],
    rectOk: true,
    flags: 4,
    hasAppearance: true,
    appearanceStates: [],
    ...over,
  })
  const read = (over: Partial<AnnotationFactsShape>) =>
    fileAnnotationsFromEngine(0, { annotations: [facts(over)], truncated: false })[0]!
  const imported = (over: Partial<AnnotationFactsShape>) => {
    const { annotations } = importEmbeddedPage(0, [read(over)], NOW)
    expect(annotations).toHaveLength(1)
    return annotations[0]!
  }

  it('gives a shape with no border entry the default width, whatever cut its report', () => {
    const keys = ['Rect', 'Subtype']
    expect(imported({ keys })).toMatchObject({ width: 1 })
    // Cut because the appearance could not be followed to its end: the keys are all there.
    expect(imported({ keys, truncated: true })).toMatchObject({ width: 1 })
    expect(imported({ keys: ['BS', ...keys], truncated: true })).toMatchObject({
      width: 0,
    })
    // Cut at the limit of the key list, or with no list: whether it has a border is not known,
    // and it takes the width the reader gives.
    const full = Array.from({ length: 256 }, (_, i) => `K${String(i).padStart(3, '0')}`)
    expect(imported({ keys: full, truncated: true })).toMatchObject({ width: 0 })
    expect(imported({ truncated: true })).toMatchObject({ width: 0 })
    // On a page whose report ran out, any list may be short.
    const [cut] = fileAnnotationsFromEngine(0, {
      annotations: [facts({ keys, truncated: true })],
      truncated: true,
    })
    expect(importEmbeddedPage(0, [cut!], NOW).annotations[0]).toMatchObject({ width: 0 })
  })

  it('imports a fill and an opacity', () => {
    expect(
      imported({ interiorColor: [1, 0, 0], opacity: 0.5, color: [0, 0, 1] })
    ).toMatchObject({
      type: 'square',
      interiorColor: '#FF0000',
      opacity: 0.5,
      color: '#0000FF',
    })
    expect(
      imported({ subtype: 'Circle', interiorColor: [0, 1, 0], opacity: 0.25 })
    ).toMatchObject({ type: 'circle', interiorColor: '#00FF00', opacity: 0.25 })
    expect(
      imported({ subtype: 'Polygon', vertices: [0, 0, 9, 0, 5, 9], interiorColor: [1] })
    ).toMatchObject({ type: 'polygon', interiorColor: '#FFFFFF' })
    expect(
      imported({ subtype: 'PolyLine', vertices: [0, 0, 9, 0, 5, 9], interiorColor: [0] })
    ).toMatchObject({ type: 'polyline', interiorColor: '#000000' })
    expect(imported({ subtype: 'Redact', interiorColor: [0, 0, 1] })).toMatchObject({
      type: 'redact',
      interiorColor: '#0000FF',
    })
  })

  it('imports the opacity of every kind, 0 included', () => {
    const vertices = [0, 0, 9, 0, 5, 9]
    const quads = [10, 50, 50, 50, 10, 10, 50, 10]
    for (const over of [
      { subtype: 'Text' },
      { subtype: 'FreeText' },
      { subtype: 'Line', line: [10, 10, 50, 50] },
      { subtype: 'Polygon', vertices },
      { subtype: 'Ink', inkLists: [vertices] },
      { subtype: 'Underline', quads },
      { subtype: 'Highlight', quads },
    ] satisfies Partial<AnnotationFactsShape>[]) {
      expect(imported({ ...over, opacity: 0.3 }).opacity).toBe(0.3)
      expect(imported({ ...over, opacity: 0 }).opacity).toBe(0)
      expect(imported(over).opacity).toBe(1)
    }
  })

  it('imports an opacity the model cannot hold as 1, and keeps it on the file annotation', () => {
    expect(read({ opacity: 1.5 }).opacity).toBe(1.5)
    expect(imported({ opacity: 1.5 }).opacity).toBe(1)
    expect(imported({ opacity: -0.5 }).opacity).toBe(1)
  })

  it('leaves out a fill on a line, which the model has no place for, and keeps it on the file annotation', () => {
    const line = { subtype: 'Line', line: [10, 10, 50, 50], interiorColor: [1, 0, 0] }
    expect(read(line).interiorColor).toEqual([255, 0, 0])
    expect(imported(line)).not.toHaveProperty('interiorColor')
  })

  it('imports a dashed border as its dashes', () => {
    expect(
      imported({ borderStyle: { width: 2, style: 'D', dash: [3, 2] } })
    ).toMatchObject({ width: 2, dashes: [3, 2] })
    // /Border's dash array draws dashed too.
    expect(
      imported({ subtype: 'Circle', border: [0, 0, 1], borderDash: [4, 1] })
    ).toMatchObject({ width: 1, dashes: [4, 1] })
    // Dashed with no /D: ISO 32000's default of 3 on, 3 off.
    expect(
      imported({
        subtype: 'Line',
        line: [10, 10, 50, 50],
        borderStyle: { width: 1, style: 'D' },
      })
    ).toMatchObject({ dashes: [3] })
    expect(
      imported({
        subtype: 'Ink',
        inkLists: [[10, 10, 40, 40]],
        borderStyle: { width: 1, style: 'D', dash: [2] },
      })
    ).toMatchObject({ dashes: [2] })
    expect(
      imported({
        subtype: 'FreeText',
        borderStyle: { width: 1, style: 'D', dash: [5, 2] },
      })
    ).toMatchObject({ dashes: [5, 2] })
  })

  it('imports no dashes for a solid border, and a style the model does not take without them', () => {
    for (const borderStyle of [
      { width: 2, style: 'S', dash: [3, 2] },
      { width: 2, style: null, dash: [3, 2] },
      { width: 2, style: 'B' },
      { width: 2, style: 'U', dash: [3] },
    ]) {
      const square = imported({ borderStyle })
      expect(square).toMatchObject({ type: 'square', width: 2 })
      expect(square).not.toHaveProperty('dashes')
    }
    expect(read({ borderStyle: { width: 2, style: 'B' } }).border).toEqual({
      width: 2,
      style: 'B',
    })
    expect(imported({ border: [0, 0, 1], borderDash: [] })).not.toHaveProperty('dashes')
    // A dash a reader refuses draws no border at all.
    const refused = imported({ borderStyle: { width: 2, style: 'D', dash: [3, null] } })
    expect(refused).toMatchObject({ width: 0 })
    expect(refused).not.toHaveProperty('dashes')
  })

  it('imports a turned quad as it is written, not its bounding box', () => {
    const c = Math.cos(Math.PI / 6)
    const s = Math.sin(Math.PI / 6)
    const at = (u: number, v: number) => ({
      x: 72 + u * c - v * s,
      y: 700 + u * s + v * c,
    })
    const quad = { p1: at(0, 20), p2: at(100, 20), p3: at(0, 0), p4: at(100, 0) }
    const flat = [quad.p1, quad.p2, quad.p3, quad.p4].flatMap((p) => [p.x, p.y])
    const highlight = imported({
      subtype: 'Highlight',
      rect: [50, 690, 170, 780],
      quads: flat,
    })
    expect(highlight).toMatchObject({ type: 'highlight', quads: [quad] })
  })

  it('imports a note without an appearance at its /Rect', () => {
    expect(
      imported({ subtype: 'Text', hasAppearance: false, rect: [10, 10, 40, 50] })
    ).toMatchObject({ type: 'text', rect: { x: 10, y: 10, width: 30, height: 40 } })
  })

  it('imports /LE as written, and keeps a name the model cannot take on the file annotation', () => {
    const line = (lineEndings: string[]) => ({
      subtype: 'Line',
      line: [10, 10, 50, 50],
      lineEndings,
    })
    expect(imported(line(['None', 'Slash']))).toMatchObject({
      head: 'None',
      tail: 'Slash',
    })
    // A name Inkbar draws nothing for is a PDF name the model keeps.
    expect(imported(line(['Wavy', 'None']))).toMatchObject({ head: 'Wavy' })
    // `a b` is not a PDF name: the end imports as none, and the file annotation keeps it.
    expect(read(line(['a b', 'Slash'])).lineEndings).toEqual(['a b', 'Slash'])
    expect(imported(line(['a b', 'Slash']))).toMatchObject({
      head: 'None',
      tail: 'Slash',
    })
  })
})
