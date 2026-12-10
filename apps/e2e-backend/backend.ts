// Stands in for a backend (Laravel, Rails, Django…) that sends the page itself and loads the
// app's modules from the Vite dev server on another origin, as those frameworks' Vite
// integrations do. It also serves the fixture PDFs, as a backend would serve its own files.
import { createReadStream, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

import { BACKEND_PORT, VITE_PORT } from './ports.ts'

const vite = `http://localhost:${VITE_PORT}`
const fixtures = new URL('../../fixtures/pdf/', import.meta.url)

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Inkbar behind a backend</title>
    <script type="module" src="${vite}/@vite/client"></script>
    <script type="module" src="${vite}/src/main.ts"></script>
  </head>
  <body>
    <div id="viewer" style="height: 100vh"></div>
  </body>
</html>
`

createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost')
  if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(page)
    return
  }
  const name = /^\/files\/([\w-]+\.pdf)$/.exec(pathname)?.[1]
  const file = name && fileURLToPath(new URL(name, fixtures))
  if (file && existsSync(file)) {
    res.writeHead(200, { 'Content-Type': 'application/pdf' })
    createReadStream(file).pipe(res)
    return
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' })
  res.end('Not found')
}).listen(BACKEND_PORT, 'localhost')
