/*
 * Writes the fixtures for form and annotation shapes the other fixtures leave untested into pdf/,
 * and their entries into manifest.json, keeping every other entry. Each file is written byte by
 * byte as plain text objects (no timestamp, no random id), so running it again writes the same
 * bytes.
 *
 *   pnpm --filter @inkbar/fixtures generate:form-edges
 *
 * `annot-direct` writes annotations as direct objects in /Annots, `form-tree` inherits a field's
 * attributes from a non-terminal ancestor, `form-rollover` has appearances with no normal state,
 * `script-page-only` runs JavaScript from a page's /AA and nowhere else, `form-values` holds
 * field values written in ways readers disagree on (/I beside /V, /V null, names in a value list,
 * Launch and GoToR files, an /Opt index as a value), `border-dashes` holds dash arrays a
 * reader may take or refuse, and `form-scripted-kinds` holds JavaScript on fields of every kind
 * and in every place a file holds it, and `form-scripted-parents` has scripts that name a parent
 * field. `barcode-kid` has a field with /PMD whose widget is a separate kid, `widget-own-value`
 * a radio group whose widgets each say their own /V, `toggle-two-states` a checkbox whose
 * on-state is written before its other, and `form-actions` (with an encrypted twin) buttons of
 * every action a form reads and a signature field with a /Lock.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { format, resolveConfig } from 'prettier'

import { AES_256, writeEncryptedTwin } from './encrypt-file'
import { manifestPath, out } from './generate-paths'

import type { FixtureMeta } from './index'
import type { FixtureName } from './urls'

/** A PDF of `bodies`, object n at bodies[n - 1], object 1 the catalog and object 2 the info. */
function buildPdf(bodies: string[]): Buffer {
  let text = '%PDF-1.7\n'
  const offsets: number[] = []
  bodies.forEach((body, i) => {
    offsets.push(text.length)
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = text.length
  text += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`
  text += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R /Info 2 0 R >>\n`
  text += `startxref\n${xref}\n%%EOF\n`
  return Buffer.from(text, 'latin1')
}

const stream = (data: string, dict = '') =>
  `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`

const HELVETICA =
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'

const INFO = '<< /Title (Form edge fixture) /Producer (Inkbar fixtures) >>'

const entries: Partial<Record<FixtureName, FixtureMeta>> = {}

function write(name: FixtureName, bytes: Buffer, meta: Omit<FixtureMeta, 'file'>) {
  writeFileSync(join(out, `${name}.pdf`), bytes)
  entries[name] = { file: `${name}.pdf`, ...meta }
}

/** The text of the page: one Helvetica line per entry, from the top down. */
const label = (lines: string[]) =>
  lines
    .map((line, i) => `BT /F1 12 Tf 72 ${760 - i * 20} Td (${line}) Tj ET`)
    .join('\n') + '\n'

/*
 * Object numbers in every file: 1 catalog, 2 info, 3 page tree, 4 page, 5 contents, 6 Helvetica,
 * then the rest.
 */
const page = (extra: string) =>
  `<< /Type /Page /Parent 3 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> ${extra} >>`
const PAGES = '<< /Type /Pages /Kids [4 0 R] /Count 1 >>'

function writeAnnotDirect() {
  write(
    'annot-direct',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R >>',
      INFO,
      PAGES,
      page(
        '/Annots [7 0 R << /Type /Annot /Subtype /Square /NM (direct-square) /Rect [72 600 172 650] /C [0 0 1] /Contents (A Square written inline) /F 4 /AP << /N 9 0 R >> >> << /Type /Annot /Subtype /Highlight /NM (direct-highlight) /Rect [72 540 272 560] /QuadPoints [72 560 272 560 72 540 272 540] /C [1 1 0] /Contents (A Highlight written inline) /F 4 /AP << /N 10 0 R >> >>]'
      ),
      stream(label(['Indirect Square above, direct Square and direct Highlight below'])),
      HELVETICA,
      '<< /Type /Annot /Subtype /Square /NM (indirect-square) /Rect [72 700 172 750] /C [1 0 0] /Contents (An indirect Square) /F 4 /AP << /N 8 0 R >> >>',
      stream(
        '1 0 0 RG 1 w 0.5 0.5 99 49 re S',
        '/Type /XObject /Subtype /Form /BBox [0 0 100 50]'
      ),
      stream(
        '0 0 1 RG 1 w 0.5 0.5 99 49 re S',
        '/Type /XObject /Subtype /Form /BBox [0 0 100 50]'
      ),
      stream(
        '1 1 0 rg 0 0 200 20 re f',
        '/Type /XObject /Subtype /Form /BBox [0 0 200 20]'
      ),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'One page whose /Annots holds three annotations in this order: indirect-square (a Square, an indirect object), direct-square (a Square written as a dictionary inline in the array) and direct-highlight (a Highlight written inline, with /QuadPoints), each with a normal appearance stream',
      annotations: { Square: 2, Highlight: 1 },
    }
  )
}

function writeFormTree() {
  // group (text, multiline, /DA, /V) > sub > a and b. a holds only /T, /Parent and its widget keys;
  // b says its own /V.
  const widget = (title: string, rect: string, ap: number, own = '') =>
    `<< /Type /Annot /Subtype /Widget /T (${title}) /Parent 9 0 R /P 4 0 R /Rect ${rect} /F 4 /AP << /N ${ap} 0 R >> ${own} >>`
  // The look of the value in the inherited /DA (/Helv 12 Tf 0 g), in a 300 by 60 box.
  const look = (text: string) =>
    stream(
      `/Tx BMC q BT /Helv 12 Tf 0 g 2 44 Td (${text}) Tj ET Q EMC`,
      '/Type /XObject /Subtype /Form /BBox [0 0 300 60] /Resources << /Font << /Helv 6 0 R >> >>'
    )
  write(
    'form-tree',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R] /DR << /Font << /Helv 6 0 R >> >> >> >>',
      INFO,
      PAGES,
      page('/Annots [8 0 R 10 0 R]'),
      stream(
        label(['Two fields inherit their type, flags, default appearance and value'])
      ),
      HELVETICA,
      '<< /T (group) /Kids [9 0 R] /FT /Tx /Ff 4096 /DA (/Helv 12 Tf 0 g) /V (inherited text) >>',
      widget('a', '[72 640 372 700]', 11),
      '<< /T (sub) /Parent 7 0 R /Kids [8 0 R 10 0 R] >>',
      widget('b', '[72 560 372 620]', 12, '/V (its own text)'),
      look('inherited text'),
      look('its own text'),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'A field tree three levels deep: group (a non-terminal with /FT /Tx, /Ff 4096 for multiline, /DA and /V (inherited text)), its child sub (a non-terminal with only /T and /Kids) and two terminal widgets under sub, a and b, each with a normal appearance stream showing its value. a has none of /FT, /Ff, /DA or /V and inherits all four from group, two levels up; b inherits /FT, /Ff and /DA the same way but has its own /V (its own text). The fields are group.sub.a and group.sub.b',
      annotations: { Widget: 2 },
    }
  )
}

