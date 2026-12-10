import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  BUDGET,
  buildShown,
  checkBudget,
  checkPublishable,
  diffWith,
  imagesOf,
  markTooFine,
  MAX_WIDTH,
  pdfiumShare,
  withTallies,
  marksShow,
  scaleToWidth,
  selectionOf,
  THUMBNAIL_WIDTH,
} from './export.ts'
import { pairKey } from './score.ts'
import { RENDERERS } from './types.ts'

import type { Shown, ShownFile } from './export.ts'
import type { Group, PageResult, Renderer, Results, SetName } from './types.ts'

/** A page all five drew, where exactly the pairs in `agreeing` agree. */
function page(
  set: SetName,
  file: string,
  pageNumber: number,
  agreeing: [Renderer, Renderer][],
  group: Group = 'comparable'
): PageResult {
  const agree: Record<string, boolean> = {}
  for (const [i, a] of RENDERERS.entries()) {
    for (const b of RENDERERS.slice(i + 1)) agree[pairKey(a, b)] = false
  }
  for (const [a, b] of agreeing) agree[pairKey(a, b)] = true
  return {
    set,
    file,
    page: pageNumber,
    group,
    drawn: [...RENDERERS],
    blank: false,
    agree,
  }
}

/** Every pair agrees. */
const all: [Renderer, Renderer][] = RENDERERS.flatMap((a, i) =>
  RENDERERS.slice(i + 1).map((b): [Renderer, Renderer] => [a, b])
)
/** The four others agree with each other and Inkbar with none. */
const inkbarAlone = all.filter(([a]) => a !== 'inkbar')
/** Inkbar with Poppler and Ghostscript, and those two with each other; PDF.js and Quartz apart. */
const twoCamps: [Renderer, Renderer][] = [
  ['inkbar', 'poppler'],
  ['inkbar', 'ghostscript'],
  ['poppler', 'ghostscript'],
]

function results(pages: PageResult[]): Results {
  return { pages } as unknown as Results
}

const sourceOf = (set: SetName, file: string) => `${set} source of ${file}`

const empty: ShownFile = {
  images: { maxWidth: 612, pixelsPerPoint: 2, format: 'webp' },
  differs: [],
  split: [],
  hard: [],
  leftOut: [],
}

const shown = (
  set: SetName,
  file: string,
  pageNumber: number,
  extra: Partial<Shown> = {}
): Shown => ({
  set,
  file,
  page: pageNumber,
  title: '',
  cause: '',
  source: sourceOf(set, file),
  ...extra,
})

