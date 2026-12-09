import { inflateRawSync } from 'node:zlib'

/** Reads bytes `start` (inclusive) to `end` (exclusive) of an archive. */
export type ReadRange = (start: number, end: number) => Promise<Uint8Array>

export interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  size: number
  /** Where the entry's local header starts. */
  offset: number
}

const END_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
/** The end record is 22 bytes plus a comment of at most 65,535. */
const END_SEARCH = 22 + 0xffff

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/**
 * The entries of a ZIP archive of `length` bytes, read from its central
 * directory, so only the archive's tail is fetched. ZIP64 archives are refused.
 */
export async function listZip(read: ReadRange, length: number): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, length - END_SEARCH)
  const tail = await read(tailStart, length)
  const tailView = view(tail)
  let end = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === END_SIGNATURE) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('Not a ZIP archive: no end of central directory record')
  const count = tailView.getUint16(end + 10, true)
  const dirSize = tailView.getUint32(end + 12, true)
  const dirOffset = tailView.getUint32(end + 16, true)
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported')
  }
  const dir = await read(dirOffset, dirOffset + dirSize)
  const dirView = view(dir)
  const decoder = new TextDecoder()
  const entries: ZipEntry[] = []
  let at = 0
  for (let n = 0; n < count; n++) {
    if (dirView.getUint32(at, true) !== CENTRAL_SIGNATURE) {
      throw new Error(`Bad central directory record ${n} at ${dirOffset + at}`)
    }
    const nameLength = dirView.getUint16(at + 28, true)
    const extraLength = dirView.getUint16(at + 30, true)
    const commentLength = dirView.getUint16(at + 32, true)
    entries.push({
      name: decoder.decode(dir.subarray(at + 46, at + 46 + nameLength)),
      method: dirView.getUint16(at + 10, true),
      compressedSize: dirView.getUint32(at + 20, true),
      size: dirView.getUint32(at + 24, true),
      offset: dirView.getUint32(at + 42, true),
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** The contents of one entry, stored or deflated. */
export async function readZipEntry(
  read: ReadRange,
  entry: ZipEntry
): Promise<Uint8Array> {
  const header = await read(entry.offset, entry.offset + 30)
  const headerView = view(header)
  if (headerView.getUint32(0, true) !== LOCAL_SIGNATURE) {
    throw new Error(`Bad local header for ${entry.name}`)
  }
  const start =
    entry.offset + 30 + headerView.getUint16(26, true) + headerView.getUint16(28, true)
  const data = await read(start, start + entry.compressedSize)
  let bytes: Uint8Array
  if (entry.method === 0) bytes = data
  else if (entry.method === 8) bytes = new Uint8Array(inflateRawSync(data))
  else throw new Error(`${entry.name} uses compression method ${entry.method}`)
  if (bytes.length !== entry.size) {
    throw new Error(
      `${entry.name} is ${bytes.length} bytes, the archive says ${entry.size}`
    )
  }
  return bytes
}

/** Requests made for one read before a failed connection stops the run. */
const ATTEMPTS = 3

/** An answer of the wrong kind: asking again would get the same. */
class WrongAnswer extends Error {}

/**
 * Range reads over HTTP. Each read is one request; callers make them one at a
 * time. A request whose connection fails, whose body breaks off, or that has not
 * finished `timeoutMs` after it started is made again, up to `ATTEMPTS` times in
 * all, `waitMs` apart; an answer of the wrong kind is not.
 */
export function httpRange(
  url: string,
  doFetch: typeof fetch = fetch,
  waitMs = 5000,
  timeoutMs = 120_000
): { read: ReadRange; length: () => Promise<number> } {
  const headers = { 'user-agent': 'inkbar-comparison' }
  /** `take` applied to the answer to `init`, the whole of it inside the retries. */
  const request = async <T>(
    init: RequestInit,
    take: (response: Response) => Promise<T>
  ): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      try {
        const signal = AbortSignal.timeout(timeoutMs)
        return await take(await doFetch(url, { ...init, signal }))
      } catch (error) {
        if (error instanceof WrongAnswer || attempt >= ATTEMPTS) throw error
        await new Promise((resolve) => setTimeout(resolve, waitMs))
      }
    }
  }
  return {
    length() {
      return request({ method: 'HEAD', headers }, (response) => {
        const length = Number(response.headers.get('content-length'))
        if (!response.ok || !Number.isFinite(length) || length <= 0) {
          throw new WrongAnswer(
            `Could not read the size of ${url}: HTTP ${response.status}`
          )
        }
        return Promise.resolve(length)
      })
    },
    read(start, end) {
      const range = `bytes=${start}-${end - 1}`
      return request({ headers: { ...headers, range } }, async (response) => {
        if (response.status !== 206) {
          throw new WrongAnswer(
            `Range ${start}-${end - 1} of ${url}: HTTP ${response.status}`
          )
        }
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.length !== end - start) {
          throw new Error(
            `Range ${start}-${end - 1} of ${url}: got ${bytes.length} bytes`
          )
        }
        return bytes
      })
    },
  }
}
