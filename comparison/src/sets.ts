// The files each drawing run draws. Browser-safe: the browser drawing imports it as well as the
// Node runs, so every renderer draws the same files.
import manifestJson from '@inkbar/fixtures/manifest.json' with { type: 'json' }

import type { FixtureMeta } from '@inkbar/fixtures'
import type { FixtureName } from '@inkbar/fixtures/urls'

const manifest = manifestJson as unknown as Record<FixtureName, FixtureMeta>

/** One file of the fixtures set. */
export interface Fixture {
  name: FixtureName
  /** The file under the fixtures package: `pdf/<file>`, or `corpus/<file>` for a corpus file. */
  file: string
  password?: string
}

/** Inkbar's opening fixtures: every fixture the manifest says opens, with its password. */
export function openingFixtures(): Fixture[] {
  return (Object.keys(manifest) as FixtureName[])
    .filter((name) => manifest[name].opens)
    .map((name) => {
      const { file, source, password } = manifest[name]
      return {
        name,
        file: `${source === undefined ? 'pdf' : 'corpus'}/${file}`,
        ...(password !== undefined && { password }),
      }
    })
}

/** The shapes of the names a file of each set may have; a name is used in paths and commands. */
export const NAME_SHAPES = {
  fixtures: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  outside: /^\w+$/,
} as const
