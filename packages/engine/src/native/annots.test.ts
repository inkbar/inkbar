import { expect, test } from 'vitest'

import { parsePageAnnotations } from './annots.ts'

/** One annotation entry as the fork writes it. */
const annot = (extra: object = {}) => ({
  index: 0,
  subtype: 'Square',
  objectNumber: 12,
  generation: 0,
  rect: [0, 0, 10, 10],
  rectOk: true,
  flags: 4,
  hasAppearance: false,
  appearance: null,
  keys: ['Rect', 'Subtype'],
  ...extra,
})

const report = (annots: object[], extra: object = {}) =>
  JSON.stringify({ tabs: null, annots, truncated: false, ...extra })

test('every key the fork writes is read, in its public name', () => {
  const page = parsePageAnnotations(
    report(
      [
        annot({
          appearance: 'states',
          hasAppearance: true,
          states: ['Off', 'Yes'],
          as: 'Yes',
          quads: [1, 2, null],
          color: [1, 0, 0, 0, 0],
          interiorColor: [],
          opacity: null,
          contents: { bytes: '417f' },
          author: 'Ann',
          created: 'D:2026',
          modified: 'D:2027',
          icon: 'Comment',
          inReplyTo: [12, 0],
          replyType: 'Group',
          rotate: 90,
          intent: 'FreeTextCallout',
          line: [1, 2, 3, 4],
          lineEndings: ['None', null],
          vertices: [5, 6],
          inkLists: [[1, 2], null],
          borderStyle: { width: null, style: 'D' },
          border: [0, 0, 1],
          da: '/Helv 12 Tf',
          q: 1,
          pmd: true,
          parent: [9, 0],
          richText: { bytes: '3c70' },
          defaultStyle: 'font: 12pt Helvetica',
          appearanceAlpha: { fill: [0.5], stroke: [0.25, 1] },
          appearanceBlend: ['Multiply', 'Normal'],
          appearanceText: {
            fontSize: 12,
            color: [0.5],
            origin: [322, 446.5],
            font: 'ABCDEF+Helvetica',
            fontEmbedded: true,
          },
          appearanceStroke: { color: [0.816, 0, 0], rect: true, mixed: true },
          appearanceForms: true,
          keys: ['NM', 'RC', 'XYZ\u00e9'],
          truncated: true,
        }),
        annot({ index: 2, objectNumber: undefined, generation: undefined }),
      ],
      { tabs: 'S', truncated: true }
    )
  )
  expect(page).toEqual({
    tabs: 'S',
    truncated: true,
    annotations: [
      {
        index: 0,
        subtype: 'Square',
        objectNumber: 12,
        generation: 0,
        rect: [0, 0, 10, 10],
        rectOk: true,
        flags: 4,
        hasAppearance: true,
        appearance: 'states',
        appearanceStates: ['Off', 'Yes'],
        appearanceState: 'Yes',
        quads: [1, 2, null],
        color: [1, 0, 0, 0, 0],
        interiorColor: [],
        opacity: null,
        contents: { bytes: new Uint8Array([0x41, 0x7f]) },
        author: 'Ann',
        created: 'D:2026',
        modified: 'D:2027',
        icon: 'Comment',
        inReplyTo: { objectNumber: 12, generation: 0 },
        replyType: 'Group',
        rotate: 90,
        intent: 'FreeTextCallout',
        line: [1, 2, 3, 4],
        lineEndings: ['None', null],
        vertices: [5, 6],
        inkLists: [[1, 2], null],
        borderStyle: { width: null, style: 'D' },
        border: [0, 0, 1],
        defaultAppearance: '/Helv 12 Tf',
        alignment: 1,
        paperMetadata: true,
        parent: { objectNumber: 9, generation: 0 },
        richText: { bytes: new Uint8Array([0x3c, 0x70]) },
        defaultStyle: 'font: 12pt Helvetica',
        appearanceAlpha: { fill: [0.5], stroke: [0.25, 1] },
        appearanceBlend: ['Multiply', 'Normal'],
        appearanceText: {
          fontSize: 12,
          color: [0.5],
          origin: [322, 446.5],
          font: 'ABCDEF+Helvetica',
          fontEmbedded: true,
        },
        appearanceStroke: { color: [0.816, 0, 0], rect: true, mixed: true },
        appearanceForms: true,
        keys: ['NM', 'RC', 'XYZ\u00e9'],
        truncated: true,
      },
      {
        index: 2,
        subtype: 'Square',
        rect: [0, 0, 10, 10],
        rectOk: true,
        flags: 4,
        hasAppearance: false,
        appearanceStates: [],
        keys: ['Rect', 'Subtype'],
      },
    ],
  })
})

