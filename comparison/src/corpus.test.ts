import { describe, expect, it } from 'vitest'

import {
  type Corpus,
  type CorpusFile,
  applyRemovals,
  hasCopyrightNotice,
  isFederalHost,
  passOffsets,
  pendingFiles,
  placeByHand,
  pick,
  pickPasses,
  readFiles,
  reviseCorpus,
  trimOrigins,
  withPassFacts,
} from './corpus'

const names = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => String(i).padStart(6, '0'))

const corpusFile = (name: string, extra: Partial<CorpusFile> = {}): CorpusFile => ({
  name,
  url: 'https://example.org/000.zip',
  sha256: name.repeat(2),
  source: 'govdocs1',
  origin: `http://www.example.gov/${name}.pdf`,
  licence: 'public domain',
  ...extra,
})

describe('reviseCorpus', () => {
  // Picked 000001 to 000005 and added 000009 by hand; 000002 was removed earlier.
  const corpus: Corpus = {
    govdocs1: {
      subsets: ['000'],
      stride: 1,
      passes: [{ offset: 0, picked: 5, read: true, leftOut: 1, removed: ['000002'] }],
      picked: 5,
      byHand: 1,
      removedByHand: [],
      removed: 1,
      pending: 0,
    },
    files: [
      corpusFile('000001'),
      corpusFile('000003'),
      corpusFile('000004'),
      corpusFile('000005'),
      corpusFile('000009', { byHand: 'added for its fonts' }),
    ],
  }
  const earlier = { name: '000002', reason: 'contractor report' }

  it('applies new removals on top of earlier ones and records them all', () => {
    const revised = reviseCorpus(
      corpus,
      [earlier, { name: '000004', reason: 'names private individuals' }],
      [true]
    )
    expect(revised.files.map((f) => f.name)).toEqual([
      '000001',
      '000003',
      '000005',
      '000009',
    ])
    expect(revised.govdocs1).toEqual({
      ...corpus.govdocs1,
      passes: [
        { offset: 0, picked: 5, read: true, leftOut: 2, removed: ['000002', '000004'] },
      ],
      removed: 2,
    })
  })

  it('records a file added by hand and removed on purpose apart from the passes', () => {
    const revised = reviseCorpus(
      corpus,
      [earlier, { name: '000009', reason: 'contractor report', overridesByHand: true }],
      [true]
    )
    expect(revised.govdocs1.removedByHand).toEqual(['000009'])
    expect(revised.govdocs1.passes[0]!.removed).toEqual(['000002'])
    expect(revised.govdocs1.removed).toBe(2)
  })

  it('changes nothing when the removals are the earlier ones', () => {
    expect(reviseCorpus(corpus, [earlier], [true])).toEqual(corpus)
  })

  it('takes a corpus with nothing removed yet', () => {
    const fresh: Corpus = {
      govdocs1: {
        ...corpus.govdocs1,
        passes: [{ offset: 0, picked: 5, read: true, leftOut: 0, removed: [] }],
        removed: 0,
      },
      files: [corpusFile('000002'), ...corpus.files],
    }
    expect(reviseCorpus(fresh, [earlier], [true])).toEqual(corpus)
  })

  it('leaves its input as it was', () => {
    const before = structuredClone(corpus)
    reviseCorpus(
      corpus,
      [earlier, { name: '000001', reason: 'contractor report' }],
      [true]
    )
    expect(corpus).toEqual(before)
  })

  it('throws on a removal that names a file neither listed nor removed before', () => {
    expect(() =>
      reviseCorpus(
        corpus,
        [earlier, { name: '000007', reason: 'contractor report' }],
        [true]
      )
    ).toThrow(/000007/)
  })

  it('throws when a file removed before is no longer named, even if the count still matches', () => {
    // The earlier removal is gone and a mistyped name took its place.
    expect(() =>
      reviseCorpus(corpus, [{ name: '000020', reason: 'contractor report' }], [true])
    ).toThrow(/000002/)
    // The earlier removal is gone and a listed file is removed instead.
    expect(() =>
      reviseCorpus(corpus, [{ name: '000004', reason: 'contractor report' }], [true])
    ).toThrow(/000002.*full list/)
  })

  it('throws when a removal names a file added by hand without saying it overrides that', () => {
    expect(() =>
      reviseCorpus(
        corpus,
        [earlier, { name: '000009', reason: 'contractor report' }],
        [true]
      )
    ).toThrow(/000009/)
  })
})

