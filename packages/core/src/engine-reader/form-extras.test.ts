import { describe, expect, it } from 'vitest'

import { formExtrasOf } from './form-extras'
import { explicitDest } from './test-utils'

import type {
  FieldActionShape,
  FieldFactsShape,
  FieldLockShape,
  FieldTreeEntryShape,
  FileDestinationShape,
  FormFactsShape,
  PageAnnotationsShape,
  TransformReferenceShape,
  WidgetFactsShape,
} from './types'

const objRef = (objectNumber: number, generation = 0) => ({ objectNumber, generation })

/** An entry of `/Fields` or `/Kids` written as a direct object. */
const direct = (partialName: string, hasKids = false): FieldTreeEntryShape => ({
  ref: null,
  dictionary: true,
  hasKids,
  partialName,
})

/** The widget of the field object `num`: object 100 + num, on page 0. */
const widget = (num: number, over: Partial<WidgetFactsShape> = {}): WidgetFactsShape => ({
  page: 0,
  index: num,
  objectNumber: 100 + num,
  generation: 0,
  rect: [10, 10, 50, 30],
  rectOk: true,
  flags: 4,
  hasAppearance: true,
  appearanceStates: [],
  scripts: {},
  ...over,
})
const widgetId = (num: number) => `${100 + num}R`

const field = (
  num: number,
  name: string,
  over: Partial<FieldFactsShape> = {},
  w: Partial<WidgetFactsShape> = {}
): FieldFactsShape => ({
  name,
  objectNumber: num,
  generation: 0,
  origin: 'acroform',
  kind: 'text',
  flags: 0,
  valueKind: 'none',
  defaultValueKind: 'none',
  widgets: [widget(num, w)],
  ...over,
})

const entry = (
  num: number,
  partialName: string | null | undefined,
  hasKids = false
): FieldTreeEntryShape => ({
  ref: objRef(num),
  dictionary: true,
  hasKids,
  ...(partialName !== undefined ? { partialName } : {}),
})

/**
 * A form of `a` (1) with the kids `a.x` (2) and `a.y` (3), and the fields `ab` (4), `b` (5) and
 * the signature `sig` (6), whose own facts `sig` gives. `over` replaces any other key.
 */
function form(sig: Partial<FieldFactsShape> = {}, over: Partial<FormFactsShape> = {}) {
  const facts: FormFactsShape = {
    kind: 'acroform',
    needAppearances: false,
    fields: [
      field(2, 'a.x'),
      field(3, 'a.y'),
      field(4, 'ab'),
      field(5, 'b'),
      field(6, 'sig', { kind: 'signature', ...sig }),
    ],
    groups: [
      {
        name: 'a',
        objectNumber: 1,
        generation: 0,
        kids: [entry(2, 'x'), entry(3, 'y')],
        scripts: {},
      },
    ],
    fieldsRoot: [entry(1, 'a', true), entry(4, 'ab'), entry(5, 'b'), entry(6, 'sig')],
    calculationOrderRefs: [],
    tooLarge: false,
    truncated: false,
    ...over,
  }
  return facts
}

const ALL = ['a.x', 'a.y', 'ab', 'b', 'sig']
const noPages: PageAnnotationsShape[] = []
const noNames = () => undefined

const extrasOf = (
  facts: FormFactsShape,
  ids: readonly string[] = [],
  pages = noPages,
  destinationPage: (d: FileDestinationShape) => number | undefined = noNames
) => formExtrasOf(facts, pages, ids, destinationPage)

const lock = (
  action: string | undefined,
  fields: string[] = [],
  refs: number[] = []
): FieldLockShape => ({
  ...(action !== undefined ? { action } : {}),
  fields,
  refs: refs.map((n) => objRef(n)),
})

const transform = (
  method: string,
  l: FieldLockShape,
  p?: number | null
): TransformReferenceShape => ({ method, ...l, ...(p !== undefined ? { p } : {}) })

const signedWith = (references: TransformReferenceShape[], own?: FieldLockShape) =>
  form({ signature: { references }, ...(own ? { lock: own } : {}) })

