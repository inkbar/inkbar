import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { fontFiles } from '@inkbar/fonts'
import laravel from 'laravel-vite-plugin'
import { build, createBuilder, createServer, resolveConfig } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'

import pkg from '../../package.json' with { type: 'json' }

import { copyShipped, inkbar, packageFile } from './index'

import type { InkbarPluginOptions } from './index'
import type { PdfAssets } from '../model/assets'

const require = createRequire(import.meta.url)
const engineDist = join(dirname(require.resolve('@inkbar/engine/package.json')), 'dist')
const fontsDir = dirname(require.resolve('@inkbar/fonts/files/NotoSans-Regular.ttf'))
const pdfjsRoot = dirname(require.resolve('pdfjs-dist/package.json'))
const corePkg = dirname(require.resolve('@inkbar/core/package.json'))
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const version = pkg.version

/** Every file the plugin ships, by its path under the versioned directory, and where it comes from. */
const SHIPPED: Record<string, string> = {
  'inkbar-pdfium.wasm': join(engineDist, 'inkbar-pdfium.wasm'),
  'worker.mjs': join(engineDist, 'worker.mjs'),
  ...Object.fromEntries(
    Object.values(fontFiles).map((f) => [`fonts/${f}`, join(fontsDir, f)])
  ),
  'sandbox/quickjs-eval.js': join(pdfjsRoot, 'wasm', 'quickjs-eval.js'),
  'sandbox/quickjs-eval.wasm': join(pdfjsRoot, 'wasm', 'quickjs-eval.wasm'),
  // The licences of what is copied, beside the files they cover.
  'THIRD-PARTY-NOTICES': join(engineDist, 'THIRD-PARTY-NOTICES'),
  'fonts/OFL.txt': join(dirname(fontsDir), 'OFL.txt'),
  'sandbox/LICENSE': join(pdfjsRoot, 'LICENSE'),
  'sandbox/LICENSE-quickjs': join(corePkg, 'licences', 'quickjs.txt'),
  'sandbox/LICENSE-pdfjs-quickjs': join(corePkg, 'licences', 'pdfjs-quickjs.txt'),
}

/** Scratch projects live inside the package, not in a RAM-backed temporary directory. */
const scratch = fileURLToPath(new URL('../../.tmp/', import.meta.url))
const dirs: string[] = []

function project(
  main = "import { assets } from 'virtual:inkbar-assets'\nconsole.log(assets)\n"
) {
  mkdirSync(scratch, { recursive: true })
  const dir = mkdtempSync(join(scratch, 'inkbar-vite-'))
  dirs.push(dir)
  writeFileSync(
    join(dir, 'index.html'),
    '<script type="module" src="./main.ts"></script>'
  )
  writeFileSync(join(dir, 'main.ts'), main)
  return dir
}

/** Every file under `dir`, as paths relative to it with `/` separators. */
function listed(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/'))
    .sort()
}

type Middleware = (
  req: { url: string },
  res: unknown,
  next: (err?: unknown) => void
) => void

/** Returns the dev middleware the plugin registers, under a resolved serve config. */
async function devMiddleware(options?: InkbarPluginOptions): Promise<Middleware> {
  const config = await resolveConfig(
    { root: project(), logLevel: 'silent', plugins: [inkbar(options)] },
    'serve'
  )
  const plugin = config.plugins.find((p) => p.name === 'inkbar-assets')!
  let handler: Middleware | undefined
  const configureServer = plugin.configureServer as (server: unknown) => void
  configureServer({ middlewares: { use: (fn: Middleware) => (handler = fn) } })
  return handler!
}

