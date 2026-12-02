// Test support only, never production code: node tests import it.
import { createEngine } from '@inkbar/engine'
import { fixtureBytes, manifest } from '@inkbar/fixtures'

import { staticDefaults } from '../model/annotations/defaults'
import { savedDataFor } from '../model/annotations/saved-data'
import { createAnnotationStore } from '../model/annotations/store'
import { writeAnnotation } from '../model/save/write-input'

/** Over SECRET-ALPHA in `redact-text` and `redact-file-encrypted`: the fixtures' region. */
export const SECRET_RECT = { x: 45, y: 190, width: 170, height: 35 }

/**
 * `redact-file-encrypted` (still encrypted, user password `manifest[...].password`) holding one
 * redaction mark Inkbar wrote over SECRET-ALPHA, whose saved data records a /Rect 5 points
 * right of the one written, as if another program had moved the mark. Opening it lifts
 * nothing: the mark stays a locked file annotation. Written the way a save writes a mark, with
 * the engine, which keeps the file's encryption.
 */
export async function encryptedWithTamperedMark(): Promise<Uint8Array> {
  const password = manifest['redact-file-encrypted'].password!
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
    now: () => '2026-12-02T09:00:00.000Z',
    id: () => 'tampered-1',
  })
  const mark = store.add({ type: 'redact', page: 0, rect: SECRET_RECT })
  const engine = await createEngine({ worker: false })
  try {
    const doc = await engine.open(await fixtureBytes('redact-file-encrypted'), {
      password,
    })
    try {
      const info = await doc.pageInfo(0)
      const written = await writeAnnotation(mark, {
        page: { box: info.box, rotate: info.rotation, userUnit: 1 },
        reply: false,
        helpers: {},
        data: (bounds) => savedDataFor(mark, { ...bounds, x: bounds.x + 5 }),
      })
      await doc.write({ annotations: [written] })
      return await doc.save({ mode: 'rewrite' })
    } finally {
      await doc.close()
    }
  } finally {
    await engine.destroy()
  }
}
