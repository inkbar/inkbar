import { readFile } from 'node:fs/promises'

import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { beforeAll, describe, expect, test } from 'vitest'

import { EngineCore } from './core.ts'
import { loadNative, type NativeModule } from './module.ts'
import { withFunctions } from './testing.ts'

import type { Native } from './functions.ts'

const INCREMENTAL = 1
const REWRITE = 2
/** The fork's signature family, and its kind for a value that is no text and no list of text. */
const SIGNATURE = 7
const VALUE_UNSUPPORTED = 3

let wasm: Uint8Array

beforeAll(async () => {
  wasm = await readFile(new URL('../../vendor/inkbar-pdfium.wasm', import.meta.url))
})

/** Whether PDFium's loaded form has a signature field with a signature dictionary for a value. */
function loadedFormIsSigned(fn: Native, doc: number): boolean {
  const model = fn.EPDFForm_LoadModel(doc)
  expect(model).not.toBe(0)
  try {
    const count = fn.EPDFForm_CountFields(model)
    for (let index = 0; index < count; index++)
      if (
        fn.EPDFForm_GetFieldFamily(model, index) === SIGNATURE &&
        fn.EPDFForm_GetFieldValueKind(model, index) === VALUE_UNSUPPORTED
      )
        return true
    return false
  } finally {
    fn.EPDFForm_CloseModel(model)
  }
}

/**
 * A core over a fresh module that notes each save's flag, each load of PDFium's form, and, when
 * `compare` is set, what the loaded form says of the document as it is saved.
 */
async function watched(
  compare = false,
  replace: (native: NativeModule) => Partial<Native> = () => ({})
) {
  const native = await loadNative({ wasm })
  const seen = { flags: [] as number[], loads: 0, reports: 0, loaded: [] as boolean[] }
  const fn: Native = {
    ...native.fn,
    EPDFForm_LoadModel: (doc) => {
      seen.loads++
      return native.fn.EPDFForm_LoadModel(doc)
    },
    INK_Form: (doc) => {
      seen.reports++
      return native.fn.INK_Form(doc)
    },
    INK_Save: (doc, flags) => {
      if (compare) seen.loaded.push(loadedFormIsSigned(native.fn, doc))
      seen.flags.push(flags)
      return native.fn.INK_Save(doc, flags)
    },
    ...replace(native),
  }
  return { core: new EngineCore(withFunctions(native, fn)), seen }
}

/** A PDF of `bodies`, object 1 the catalog, with a classic cross-reference table. */
function pdfOf(bodies: readonly string[]): Uint8Array {
  const parts = ['%PDF-1.7\n']
  const offsets: number[] = []
  let length = parts[0]?.length ?? 0
  bodies.forEach((body, i) => {
    offsets.push(length)
    const piece = `${i + 1} 0 obj\n${body}\nendobj\n`
    parts.push(piece)
    length += piece.length
  })
  parts.push(
    `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`
  )
  return new Uint8Array(Buffer.from(parts.join(''), 'latin1'))
}

const CONTENT = 'BT /F1 12 Tf 72 700 Td (Words) Tj ET'

/** One page and a form of `fields` field dictionaries, the first objects after the page's. */
const formPdf = (fields: readonly string[], extra: readonly string[] = []): Uint8Array =>
  pdfOf([
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${fields
      .map((_, i) => `${i + 6} 0 R`)
      .join(' ')}] >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${CONTENT.length} >>\nstream\n${CONTENT}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...fields,
    ...extra,
  ])

/** More fields than the form's report reads: it refuses the form as too large. */
const tooMany = (): string[] =>
  Array.from({ length: 50_001 }, (_, i) => `<< /FT /Tx /T (f${i}) >>`)

const startsWith = (bytes: Uint8Array, start: Uint8Array): boolean =>
  bytes.length >= start.length && start.every((byte, i) => bytes[i] === byte)

const openable = (Object.keys(manifest) as FixtureName[]).filter(
  (name) => manifest[name].opens && !manifest[name].engine?.open
)