function writeFormRollover() {
  const box = 'BBox [0 0 100 30]'
  const appearance = (draw: string) =>
    stream(draw, `/Type /XObject /Subtype /Form /${box}`)
  write(
    'form-rollover',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R 8 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 12 Tf 0 g) >> >>',
      INFO,
      PAGES,
      page('/Annots [7 0 R 8 0 R]'),
      stream(
        label([
          'A push button with rollover and down looks only, a checkbox with no Off look',
        ])
      ),
      HELVETICA,
      '<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (go) /P 4 0 R /Rect [72 680 172 710] /F 4 /AP << /R 9 0 R /D 10 0 R >> >>',
      '<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree) /P 4 0 R /Rect [72 620 102 650] /F 4 /V /Yes#20No /AS /Yes#20No /AP << /N << /Yes#20No 11 0 R >> >> >>',
      appearance('0.8 g 0 0 100 30 re f'),
      appearance('0.4 g 0 0 100 30 re f'),
      stream('0 g 4 4 22 22 re f', '/Type /XObject /Subtype /Form /BBox [0 0 30 30]'),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'Two button widgets. go is a push button (/Ff 65536) whose /AP has /R (rollover) and /D (down) streams and no /N. agree is a checkbox whose /AP /N holds one stream, for the on-state named Yes No (written /Yes#20No) and no Off stream; its /V and /AS are /Yes#20No',
      annotations: { Widget: 2 },
    }
  )
}

function writeScriptPageOnly() {
  write(
    'script-page-only',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R >>',
      INFO,
      PAGES,
      page("/AA << /O << /S /JavaScript /JS (app.alert\\('page opened'\\)) >> >>"),
      stream(label(['The only script is the open action of this page'])),
      HELVETICA,
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        "No document-level script, no /OpenAction, no form: the one page's /AA /O holds a JavaScript action (app.alert('page opened')). PDF.js reports no script for a file like this, as its check for scripts ignores page actions",
    }
  )
}

/** A form XObject of `width` by `height` drawing `draw`, with Helvetica as /Helv. */
const look = (width: number, height: number, draw: string) =>
  stream(
    draw,
    `/Type /XObject /Subtype /Form /BBox [0 0 ${width} ${height}] /Resources << /Font << /Helv 6 0 R >> >>`
  )

/** A grey box with a black outline and `text` in it, `width` by `height`. */
const boxLook = (width: number, height: number, text = '') =>
  look(
    width,
    height,
    `0.9 g 0 0 ${width} ${height} re f 0 G 1 w 0.5 0.5 ${width - 1} ${height - 1} re S` +
      (text ? ` BT /Helv 10 Tf 0 g 4 ${height / 2 - 3} Td (${text}) Tj ET` : '')
  )

