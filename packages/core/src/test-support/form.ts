import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'

import { openDocument } from '../model/document'
import { buildFormFields } from '../model/form/structure'

import { nodeAssets } from './node-assets'

import type { FormField } from '../model/form/types'

/**
 * The fields `buildFormFields` makes from a fixture's fields and the form details the engine
 * reader reads for their widgets, as the document builds them. `password` opens it in place of
 * the manifest's.
 */
export async function formFieldsOf(
  name: FixtureName,
  password: string | undefined = manifest[name].password
): Promise<FormField[]> {
  const doc = await openDocument(await fixtureBytes(name), {
    assets: nodeAssets(),
    ...(password === undefined ? {} : { password }),
  })
  try {
    await doc.ready
    const reader = doc._reader
    const fields = await reader.form()
    const extras = await reader.formExtras(
      fields.flatMap((f) => f.widgets.map((w) => w.id))
    )
    return buildFormFields(fields, extras)
  } finally {
    doc.destroy()
  }
}