describe('the save mode chosen for a file', () => {
  test('is what the loaded form chose, for every fixture', async () => {
    const { core, seen } = await watched(true)
    const differs: string[] = []
    const signed: string[] = []
    for (const name of openable) {
      const { password } = manifest[name]
      const { id } = core.open(await fixtureBytes(name), password ? { password } : {})
      try {
        core.save(id, undefined)
      } catch {
        // A fixture that does not save still had its mode chosen.
      } finally {
        core.close(id)
      }
      const flag = seen.flags.pop()
      const loaded = seen.loaded.pop()
      expect(flag, name).toBeDefined()
      if (flag === INCREMENTAL) signed.push(name)
      if ((flag === INCREMENTAL) !== loaded) differs.push(name)
    }
    expect(differs).toEqual([])
    expect(signed).toEqual([
      'form-signed',
      'form-fieldmdp',
      'signed',
      'certified',
      'signed-encrypted',
      'redact-file-signed',
      'form-actions',
      'form-actions-encrypted',
    ])
    expect(openable.length).toBeGreaterThan(signed.length)
    // The comparison loaded the form; the save did not.
    expect(seen.loads).toBe(0)
    core.destroy()
  }, 300_000)

  test.each([
    ['a signature dictionary', '/V << /Type /Sig /Contents <00> >>', INCREMENTAL],
    ['a signature dictionary on its parent', '/Parent 7 0 R', INCREMENTAL],
    ['a list that holds a name', '/V [/a]', INCREMENTAL],
    ['a number', '/V 4', INCREMENTAL],
    ['no value', '', REWRITE],
    ['a lock and no value', '/Lock << /Action /All >>', REWRITE],
    ['text', '/V (signed)', REWRITE],
    ['a list of text', '/V [(a) (b)]', REWRITE],
  ])('a signature field with %s', async (_, entries, flag) => {
    const { core, seen } = await watched(true)
    const { id } = core.open(
      formPdf([
        `<< /FT /Sig /T (sig) ${entries} >>`,
        '<< /T (group) /V << /Type /Sig /Contents <00> >> >>',
      ])
    )
    core.save(id, undefined)
    core.close(id)
    expect(seen.flags).toEqual([flag])
    expect(seen.loaded).toEqual([flag === INCREMENTAL])
    core.destroy()
  })

  test('reads the report once for a document, and again after a write', async () => {
    const { core, seen } = await watched()
    const { id } = core.open(await fixtureBytes('signed'))
    core.save(id, undefined)
    core.save(id, undefined)
    expect(seen.reports).toBe(1)
    core.formFields(id)
    core.write(id, {})
    core.save(id, undefined)
    expect(seen.reports).toBe(3)
    core.close(id)

    // The report `formFields` reads serves the save after it.
    const again = core.open(await fixtureBytes('signed'))
    core.formFields(again.id)
    core.save(again.id, undefined)
    expect(seen.reports).toBe(4)
    core.close(again.id)
    expect(seen.flags).toEqual([INCREMENTAL, INCREMENTAL, INCREMENTAL, INCREMENTAL])
    expect(seen.loads).toBe(0)
    core.destroy()
  })

  test('a mode asked for reads no report', async () => {
    const { core, seen } = await watched()
    const { id } = core.open(await fixtureBytes('signed'))
    core.save(id, 'rewrite')
    core.save(id, 'incremental')
    core.close(id)
    expect(seen.flags).toEqual([REWRITE, INCREMENTAL])
    expect(seen.reports).toBe(0)
    core.destroy()
  })

  test.each([
    ['that the module does not give', () => ({ INK_Form: () => 0 })],
    [
      'that does not parse',
      (native: NativeModule) => ({
        INK_Form: (doc: number) => {
          const report = native.fn.INK_Form(doc)
          // The report's opening brace, turned into a bracket.
          native.HEAPU8[report] = 0x5b
          return report
        },
      }),
    ],
  ] as const)('a report %s keeps the bytes of the file', async (_, replace) => {
    const { core, seen } = await watched(false, replace)
    const bytes = await fixtureBytes('text-simple')
    const { id } = core.open(bytes)
    const saved = core.save(id, undefined)
    expect(seen.flags).toEqual([INCREMENTAL])
    expect(startsWith(saved, bytes)).toBe(true)
    // The engine goes on working.
    expect(core.pageInfo(id, 0).width).toBeGreaterThan(0)
    core.close(id)
    core.destroy()
  })
})