function writeFormValues() {
  // Objects 7 to 16 are the field widgets, in this order, with their looks at 17 to 26; 27 to 29
  // are a list field with a separate widget kid and its look.
  const widget = (rect: string, ap: number, keys: string) =>
    `<< /Type /Annot /Subtype /Widget /P 4 0 R /Rect ${rect} /F 4 /AP << /N ${ap} 0 R >> ${keys} >>`
  const row = (i: number) => `[72 ${700 - i * 50} 272 ${730 - i * 50}]`
  write(
    'form-values',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R 27 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 10 Tf 0 g) >> >>',
      INFO,
      PAGES,
      page(
        '/Annots [7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 16 0 R 28 0 R]'
      ),
      stream(label(['Field values written in ways readers disagree on'])),
      HELVETICA,
      // 7: a multi-select list whose /I names b and c while /V says a.
      widget(
        row(0),
        17,
        '/FT /Ch /T (listbox) /Ff 2097152 /Opt [(a) (b) (c)] /V (a) /I [1 2]'
      ),
      // 8: a combo whose /I names z while /V says x.
      widget(
        row(1),
        18,
        '/FT /Ch /T (combo) /Ff 131072 /Opt [(x) (y) (z)] /V (x) /I [2]'
      ),
      // 9 and 10: a /V written as null, and no /V, each beside a /DV.
      widget(row(2), 19, '/FT /Tx /T (nulled) /V null /DV (default text)'),
      widget(row(3), 20, '/FT /Tx /T (unset) /DV (default text)'),
      // 11: a multi-select list whose /V holds a name and a string.
      widget(
        row(4),
        21,
        '/FT /Ch /T (names) /Ff 2097152 /Opt [(Alpha) (beta)] /V [/Alpha (beta)]'
      ),
      // 12 to 14: push buttons that launch a file, open one remotely, and launch a local path.
      widget(
        row(5),
        22,
        '/FT /Btn /Ff 65536 /T (launch) /A << /S /Launch /F (https://example.com/launch.pdf) >>'
      ),
      widget(
        row(6),
        23,
        '/FT /Btn /Ff 65536 /T (remote) /A << /S /GoToR /F << /Type /Filespec /F (other.pdf) /UF (ftp://example.com/other.pdf) >> >>'
      ),
      widget(
        row(7),
        24,
        '/FT /Btn /Ff 65536 /T (local) /A << /S /Launch /F (file:///usr/bin/app) >>'
      ),
      // 15 and 16: a checkbox field with /Opt and one widget; its /DV (2) is an /Opt index.
      '<< /FT /Btn /T (consent) /Opt [(Agreed) (Declined) (Maybe)] /V /Yes /DV (2) /Kids [16 0 R] >>',
      `<< /Type /Annot /Subtype /Widget /Parent 15 0 R /P 4 0 R /Rect [72 300 102 330] /F 4 /AS /Yes /AP << /N << /Yes 25 0 R /Off 26 0 R >> >> >>`,
      boxLook(200, 30, 'b, c'),
      boxLook(200, 30, 'z'),
      boxLook(200, 30),
      boxLook(200, 30, 'default text'),
      boxLook(200, 30, 'Alpha, beta'),
      boxLook(200, 30, 'Launch'),
      boxLook(200, 30, 'Remote'),
      boxLook(200, 30, 'Local'),
      look(30, 30, '0.9 g 0 0 30 30 re f 0 g 6 6 18 18 re f'),
      look(30, 30, '0.9 g 0 0 30 30 re f'),
      // 27 and 28: a multi-select list whose /I [2] is on the field and whose widget is a
      // separate kid without one, while /V says p.
      '<< /FT /Ch /T (kidlist) /Ff 2097152 /Opt [(p) (q) (r)] /V (p) /I [2] /Kids [28 0 R] >>',
      widget('[300 300 500 330]', 29, '/Parent 27 0 R'),
      boxLook(200, 30, 'p'),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'Fields with explicit normal appearances whose values are written in ways readers disagree on. listbox (multi-select, /Opt a b c) has /V (a) and /I [1 2]; combo (/Opt x y z) has /V (x) and /I [2]. nulled is a text field with /V null and /DV (default text); unset has the same /DV and no /V. names is a multi-select list whose /V is [/Alpha (beta)]. launch is a push button with /A /Launch /F (https://example.com/launch.pdf), remote one with /A /GoToR whose /F is a file specification (/F other.pdf, /UF ftp://example.com/other.pdf), local one with /A /Launch /F (file:///usr/bin/app). consent is a checkbox field with /Opt [Agreed Declined Maybe], /V /Yes, /DV (2) and one widget with Yes and Off states. kidlist is a multi-select list field with /Opt [p q r], /V (p) and /I [2] on the field dictionary, and one widget that is a separate kid with no /I',
      annotations: { Widget: 10 },
    }
  )
}

