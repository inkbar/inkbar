import { describe, expect, it } from 'vitest'

import { staticDefaults } from '../../model/annotations/defaults'
import { createHistory } from '../../model/annotations/history'
import { createAnnotationStore } from '../../model/annotations/store'
import { createToolStyle } from '../../model/annotations/tool-style'

import { markSelection } from './mark-selection'

const quads = [
  {
    p1: { x: 0, y: 20 },
    p2: { x: 50, y: 20 },
    p3: { x: 0, y: 0 },
    p4: { x: 50, y: 0 },
  },
]

function setup() {
  let n = 0
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled', initial: [] },
    defaults: staticDefaults,
    id: () => `id-${++n}`,
    now: () => '2026-12-10T12:00:00.000Z',
  })
  const history = createHistory(store)
  const toolStyle = createToolStyle({ store, history, activeGroup: () => undefined })
  return { store, history, toolStyle }
}

describe('markSelection', () => {
  it('sets the overrides over the redaction tool style', () => {
    const deps = setup()
    deps.toolStyle.set({ border: '#FF0000', opacity: 0.5 }, { group: 'redact' })
    const [id] = markSelection(deps, [{ page: 0, quads }], 'redact', {
      color: '#123456',
      interiorColor: '#ABCDEF',
      overlayText: 'Withheld',
    })
    expect(deps.store.get(id!)).toMatchObject({
      type: 'redact',
      color: '#123456',
      opacity: 0.5,
      interiorColor: '#ABCDEF',
      overlayText: 'Withheld',
    })
  })

  it('sets the overrides over the markup tool style', () => {
    const deps = setup()
    deps.toolStyle.set({ border: '#FF0000', opacity: 0.5 }, { group: 'markup' })
    const [id] = markSelection(deps, [{ page: 0, quads }], 'underline', {
      color: '#123456',
      contents: 'Check this',
    })
    expect(deps.store.get(id!)).toMatchObject({
      type: 'underline',
      color: '#123456',
      opacity: 0.5,
      contents: 'Check this',
    })
  })

  it('types the overrides by the mark type', () => {
    const deps = setup()
    // `pnpm typecheck` covers these calls: a redaction takes its own fields, a markup does not.
    markSelection(deps, [], 'redact', {
      interiorColor: '#123456',
      overlayText: 'Withheld',
    })
    // @ts-expect-error `interiorColor` belongs to a redaction, not a highlight.
    markSelection(deps, [], 'highlight', { interiorColor: '#123456' })
    // @ts-expect-error `overlayText` belongs to a redaction, not an underline.
    markSelection(deps, [], 'underline', { overlayText: 'Withheld' })
    expect(markSelection(deps, [], 'highlight', { color: '#123456' })).toEqual([])
  })
})