describe('a form whose report was cut short', () => {
  const SIGNED = '<< /FT /Sig /T (sig) /V << /Type /Sig /Contents <00> >> >>'
  /** Text longer than the report writes for one string. */
  const long = `(${'x'.repeat(1_200_000)})`
  /** Twelve fields, each with three texts of a megabyte in object `text`: more than a report holds. */
  const heavy = (text: number): string[] =>
    Array.from(
      { length: 12 },
      (_, i) => `<< /FT /Tx /T (f${i}) /V ${text} 0 R /DV ${text} 0 R /TU ${text} 0 R >>`
    )
  const megabyte = `(${'x'.repeat(1_000_000)})`

  /** Saves `bytes` and says what its report held, the save's flag and the loads of the form. */
  async function savedWith(bytes: Uint8Array) {
    const { core, seen } = await watched(true)
    const { id } = core.open(bytes)
    const form = core.formFields(id)
    core.save(id, undefined)
    core.save(id, undefined)
    core.close(id)
    core.destroy()
    // The second save asks nothing again.
    expect(seen.flags[1]).toBe(seen.flags[0])
    expect(seen.loaded[0]).toBe(seen.flags[0] === INCREMENTAL)
    return { form, flag: seen.flags[0], loads: seen.loads }
  }

  test('with every field listed and no signature is rewritten, as the loaded form says', async () => {
    const { form, flag, loads } = await savedWith(
      formPdf([`<< /FT /Tx /T (long) /V ${long} >>`, '<< /FT /Sig /T (empty) >>'])
    )
    expect([form.truncated, form.tooLarge, form.fields.length]).toEqual([true, false, 2])
    expect(flag).toBe(REWRITE)
    expect(loads).toBe(1)
  })

  test('with a signature among the fields listed keeps the bytes, loading nothing', async () => {
    const { form, flag, loads } = await savedWith(
      formPdf([`<< /FT /Tx /T (long) /V ${long} >>`, SIGNED])
    )
    expect([form.truncated, form.tooLarge, form.fields.length]).toEqual([true, false, 2])
    expect(flag).toBe(INCREMENTAL)
    expect(loads).toBe(0)
  })

  test.each([
    ['a signature', SIGNED, INCREMENTAL],
    ['an empty signature field', '<< /FT /Sig /T (sig) >>', REWRITE],
  ])(
    'with %s past the last field listed, the loaded form decides',
    async (_, last, mode) => {
      const fields = [...heavy(6 + 13), last]
      const { form, flag, loads } = await savedWith(formPdf(fields, [megabyte]))
      expect([form.truncated, form.tooLarge]).toEqual([true, false])
      expect(form.fields.length).toBeLessThan(fields.length)
      expect(form.fields.some((f) => f.kind === 'signature')).toBe(false)
      expect(flag).toBe(mode)
      expect(loads).toBe(1)
    }
  )
})

describe('a signed file', () => {
  test('is saved after a write with its bytes as they were', async () => {
    const { core, seen } = await watched()
    const bytes = await fixtureBytes('signed')
    const { id } = core.open(bytes)
    core.write(id, { fields: { name: { value: 'Ada' } } })
    const saved = core.save(id, undefined)
    core.close(id)
    expect(seen.flags).toEqual([INCREMENTAL])
    expect(saved.length).toBeGreaterThan(bytes.length)
    expect(startsWith(saved, bytes)).toBe(true)
    core.destroy()
  })
})

describe('a form too large to load', () => {
  let hostile: Uint8Array
  beforeAll(() => {
    hostile = formPdf(tooMany())
  })

  test('is saved without loading it, keeping the bytes of the file', async () => {
    const { core, seen } = await watched()
    const { id } = core.open(hostile)
    const started = Date.now()
    expect(core.formFields(id).tooLarge).toBe(true)
    core.write(id, {})
    const saved = core.save(id, undefined)
    const took = Date.now() - started
    core.close(id)
    expect(seen.loads).toBe(0)
    expect(seen.flags).toEqual([INCREMENTAL])
    expect(startsWith(saved, hostile)).toBe(true)
    expect(took).toBeLessThan(5000)
    core.destroy()
  }, 60_000)

  test('is redacted and saved without loading it', async () => {
    const { core, seen } = await watched()
    const { id } = core.open(hostile)
    const started = Date.now()
    core.redact(id, { marks: [] })
    const saved = core.save(id, undefined)
    const took = Date.now() - started
    core.close(id)
    expect(seen.loads).toBe(0)
    // A redacted document is rewritten whatever it holds, and no report is read for it.
    expect(seen.flags).toEqual([REWRITE])
    expect(seen.reports).toBe(0)
    expect(saved.length).toBeGreaterThan(0)
    expect(took).toBeLessThan(10_000)
    core.destroy()
  }, 60_000)
})