/** A widget's look: a box with a name's initial, as a normal appearance. */
const box = (w: number, h: number, ops = '') =>
  stream(ops, `/Type /XObject /Subtype /Form /BBox [0 0 ${w} ${h}]`)

function writeBarcodeKid() {
  // 7: the field, with /PMD on it; 8: its one widget, a separate kid.
  write(
    'barcode-kid',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 12 Tf 0 g) >> >>',
      INFO,
      PAGES,
      page('/Annots [8 0 R]'),
      stream(label(['A barcode field whose widget is a separate kid'])),
      HELVETICA,
      '<< /FT /Tx /T (barcode) /PMD << /Version 1 /Symbology /QRCode /Quiet 4 >> /Kids [8 0 R] >>',
      '<< /Type /Annot /Subtype /Widget /Parent 7 0 R /P 4 0 R /Rect [72 640 272 700] /F 4 /AP << /N 9 0 R >> >>',
      box(200, 60, '0.9 g 0 0 200 60 re f 0 g 4 4 52 52 re f'),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'A text field "barcode" with /PMD on the field dictionary and its one widget a separate kid with no /PMD of its own, so a reader asking the widget must look along /Parent',
      annotations: { Widget: 1 },
    }
  )
}

function writeWidgetOwnValue() {
  // 7: the radio group, /V /one; 8 to 10: its widgets, each with a /V of its own.
  const kid = (rect: string, on: string, own: string, n: number, state: string) =>
    `<< /Type /Annot /Subtype /Widget /Parent 7 0 R /P 4 0 R /Rect ${rect} /F 4 /V /${own} /AS /${state} /AP << /N << /${on} ${n} 0 R /Off ${n + 1} 0 R >> >> >>`
  write(
    'widget-own-value',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R] /DR << /Font << /Helv 6 0 R >> >> >> >>',
      INFO,
      PAGES,
      page('/Annots [8 0 R 9 0 R 10 0 R]'),
      stream(label(['A radio group whose widgets each carry their own value'])),
      HELVETICA,
      '<< /FT /Btn /Ff 49152 /T (choice) /V /one /Kids [8 0 R 9 0 R 10 0 R] >>',
      kid('[72 680 92 700]', 'one', 'two', 11, 'one'),
      kid('[72 650 92 670]', 'two', 'three', 13, 'Off'),
      kid('[72 620 92 640]', 'three', 'four', 15, 'Off'),
      box(20, 20, '0 g 4 4 12 12 re f'),
      box(20, 20),
      box(20, 20, '0 g 4 4 12 12 re f'),
      box(20, 20),
      box(20, 20, '0 g 4 4 12 12 re f'),
      box(20, 20),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'A radio group "choice" with /V /one whose three widgets are its kids, with on-states one, two and three, each carrying its own /V (/two, /three, /four) that differs from the group\'s; the first is selected',
      annotations: { Widget: 3 },
    }
  )
}

function writeToggleTwoStates() {
  // The /AP /N dictionary is written by hand, /Zed before /Alpha, then /Off.
  write(
    'toggle-two-states',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R] /DR << /Font << /Helv 6 0 R >> >> >> >>',
      INFO,
      PAGES,
      page('/Annots [7 0 R]'),
      stream(label(['A checkbox with two on-states, Zed written first'])),
      HELVETICA,
      '<< /Type /Annot /Subtype /Widget /FT /Btn /T (toggle) /Rect [72 680 92 700] /P 4 0 R /F 4 /V /Alpha /DV /Off /AS /Alpha /AP << /N << /Zed 8 0 R /Alpha 9 0 R /Off 10 0 R >> >> >>',
      box(20, 20, '0 g 2 2 16 16 re f'),
      box(20, 20, '0 g 4 4 12 12 re f'),
      box(20, 20),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'A checkbox "toggle" (value /Alpha) whose /AP /N dictionary is written /Zed, /Alpha, /Off, so the first on-state in the bytes is Zed and the first in name order is Alpha',
      annotations: { Widget: 1 },
    }
  )
}