describe('buildShown', () => {
  const pages = [
    page('fixtures', 'agrees', 1, all),
    page('fixtures', 'alone', 1, inkbarAlone),
    page('fixtures', 'camps', 1, twoCamps),
    page('outside', '000001', 2, twoCamps),
    page('outside', '000002', 1, inkbarAlone, 'standard-fonts'),
    { ...page('outside', '000003', 1, inkbarAlone), drawn: RENDERERS.slice(0, 4) },
  ]

  it('lists every comparable page all five drew where Inkbar agrees with fewer than three others', () => {
    const built = buildShown(results(pages), undefined, sourceOf)
    expect(built.differs.map((s) => `${s.set}/${s.file}/${s.page}`)).toEqual([
      'fixtures/alone/1',
      'fixtures/camps/1',
      'outside/000001/2',
    ])
  })

  it('lists every split page, and only those', () => {
    const built = buildShown(results(pages), undefined, sourceOf)
    expect(built.split.map((s) => `${s.set}/${s.file}/${s.page}`)).toEqual([
      'fixtures/camps/1',
      'outside/000001/2',
    ])
  })

  it('puts back a page an earlier shown.json dropped by hand', () => {
    const previous: ShownFile = { ...empty, differs: [shown('fixtures', 'alone', 1)] }
    const built = buildShown(results(pages), previous, sourceOf)
    expect(built.differs).toHaveLength(3)
    expect(built.split).toHaveLength(2)
  })

  it('drops an entry an earlier shown.json listed for a page where Inkbar now agrees', () => {
    const previous: ShownFile = { ...empty, differs: [shown('fixtures', 'agrees', 1)] }
    const built = buildShown(results(pages), previous, sourceOf)
    expect(built.differs.some((s) => s.file === 'agrees')).toBe(false)
  })

  it('gives a new entry an empty title and cause and the source of its file', () => {
    const built = buildShown(results(pages), undefined, sourceOf)
    expect(built.differs[0]).toEqual({
      set: 'fixtures',
      file: 'alone',
      page: 1,
      title: '',
      cause: '',
      source: 'fixtures source of alone',
      group: 'comparable',
      diffWith: 'pdfjs',
    })
  })

  it('makes the difference image against the next renderer that has one, or leaves it out', () => {
    const built = buildShown(results(pages), undefined, sourceOf, (p, r) =>
      p.file === 'alone' ? r === 'ghostscript' : false
    )
    const alone = built.differs.find((s) => s.file === 'alone')!
    const camps = built.differs.find((s) => s.file === 'camps')!
    expect(alone.diffWith).toBe('ghostscript')
    expect(camps).not.toHaveProperty('diffWith')
    expect(
      imagesOf(built, '/out').some((c) => c.to === 'fixtures/camps-1-inkbar-diff.webp')
    ).toBe(false)
  })

  it('keeps only the known fields of an earlier hard or left-out entry', () => {
    const stale = {
      ...shown('fixtures', 'agrees', 1, { title: 'Blends', cause: 'Blend modes.' }),
      diffWith: 'pdfjs' as const,
      note: 'left over',
    }
    const previous: ShownFile = { ...empty, hard: [stale] }
    const built = buildShown(results(pages), previous, sourceOf)
    expect(built.hard[0]).toEqual({
      set: 'fixtures',
      file: 'agrees',
      page: 1,
      title: 'Blends',
      cause: 'Blend modes.',
      source: 'fixtures source of agrees',
      group: 'comparable',
    })
  })

  it('records the scale and the format of the pictures', () => {
    const built = buildShown(results(pages), undefined, sourceOf)
    expect(built.images).toEqual({ maxWidth: 612, pixelsPerPoint: 2, format: 'webp' })
  })

  it("sets every entry's group from the results, over what an earlier entry said", () => {
    const previous: ShownFile = {
      ...empty,
      hard: [shown('fixtures', 'agrees', 1, { group: 'other-fonts' })],
      leftOut: [shown('outside', '000002', 1)],
    }
    const built = buildShown(results(pages), previous, sourceOf)
    expect(built.hard[0]!.group).toBe('comparable')
    expect(built.leftOut[0]!.group).toBe('standard-fonts')
    expect(built.split.every((s) => s.group === 'comparable')).toBe(true)
  })

  it('keeps the title and cause of an earlier entry, and takes them for a split page from its differs entry', () => {
    const previous: ShownFile = {
      ...empty,
      differs: [
        shown('fixtures', 'camps', 1, {
          title: 'Camps',
          cause: 'Two camps.',
          source: 'old',
        }),
      ],
    }
    const built = buildShown(results(pages), previous, sourceOf)
    const differs = built.differs.find((s) => s.file === 'camps')!
    const split = built.split.find((s) => s.file === 'camps')!
    expect([differs.title, differs.cause, differs.source]).toEqual([
      'Camps',
      'Two camps.',
      'fixtures source of camps',
    ])
    expect([split.title, split.cause]).toEqual(['Camps', 'Two camps.'])
  })

  it('keeps the hard and left-out entries of an earlier shown.json', () => {
    const previous: ShownFile = {
      ...empty,
      hard: [shown('fixtures', 'agrees', 1, { title: 'Blends', cause: 'Blend modes.' })],
      leftOut: [
        shown('outside', '000002', 1, { title: 'Arial', cause: 'Not embedded.' }),
      ],
    }
    const built = buildShown(results(pages), previous, sourceOf)
    expect(built.hard).toEqual([{ ...previous.hard[0], group: 'comparable' }])
    expect(built.leftOut).toEqual([{ ...previous.leftOut[0], group: 'standard-fonts' }])
  })

  it('refuses a hard entry where Inkbar agrees with fewer than three others, naming it', () => {
    const previous: ShownFile = { ...empty, hard: [shown('fixtures', 'camps', 1)] }
    expect(() => buildShown(results(pages), previous, sourceOf)).toThrow(
      /fixtures\/camps page 1/
    )
  })

  it('refuses a hard or left-out entry for a page not in the results', () => {
    const hard: ShownFile = { ...empty, hard: [shown('fixtures', 'gone', 1)] }
    expect(() => buildShown(results(pages), hard, sourceOf)).toThrow(
      /fixtures\/gone page 1/
    )
    const leftOut: ShownFile = { ...empty, leftOut: [shown('outside', '000009', 1)] }
    expect(() => buildShown(results(pages), leftOut, sourceOf)).toThrow(/outside\/000009/)
  })

  it('refuses a left-out entry for a comparable page', () => {
    const previous: ShownFile = { ...empty, leftOut: [shown('fixtures', 'agrees', 1)] }
    expect(() => buildShown(results(pages), previous, sourceOf)).toThrow(
      /fixtures\/agrees/
    )
  })

  it('records how the outside set was chosen, when told', () => {
    const selection = {
      picked: 121,
      byHand: 1,
      byHandLeftOut: 0,
      removed: 48,
      passes: [
        {
          picked: 121,
          leftOut: 48,
          readBeforeDrawing: false,
          leftOutShowedDifferences: true,
        },
      ],
    }
    const built = buildShown(results(pages), undefined, sourceOf, undefined, {
      selection,
    })
    expect(built.selection).toEqual(selection)
    expect('selection' in buildShown(results(pages), undefined, sourceOf)).toBe(false)
  })

  it('marks the entries whose file was added by hand, and only those', () => {
    const previous: ShownFile = {
      ...empty,
      leftOut: [
        shown('outside', '000002', 1, { title: 'Arial', cause: 'Not embedded.' }),
      ],
    }
    const built = buildShown(results(pages), previous, sourceOf, undefined, {
      byHand: (set, file) => set === 'outside' && file === '000002',
    })
    expect(built.leftOut[0]!.byHand).toBe(true)
    expect([...built.differs, ...built.split].some((s) => 'byHand' in s)).toBe(false)
  })
})