test('a /Rotate or /RT of the wrong type is absent, its key still named', () => {
  const page = parsePageAnnotations(report([annot({ keys: ['RT', 'Rect', 'Rotate'] })]))
  const [entry] = page.annotations
  expect(entry).not.toHaveProperty('rotate')
  expect(entry).not.toHaveProperty('replyType')
  expect(entry?.keys).toEqual(['RT', 'Rect', 'Rotate'])
  // A report that writes them as something else is refused.
  expect(() => parsePageAnnotations(report([annot({ rotate: '90' })]))).toThrow()
  expect(() => parsePageAnnotations(report([annot({ replyType: 3 })]))).toThrow()
})

test('an appearance alpha with one list is read, the other absent', () => {
  const page = parsePageAnnotations(
    report([annot({ appearanceAlpha: { stroke: [0.5] } })])
  )
  expect(page.annotations[0]?.appearanceAlpha).toEqual({ stroke: [0.5] })
  expect(page.annotations[0]).not.toHaveProperty('defaultStyle')
  expect(page.annotations[0]).not.toHaveProperty('appearanceBlend')
})

test('a default style, alpha or blend mode of the wrong type is refused', () => {
  expect(() => parsePageAnnotations(report([annot({ defaultStyle: 3 })]))).toThrow()
  expect(() =>
    parsePageAnnotations(report([annot({ appearanceAlpha: { fill: ['x'] } })]))
  ).toThrow()
  expect(() =>
    parsePageAnnotations(report([annot({ appearanceAlpha: [0.5] })]))
  ).toThrow()
  expect(() => parsePageAnnotations(report([annot({ appearanceBlend: [3] })]))).toThrow()
})

test('reads which text entries carry a language escape, and refuses one of the wrong type', () => {
  const page = parsePageAnnotations(
    report([annot({ textEscapes: ['Contents', 'T'] }), annot({ index: 1 })])
  )
  expect(page.annotations[0]?.textEscapes).toEqual(['Contents', 'T'])
  expect(page.annotations[1]).not.toHaveProperty('textEscapes')
  expect(() => parsePageAnnotations(report([annot({ textEscapes: 'T' })]))).toThrow()
  expect(() => parsePageAnnotations(report([annot({ textEscapes: [3] })]))).toThrow()
})

test('reads whether the appearance paints a form, and refuses a value but true', () => {
  const page = parsePageAnnotations(
    report([annot({ appearanceForms: true }), annot({ index: 1 })])
  )
  expect(page.annotations[0]?.appearanceForms).toBe(true)
  expect(page.annotations[1]).not.toHaveProperty('appearanceForms')
  expect(() =>
    parsePageAnnotations(report([annot({ appearanceForms: false })]))
  ).toThrow()
  expect(() => parsePageAnnotations(report([annot({ appearanceForms: 1 })]))).toThrow()
})

test('reads where the first text starts and its font, each absent when the stream gives none', () => {
  const page = parsePageAnnotations(
    report([
      annot({ appearanceText: { origin: [104, 644], font: 'Helvetica' } }),
      annot({ index: 1, appearanceText: { fontSize: 12, font: null } }),
    ])
  )
  expect(page.annotations[0]?.appearanceText).toEqual({
    origin: [104, 644],
    font: 'Helvetica',
  })
  expect(page.annotations[1]?.appearanceText).toEqual({ fontSize: 12 })
})

