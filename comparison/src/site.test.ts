import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { checkSite, prettierOf, requireFromSite, siteDir } from './site.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const scratch = join(root, '.out', 'checks', 'site')

beforeEach(() => rmSync(scratch, { recursive: true, force: true }))
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

describe('siteDir', () => {
  const pnpm = {
    npm_lifecycle_event: 'export',
    npm_package_name: '@inkbar/comparison',
    INIT_CWD: '/work/inkbar',
  }

  it('keeps an absolute path', () => {
    expect(siteDir('/work/landing', pnpm, '/work/inkbar/comparison')).toBe(
      '/work/landing'
    )
  })

  it('reads a relative path from where pnpm was run when pnpm runs the export', () => {
    expect(siteDir('../landing', pnpm, '/work/inkbar/comparison')).toBe('/work/landing')
  })

  it('reads a relative path from the current folder when run directly, whatever INIT_CWD is left', () => {
    const leftover = { INIT_CWD: '/somewhere/else' }
    expect(siteDir('../landing', leftover, '/work/inkbar')).toBe('/work/landing')
    const otherScript = { ...pnpm, npm_lifecycle_event: 'build' }
    expect(siteDir('../landing', otherScript, '/work/inkbar')).toBe('/work/landing')
  })
})

describe('checkSite', () => {
  it('passes the site with nothing uncommitted in its rendering folders', () => {
    expect(() => checkSite('/s', '@inkbar/landing', [])).not.toThrow()
  })

  it('refuses a folder that is not the site, naming what it is', () => {
    expect(() => checkSite('/s', '@inkbar/comparison', [])).toThrow(
      /\/s is not the site.*@inkbar\/comparison/
    )
    expect(() => checkSite('/s', undefined, [])).toThrow(/no package\.json/)
  })

  it('refuses a site with uncommitted pictures or results, naming them', () => {
    expect(() =>
      checkSite('/s', '@inkbar/landing', [
        'src/assets/rendering/fixtures/a-1-inkbar.webp',
      ])
    ).toThrow(/uncommitted.*a-1-inkbar\.webp/)
  })
})

describe('requireFromSite', () => {
  it('says to install the site when it lacks the module', () => {
    mkdirSync(scratch, { recursive: true })
    writeFileSync(join(scratch, 'package.json'), '{"name":"@inkbar/landing"}')
    expect(() => requireFromSite(scratch, 'sharp')).toThrow(
      new RegExp(`sharp is not installed in ${scratch}: run pnpm install there`)
    )
  })
})

describe('prettierOf', () => {
  it("finds the site's formatter", () => {
    mkdirSync(join(scratch, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(join(scratch, 'node_modules', '.bin', 'prettier'), '')
    expect(prettierOf(scratch)).toBe(join(scratch, 'node_modules', '.bin', 'prettier'))
  })

  it('says to install the site when it has no formatter', () => {
    mkdirSync(scratch, { recursive: true })
    expect(() => prettierOf(scratch)).toThrow(
      /prettier is not installed in .*: run pnpm install there/
    )
  })
})