function writeFormActions() {
  const btn = (name: string, rect: string, action: string) =>
    `<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (${name}) /Rect ${rect} /P 4 0 R /F 4 /MK << /CA (${name}) /BG [0.9 0.9 0.9] /BC [0 0 0] >> /DA (/Helv 10 Tf 0 g) ${action} >>`
  const bytes = buildPdf([
    // 1: the catalog, with a name tree of destinations (chapter-2 is on page 2).
    '<< /Type /Catalog /Pages 3 0 R /Names << /Dests << /Names [(chapter-2) [7 0 R /Fit]] >> >> /AcroForm << /Fields [9 0 R 10 0 R 11 0 R 12 0 R 16 0 R 17 0 R 18 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 12 Tf 0 g) /SigFlags 1 >> >>',
    INFO,
    '<< /Type /Pages /Kids [4 0 R 7 0 R] /Count 2 >>',
    // 4 and 5: page 1 and its contents; 6: Helvetica; 7 and 8: page 2 and its contents.
    page('/Annots [9 0 R 10 0 R 11 0 R 12 0 R 16 0 R 17 0 R 18 0 R]'),
    stream(label(['Buttons with every action a form reads, and a locked field'])),
    HELVETICA,
    '<< /Type /Page /Parent 3 0 R /MediaBox [0 0 595 842] /Contents 8 0 R /Resources << /Font << /F1 6 0 R >> >> >>',
    stream(label(['Page 2'])),
    // 9: a submit whose /F is a file specification with a /UF that differs from its /F.
    btn(
      'submit',
      '[72 700 192 724]',
      '/A << /S /SubmitForm /F << /Type /Filespec /FS /URL /F (https://example.com/submit) /UF (https://example.com/submit-uf) >> /Fields [(amount)] /Flags 4 >>'
    ),
    // 10: a GoTo by named destination.
    btn('goto-named', '[72 660 192 684]', '/A << /S /GoTo /D (chapter-2) >>'),
    // 11: a GoTo by page reference.
    btn('goto-page', '[72 620 192 644]', '/A << /S /GoTo /D [7 0 R /Fit] >>'),
    // 12: a GoTo whose /Next chain is three deep: a URI, a Named action, then a ResetForm.
    btn('chain', '[72 580 192 604]', '/A << /S /GoTo /D [7 0 R /Fit] /Next 13 0 R >>'),
    '<< /S /URI /URI (https://example.com/next) /Next 14 0 R >>',
    '<< /S /Named /N /NextPage /Next 15 0 R >>',
    '<< /S /ResetForm /Fields [(memo)] /Flags 1 >>',
    // 16 and 17: the text fields the actions and the lock name.
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (amount) /Rect [72 520 272 544] /P 4 0 R /F 4 /MK << /BC [0 0 0] >> >>',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (memo) /Rect [72 480 272 504] /P 4 0 R /F 4 /MK << /BC [0 0 0] >> >>',
    // 18: a signed field that locks amount, and 19 its signature.
    '<< /Type /Annot /Subtype /Widget /FT /Sig /T (approved) /Rect [72 400 272 440] /P 4 0 R /F 4 /V 19 0 R /Lock << /Type /SigFieldLock /Action /Include /Fields [(amount)] >> >>',
    `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 1000 9000 1000] /Contents <${'0'.repeat(512)}> >>`,
  ])
  const meta = {
    pages: 2,
    opens: true,
    annotations: { Widget: 7 },
  }
  write('form-actions', bytes, {
    ...meta,
    describes:
      'Two pages and seven fields. submit is a push button with a SubmitForm whose /F is a file specification with a /F and a different /UF, /Fields [amount] and /Flags 4; goto-named a GoTo to the named destination chapter-2 (page 2, in the /Names /Dests tree); goto-page a GoTo to page 2 by page reference; chain a GoTo whose /Next chain is three deep: a URI, a Named NextPage, then a ResetForm of memo. amount and memo are text fields. approved is a signature field holding a signature and a /Lock with /Action /Include and /Fields [amount]',
  })
  writeEncryptedTwin(join(out, 'form-actions-encrypted.pdf'), bytes, AES_256)
  entries['form-actions-encrypted'] = {
    file: 'form-actions-encrypted.pdf',
    ...meta,
    password: 'inkbar',
    describes:
      'form-actions AES-256 encrypted by qpdf, user password "inkbar" and owner password "owner-secret"',
  }
}