test('reads the colour an appearance strokes in, whether it strokes a rectangle, and whether a later stroke differs', () => {
  const page = parsePageAnnotations(
    report([
      annot({ appearanceStroke: { color: [0] } }),
      annot({ index: 1, appearanceStroke: { color: [0, 0.3, 0.8, 0], mixed: true } }),
      annot({ index: 2 }),
      annot({ index: 3, appearanceStroke: { color: [0.8, 0, 0], rect: true } }),
    ])
  )
  expect(page.annotations[0]?.appearanceStroke).toEqual({ color: [0] })
  expect(page.annotations[1]?.appearanceStroke).toEqual({
    color: [0, 0.3, 0.8, 0],
    mixed: true,
  })
  expect(page.annotations[2]).not.toHaveProperty('appearanceStroke')
  expect(page.annotations[3]?.appearanceStroke).toEqual({
    color: [0.8, 0, 0],
    rect: true,
  })
})

test('an entry without its key names is refused', () => {
  expect(() => parsePageAnnotations(report([annot({ keys: undefined })]))).toThrow()
  expect(() => parsePageAnnotations(report([annot({ keys: ['A', 3] })]))).toThrow()
})

test('a name the budget cut is null only in a cut entry', () => {
  const page = parsePageAnnotations(report([annot({ subtype: null, truncated: true })]))
  expect(page.annotations[0]?.subtype).toBe('')
})

test('dashes are read as written, an invalid one included', () => {
  const page = parsePageAnnotations(
    report([
      annot({ borderStyle: { width: 0.4, style: 'D', dash: [3, 2] } }),
      annot({ border: [0, 0, 1], borderDash: [4, 2] }),
      annot({
        borderStyle: { width: null, style: null, dash: [-1, null, 0] },
        border: [0, 0, 1],
        borderDash: null,
      }),
      annot({ borderStyle: { width: 1, style: 'S', dash: null }, border: [0, 0, 1] }),
      annot({ borderStyle: { width: 1, style: 'S' }, border: [0, 0, 1], borderDash: [] }),
    ])
  )
  expect(
    page.annotations.map(({ borderStyle, border, borderDash }) => ({
      borderStyle,
      border,
      borderDash,
    }))
  ).toEqual([
    { borderStyle: { width: 0.4, style: 'D', dash: [3, 2] } },
    { border: [0, 0, 1], borderDash: [4, 2] },
    {
      borderStyle: { width: null, style: null, dash: [-1, null, 0] },
      border: [0, 0, 1],
      borderDash: null,
    },
    { borderStyle: { width: 1, style: 'S', dash: null }, border: [0, 0, 1] },
    { borderStyle: { width: 1, style: 'S' }, border: [0, 0, 1], borderDash: [] },
  ])
  expect('dash' in page.annotations[1]!).toBe(false)
  expect('borderDash' in page.annotations[0]!).toBe(false)
})

test.each([
  ['tabs missing', JSON.stringify({ annots: [], truncated: false }), 'tabs:'],
  ['truncated missing', JSON.stringify({ tabs: null, annots: [] }), 'truncated:'],
  ['a subtype null in an entry not cut', report([annot({ subtype: null })]), 'subtype:'],
  ['an object number of 0', report([annot({ objectNumber: 0 })]), 'objectNumber:'],
  [
    'a generation without a number',
    report([annot({ objectNumber: undefined })]),
    'objectNumber:',
  ],
  ['rect of five', report([annot({ rect: [1, 2, 3, 4, 5] })]), 'rect:'],
  ['rect a string', report([annot({ rect: 'x' })]), 'rect:'],
  ['appearance missing', report([annot({ appearance: undefined })]), 'appearance:'],
  ['an unknown appearance', report([annot({ appearance: 'dict' })]), 'appearance:'],
  ['states missing beside states', report([annot({ appearance: 'states' })]), 'states:'],
  ['an infinite flag', report([annot()]).replace('"flags":4', '"flags":1e999'), 'flags:'],
  [
    'states beside a stream',
    report([annot({ appearance: 'stream', states: [] })]),
    'states:',
  ],
  [
    'a state past one byte',
    report([annot({ appearance: 'states', states: ['Ā'] })]),
    'states:',
  ],
  ['contents a number', report([annot({ contents: 1 })]), 'contents:'],
  ['contents with odd hex', report([annot({ contents: { bytes: 'abc' } })]), 'contents:'],
  [
    'contents with another key',
    report([annot({ contents: { bytes: '', x: 1 } })]),
    'contents:',
  ],
  ['inReplyTo of one number', report([annot({ inReplyTo: [3] })]), 'inReplyTo:'],
  ['pmd false', report([annot({ pmd: false })]), 'pmd:'],
  ['an ink path of strings', report([annot({ inkLists: [['1']] })]), 'inkLists:'],
  [
    'a dash that is a number',
    report([annot({ borderStyle: { width: 1, style: 'D', dash: 3 } })]),
    'borderStyle.dash:',
  ],
  [
    'a dash entry that is a string',
    report([annot({ borderStyle: { width: 1, style: 'D', dash: ['3'] } })]),
    'borderStyle.dash:',
  ],
  [
    'a border dash of a name',
    report([annot({ border: [0, 0, 1], borderDash: 'D' })]),
    'borderDash:',
  ],
  ['a border dash without a border', report([annot({ borderDash: [3] })]), 'borderDash:'],
])('%s comes from another module and throws an EngineError', (_, text, key) => {
  expect(() => parsePageAnnotations(text)).toThrow(
    expect.objectContaining({
      code: 'engine-failure',
      message: "A page's annotations could not be read.",
      cause: expect.objectContaining({
        message: expect.stringContaining(key) as unknown,
      }) as unknown,
    }) as Error
  )
})

