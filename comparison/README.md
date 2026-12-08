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

## Scoring

`pnpm score` reads every page's pictures, one page of a file at a time, and compares each pair of renderers that drew it, ten pairs when all five did. Two drawings whose width and height each differ by at most 2 pixels are cropped from the top-left to the common size and compared with the check in `src/compare.ts`; a larger difference is a different page size and the pair does not agree. A page `pages.json` gives as `0 x 0`, which no renderer drew, is left out. A picture that is there counts as drawn, a size mismatch included. The run stops, naming the files, when a file of either set has no `pages.json`, and stops, naming the file, when a picture is there for a page that `failed.json` says the renderer did not draw. For each pair that differs and could be fitted, the run writes `page-<n>-<a>-<b>-diff.png` beside the drawings, and it deletes the old ones first. It writes `.out/results.json`: the run's date, the versions of the five renderers, the two machines by OS and version, the check's constants, the counts of each set and the verdict of every pair of every page, sorted by set, file and page. Apart from `date`, two runs over the same pictures give the same file.

A page counts towards a set's `pages` when its group is `comparable` and all five renderers drew it. A page whose drawings are all white is `blank`, and `split` when no renderer agrees with three others; both are counted within `pages`. For each renderer:

- `agreesWithMost`: at least three of its four pairs agree.
- `standsAlone`: none of its four pairs agree and the other six all do.
- `agreesWithInkbar`: its pair with Inkbar agrees. For Inkbar it equals `pages`.
- `notDrawn`: pages of any group it did not draw.

Counts come from the pair verdicts alone, never from clusters of agreeing renderers, so agreement that is not transitive is counted as it is. `groups` counts every page of the set, drawn by all five or not.

The run scores four files at a time, each in a thread of its own, and prepares each picture's blur, ranges and flat areas once for its four pairs. On 2026-12-08 on leto it took 3 minutes 46 seconds over 254 fixture pages and 321 outside pages, and used at most 4.6 GB of memory. It wrote 602 difference images for the fixtures and 1157 for the outside files.
