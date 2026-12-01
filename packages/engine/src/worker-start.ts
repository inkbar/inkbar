/**
 * How a worker is started from the `worker` option: in the calling thread (`false`), as given
 * (a `Worker`), straight from its URL, or, for a script on another origin than the page, through
 * a module of the page's own that imports it. A browser refuses `new Worker()` for a script on
 * another origin, but a module worker may import one when its origin sends CORS headers.
 */
export type WorkerStart =
  | { kind: 'in-thread' }
  | { kind: 'given' }
  | { kind: 'direct' }
  | { kind: 'imported'; href: string }

/**
 * Picks how to start the worker `worker` names, for a page at `page` running in `origin`. Only an
 * `http:` or `https:` URL whose origin differs from the page's is imported; a URL that cannot be
 * read is left to `new Worker()`, which reports it as it always has. `origin` is the page's own
 * (`self.origin`): an `about:srcdoc` frame's address has none, yet the frame runs in its parent's.
 * Without it the origin is read from `page`.
 */
export function workerStart(
  worker: string | URL | object | false,
  page: string | undefined,
  origin?: string
): WorkerStart {
  if (worker === false) return { kind: 'in-thread' }
  if (typeof worker !== 'string' && !(worker instanceof URL)) return { kind: 'given' }
  if (page === undefined) return { kind: 'direct' }
  let url: URL
  let own: string
  try {
    url = new URL(String(worker), page)
    own = origin ?? new URL(page).origin
  } catch {
    return { kind: 'direct' }
  }
  const web = url.protocol === 'http:' || url.protocol === 'https:'
  return web && url.origin !== own
    ? { kind: 'imported', href: url.href }
    : { kind: 'direct' }
}

/**
 * What a worker script at `href`, on another origin than the page, needs, said when its worker
 * fails to start: the worker runs under the page's policy, which checks its import of the script
 * against `worker-src`, and the fetches of the engine's binary and fonts against `connect-src`.
 */
export function crossOriginHint(href: string): string {
  const { origin } = new URL(href)
  return (
    `The worker script is on another origin than the page (${origin}), so it is started from ` +
    'a blob: module that imports it: that origin must send CORS headers for it ' +
    '(Access-Control-Allow-Origin), and a content security policy must allow blob: and ' +
    `${origin} in worker-src, and the origins of the engine's binary and fonts in connect-src.`
  )
}

/**
 * Added to that hint when the script is the engine's own, found beside its module: a bundler may
 * have moved or renamed it, and then only the host knows its address.
 */
export function ownScriptHint(): string {
  return (
    "The address is the one beside the engine's module. If a bundler has moved the script, " +
    'pass its URL as the `worker` option.'
  )
}