describe('applyRemovals', () => {
  const files = [
    { name: '000003' },
    { name: '000001' },
    { name: '000004' },
    { name: '000002', byHand: 'added for its fonts' },
    { name: '000005' },
  ]

  it('removes exactly the named files and keeps the order of the rest', () => {
    const kept = applyRemovals(files, [
      { name: '000004', reason: 'contractor report' },
      { name: '000003', reason: 'authorship unclear' },
    ])
    expect(kept.map((file) => file.name)).toEqual(['000001', '000002', '000005'])
  })

  it('returns every file when nothing is removed', () => {
    expect(applyRemovals(files, [])).toEqual(files)
  })

  it('leaves its input as it was', () => {
    const input = [...files]
    applyRemovals(input, [{ name: '000001', reason: 'contractor report' }])
    expect(input).toEqual(files)
  })

  it('throws when a removal names a file that is not in the list', () => {
    expect(() =>
      applyRemovals(files, [
        { name: '000001', reason: 'contractor report' },
        { name: '000009', reason: 'authorship unclear' },
      ])
    ).toThrow(/000009/)
  })

  it('throws when a file is named twice', () => {
    expect(() =>
      applyRemovals(files, [
        { name: '000001', reason: 'contractor report' },
        { name: '000001', reason: 'authorship unclear' },
      ])
    ).toThrow(/000001/)
  })

  it('throws when a removal names a file added by hand, unless it says it overrides that', () => {
    expect(() =>
      applyRemovals(files, [{ name: '000002', reason: 'names private individuals' }])
    ).toThrow(/000002/)
    const kept = applyRemovals(files, [
      { name: '000002', reason: 'names private individuals', overridesByHand: true },
    ])
    expect(kept.map((file) => file.name)).toEqual([
      '000003',
      '000001',
      '000004',
      '000005',
    ])
  })
})

describe('reviseCorpus with passes not yet read', () => {
  // A first pass, read, and a second pass, not yet read, at offset 1 of stride 2.
  const corpus: Corpus = {
    govdocs1: {
      subsets: ['000'],
      stride: 2,
      passes: [
        { offset: 0, picked: 2, read: true, leftOut: 0, removed: [] },
        { offset: 1, picked: 2, read: false, leftOut: 0, removed: [] },
      ],
      picked: 4,
      byHand: 1,
      removedByHand: [],
      removed: 0,
      pending: 2,
    },
    files: [
      corpusFile('000000'),
      corpusFile('000002'),
      corpusFile('000001', { pass: 1, pending: true }),
      corpusFile('000003', { pass: 1, pending: true }),
      corpusFile('000009', { byHand: 'added for its fonts' }),
    ],
  }
  const removal = { name: '000003', reason: 'names private individuals' }

  it('keeps the flag while the pass is not read, and records a removal under its pass', () => {
    const revised = reviseCorpus(corpus, [removal], [true, false])
    expect(revised.files.map((f) => [f.name, f.pending])).toEqual([
      ['000000', undefined],
      ['000002', undefined],
      ['000001', true],
      ['000009', undefined],
    ])
    expect(revised.govdocs1).toEqual({
      ...corpus.govdocs1,
      passes: [
        corpus.govdocs1.passes[0],
        { offset: 1, picked: 2, read: false, leftOut: 1, removed: ['000003'] },
      ],
      removed: 1,
      pending: 1,
    })
  })

  it('clears the flag on every file of a pass marked read', () => {
    const revised = reviseCorpus(corpus, [removal], [true, true])
    expect(revised.files.some((f) => 'pending' in f)).toBe(false)
    expect(revised.files.find((f) => f.name === '000001')).toEqual(
      corpusFile('000001', { pass: 1 })
    )
    expect(revised.govdocs1.passes.map((p) => p.read)).toEqual([true, true])
    expect(revised.govdocs1.pending).toBe(0)
    expect(revised.govdocs1.removed).toBe(1)
  })

  it('throws unless it is told for every pass whether it is read', () => {
    expect(() => reviseCorpus(corpus, [], [true])).toThrow(/2 passes/)
  })

  it('throws when a pass read before is marked not read', () => {
    expect(() => reviseCorpus(corpus, [], [false, false])).toThrow(/pass 0/)
  })
})

describe('readFiles and pendingFiles', () => {
  const files = [
    corpusFile('000000'),
    corpusFile('000001', { pass: 1, pending: true }),
    corpusFile('000002', { pass: 1 }),
    corpusFile('000009', { byHand: 'added for its fonts' }),
  ]

  it('splits the files by the pending flag, in their order', () => {
    expect(readFiles(files).map((f) => f.name)).toEqual(['000000', '000002', '000009'])
    expect(pendingFiles(files).map((f) => f.name)).toEqual(['000001'])
  })
})

