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
