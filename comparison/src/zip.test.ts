import { deflateRawSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { httpRange, listZip, readZipEntry, type ReadRange } from './zip'

/** A ZIP archive with one stored and one deflated entry, built byte by byte. */
function archive(
  files: { name: string; data: Uint8Array; deflate: boolean }[]
): Uint8Array {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = new TextEncoder().encode(file.name)
    const body = file.deflate ? new Uint8Array(deflateRawSync(file.data)) : file.data
    const method = file.deflate ? 8 : 0
    // A local extra field the central record does not repeat, as some writers do.
    const extra = new Uint8Array([1, 2, 3, 4])
    const local = new Uint8Array(30 + name.length + extra.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(8, method, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, file.data.length, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, extra.length, true)
    local.set(name, 30)
    local.set(extra, 30 + name.length)
    const record = new Uint8Array(46 + name.length)
    const cv = new DataView(record.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(10, method, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, file.data.length, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    record.set(name, 46)
    parts.push(local, body)
    central.push(record)
    offset += local.length + body.length
  }
  const dirSize = central.reduce((sum, record) => sum + record.length, 0)
  const end = new Uint8Array(22 + 5)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, dirSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 5, true)
  end.set(new TextEncoder().encode('hello'), 22)
  const all = [...parts, ...central, end]
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of all) {
    out.set(part, at)
    at += part.length
  }
  return out
}

describe('zip', () => {
  const stored = new TextEncoder().encode('%PDF-1.4 stored')
  const deflated = new TextEncoder().encode('%PDF-1.7 '.repeat(200))
  const bytes = archive([
    { name: '000/000001.pdf', data: stored, deflate: false },
    { name: '000/000002.pdf', data: deflated, deflate: true },
  ])
  const read: ReadRange = (start, end) => Promise.resolve(bytes.slice(start, end))

  it('lists the entries from the central directory', async () => {
    const entries = await listZip(read, bytes.length)
    expect(entries.map((entry) => [entry.name, entry.method, entry.size])).toEqual([
      ['000/000001.pdf', 0, stored.length],
      ['000/000002.pdf', 8, deflated.length],
    ])
  })

  it('reads a stored and a deflated entry', async () => {
    const entries = await listZip(read, bytes.length)
    expect(await readZipEntry(read, entries[0]!)).toEqual(stored)
    expect(await readZipEntry(read, entries[1]!)).toEqual(deflated)
  })

  it('refuses something that is not an archive', async () => {
    const junk = new Uint8Array(100)
    await expect(
      listZip((s, e) => Promise.resolve(junk.slice(s, e)), junk.length)
    ).rejects.toThrow(/Not a ZIP archive/)
  })
})

describe('httpRange', () => {
  const ok = () => new Response(new Uint8Array([1, 2, 3]), { status: 206 })

  it('tries a read again when the connection fails, up to three times in all', async () => {
    let calls = 0
    const flaky = (() => {
      calls += 1
      return calls < 3
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(ok())
    }) as unknown as typeof fetch
    const bytes = await httpRange('https://example.org/a.zip', flaky, 0).read(0, 3)
    expect([...bytes]).toEqual([1, 2, 3])
    expect(calls).toBe(3)
  })

  it('gives up after three failed connections', async () => {
    let calls = 0
    const down = (() => {
      calls += 1
      return Promise.reject(new TypeError('fetch failed'))
    }) as unknown as typeof fetch
    await expect(
      httpRange('https://example.org/a.zip', down, 0).read(0, 3)
    ).rejects.toThrow(/fetch failed/)
    expect(calls).toBe(3)
  })

  it('tries again when the body fails part way', async () => {
    let calls = 0
    const broken = (() => {
      calls += 1
      if (calls > 1) return Promise.resolve(ok())
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1]))
          controller.error(new TypeError('terminated'))
        },
      })
      return Promise.resolve(new Response(body, { status: 206 }))
    }) as unknown as typeof fetch
    const bytes = await httpRange('https://example.org/a.zip', broken, 0).read(0, 3)
    expect([...bytes]).toEqual([1, 2, 3])
    expect(calls).toBe(2)
  })

  it('gives up on a body that stalls and tries again', async () => {
    let calls = 0
    const stalls = ((_url: string, init: RequestInit) => {
      calls += 1
      if (calls > 1) return Promise.resolve(ok())
      // Sends one byte, then nothing, until the request's signal aborts it.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1]))
          init.signal?.addEventListener('abort', () =>
            controller.error(init.signal?.reason)
          )
        },
      })
      return Promise.resolve(new Response(body, { status: 206 }))
    }) as unknown as typeof fetch
    const bytes = await httpRange('https://example.org/a.zip', stalls, 0, 50).read(0, 3)
    expect([...bytes]).toEqual([1, 2, 3])
    expect(calls).toBe(2)
  })

  it('does not try again on an answer that is not a range', async () => {
    let calls = 0
    const whole = (() => {
      calls += 1
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    }) as unknown as typeof fetch
    await expect(
      httpRange('https://example.org/a.zip', whole, 0).read(0, 3)
    ).rejects.toThrow(/HTTP 200/)
    expect(calls).toBe(1)
  })
})