describe('diffWith', () => {
  it('picks, of the renderers Inkbar does not agree with, the one that agrees with most others', () => {
    expect(diffWith(page('fixtures', 'a', 1, inkbarAlone))).toBe('pdfjs')
    expect(
      diffWith(
        page('fixtures', 'a', 1, [
          ['inkbar', 'pdfjs'],
          ['poppler', 'quartz'],
          ['ghostscript', 'quartz'],
        ])
      )
    ).toBe('quartz')
  })

  it('falls back to the next renderer when the first has no difference image', () => {
    const p = page('fixtures', 'a', 1, inkbarAlone)
    expect(diffWith(p, (r) => r !== 'pdfjs')).toBe('poppler')
    expect(diffWith(p, (r) => r === 'quartz')).toBe('quartz')
  })

  it('gives no renderer when none has a difference image', () => {
    expect(diffWith(page('fixtures', 'a', 1, inkbarAlone), () => false)).toBeUndefined()
  })
})

describe('imagesOf', () => {
  const out = '/out'
  it('copies five drawings of each page and the difference image of a page where Inkbar differs, once each', () => {
    const file: ShownFile = {
      ...empty,
      differs: [shown('fixtures', 'camps', 1, { diffWith: 'pdfjs' })],
      split: [shown('fixtures', 'camps', 1)],
      hard: [shown('outside', '000001', 2)],
    }
    const images = imagesOf(file, out)
    expect(images).toHaveLength(11)
    expect(images.slice(0, 6)).toEqual([
      ...RENDERERS.map((r) => ({
        from: join(out, 'fixtures', 'camps', `page-1-${r}.png`),
        to: `fixtures/camps-1-${r}.webp`,
      })),
      {
        from: join(out, 'fixtures', 'camps', 'page-1-inkbar-pdfjs-diff.png'),
        to: 'fixtures/camps-1-inkbar-diff.webp',
      },
    ])
    expect(images.at(-1)).toEqual({
      from: join(out, 'outside', '000001', 'page-2-quartz.png'),
      to: 'outside/000001-2-quartz.webp',
    })
  })
})

