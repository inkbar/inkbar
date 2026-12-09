// The site's repository as the export sees it: where it is, whether it is the right one and
// safe to write into, and the tools it lends the export.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve } from 'node:path'

/** The site's package name, from its `package.json`. */
export const SITE_PACKAGE = '@inkbar/landing'

/**
 * `to` as an absolute path. A relative path is read from where the command was run: pnpm's
 * `INIT_CWD` when pnpm runs this package's export script, and the current folder otherwise, so
 * an `INIT_CWD` left in the environment by something else is never used.
 */
export function siteDir(
  to: string,
  env: Record<string, string | undefined>,
  cwd: string
): string {
  if (isAbsolute(to)) return to
  const fromPnpm =
    env.npm_lifecycle_event === 'export' &&
    env.npm_package_name === '@inkbar/comparison' &&
    env.INIT_CWD !== undefined
  return resolve(fromPnpm ? env.INIT_CWD! : cwd, to)
}

/**
 * Throws, saying why, unless `site` is the site's repository (its `package.json` is named
 * `SITE_PACKAGE`) with nothing uncommitted among the files the export replaces.
 */
export function checkSite(
  site: string,
  packageName: string | undefined,
  uncommitted: string[]
): void {
  if (packageName === undefined) {
    throw new Error(`${site} is not the site: it has no package.json`)
  }
  if (packageName !== SITE_PACKAGE) {
    throw new Error(
      `${site} is not the site: its package is ${packageName}, not ${SITE_PACKAGE}`
    )
  }
  if (uncommitted.length > 0) {
    throw new Error(
      `${site} has uncommitted changes the export would replace: ${uncommitted.join(', ')}`
    )
  }
}

/** The module `name` as the site has it installed; throws, saying what to do, when it has not. */
export function requireFromSite(site: string, name: string): unknown {
  try {
    return createRequire(join(site, 'package.json'))(name)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') {
      throw new Error(`${name} is not installed in ${site}: run pnpm install there`)
    }
    throw error
  }
}

/** The site's own prettier; throws, saying what to do, when it has none. */
export function prettierOf(site: string): string {
  const path = join(site, 'node_modules', '.bin', 'prettier')
  if (!existsSync(path)) {
    throw new Error(`prettier is not installed in ${site}: run pnpm install there`)
  }
  return path
}