/** Resolves a build config and returns what the virtual module exports under it. */
async function virtualAssets(base: string, options?: InkbarPluginOptions) {
  const config = await resolveConfig(
    { root: project(), base, logLevel: 'silent', plugins: [inkbar(options)] },
    'build'
  )
  const plugin = config.plugins.find((p) => p.name === 'inkbar-assets')!
  const resolveId = plugin.resolveId as (id: string) => string | undefined
  const load = plugin.load as (id: string) => string | undefined
  const id = resolveId('virtual:inkbar-assets')!
  const code = load(id)!
  const json = code.slice(code.indexOf('{'), code.lastIndexOf('}') + 1)
  return JSON.parse(json) as Record<string, string>
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('inkbar vite plugin', () => {
  it("copies Inkbar's files, and nothing else, into a versioned directory untouched", async () => {
    const root = project()
    await build({
      root,
      base: '/app/',
      logLevel: 'silent',
      plugins: [inkbar()],
      build: { outDir: 'dist' },
    })
    const out = join(root, 'dist', 'inkbar', version)
    expect(listed(join(root, 'dist', 'inkbar'))).toEqual(
      Object.keys(SHIPPED)
        .map((p) => `${version}/${p}`)
        .sort()
    )
    for (const [path, from] of Object.entries(SHIPPED))
      expect(sha(readFileSync(join(out, path))), path).toBe(sha(readFileSync(from)))
    expect(readFileSync(join(out, 'sandbox/LICENSE-quickjs'), 'utf8')).toBe(
      readFileSync(join(corePkg, 'licences', 'quickjs.txt'), 'utf8')
    )
    expect(readFileSync(join(out, 'sandbox/LICENSE-pdfjs-quickjs'), 'utf8')).toBe(
      readFileSync(join(corePkg, 'licences', 'pdfjs-quickjs.txt'), 'utf8')
    )
    const js = readdirSync(join(root, 'dist', 'assets')).find((f) => f.endsWith('.js'))!
    const bundle = readFileSync(join(root, 'dist', 'assets', js), 'utf8')
    expect(bundle).toContain(`/app/inkbar/${version}/inkbar-pdfium.wasm`)
    expect(bundle).toContain(`/app/inkbar/${version}/fonts/`)
  })

  it("copies into the client environment's outDir when the shared config says ssr, as Astro's does", async () => {
    const root = project()
    const builder = await createBuilder({
      root,
      logLevel: 'silent',
      plugins: [inkbar()],
      build: { ssr: true, outDir: 'dist/server' },
      environments: {
        client: {
          consumer: 'client',
          build: {
            outDir: 'dist/client',
            rollupOptions: { input: join(root, 'index.html') },
          },
        },
        ssr: {
          consumer: 'server',
          build: {
            outDir: 'dist/server',
            rollupOptions: { input: join(root, 'main.ts') },
          },
        },
      },
      builder: {
        async buildApp(b) {
          await b.build(b.environments.ssr!)
          await b.build(b.environments.client!)
        },
      },
    })
    await builder.buildApp()
    expect(
      existsSync(join(root, 'dist', 'client', 'inkbar', version, 'worker.mjs'))
    ).toBe(true)
    expect(existsSync(join(root, 'dist', 'server', 'inkbar'))).toBe(false)
  })

  it('names the package and the file when one it ships cannot be found or copied', () => {
    const missing = Object.assign(new Error("Cannot find module '@inkbar/engine'"), {
      code: 'MODULE_NOT_FOUND',
    })
    expect(() =>
      packageFile('@inkbar/engine', 'dist/worker.mjs', () => {
        throw missing
      })
    ).toThrow(/dist\/worker\.mjs.*@inkbar\/engine/)
    const root = project()
    expect(() =>
      copyShipped(
        { pkg: '@inkbar/fonts', from: join(root, 'no-such-font.ttf') },
        join(root, 'out', 'fonts', 'NotoSans-Regular.ttf'),
        'fonts/NotoSans-Regular.ttf'
      )
    ).toThrow(/fonts\/NotoSans-Regular\.ttf.*@inkbar\/fonts/)
  })

  it('copies into a custom assetsDir', async () => {
    const root = project()
    await build({
      root,
      logLevel: 'silent',
      plugins: [inkbar({ assetsDir: '/static/pdf/' })],
      build: { outDir: 'dist' },
    })
    expect(existsSync(join(root, 'dist', 'static', 'pdf', version, 'worker.mjs'))).toBe(
      true
    )
    expect(existsSync(join(root, 'dist', 'inkbar'))).toBe(false)
  })

  it('builds virtual module URLs from the resolved base, assetsDir and version', async () => {
    expect(await virtualAssets('/app/')).toEqual({
      engine: `/app/inkbar/${version}/inkbar-pdfium.wasm`,
      worker: `/app/inkbar/${version}/worker.mjs`,
      fonts: `/app/inkbar/${version}/fonts/`,
      sandbox: `/app/inkbar/${version}/sandbox/`,
    })
    const custom = await virtualAssets('/app', { assetsDir: 'pdf' })
    expect(custom['worker']).toBe(`/app/pdf/${version}/worker.mjs`)
    expect(custom['sandbox']).toBe(`/app/pdf/${version}/sandbox/`)
  })

  it('resolves URLs against the bundle when base is relative, matching where the files land', async () => {
    for (const base of ['./', '']) {
      const root = project(
        "import { assets } from 'virtual:inkbar-assets'\n(globalThis as any).__inkbarAssets = assets\n"
      )
      await build({
        root,
        base,
        logLevel: 'silent',
        plugins: [inkbar()],
        build: { outDir: 'dist', modulePreload: { polyfill: false } },
      })
      const js = readdirSync(join(root, 'dist', 'assets')).find((f) => f.endsWith('.js'))!
      const g = globalThis as { __inkbarAssets?: PdfAssets }
      delete g.__inkbarAssets
      await import(pathToFileURL(join(root, 'dist', 'assets', js)).href)
      const out = pathToFileURL(join(root, 'dist', 'inkbar', version)).href
      expect(g.__inkbarAssets).toEqual({
        engine: `${out}/inkbar-pdfium.wasm`,
        worker: `${out}/worker.mjs`,
        fonts: `${out}/fonts/`,
        sandbox: `${out}/sandbox/`,
      })
      const assets = g.__inkbarAssets!
      expect(existsSync(new URL(assets.engine))).toBe(true)
      expect(existsSync(new URL(assets.worker))).toBe(true)
      expect(existsSync(new URL(fontFiles.japanese, assets.fonts as string))).toBe(true)
      expect(existsSync(new URL('quickjs-eval.wasm', assets.sandbox))).toBe(true)
      delete g.__inkbarAssets
    }
  })

  it('passes paths other than the files it ships to the next middleware', async () => {
    const handler = await devMiddleware({ assetsDir: 'pdf' })
    for (const url of [
      `/pdf/${version}/../package.json`,
      `/pdf/${version}/..%2Fpackage.json`,
      `/pdf/${version}/%2e%2e/package.json`,
      `/pdf/${version}/fonts/../../package.json`,
      `/pdf/${version}/fonts/..%2F..%2Fpackage.json`,
      `/pdf/${version}/fonts/`,
      `/pdf/${version}/sandbox/quickjs-eval.mjs`,
      `/pdf/${version}/index.mjs`,
      '/pdf/worker.mjs',
      `/pdf/${version}/%E0%A4%A`,
    ]) {
      const next = vi.fn()
      const res = { setHeader: vi.fn() }
      handler({ url }, res, next)
      expect(next, url).toHaveBeenCalledOnce()
      expect(res.setHeader, url).not.toHaveBeenCalled()
    }
  })

  it('serves every file in dev untransformed and resolves the virtual module', async () => {
    const root = project()
    const server = await createServer({
      root,
      logLevel: 'silent',
      plugins: [inkbar({ assetsDir: 'pdf' })],
      server: { port: 0 },
    })
    await server.listen()
    try {
      const origin = server.resolvedUrls!.local[0]!.replace(/\/$/, '')
      for (const [path, from] of Object.entries(SHIPPED)) {
        const res = await fetch(`${origin}/pdf/${version}/${path}`)
        expect(res.status, path).toBe(200)
        expect(sha(new Uint8Array(await res.arrayBuffer())), path).toBe(
          sha(readFileSync(from))
        )
      }
      const worker = await fetch(`${origin}/pdf/${version}/worker.mjs`)
      expect(worker.headers.get('content-type')).toContain('javascript')
      await worker.arrayBuffer()
      const mod = await server.ssrLoadModule('virtual:inkbar-assets')
      expect(mod.assets).toEqual({
        engine: `/pdf/${version}/inkbar-pdfium.wasm`,
        worker: `/pdf/${version}/worker.mjs`,
        fonts: `/pdf/${version}/fonts/`,
        sandbox: `/pdf/${version}/sandbox/`,
      })
    } finally {
      await server.close()
    }
  })

  it('serves under a non-root base in dev', async () => {
    const root = project()
    const server = await createServer({
      root,
      base: '/app/',
      logLevel: 'silent',
      plugins: [inkbar()],
      server: { port: 0 },
    })
    await server.listen()
    try {
      const url = new URL(`inkbar/${version}/worker.mjs`, server.resolvedUrls!.local[0])
      expect(url.pathname).toBe(`/app/inkbar/${version}/worker.mjs`)
      const res = await fetch(url)
      expect(res.status).toBe(200)
      expect(sha(new Uint8Array(await res.arrayBuffer()))).toBe(
        sha(readFileSync(SHIPPED['worker.mjs']!))
      )
    } finally {
      await server.close()
    }
  })

  it('prefixes dev URLs with server.origin, for a page another server sends', async () => {
    const root = project()
    // Vite drops the trailing slash; the files are still served on the path alone.
    const server = await createServer({
      root,
      base: '/app/',
      logLevel: 'silent',
      plugins: [inkbar()],
      server: { port: 0, origin: 'http://localhost:5173/' },
    })
    await server.listen()
    try {
      const { assets } = (await server.ssrLoadModule('virtual:inkbar-assets')) as {
        assets: PdfAssets
      }
      const prefix = `http://localhost:5173/app/inkbar/${version}/`
      expect(assets).toEqual({
        engine: `${prefix}inkbar-pdfium.wasm`,
        worker: `${prefix}worker.mjs`,
        fonts: `${prefix}fonts/`,
        sandbox: `${prefix}sandbox/`,
      })
      const local = server.resolvedUrls!.local[0]!
      const res = await fetch(new URL(`inkbar/${version}/worker.mjs`, local), {
        headers: { Origin: 'http://localhost:8000' },
      })
      expect(res.status).toBe(200)
      // Vite's own CORS middleware runs first, so a page on another origin may load the files.
      expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:8000')
      expect(sha(new Uint8Array(await res.arrayBuffer()))).toBe(
        sha(readFileSync(SHIPPED['worker.mjs']!))
      )
    } finally {
      await server.close()
    }
  })

  it("gives the dev server's own URLs under laravel-vite-plugin, which rewrites its placeholder origin", async () => {
    const root = project()
    // The plugin leaves its dev server URL unset under Vitest, and refuses a dev server in CI.
    vi.stubEnv('VITEST', undefined)
    vi.stubEnv('LARAVEL_BYPASS_ENV_CHECK', '1')
    const server = await createServer({
      root,
      logLevel: 'silent',
      plugins: [laravel({ input: 'main.ts', refresh: false }), inkbar()],
      server: { port: 0, host: 'localhost' },
    })
    await server.listen()
    try {
      const local = server.resolvedUrls!.local[0]!.replace(/\/$/, '')
      // The module as the browser gets it, after every plugin's transform.
      const code = await (await fetch(`${local}/@id/__x00__virtual:inkbar-assets`)).text()
      expect(code).not.toContain('__laravel_vite_placeholder__')
      const worker = /"worker":\s*"([^"]+)"/.exec(code)?.[1]
      expect(worker).toBe(`${local}/inkbar/${version}/worker.mjs`)
      expect((await fetch(worker!)).status).toBe(200)
    } finally {
      await server.close()
      vi.unstubAllEnvs()
    }
  })

  it('serves from the root in dev when base is relative', async () => {
    const root = project()
    const server = await createServer({
      root,
      base: './',
      logLevel: 'silent',
      plugins: [inkbar()],
      server: { port: 0 },
    })
    await server.listen()
    try {
      const origin = server.resolvedUrls!.local[0]!.replace(/\/$/, '')
      const { assets } = (await server.ssrLoadModule('virtual:inkbar-assets')) as {
        assets: PdfAssets
      }
      expect(assets.engine).toBe(`/inkbar/${version}/inkbar-pdfium.wasm`)
      const res = await fetch(`${origin}${assets.engine}`)
      expect(res.status).toBe(200)
      expect(sha(new Uint8Array(await res.arrayBuffer()))).toBe(
        sha(readFileSync(SHIPPED['inkbar-pdfium.wasm']!))
      )
    } finally {
      await server.close()
    }
  })
})