describe('checkPublishable', () => {
  const out = '/repo/comparison/.out'
  const rules = {
    outDir: out,
    checksDir: join(out, 'checks'),
    files: { outside: new Set(['000001']), fixtures: new Set(['camps']) },
  }

  it('lets through a drawing of a file in the current sets', () => {
    expect(() =>
      checkPublishable(join(out, 'outside', '000001', 'page-1-inkbar.png'), rules)
    ).not.toThrow()
    expect(() =>
      checkPublishable(join(out, 'fixtures', 'camps', 'page-1-inkbar.png'), rules)
    ).not.toThrow()
  })

  it('refuses an outside drawing whose file is not in corpus.json, naming the file', () => {
    expect(() =>
      checkPublishable(join(out, 'outside', '003410', 'page-3-pdfjs.png'), rules)
    ).toThrow(/003410/)
  })

  it('refuses a fixture drawing whose file is not in the fixtures set', () => {
    expect(() =>
      checkPublishable(join(out, 'fixtures', 'old', 'page-1-pdfjs.png'), rules)
    ).toThrow(/old/)
  })

  it('refuses any picture under the checks folder', () => {
    const path = join(out, 'checks', 'outside', '000001', 'page-1-inkbar.png')
    expect(() => checkPublishable(path, rules)).toThrow(/checks folder/)
  })

  it('refuses a picture outside the drawing folder', () => {
    expect(() =>
      checkPublishable('/elsewhere/outside/000001/page-1-inkbar.png', rules)
    ).toThrow(/elsewhere/)
    expect(() =>
      checkPublishable(join(out, 'outside', '000001', '..', '..', 'x.png'), rules)
    ).toThrow()
  })
})

describe('checkBudget', () => {
  it('passes a total within the budget', () => {
    expect(BUDGET).toBe(14_000_000)
    expect(() => checkBudget(14_000_000)).not.toThrow()
  })

  it('fails a total over the budget, naming the total', () => {
    expect(() => checkBudget(14_000_001)).toThrow(/14,000,001 bytes/)
  })
})

describe('scaleToWidth', () => {
  const picture = (
    width: number,
    height: number,
    fill: (x: number, y: number) => number
  ) => {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = fill(x, y)
        data.set([v, v, v, 255], (y * width + x) * 4)
      }
    }
    return { width, height, data }
  }

  it('leaves a picture no wider than the width as it is', () => {
    const small = picture(4, 4, () => 0)
    expect(scaleToWidth(small, 8)).toBe(small)
  })

  it('halves a picture by averaging each 2 by 2 block', () => {
    const checker = picture(4, 2, (x, y) => ((x + y) % 2 === 0 ? 0 : 255))
    const half = scaleToWidth(checker, 2)
    expect([half.width, half.height]).toEqual([2, 1])
    expect([...half.data]).toEqual([128, 128, 128, 255, 128, 128, 128, 255])
  })

  it('weights a source pixel by how much of it each output pixel covers', () => {
    // Three pixels to two: the middle one is split between them.
    const row = picture(3, 3, (x) => [0, 255, 0][x]!)
    const scaled = scaleToWidth(row, 2)
    expect([scaled.width, scaled.height]).toEqual([2, 2])
    expect(scaled.data[0]).toBe(85)
    expect(scaled.data[4]).toBe(85)
  })
})

