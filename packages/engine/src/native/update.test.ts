import { describe, expect, test } from 'vitest'

import {
  DRAWING_ENTRIES,
  ownedKeys,
  SUBTYPE_NAMES,
  TEXT_ENTRIES,
  type EntryWriter,
  type UpdatableType,
} from './annotation-entries.ts'

import type { Annotation as GlossAnnotation } from 'gloss-format'

const TYPES = Object.keys(SUBTYPE_NAMES) as UpdatableType[]

/** An entry writer that records each call. */
function recorder() {
  const calls: unknown[][] = []
  const writer = new Proxy({} as EntryWriter, {
    get:
      (_, method: string) =>
      (...args: unknown[]) => {
        calls.push([method, ...args])
      },
  })
  return { calls, writer }
}

const written = (annotation: Partial<GlossAnnotation> & { type: UpdatableType }) => {
  const { calls, writer } = recorder()
  const full = {
    id: 'a',
    page: 0,
    rect: { x: 0, y: 0, width: 1, height: 1 },
    ...annotation,
  }
  for (const entry of [...TEXT_ENTRIES, ...DRAWING_ENTRIES[annotation.type]])
    entry.write(full as GlossAnnotation, writer)
  return calls
}

describe('the owned entries', () => {
  test('cover the thirteen types, each with its subtype', () => {
    expect(TYPES).toHaveLength(13)
    expect(TYPES).not.toContain('stamp')
  })

  test.each(TYPES)('%s never owns the keys an update leaves alone', (type) => {
    for (const appearance of [false, true]) {
      const keys = ownedKeys(type, appearance)
      for (const key of [
        'NM',
        'F',
        'CreationDate',
        'IRT',
        'Popup',
        'P',
        'Type',
        'Subtype',
      ])
        expect(keys).not.toContain(key)
    }
  })

  test.each(TYPES)(
    '%s without an appearance owns only the text, rich text and data',
    (type) => {
      expect(ownedKeys(type, false).sort()).toEqual(
        ['Contents', 'DS', 'INKB_Gloss', 'M', 'RC', 'Subj', 'T'].sort()
      )
    }
  )

  test('with an appearance each type owns its drawing entries', () => {
    const drawing = Object.fromEntries(
      TYPES.map((type) => [
        type,
        ownedKeys(type, true)
          .filter((key) => !ownedKeys(type, false).includes(key))
          .sort(),
      ])
    )
    const common = ['AP', 'AS', 'C', 'CA', 'IT', 'Rect']
    const of = (...keys: string[]) => [...common, ...keys].sort()
    expect(drawing).toEqual({
      highlight: of('QuadPoints'),
      underline: of('QuadPoints'),
      strikeout: of('QuadPoints'),
      squiggly: of('QuadPoints'),
      text: of('Name'),
      freetext: of('DA', 'Q', 'BS', 'Border', 'CL', 'LE', 'RD'),
      square: of('IC', 'BS', 'Border', 'RD'),
      circle: of('IC', 'BS', 'Border', 'RD'),
      line: of('L', 'LE', 'BS', 'Border'),
      polyline: of('Vertices', 'IC', 'LE', 'BS', 'Border'),
      polygon: of('Vertices', 'IC', 'BS', 'Border'),
      ink: of('InkList', 'BS', 'Border'),
      redact: of('QuadPoints', 'IC', 'OverlayText'),
    })
  })
})

describe('an entry with no value is cleared', () => {
  test('the text entries', () => {
    expect(written({ type: 'text' }).slice(0, 3)).toEqual([
      ['text', 'Contents', undefined],
      ['text', 'T', undefined],
      ['date', 'M', undefined],
    ])
  })

  test('a subject is written only when there is one', () => {
    expect(written({ type: 'text', subject: 'S' })).toContainEqual(['text', 'Subj', 'S'])
    expect(written({ type: 'text' }).some((call) => call[1] === 'Subj')).toBe(false)
  })

  test('a square with no fill, opacity 1 and no dash', () => {
    expect(written({ type: 'square', opacity: 1 })).toEqual([
      ['text', 'Contents', undefined],
      ['text', 'T', undefined],
      ['date', 'M', undefined],
      ['color', 'C', undefined],
      ['opacity', 1],
      ['name', 'IT', undefined],
      ['color', 'IC', undefined],
      ['border', 1, undefined, 0],
      ['fringe', undefined],
    ])
  })

  test("a free text's callout, tip, fringe and style; Gloss's default widths", () => {
    const calls = written({ type: 'freetext', contents: 'x' })
    expect(calls).toContainEqual(['callout', undefined])
    expect(calls).toContainEqual(['ending', undefined])
    expect(calls).toContainEqual(['fringe', undefined])
    expect(calls).toContainEqual(['border', 0, undefined, 0])
    expect(calls).toContainEqual(['opacity', 1])
    expect(written({ type: 'ink', inklist: [] } as never)).toContainEqual([
      'border',
      2,
      undefined,
      0,
    ])
  })

  test('line endings, quads and an overlay text', () => {
    expect(written({ type: 'polyline', vertices: [] } as never)).toContainEqual([
      'endings',
      undefined,
      undefined,
    ])
    const redact = written({ type: 'redact' })
    expect(redact).toContainEqual(['quads', undefined])
    expect(redact).toContainEqual(['text', 'OverlayText', undefined])
  })
})