describe('formExtrasOf locks', () => {
  it('names a field that holds a signature as signed, and nothing else', () => {
    const extras = extrasOf(signedWith([]))
    expect([...extras.signed]).toEqual(['sig'])
    expect([...extras.lockedFields]).toEqual([])
    expect(extrasOf(form()).signed.size).toBe(0)
  })

  it.each<[string, FieldLockShape, string[]]>([
    ['All', lock('All'), ALL],
    ['Include, a parent field by reference', lock('Include', [], [1]), ['a.x', 'a.y']],
    ['Include, a field by name', lock('Include', ['b']), ['b']],
    [
      'Include, a parent by name, not a field that only starts with it',
      lock('Include', ['a']),
      ['a.x', 'a.y'],
    ],
    ['Exclude', lock('Exclude', ['b'], [1]), ['ab', 'sig']],
    ['Include, a reference to no field', lock('Include', [], [99]), []],
    ['Include, nothing', lock('Include'), []],
    ['Exclude, nothing', lock('Exclude'), ALL],
    ['no /Action', lock(undefined, ['b']), []],
    ['an /Action of another name', lock('Some', ['b']), []],
  ])('locks by a /Lock with %s', (_, l, locked) => {
    expect([...extrasOf(signedWith([], l)).lockedFields].sort()).toEqual(locked)
  })

  it('locks by a FieldMDP transform, and not by a transform of another method', () => {
    expect([
      ...extrasOf(signedWith([transform('FieldMDP', lock('Include', ['b']))]))
        .lockedFields,
    ]).toEqual(['b'])
    expect(
      extrasOf(signedWith([transform('DocMDP', lock('All'))])).lockedFields.size
    ).toBe(0)
    expect(extrasOf(signedWith([transform('', lock('All'))])).lockedFields.size).toBe(0)
  })

  it('adds the /Lock to the transforms', () => {
    const extras = extrasOf(
      signedWith([transform('FieldMDP', lock('Include', ['b']))], lock('Include', ['ab']))
    )
    expect([...extras.lockedFields].sort()).toEqual(['ab', 'b'])
  })

  it('takes no lock from a field that holds no signature', () => {
    expect(extrasOf(form({ lock: lock('All') })).lockedFields.size).toBe(0)
  })

  it('counts only the fields /AcroForm /Fields reaches, by the names that walk gives', () => {
    // `a.y` is listed by no /Kids: a field only a page's widget reaches is not locked.
    const facts = signedWith([], lock('All'))
    facts.groups[0]!.kids = [entry(2, 'x')]
    facts.fields.push(field(7, 'loose', { origin: 'recovered' }))
    expect([...extrasOf(facts).lockedFields].sort()).toEqual(['a.x', 'ab', 'b', 'sig'])
  })

  it('walks a field tree that loops once, and stops past 32 levels', () => {
    const deep = signedWith([], lock('All'))
    // a → a.x, whose /Kids name a again.
    deep.groups.push({
      name: 'a.x',
      objectNumber: 2,
      generation: 0,
      kids: [entry(1, 'loop', true)],
      scripts: {},
    })
    deep.fieldsRoot[0] = entry(1, 'a', true)
    deep.groups[0]!.kids = [entry(2, 'x', true), entry(3, 'y')]
    expect([...extrasOf(deep).lockedFields].sort()).toEqual(['a.y', 'ab', 'b', 'sig'])

    const chain = signedWith([], lock('All'))
    const groups = Array.from({ length: 40 }, (_, i) => ({
      name: `g${i}`,
      objectNumber: 200 + i,
      generation: 0,
      kids: [entry(201 + i, 'n', true)],
      scripts: {},
    }))
    chain.groups.push(...groups)
    chain.fieldsRoot.push(entry(200, 'deep', true))
    expect([...extrasOf(chain).lockedFields].sort()).toEqual(ALL)
  })

  it('takes a kid without /T for a widget, not a field', () => {
    const facts = signedWith([], lock('All'))
    facts.groups[0]!.kids = [entry(2, undefined), entry(3, undefined)]
    expect([...extrasOf(facts).lockedFields].sort()).toEqual(['a', 'ab', 'b', 'sig'])
  })

  it('takes a kid whose /T is no string for a field that adds no part to the name', () => {
    const facts = signedWith([], lock('All'))
    facts.groups[0]!.kids = [entry(2, null), entry(3, 'y')]
    expect([...extrasOf(facts).lockedFields].sort()).toEqual([
      'a',
      'a.y',
      'ab',
      'b',
      'sig',
    ])
  })

  it('reads a signature field written as a direct object, with its /Lock', () => {
    const facts = form()
    // The walk: a 0, a.x 1, a.y 2, ab 3, b 4, sig 5.
    facts.fieldsRoot[3] = direct('sig')
    const { objectNumber: _n, generation: _g, ...sig } = facts.fields[4]!
    facts.fields[4] = {
      ...sig,
      walkIndex: 5,
      signature: { references: [] },
      lock: lock('Include', ['b']),
    }
    const extras = extrasOf(facts)
    expect([...extras.signed]).toEqual(['sig'])
    expect([...extras.lockedFields]).toEqual(['b'])
  })

  it('walks the kids of a parent written as a direct object, counting widgets in the walk', () => {
    const facts = signedWith([], lock('Include', ['p']))
    // A field `w` above two widgets comes first, and the engine's walk counts the widgets.
    facts.fieldsRoot.unshift(entry(30, 'w', true))
    facts.groups.push({
      name: 'w',
      objectNumber: 30,
      generation: 0,
      walkIndex: 0,
      kids: [entry(31, undefined), entry(32, undefined)],
      scripts: {},
    })
    // The walk: w 0, its widgets 1 and 2, a 3, a.x 4, a.y 5, ab 6, b 7, sig 8, p 9.
    facts.fieldsRoot.push(direct('p', true))
    facts.groups.push({
      name: 'p',
      walkIndex: 9,
      kids: [entry(40, 'k1'), entry(41, 'k2')],
      scripts: {},
    })
    expect([...extrasOf(facts).lockedFields].sort()).toEqual(['p.k1', 'p.k2'])
  })

  it('takes no group for a direct parent whose place in the walk names an object', () => {
    const facts = signedWith([], lock('All'))
    facts.fieldsRoot.push(direct('p', true))
    // Place 5 is `b` in the walk; a group there with an object is not the direct parent's.
    facts.groups.push({
      name: 'q',
      objectNumber: 50,
      generation: 0,
      walkIndex: 5,
      kids: [entry(40, 'k1')],
      scripts: {},
    })
    expect([...extrasOf(facts).lockedFields].sort()).toEqual([...ALL, 'p'].sort())
  })

  it('tells objects apart by their generation', () => {
    const facts = signedWith([], lock('Include', [], [5]))
    facts.fieldsRoot[2] = { ...entry(5, 'b'), ref: objRef(5, 1) }
    facts.fields[3] = field(
      5,
      'b',
      { generation: 1, kind: 'checkbox' },
      { generation: 2, onState: 'Yes' }
    )
    expect(extrasOf(facts).lockedFields.size).toBe(0)
    facts.fields[4]!.lock = { ...lock('Include'), refs: [objRef(5, 1)] }
    expect([...extrasOf(facts).lockedFields]).toEqual(['b'])
    expect([...extrasOf(facts, ['105R2', '105R']).widgets]).toEqual([
      ['105R2', { onState: 'Yes' }],
    ])
  })

  it.each<[string, TransformReferenceShape[], boolean]>([
    ['P 1 under DocMDP', [transform('DocMDP', lock(undefined), 1)], true],
    ['P 2 under DocMDP', [transform('DocMDP', lock(undefined), 2)], false],
    ['no P', [transform('DocMDP', lock(undefined))], false],
    ['P 1 under FieldMDP', [transform('FieldMDP', lock(undefined), 1)], false],
    [
      'P 1 after another',
      [transform('DocMDP', lock(undefined), 3), transform('DocMDP', lock(undefined), 1)],
      true,
    ],
  ])('locks all for DocMDP with %s: %s', (_, references, all) => {
    expect(extrasOf(form({}, { docMdp: { references } })).lockAll).toBe(all)
    expect(extrasOf(form()).lockAll).toBe(false)
  })
})