describe('withTallies', () => {
  const selection = {
    picked: 2,
    byHand: 1,
    byHandLeftOut: 0,
    removed: 0,
    passes: [
      {
        picked: 1,
        leftOut: 0,
        readBeforeDrawing: false,
        leftOutShowedDifferences: false,
      },
      { picked: 1, leftOut: 0, readBeforeDrawing: true, leftOutShowedDifferences: false },
    ],
  }
  const pages = [
    page('outside', 'a', 1, all),
    page('outside', 'a', 2, twoCamps),
    page('outside', 'a', 3, all, 'standard-fonts'),
    page('outside', 'b', 1, all),
    page('outside', 'h', 1, inkbarAlone),
    page('fixtures', 'a', 1, all),
  ]
  const passOf = (file: string) => ({ a: 0, b: 1, h: 'byHand' as const })[file]!

  it("gives each pass's counted outside pages and those where Inkbar agrees with most", () => {
    const tallied = withTallies(selection, results(pages), passOf)
    expect(tallied.passes.map((p) => p.counted)).toEqual([
      { pages: 2, inkbarAgreesWithMost: 1 },
      { pages: 1, inkbarAgreesWithMost: 1 },
    ])
    expect(tallied.byHandCounted).toEqual({ pages: 1, inkbarAgreesWithMost: 0 })
  })

  it('refuses an outside file that belongs to no pass', () => {
    expect(() => withTallies(selection, results(pages), () => undefined)).toThrow(
      /outside file a is in no pass/
    )
  })
})

describe('pdfiumShare', () => {
  it("counts the counted fixture pages and files that come from PDFium's tests", () => {
    const pages = [
      page('fixtures', 'corpus-a', 1, all),
      page('fixtures', 'corpus-a', 2, all),
      page('fixtures', 'corpus-b', 1, all, 'standard-fonts'),
      page('fixtures', 'own', 1, all),
      page('outside', 'corpus-c', 1, all),
    ]
    expect(
      pdfiumShare(results(pages), new Set(['corpus-a', 'corpus-b', 'corpus-c']))
    ).toEqual({
      pages: 3,
      files: 2,
      fromPdfium: { pages: 2, files: 1 },
    })
  })

  it('is written into the list when told, and left out otherwise', () => {
    const share = { pages: 3, files: 2, fromPdfium: { pages: 2, files: 1 } }
    const pages = [page('fixtures', 'own', 1, all)]
    expect(
      buildShown(results(pages), undefined, sourceOf, undefined, { fixtures: share })
        .fixtures
    ).toEqual(share)
    expect('fixtures' in buildShown(results(pages), undefined, sourceOf)).toBe(false)
  })
})

describe('marksShow', () => {
  /** A picture of faded grey, with the given pixels marked red. */
  const picture = (width: number, height: number, marked: [number, number][] = []) => {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let p = 0; p < width * height; p++) data.set([240, 240, 240, 255], p * 4)
    for (const [x, y] of marked) data.set([255, 0, 0, 255], (y * width + x) * 4)
    return { width, height, data }
  }

  it('finds a mark block that still shows at the width the site shows a picture', () => {
    // A Letter page drawn at 2 pixels per point.
    const width = 1224
    const block: [number, number][] = []
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) block.push([100 + x, 100 + y])
    expect(marksShow(picture(width, 400, block))).toBe(true)
  })

  it('does not count a line one pixel wide, which fades out at that width', () => {
    const width = 1224
    expect(width / THUMBNAIL_WIDTH).toBeGreaterThan(6)
    const line: [number, number][] = Array.from({ length: 400 }, (_, y) => [width - 1, y])
    expect(marksShow(picture(width, 400, line))).toBe(false)
    expect(marksShow(picture(width, 400))).toBe(false)
  })

  it('sees the same line at the full width the site copies', () => {
    const width = 1224
    const line: [number, number][] = Array.from({ length: 400 }, (_, y) => [width - 1, y])
    expect(marksShow(picture(width, 400, line), MAX_WIDTH)).toBe(true)
  })
})