function writeScriptedKinds() {
  /** A JavaScript action, `rest` its other entries. */
  const js = (source: string, rest = '') => `<< /S /JavaScript /JS (${source}) ${rest}>>`
  const row = (i: number, width = 200) =>
    `[72 ${700 - i * 45} ${72 + width} ${725 - i * 45}]`
  // Objects 7 on are the fields and widgets in this order; the looks of the toggles are 28 and 29,
  // and every other widget shows the box at 30.
  const at = (rect: string, look = '/AP << /N 30 0 R >>') =>
    `/P 4 0 R /Rect ${rect} /F 4 ${look}`
  const on = (state: string) => `/AP << /N << /${state} 28 0 R /Off 29 0 R >> >>`
  write(
    'form-scripted-kinds',
    buildPdf([
      // 1: the catalog, with document scripts (alpha's action has a /Next), an open action with a
      // /Next, and document actions.
      `<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 12 0 R 15 0 R 18 0 R 21 0 R 22 0 R 24 0 R 31 0 R 33 0 R 35 0 R 38 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 10 Tf 0 g) /CO [7 0 R 22 0 R 12 0 R] >> /Names << /JavaScript << /Names [(alpha) 25 0 R (beta) 26 0 R] >> >> /OpenAction 27 0 R /AA << /WC ${js('var closing = true;')} /WS ${js('var saving = true;')} /DP ${js('var printed = true;')} >> >>`,
      INFO,
      PAGES,
      page(
        `/Annots [7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 13 0 R 14 0 R 16 0 R 17 0 R 19 0 R 20 0 R 21 0 R 23 0 R 24 0 R 32 0 R 34 0 R 36 0 R 37 0 R 38 0 R] /AA << /O ${js("var pageOpened = 'yes';")} /C ${js('var pageClosed = true;')} >>`
      ),
      stream(label(['Fields of every kind with scripts, and scripts of every place'])),
      HELVETICA,
      // 7: a comb text field with keystroke, format, validate (with white space around it) and
      // calculate scripts.
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T (amount) /Ff 16777216 /MaxLen 6 ${at(row(0))} /AA << /K ${js('AFNumber_Keystroke(0, 0, 0, 0, "", true)')} /F ${js('AFNumber_Format(0, 0, 0, 0, "", true)')} /V ${js('  event.rc = event.value < 1000000;  ')} /C ${js('event.value = 7')} >> >>`,
      // 8: a time field, by the number of a standard format.
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T (start) ${at(row(1))} /AA << /K ${js('AFTime_Keystroke(2);')} /F ${js('AFTime_Format(2);')} >> >>`,
      // 9: a date field with a format script and no keystroke script.
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T (due) ${at(row(2))} /AA << /F ${js('AFDate_FormatEx("mmm d, yyyy");')} >> >>`,
      // 10: a combo box with keystroke and validate scripts.
      `<< /Type /Annot /Subtype /Widget /FT /Ch /T (size) /Ff 131072 /Opt [(S) (M) (L)] /V (M) ${at(row(3))} /AA << /K ${js('event.rc = true')} /V ${js("event.rc = event.value != 'L'")} >> >>`,
      // 11: a multi-select list with export and display values and a focus script.
      `<< /Type /Annot /Subtype /Widget /FT /Ch /T (colours) /Ff 2097152 /Opt [[(r) (Red)] [(g) (Green)] [(b) (Blue)]] /V [(r) (g)] ${at(row(4))} /AA << /Fo ${js('var focused = true')} >> >>`,
      // 12 to 14: a multiline text field with a blur script and two widgets, the second with a
      // focus script of its own.
      `<< /FT /Tx /T (note) /Ff 4096 /V (two places) /Kids [13 0 R 14 0 R] /AA << /Bl ${js('var blurred = true')} >> >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 12 0 R ${at(row(5))} >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 12 0 R ${at('[300 475 400 500]')} /AA << /Fo ${js('var noteFocused = true')} >> >>`,
      // 15 to 17: a radio group whose /Kids lists the b widget before the a widget, which /Annots
      // lists first; b has a mouse-up script.
      `<< /FT /Btn /T (pick) /Ff 49152 /V /b /Kids [17 0 R 16 0 R] >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 15 0 R ${at('[72 430 92 450]', '')} /AS /Off ${on('a')} >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 15 0 R ${at('[102 430 122 450]', '')} /AS /b ${on('b')} /AA << /U ${js('var pickedB = true')} >> >>`,
      // 18 to 20: a checkbox field with two widgets of different on-states, y with a mouse-down
      // script.
      `<< /FT /Btn /T (extras) /V /x /Kids [19 0 R 20 0 R] >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 18 0 R ${at('[72 385 92 405]', '')} /AS /x ${on('x')} >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 18 0 R ${at('[102 385 122 405]', '')} /AS /Off ${on('y')} /AA << /D ${js('var pressedY = true')} >> >>`,
      // 21: a signature field.
      `<< /Type /Annot /Subtype /Widget /FT /Sig /T (sig) ${at(row(7))} >>`,
      // 22 and 23: a non-terminal field over a text field with a keystroke script.
      `<< /T (person) /Kids [23 0 R] >>`,
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T (first) /Parent 22 0 R ${at(row(8))} /AA << /K ${js('event.change = event.change.toUpperCase()')} >> >>`,
      // 24: a push button whose JavaScript action has a /Next, and a page-open script.
      `<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (go) ${at(row(9, 100))} /A ${js("app.alert('go')", `/Next ${js('var went = true')}`)} /AA << /PO ${js('var shown = true')} >> >>`,
      // 25 and 26: the document scripts; alpha's action has a /Next, beta has white space.
      js('var alpha = 1;', `/Next ${js('var alphaNext = 1;')}`),
      js('  var beta = 2;  '),
      // 27: the open action, with a /Next.
      js('var started = true;', `/Next ${js('var startedNext = true;')}`),
      look(20, 20, '0 g 4 4 12 12 re f'),
      look(20, 20, '0 G 0.5 0.5 19 19 re S'),
      boxLook(200, 25),
      // 31 to 34: two fields both named twin, each a dictionary over one widget, with a keystroke
      // and a format script.
      `<< /FT /Tx /T (twin) /Kids [32 0 R] /AA << /K ${js('var firstTwin = true')} >> >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 31 0 R ${at('[300 655 400 680]')} >>`,
      `<< /FT /Tx /T (twin) /Kids [34 0 R] /AA << /F ${js('var secondTwin = true')} >> >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 33 0 R ${at('[300 610 400 635]')} >>`,
      // 35 to 37: a checkbox field (/V q) whose /Kids lists its unchecked widget r before its
      // checked widget q, the other way round from /Annots.
      `<< /FT /Btn /T (flags) /V /q /Kids [37 0 R 36 0 R] >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 35 0 R ${at('[300 385 320 405]', '')} /AS /q ${on('q')} /AA << /U ${js('var flagged = true')} >> >>`,
      `<< /Type /Annot /Subtype /Widget /Parent 35 0 R ${at('[330 385 350 405]', '')} /AS /Off ${on('r')} >>`,
      // 38: a date field whose one Format action has a date /Next, and no keystroke script.
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T (stamp) ${at('[300 565 400 590]')} /AA << /F ${js('AFDate_FormatEx("dd/mm/yyyy");', `/Next ${js('AFDate_FormatEx("mm/dd/yyyy");')}`)} >> >>`,
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'Form fields of every kind with JavaScript, and scripts in every place a file holds them; every widget has a normal appearance stream. amount is a comb text field (/MaxLen 6) with keystroke, format, validate (written with white space around it) and calculate scripts; start a time field with AFTime_Keystroke(2) and AFTime_Format(2); due a date field with only AFDate_FormatEx("mmm d, yyyy"). size is a combo (/Opt S M L, /V M) with keystroke and validate scripts; colours a multi-select list with export and display values, /V [r g] and a focus script. note is a multiline text field with a blur script on the field and two widgets, the second with a focus script of its own. pick is a radio group (/V b) whose /Kids lists its b widget before its a widget, the other way round from /Annots, with a mouse-up script on b; extras a checkbox field (/V x) with widgets of on-states x and y, a mouse-down script on y. sig is a signature field. person is a non-terminal field over person.first, a text field with a keystroke script. go is a push button whose JavaScript action has a JavaScript /Next and whose widget has a page-open script. The document has scripts alpha (its action with a JavaScript /Next) and beta (written with white space around it), an open action with a JavaScript /Next, will-close, will-save and did-print actions, and /CO [amount person note]. The page has open and close scripts. twin is two fields of that one name, each a dictionary over one widget, the first with a keystroke script and the second with a format script. flags is a checkbox field (/V q) whose /Kids lists its unchecked widget (on-state r) before its checked one (q), the other way round from /Annots, with a mouse-up script on q. stamp is a date field whose one Format action has a date /Next and which has no keystroke script',
      annotations: { Widget: 19 },
    }
  )
}

function writeScriptedParents() {
  /** A JavaScript action. */
  const js = (source: string) => `<< /S /JavaScript /JS (${source}) >>`
  /** A widget with `keys` in row `i`, its look at object `ap`. */
  const widget = (keys: string, i: number, ap: number) =>
    `<< /Type /Annot /Subtype /Widget ${keys} /P 4 0 R /Rect [72 ${700 - i * 45} 272 ${725 - i * 45}] /F 4 /AP << /N ${ap} 0 R >> >>`
  const radio = (x: number, state: string, as: string) =>
    `<< /Type /Annot /Subtype /Widget /Parent 14 0 R /P 4 0 R /Rect [${x} 430 ${x + 20} 450] /F 4 /AS /${as} /AP << /N << /${state} 22 0 R /Off 23 0 R >> >> >>`
  write(
    'form-scripted-parents',
    buildPdf([
      // 1: the catalog. /CO names the parent before count. PDF.js's sandbox gives a name with no
      // widget object no `send`, so unpatched it throws on reaching total in `runCalculate`,
      // which ends the loop over /CO and leaves count uncalculated.
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [7 0 R 12 0 R 13 0 R 14 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 10 Tf 0 g) /CO [12 0 R 7 0 R 13 0 R] >> >>',
      INFO,
      PAGES,
      page('/Annots [8 0 R 9 0 R 11 0 R 12 0 R 13 0 R 15 0 R 16 0 R]'),
      stream(label(['A parent field over three text fields, summed by name'])),
      HELVETICA,
      // 7: total, a parent with its own /P, /MK and focus script over a, b and the parent more.
      `<< /T (total) /Kids [8 0 R 9 0 R 10 0 R] /P 4 0 R /MK << /BC [1 0 0] /BG [0 0 1] >> /AA << /Fo ${js('var totalFocused = true;')} >> >>`,
      widget('/FT /Tx /T (a) /Parent 7 0 R /V (1)', 0, 17),
      widget('/FT /Tx /T (b) /Parent 7 0 R /V (2)', 1, 18),
      // 10 and 11: more, a parent inside total, over c.
      '<< /T (more) /Parent 7 0 R /Kids [11 0 R] >>',
      widget('/FT /Tx /T (c) /Parent 10 0 R /V (3)', 2, 19),
      // 12: sum adds up the fields under total, by the parent's name.
      widget(
        `/FT /Tx /T (sum) /V (6) /AA << /C ${js('AFSimple_Calculate("SUM", new Array("total"));')} >>`,
        3,
        20
      ),
      // 13: count gives the number of fields under total.
      widget(
        `/FT /Tx /T (count) /V (0) /AA << /C ${js('event.value = this.getField("total").getArray().length;')} >>`,
        4,
        21
      ),
      // 14 to 16: choice, a radio parent over its x and y widgets.
      '<< /FT /Btn /Ff 49152 /T (choice) /V /x /Kids [15 0 R 16 0 R] >>',
      radio(72, 'x', 'x'),
      radio(102, 'y', 'Off'),
      boxLook(200, 25, '1'),
      boxLook(200, 25, '2'),
      boxLook(200, 25, '3'),
      boxLook(200, 25, '6'),
      boxLook(200, 25, '0'),
      look(20, 20, '0 g 4 4 12 12 re f'),
      look(20, 20, '0 G 0.5 0.5 19 19 re S'),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'A parent field and the scripts that name it; every widget has a normal appearance stream. total is a non-terminal field with its own /P, /MK (/BC red, /BG blue) and a focus script, over the text fields total.a (/V 1) and total.b (/V 2) and the non-terminal total.more over total.more.c (/V 3). sum (/V 6) calculates AFSimple_Calculate("SUM", new Array("total")); count (/V 0) calculates this.getField("total").getArray().length. /CO is [sum total count], naming the parent before count. choice is a radio parent (/V x) over widgets with on-states x and y',
      annotations: { Widget: 7 },
    }
  )
}

function writeBorderDashes() {
  const square = (y: number, ap: number, keys: string) =>
    `<< /Type /Annot /Subtype /Square /Rect [72 ${y} 172 ${y + 50}] /C [0 0 1] /F 4 /AP << /N ${ap} 0 R >> ${keys} >>`
  const field = (y: number, ap: number, name: string, keys: string) =>
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /P 4 0 R /Rect [300 ${y} 500 ${y + 30}] /F 4 /AP << /N ${ap} 0 R >> ${keys} >>`
  const squareLook = look(100, 50, '0 0 1 RG 1 w 0.5 0.5 99 49 re S')
  write(
    'border-dashes',
    buildPdf([
      '<< /Type /Catalog /Pages 3 0 R /AcroForm << /Fields [11 0 R 12 0 R 13 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 10 Tf 0 g) >> >>',
      INFO,
      PAGES,
      page('/Annots [7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 12 0 R 13 0 R]'),
      stream(
        label(['Squares on the left and text fields on the right, with dashed borders'])
      ),
      HELVETICA,
      // 7 to 10: Squares with a /BS dash, a /Border dash, and two dashes a reader refuses.
      square(650, 14, '/BS << /W 2 /S /D /D [3 2] >>'),
      square(570, 15, '/Border [0 0 1 [4 2]]'),
      square(490, 16, '/BS << /W 2 /S /D /D [-1 2] >>'),
      square(410, 17, '/Border [0 0 1 [0 0]]'),
      // 11 to 13: text fields with the same three kinds of dash.
      field(650, 18, 'bs-dash', '/BS << /W 1 /S /D /D [3 2] >>'),
      field(570, 19, 'border-dash', '/Border [0 0 2 [4 2]]'),
      field(490, 20, 'bad-dash', '/BS << /W 1 /D [-3] >>'),
      squareLook,
      squareLook,
      squareLook,
      squareLook,
      boxLook(200, 30),
      boxLook(200, 30),
      boxLook(200, 30),
    ]),
    {
      pages: 1,
      opens: true,
      describes:
        'Four Squares and three text field widgets, each with a normal appearance stream. The Squares have, from the top, /BS << /W 2 /S /D /D [3 2] >>, /Border [0 0 1 [4 2]], /BS << /W 2 /S /D /D [-1 2] >> (a negative dash) and /Border [0 0 1 [0 0]] (an all-zero dash). The fields are bs-dash (/BS << /W 1 /S /D /D [3 2] >>), border-dash (/Border [0 0 2 [4 2]]) and bad-dash (/BS << /W 1 /D [-3] >>)',
      annotations: { Square: 4, Widget: 3 },
    }
  )
}

writeAnnotDirect()
writeFormTree()
writeFormRollover()
writeScriptPageOnly()
writeFormValues()
writeBorderDashes()
writeScriptedKinds()
writeScriptedParents()
writeBarcodeKid()
writeWidgetOwnValue()
writeToggleTwoStates()
writeFormActions()

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<
  string,
  FixtureMeta
>
writeFileSync(
  manifestPath,
  await format(JSON.stringify({ ...manifest, ...entries }, null, 2), {
    ...(await resolveConfig(manifestPath)),
    filepath: manifestPath,
  })
)
console.log(`wrote ${Object.keys(entries).length} form edge fixtures`)