/** A form whose field `b` has a widget with `action` as its /A. */
const withAction = (
  action: FieldActionShape | undefined,
  w: Partial<WidgetFactsShape> = {}
) =>
  form(
    {},
    {
      fields: [
        field(2, 'a.x'),
        field(3, 'a.y'),
        field(5, 'b', { kind: 'button' }, { ...(action ? { action } : {}), ...w }),
      ],
    }
  )

const submit = (
  s: Partial<NonNullable<FieldActionShape['submit']>>
): FieldActionShape => ({
  kind: 'SubmitForm',
  submit: { fields: [], refs: [], flags: 0, ...s },
})

describe('formExtrasOf submits', () => {
  const submitOf = (action: FieldActionShape) =>
    extrasOf(withAction(action), [widgetId(5)]).submits.get(widgetId(5))

  it.each<[string, Partial<NonNullable<FieldActionShape['submit']>>, string | undefined]>(
    [
      [
        'a string',
        { fileKind: 'string', file: 'https://example.com/a' },
        'https://example.com/a',
      ],
      [
        'a string given as bytes',
        { fileKind: 'string', file: { bytes: new Uint8Array([0x61, 0xa0]) } },
        'a€',
      ],
      [
        'a file specification /UF over /F',
        { fileKind: 'spec', specFile: 'f', specUnicodeFile: 'uf' },
        'uf',
      ],
      ['a file specification /F', { fileKind: 'spec', specFile: 'f' }, 'f'],
      [
        'an empty /UF, which is kept',
        { fileKind: 'spec', specFile: 'f', specUnicodeFile: '' },
        '',
      ],
      ['a file specification with neither', { fileKind: 'spec' }, undefined],
      ['something else', { fileKind: 'other' }, undefined],
      ['none', {}, undefined],
    ]
  )('takes the URL from %s', (_, s, url) => {
    const got = submitOf(submit(s))
    if (url === undefined) expect(got).toBeUndefined()
    else expect(got).toMatchObject({ kind: 'submit', url })
  })

  it.each<[number, object]>([
    [0, { format: 'fdf', include: true }],
    [1, { format: 'fdf', include: false }],
    [4, { format: 'html', method: 'POST' }],
    [4 | 8, { format: 'html', method: 'GET' }],
    [8, { format: 'fdf' }],
    [32, { format: 'xfdf' }],
    [256, { format: 'pdf' }],
    [32 | 256 | 4, { format: 'xfdf' }],
    [256 | 4, { format: 'pdf' }],
  ])('reads /Flags %i', (flags, expected) => {
    const got = submitOf(submit({ fileKind: 'string', file: 'u', flags }))
    expect(got).toEqual({
      kind: 'submit',
      url: 'u',
      fields: [],
      include: true,
      ...expected,
    })
  })

  it('names the fields by their names and references', () => {
    expect(
      submitOf(
        submit({
          fileKind: 'string',
          file: 'u',
          fields: ['b'],
          refs: [objRef(1), objRef(99)],
        })
      )
    ).toMatchObject({ fields: ['b', 'a'] })
  })

  it('reads only a SubmitForm /A', () => {
    expect(
      submitOf({ ...submit({ fileKind: 'string', file: 'u' }), kind: 'URI' })
    ).toBeUndefined()
  })
})