describe('placeByHand', () => {
  const passes = [
    ['000000', '000006'],
    ['000002', '000008'],
    ['000004', '000010'],
  ]

  it('takes a file the first pass chose as the rule pick it is', () => {
    expect(placeByHand(passes, ['000006'])).toEqual({ passes, byHand: [] })
  })

  it('keeps a file added by hand as it was when a later pass would choose it', () => {
    expect(placeByHand(passes, ['000008', '000099'])).toEqual({
      passes: [['000000', '000006'], ['000002'], ['000004', '000010']],
      byHand: ['000008', '000099'],
    })
  })

  it('leaves its input as it was', () => {
    const before = structuredClone(passes)
    placeByHand(passes, ['000008'])
    expect(passes).toEqual(before)
  })
})

describe('passOffsets', () => {
  it('starts each pass an even share of the stride after the first', () => {
    expect(passOffsets(6, 3)).toEqual([0, 2, 4])
    expect(passOffsets(8, 3)).toEqual([0, 2, 5])
    expect(passOffsets(6, 1)).toEqual([0])
  })
})

describe('pickPasses', () => {
  // As many candidates as the run on 8 December 2026 found.
  const all = names(726)
  const stride = 6
  const passes = pickPasses(all, 120, passOffsets(stride, 3))

  it('gives as its first pass exactly the pick as it was', () => {
    const before = all.filter((_, i) => i % stride === 0)
    expect(JSON.stringify(passes[0])).toBe(JSON.stringify(before))
    expect(JSON.stringify(passes[0])).toBe(JSON.stringify(pick(all, 120)))
    expect(passes[0]).toHaveLength(121)
  })

  it('never takes a name twice across passes', () => {
    const taken = passes.flat()
    expect(new Set(taken).size).toBe(taken.length)
    expect(passes.map((pass) => pass.length)).toEqual([121, 121, 121])
  })

  it('spreads each pass evenly: one name every stride, from its offset', () => {
    for (const [p, pass] of passes.entries()) {
      const at = pass.map((name) => all.indexOf(name))
      expect(at[0]).toBe([0, 2, 4][p])
      for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBe(stride)
      expect(all.length - 1 - at.at(-1)!).toBeLessThan(stride)
    }
  })

  it('does not depend on the input order', () => {
    expect(pickPasses([...all].reverse(), 120, [0, 2, 4])).toEqual(passes)
  })

  it('throws on an offset outside the stride, repeated or not whole', () => {
    expect(() => pickPasses(all, 120, [0, 6])).toThrow(/offset 6/)
    expect(() => pickPasses(all, 120, [0, -1])).toThrow(/offset -1/)
    expect(() => pickPasses(all, 120, [0, 1.5])).toThrow(/offset 1.5/)
    expect(() => pickPasses(all, 120, [0, 2, 2])).toThrow(/twice/)
    // With a stride of 1 there is room for one pass only.
    expect(() => pickPasses(names(100), 120, passOffsets(1, 3))).toThrow(/twice/)
  })
})

describe('pick', () => {
  it('takes every 8th of 1,000 sorted names for 120 wanted, starting at the first', () => {
    const all = names(1000)
    const chosen = pick(all, 120)
    expect(chosen[0]).toBe('000000')
    expect(chosen[1]).toBe('000008')
    expect(chosen).toEqual(all.filter((_, i) => i % 8 === 0))
    expect(chosen.length).toBeLessThanOrEqual(125)
  })

  it('returns every name when there are fewer than wanted', () => {
    const all = names(50)
    expect(pick(all, 120)).toEqual(all)
  })

  it('does not depend on the input order', () => {
    const all = names(1000)
    const shuffled = [...all].sort((a, b) =>
      a.split('').reverse().join('') < b.split('').reverse().join('') ? -1 : 1
    )
    expect(shuffled).not.toEqual(all)
    expect(pick(shuffled, 120)).toEqual(pick(all, 120))
    expect(pick([...all].reverse(), 120)).toEqual(pick(all, 120))
  })

  it('leaves its input as it was', () => {
    const input = ['b', 'a', 'c']
    pick(input, 2)
    expect(input).toEqual(['b', 'a', 'c'])
  })
})