test('text that is not JSON throws an EngineError', () => {
  expect(() => parsePageAnnotations('{')).toThrow(
    expect.objectContaining({ code: 'engine-failure' }) as Error
  )
})

test('saved data, the pop-up, the callout and the draw facts are read, in their public names', () => {
  const page = parsePageAnnotations(
    report([
      annot({
        savedData: true,
        popup: true,
        popupRef: [14, 0],
        overlayText: { bytes: 'ff41' },
        callout: [1, 2, 3, null, 5, 6],
        fringe: [1, 1, 1, 1],
        lineEnding: 'OpenArrow',
        defaultAppearanceFont: 'Helvetica',
        appearanceText: { fontSize: 12, color: [0.5] },
      }),
      annot({ index: 1, popup: true, appearanceText: {} }),
    ])
  )
  expect(page.annotations[0]).toMatchObject({
    savedData: true,
    popup: true,
    popupRef: { objectNumber: 14, generation: 0 },
    overlayText: { bytes: new Uint8Array([0xff, 0x41]) },
    callout: [1, 2, 3, null, 5, 6],
    fringe: [1, 1, 1, 1],
    lineEnding: 'OpenArrow',
    defaultAppearanceFont: 'Helvetica',
    appearanceText: { fontSize: 12, color: [0.5] },
  })
  expect(page.annotations[1]).toMatchObject({ popup: true, appearanceText: {} })
  expect(page.annotations[1]).not.toHaveProperty('popupRef')
  expect(page.annotations[1]).not.toHaveProperty('savedData')
})

test.each([
  ['savedData', false],
  ['popup', 1],
  ['popupRef', [14]],
  ['callout', 'x'],
  ['lineEnding', 5],
  ['appearanceText', []],
  ['appearanceText', { fontSize: 'big' }],
  ['appearanceText', { color: 'red' }],
  ['appearanceText', { origin: [104] }],
  ['appearanceText', { origin: [104, 644, 0] }],
  ['appearanceText', { origin: [104, null] }],
  ['appearanceText', { origin: '104 644' }],
  ['appearanceText', { font: 3 }],
  ['appearanceText', { font: 'Ā' }],
  ['appearanceText', { fontEmbedded: false }],
  ['appearanceText', { fontEmbedded: 'yes' }],
  ['appearanceStroke', []],
  ['appearanceStroke', {}],
  ['appearanceStroke', { color: 'red' }],
  ['appearanceStroke', { color: [0, null, 0] }],
  ['appearanceStroke', { color: [0], mixed: false }],
  ['appearanceStroke', { color: [0], mixed: 1 }],
  ['appearanceStroke', { color: [0], rect: false }],
  ['appearanceStroke', { color: [0], rect: 'yes' }],
])('%s written as %j is refused', (key, value) => {
  expect(() => parsePageAnnotations(report([annot({ [key]: value })]))).toThrow()
})
