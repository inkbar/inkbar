# @inkbar/comparison

Draws the same pages with several PDF renderers and checks where they agree. Private: never published.

Two sets of files are drawn. The fixtures set is Inkbar's opening fixtures, every file `fixtures/manifest.json` marks as opening, passwords included. The outside set is the files `corpus.json` lists, fetched into `.corpus/` by `pnpm fetch`. Every drawing is of one of a file's first three pages, at 2 pixels per point, on white, at the page's own `/Rotate`. Output goes to `.out/`, which git ignores.

## Drawing with Inkbar and PDF.js

`pnpm test:browser --maxWorkers=4` draws in headless Chromium. Inkbar opens each file with `openDocument` and draws each page whole through core's internal reader, with nothing hidden. Its assets name the fallback fonts the test server serves at `/inkbar-fonts/`. The engine fetches one only when a page needs a script its built-in fonts lack, such as Japanese; an unembedded Arial or Times draws with the built-in fonts and fetches nothing. PDF.js is loaded from `pdfjs-dist` with its own worker, fonts and character maps, and draws each page as its viewer does, annotation appearances included. Scripting stays off. A page PDF.js draws while one of its character maps, fonts or decoders could not be fetched counts as failed, since PDF.js would draw it with a substitute. `fontconfig.xml` fixes the browser's font settings and hides the system fonts PDF.js would draw an unembedded Helvetica with, so PDF.js draws the same on every Linux machine.

For each file the run writes, under `.out/<set>/<file>/`:

- `page-<n>-inkbar.png` and `page-<n>-pdfjs.png`, each page as the renderer drew it.
- `pages.json`, `{ "pages": [{ "width", "height" }] }`, each page's pixel size as Inkbar drew it, or as PDF.js did when Inkbar could not open the file.
- `failed.json`, when a renderer could not open the file or draw a page: `[{ "renderer", "reason" }]`, the page number in the reason. A renderer that cannot open a file draws nothing for it, and one page that fails leaves the others drawn. An open or a page that takes longer than two minutes is given up, and that renderer draws no more of the file. A picture whose size is not the one `pages.json` gives is kept and recorded, with both sizes.

A file whose `pages.json` and drawings are already there is skipped, so a run that stops can be started again. `pages.json` is deleted before a file is drawn and written last, and every file is written beside its name and renamed into place, so a run that stops part way leaves no file looking drawn. Delete a file's folder to draw it again. `.out/checks/` holds what the tests of the run's own handling write.

On leto (Fedora, 32 cores) on 2026-12-08 the run drew both sets in 134 s: 207 fixtures (254 pages) and 122 outside files (321 pages), each page by both renderers, with nothing in `failed.json`. The drawings take 198 MB. A second run, with every file already drawn, takes under 2 s.

## Drawing with Poppler, Ghostscript and Quartz

These runs draw the pages `pages.json` sizes, so they come after the browser drawing. A page `pages.json` gives as `0 x 0` is skipped. Each picture goes beside the browser drawings as `page-<n>-poppler.png`, `page-<n>-ghostscript.png` or `page-<n>-quartz.png`, and what could not be drawn goes in the same `failed.json`, the other renderers' entries kept. A picture whose size is not the one `pages.json` gives is kept and recorded with both sizes. A renderer whose pictures for a file are already there, or recorded as not drawn, skips that file.

`pnpm draw:cli` draws with Poppler's `pdftoppm` and with Ghostscript on this machine, two files at a time, one process per page, each given two minutes:

- `pdftoppm -png -r 144 -cropbox -singlefile -f <n> -l <n> [-upw <password>]`
- `gs -q -dNOPAUSE -dBATCH -dSAFER -sDEVICE=png16m -r144 -dUseCropBox -dTextAlphaBits=4 -dGraphicsAlphaBits=4 -dFirstPage=<n> -dLastPage=<n> [-sPDFPassword=<password>]`

`pnpm draw:quartz` draws with Quartz on a Mac, `apollo` unless `QUARTZ_HOST` names another. It copies the files and `quartz/draw.swift` with rsync to `~/.cache/inkbar-comparison/quartz-in/` on the Mac, compiles the Swift file there once, draws each page with its own command over one SSH connection, one page at a time, copies the pictures back and deletes the folder. `quartz/draw.swift` opens the file with PDFKit and draws the page's crop box at its `/Rotate` with `PDFPage.draw(with:to:)`, as Preview does, into an sRGB bitmap at 2 pixels per point filled white. PDFKit draws annotations; Core Graphics' own `drawPDFPage` leaves them out, which would set Quartz apart on every annotated page. PDFKit draws some annotations with its own look in place of the file's appearance stream, as Preview shows them. The PNG it writes is marked sRGB, with no gamma chunk and no profile, so its pixels decode as drawn. The Mac's macOS version goes to `.out/quartz-version.txt`.

Name files as `<set>/<name>` after either command to draw only those. `QUARTZ_HOST=apollo pnpm test --maxWorkers=4 src/quartz.test.ts` checks that Quartz and Poppler draw a flat grey page, in DeviceGray and in DeviceRGB, to the same pixels; without `QUARTZ_HOST` that check is skipped.

On 2026-12-08, `pnpm draw:cli` on leto (Fedora, 32 cores, Poppler 26.08.0, Ghostscript 10.07.1) drew all 575 pages of both sets with both programs in 58 s. `pnpm draw:quartz` on apollo (Apple Silicon, macOS 27.2.1) drew the same 575 pages in 70 s. Every page has a picture from each renderer. `failed.json` holds only size differences: Poppler and Quartz ignore `/UserUnit`, so each draws four pages at half the size, and Poppler rounds two pages one pixel larger. All the drawings together take 485 MB. A second run of either command, with every page drawn, takes under 2 s.