describe('isFederalHost', () => {
  it.each([
    ['www.epa.gov', true],
    ['epa.gov', true],
    ['EPA.GOV', true],
    ['www.epa.gov.', true],
    ['hraunfoss.fcc.gov', true],
    ['www.uscourts.gov', true],
    ['www.house.gov', true],
    ['www.army.mil', true],
    ['www.navy.mil', true],
    // States, cities and counties register .gov names too.
    ['www.ca.gov', false],
    ['www.dot.ca.gov', false],
    ['www.ny.gov', false],
    ['www.nyc.gov', false],
    ['www.azleg.gov', false],
    // A .gov name that is no longer registered cannot be shown to be federal.
    ['www.gpoaccess.gov', false],
    // Laboratories run by contractors.
    ['www.ornl.gov', false],
    ['public.lanl.gov', false],
    ['www.sandia.gov', false],
    ['www.jpl.nasa.gov', false],
    // Serves reports written at laboratories run by contractors.
    ['www.osti.gov', false],
    // Faculty of these schools own their writing (17 U.S.C. 105(b)).
    ['www.au.af.mil', false],
    ['www.nps.navy.mil', false],
    ['www.carlisle.army.mil', false],
    // Neither .gov nor .mil.
    ['www.fs.fed.us', false],
    ['www.dot.state.tx.us', false],
    ['www.example.com', false],
    ['nasa.gov.example.com', false],
    ['gov', false],
    ['mil', false],
    ['', false],
  ])('%s is %s', (host, federal) => {
    expect(isFederalHost(host)).toBe(federal)
  })

  it('does not take a name that only ends with an excluded one', () => {
    expect(isFederalHost('www.notornl.gov')).toBe(false)
    expect(isFederalHost('www.nasa.gov')).toBe(true)
    expect(isFederalHost('mail.jpl.nasa.gov')).toBe(false)
  })
})

describe('hasCopyrightNotice', () => {
  it.each([
    ['© 2012-2014 Metromile Inc.', true],
    ['Copyright 2009 ACM', true],
    ['Copyright c 2009 ACM 978-1-60558-392-1', true],
    ['COPYRIGHT © 1998 by the author', true],
    ['Copyright (C) 2005 Someone', true],
    ['Copyright, 2004, The Society', true],
    ['(c) 2001 Example Press', true],
    ['(C)2001 Example Press', true],
    ['All rights reserved.', true],
    ['ALL RIGHTS\nRESERVED', true],
    ['This report was prepared by agency staff.', false],
    ['Works of the government are not subject to copyright protection.', false],
    ['Copyright law and fair use are discussed in section 3.', false],
    ['See item (c) 2 of the form.', false],
    ['', false],
  ])('%j is %s', (text, notice) => {
    expect(hasCopyrightNotice(text)).toBe(notice)
  })
})

describe('withPassFacts', () => {
  const corpus: Corpus = {
    govdocs1: {
      subsets: ['000'],
      stride: 2,
      passes: [
        { offset: 0, picked: 2, read: true, leftOut: 1, removed: ['000000'] },
        {
          offset: 1,
          picked: 2,
          read: true,
          leftOut: 0,
          removed: [],
          leftOutShowedDifferences: true,
        },
      ],
      picked: 4,
      byHand: 0,
      removedByHand: [],
      removed: 1,
      pending: 0,
    },
    files: [],
  }

  it('writes onto each pass when it was read and what its files left out after drawing showed', () => {
    const facts = [
      { read: true, readBeforeDrawing: false, leftOutShowedDifferences: true as const },
      { read: true, readBeforeDrawing: true },
    ]
    const passes = withPassFacts(corpus, facts).govdocs1.passes
    expect(passes[0]).toMatchObject({
      readBeforeDrawing: false,
      leftOutShowedDifferences: true,
    })
    expect(passes[1]).toMatchObject({ readBeforeDrawing: true })
    expect(passes[1]).not.toHaveProperty('leftOutShowedDifferences')
    expect(passes[0]?.removed).toEqual(['000000'])
  })

  it('refuses facts for another number of passes', () => {
    expect(() =>
      withPassFacts(corpus, [{ read: true, readBeforeDrawing: false }])
    ).toThrow(/2 passes/)
  })
})

describe('trimOrigins', () => {
  const files = [
    corpusFile('000001', { origin: 'http://www.example.gov/staff/bios/surname.pdf' }),
    corpusFile('000002'),
  ]

  it("shortens a named file's address to its folder and marks it", () => {
    const trimmed = trimOrigins(files, ['000001'], [])
    expect(trimmed[0]).toEqual({
      ...files[0],
      origin: 'http://www.example.gov/staff/bios/',
      urlTrimmed: true,
    })
    expect(trimmed[1]).toEqual(files[1])
  })

  it('leaves an address already shortened as it is', () => {
    const once = trimOrigins(files, ['000001'], [])
    expect(trimOrigins(once, ['000001'], [])).toEqual(once)
  })

  it('cuts a query string with the file name', () => {
    const [file] = trimOrigins(
      [
        corpusFile('000003', {
          origin: 'http://www.example.gov/a/view.asp?name=surname',
        }),
      ],
      ['000003'],
      []
    )
    expect(file!.origin).toBe('http://www.example.gov/a/')
  })

  it('accepts a named file since left out, and refuses a name it does not know', () => {
    expect(() => trimOrigins(files, ['000004'], ['000004'])).not.toThrow()
    expect(() => trimOrigins(files, ['000005'], ['000004'])).toThrow(
      /000005 is neither listed nor left out/
    )
  })
})
