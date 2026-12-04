// The standard face a free text's font family is drawn in, as core lays it out and as the engine
// writes it in `/DA`, must be the same: core reads Inkbar's saved data back only when the face
// the data's family maps to is the face the file names. Neither module is part of its package's
// public exports; core does not import the engine, so the two are pinned together here.
import { describe, expect, it } from 'vitest'

import { resolveFont } from '../../packages/core/src/model/annotations/drawing/text/measure'
import { standardFont } from '../../packages/engine/src/native/annotation-entries'

/** The engine's standard font numbers: a family's regular face, then bold, bold italic, italic. */
const BASES = { Courier: 0, Helvetica: 4, Times: 8 } as const

/** Core's face as the engine numbers it. */
function coreFace(family: string, bold: boolean, italic: boolean): number {
  const face = resolveFont(family, bold, italic)
  return BASES[face.family] + (face.bold ? (face.italic ? 2 : 1) : face.italic ? 3 : 0)
}

const FAMILIES = [
  'Helvetica',
  'Times',
  'Times New Roman',
  'Times-Roman',
  'Courier',
  'Courier New',
  'Arial',
  'Arial, sans-serif',
  'Helvetica Neue, Helvetica, Arial, sans-serif',
  'Georgia',
  'Georgia, serif',
  'Consolas',
  'Menlo',
  'Source Code Pro',
  'Lucida Typewriter',
  'serif',
  'sans-serif',
  'Noto Serif',
  'Noto Sans',
  'PT Sans',
  'Source Serif Pro',
  'monospace',
  'Menlo, Consolas, monospace',
  'ui-monospace',
  'Fira Code',
  'Courier Prime',
  'Garamond',
  'Palatino Linotype',
  'Cambria',
  'Minion Pro',
  'Roman',
  'system-ui',
  'Inter',
  'Wingdings',
  '',
]

describe('the standard face of a font family', () => {
  for (const bold of [false, true])
    for (const italic of [false, true])
      it(`is the same in core and the engine, ${bold ? 'bold' : 'regular'}${italic ? ' italic' : ''}`, () => {
        for (const family of FAMILIES)
          expect(coreFace(family, bold, italic), family).toBe(
            standardFont(family, bold, italic)
          )
      })
})