describe('markTooFine', () => {
  const pages = [
    page('outside', 'a', 1, twoCamps),
    page('outside', 'b', 1, twoCamps),
    page('outside', 'c', 1, twoCamps),
  ]
  const level = (s: { file: string }) =>
    s.file === 'a' ? 'full-size-only' : s.file === 'c' ? 'hidden' : 'shows'

  it('marks a difference too fine for the reduced picture, and keeps its full-size picture', () => {
    const marked = markTooFine(buildShown(results(pages), undefined, sourceOf), level)
    const find = (file: string) => marked.differs.find((s) => s.file === file)
    expect(find('a')?.diffTooFine).toBe(true)
    expect(find('a')).not.toHaveProperty('diffHidden')
    expect(find('b')).not.toHaveProperty('diffTooFine')
    expect(marked.split.find((s) => s.file === 'a')?.diffTooFine).toBe(true)
    const copies = imagesOf(marked, '/out').map((c) => c.to)
    expect(copies).toContain('outside/a-1-inkbar-diff.webp')
    expect(copies).toContain('outside/b-1-inkbar-diff.webp')
  })

  it('copies no picture whose marks do not show even at full size', () => {
    const marked = markTooFine(buildShown(results(pages), undefined, sourceOf), level)
    const c = marked.differs.find((s) => s.file === 'c')
    expect(c).toMatchObject({ diffTooFine: true, diffHidden: true })
    expect(imagesOf(marked, '/out').map((x) => x.to)).not.toContain(
      'outside/c-1-inkbar-diff.webp'
    )
  })

  it('is decided afresh: an earlier flag is not carried over', () => {
    const marked = markTooFine(
      buildShown(results(pages), undefined, sourceOf),
      () => 'hidden'
    )
    const again = buildShown(results(pages), marked, sourceOf).differs[0]
    expect(again).not.toHaveProperty('diffTooFine')
    expect(again).not.toHaveProperty('diffHidden')
  })
})

describe('selectionOf', () => {
  const pass = (
    picked: number,
    removed: string[],
    facts: { readBeforeDrawing?: boolean; leftOutShowedDifferences?: true } = {}
  ) => ({ offset: 0, picked, read: true, leftOut: removed.length, removed, ...facts })
  const govdocs1 = {
    subsets: ['000'],
    stride: 6,
    passes: [
      pass(4, ['a', 'b'], { readBeforeDrawing: false, leftOutShowedDifferences: true }),
      pass(3, ['c'], { readBeforeDrawing: true }),
    ],
    picked: 7,
    byHand: 2,
    removedByHand: ['d'],
    removed: 4,
    pending: 0,
  }

  it('gives the totals and, for each pass, what it picked, what it left out and when it was read', () => {
    expect(selectionOf(govdocs1)).toEqual({
      picked: 7,
      byHand: 2,
      byHandLeftOut: 1,
      removed: 4,
      passes: [
        {
          picked: 4,
          leftOut: 2,
          readBeforeDrawing: false,
          leftOutShowedDifferences: true,
        },
        {
          picked: 3,
          leftOut: 1,
          readBeforeDrawing: true,
          leftOutShowedDifferences: false,
        },
      ],
    })
  })

  it('refuses while any file has pages not yet read, since the set is not settled', () => {
    expect(() => selectionOf({ ...govdocs1, pending: 3 })).toThrow(
      /3 outside files are pending/
    )
  })

  it('refuses a pass that does not say when it was read', () => {
    expect(() =>
      selectionOf({ ...govdocs1, passes: [govdocs1.passes[0]!, pass(3, ['c'])] })
    ).toThrow(/pass 2 does not say whether it was read before drawing/)
  })

  it('refuses a pass read before drawing that claims what its drawings showed', () => {
    expect(() =>
      selectionOf({
        ...govdocs1,
        passes: [
          govdocs1.passes[0]!,
          pass(3, ['c'], { readBeforeDrawing: true, leftOutShowedDifferences: true }),
        ],
      })
    ).toThrow(/pass 2 was read before drawing/)
  })

  it('refuses passes that do not add up to the totals', () => {
    expect(() => selectionOf({ ...govdocs1, picked: 8 })).toThrow(/picked/)
    expect(() => selectionOf({ ...govdocs1, removed: 3 })).toThrow(/left out/)
  })
})