describe('formExtrasOf actions', () => {
  const named = new Map([['Chapter', 3]])
  const latin1 = (b: Uint8Array) => String.fromCharCode(...b)
  const destinationPage = (d: FileDestinationShape) =>
    'name' in d ? named.get(latin1(d.name)) : undefined
  const name = (s: string): FileDestinationShape => ({
    name: Uint8Array.from(s, (c) => c.charCodeAt(0)),
  })
  const toPage = (page: number) =>
    explicitDest(page, 'Fit', [], { pageRef: objRef(900 + page), pageKind: 'ref' })
  const extrasFor = (
    action: FieldActionShape | undefined,
    w: Partial<WidgetFactsShape> = {}
  ) => extrasOf(withAction(action, w), [widgetId(5)], noPages, destinationPage)

  it.each<
    [string, FieldActionShape | undefined, Partial<WidgetFactsShape>, number | undefined]
  >([
    ['a GoTo /A', { kind: 'GoTo', destination: toPage(2) }, {}, 2],
    [
      'a GoTo /A to a named destination',
      { kind: 'GoTo', destination: name('Chapter') },
      {},
      3,
    ],
    [
      'a GoTo /A to a name the file lacks',
      { kind: 'GoTo', destination: name('Gone') },
      {},
      undefined,
    ],
    [
      'a GoTo /A to a page number, not a page',
      { kind: 'GoTo', destination: explicitDest(1, 'Fit') },
      {},
      undefined,
    ],
    [
      'a GoTo /A to no page of the file',
      { kind: 'GoTo', destination: toPage(-1) },
      {},
      undefined,
    ],
    ['/Dest without /A', undefined, { destination: toPage(4) }, 4],
    ['/A that is no GoTo', { kind: 'URI', uri: new Uint8Array() }, {}, undefined],
  ])('finds the page of %s', (_, action, w, page) => {
    expect(extrasFor(action, w).destPages.get(widgetId(5))).toBe(page)
  })

  it('names a widget whose own /A is JavaScript', () => {
    expect([...extrasFor({ kind: 'JavaScript' }).scriptActions]).toEqual([widgetId(5)])
    expect(
      extrasFor({ kind: 'URI', uri: new Uint8Array(), next: [{ kind: 'JavaScript' }] })
        .scriptActions.size
    ).toBe(0)
  })

  it('reads the /Next chain in order, each kind as the actions run it', () => {
    const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
    const next: FieldActionShape[] = [
      { kind: 'GoTo', destination: toPage(1) },
      { kind: 'GoTo', destination: name('Chapter') },
      { kind: 'GoTo', destination: name('Gone') },
      { kind: 'URI', uri: bytes('https://example.com') },
      { kind: 'URI', uri: new Uint8Array() },
      { kind: 'Named', name: 'NextPage' },
      { kind: 'ResetForm', reset: { fields: ['b'], refs: [objRef(1)], flags: 0 } },
      { kind: 'ResetForm', reset: { fields: [], refs: [], flags: 1 } },
      submit({ fileKind: 'string', file: 'u', flags: 32 }),
      submit({ fileKind: 'spec' }),
      { kind: 'JavaScript' },
      { kind: 'Launch' },
    ]
    expect(
      extrasFor({ kind: 'URI', uri: new Uint8Array(), next }).next.get(widgetId(5))
    ).toEqual([
      { kind: 'goto', page: 1 },
      { kind: 'goto', page: 3 },
      { kind: 'uri', url: 'https://example.com' },
      { kind: 'named', name: 'NextPage' },
      { kind: 'reset', fields: ['b', 'a'], include: true },
      { kind: 'reset', fields: [], include: false },
      { kind: 'submit', url: 'u', fields: [], include: true, format: 'xfdf' },
    ])
  })

  it('drops a Named action with an empty name, a recorded difference: the object reader kept it', () => {
    const next: FieldActionShape[] = [{ kind: 'Named', name: '' }]
    expect(
      extrasFor({ kind: 'URI', uri: new Uint8Array(), next }).next.get(widgetId(5))
    ).toBeUndefined()
  })

  it('decodes /URI bytes by their byte-order mark', () => {
    const next: FieldActionShape[] = [
      { kind: 'URI', uri: Uint8Array.from([0xfe, 0xff, 0, 0x68, 0, 0x69]) },
      { kind: 'URI', uri: Uint8Array.from([0xef, 0xbb, 0xbf, 0x68, 0xc3, 0xa9]) },
    ]
    expect(
      extrasFor({ kind: 'URI', uri: new Uint8Array(), next }).next.get(widgetId(5))
    ).toEqual([
      { kind: 'uri', url: 'hi' },
      { kind: 'uri', url: 'hé' },
    ])
  })

  it('has no chain when /Next holds nothing it runs', () => {
    expect(
      extrasFor({ kind: 'URI', uri: new Uint8Array(), next: [{ kind: 'JavaScript' }] })
        .next.size
    ).toBe(0)
    expect(extrasFor({ kind: 'URI', uri: new Uint8Array() }).next.size).toBe(0)
  })

  it('takes a chain the engine stopped at a loop or at its cap as it is', () => {
    const next = Array.from({ length: 1000 }, (): FieldActionShape => ({
      kind: 'Named',
      name: 'NextPage',
    }))
    expect(
      extrasFor({ kind: 'GoTo', destination: toPage(0), next }).next.get(widgetId(5))
    ).toHaveLength(1000)
  })
})

describe('formExtrasOf widgets', () => {
  const toggle = (
    w: Partial<WidgetFactsShape>,
    f: Partial<FieldFactsShape> = {},
    over: Partial<FormFactsShape> = {}
  ) =>
    extrasOf(
      form({}, { fields: [field(5, 'b', { kind: 'checkbox', ...f }, w)], ...over }),
      [widgetId(5)]
    ).widgets.get(widgetId(5))

  it("gives a toggle's on-state, off appearance and state names", () => {
    expect(
      toggle({
        onState: 'Yes',
        appearance: 'states',
        appearanceStates: ['Off', 'Yes'],
        valueName: 'Yes',
        defaultValueName: 'Off',
      })
    ).toEqual({ onState: 'Yes', offAppearance: true, state: 'Yes', defaultState: 'Off' })
    expect(
      toggle({ onState: 'Yes', appearance: 'states', appearanceStates: ['Yes'] })
    ).toEqual({
      onState: 'Yes',
    })
  })

  it('gives no toggle facts for a push button or a text field', () => {
    const w = {
      onState: 'Yes',
      appearance: 'states' as const,
      appearanceStates: ['Off', 'Yes'],
      valueName: 'Yes',
    }
    expect(toggle(w, { kind: 'button' })).toEqual({})
    expect(toggle(w, { kind: 'text' })).toEqual({})
    expect(toggle(w, { kind: 'radio' })).toMatchObject({ onState: 'Yes', state: 'Yes' })
  })

  it('names the /DA font: the base font found, else a standard family by its resource name', () => {
    expect(
      toggle({ defaultAppearance: '/F1 9 Tf', defaultAppearanceFont: 'Times-Bold' })?.font
    ).toEqual({
      fontFamily: 'Times',
      fontWeight: 'bold',
    })
    expect(toggle({ defaultAppearance: '/Cour 9 Tf' })?.font).toEqual({
      fontFamily: 'Courier',
    })
    expect(toggle({ defaultAppearance: '/F1 9 Tf' })?.font).toBeUndefined()
  })

  it("takes /AcroForm /DA when the widget has none, but not when the widget's is empty", () => {
    const acroForm = { defaultAppearance: '/Helv 0 Tf' }
    expect(toggle({}, {}, acroForm)?.font).toEqual({ fontFamily: 'Helvetica' })
    expect(
      toggle({ defaultAppearance: '', defaultAppearanceFont: 'Helvetica' }, {}, acroForm)
        ?.font
    ).toBeUndefined()
  })

  it('takes the caption, the inherited barcode mark and the tooltip, the widget first', () => {
    expect(
      toggle(
        { caption: '4', paperMetadataInherited: true, tooltip: 'own' },
        { tooltip: 'field' }
      )
    ).toMatchObject({
      caption: '4',
      barcode: true,
      tooltip: 'own',
    })
    expect(toggle({}, { tooltip: 'field' })?.tooltip).toBe('field')
    expect(toggle({ caption: '', tooltip: '' })).toEqual({})
  })

  it('reads only the widgets asked for, by object reference', () => {
    const facts = form()
    expect([...extrasOf(facts, [widgetId(5), '999R', 'p0i3']).widgets.keys()]).toEqual([
      widgetId(5),
    ])
  })
})

describe('formExtrasOf tabs', () => {
  it('gives each page that sets a /Tabs order Inkbar knows', () => {
    const pages = ['R', undefined, 'S', 'X', 'W'].map((tabs): PageAnnotationsShape => ({
      annotations: [],
      truncated: false,
      ...(tabs ? { tabs } : {}),
    }))
    expect([...extrasOf(form(), [], pages).tabs]).toEqual([
      [0, 'R'],
      [2, 'S'],
      [4, 'W'],
    ])
  })
})
