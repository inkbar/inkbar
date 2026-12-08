# @inkbar/comparison

Draws the same pages with five PDF renderers and counts how often each agrees with the others. Private: never published.

The tool answers one question: on a page whose file leaves nothing to the renderer's choice, does Inkbar draw what the other renderers draw? It draws each page with every renderer, compares every pair of drawings with a tolerant pixel check, and counts per renderer how often it agrees with most of the others. It does not say which drawing is right. Agreement with the majority is evidence, not proof: four renderers can share a mistake, and a renderer standing alone can be the only one that follows the file. It does not measure speed, text extraction, forms or anything other than the drawn pixels, and it looks at the first three pages of each file only. The check has blind spots, listed below, and calls some pairs different that a person would call the same page; the counts carry both.

## The two sets of files

The fixtures set is Inkbar's opening fixtures: every file `fixtures/manifest.json` marks as opening, passwords included. Many are small test files written to exercise one feature of the format, so they are harder than ordinary documents.

The outside set is ordinary documents: a selection from GovDocs1, files collected from United States government web sites. `corpus.json` lists each file with where it came from and its SHA-256, and `SOURCES.md` gives the corpus, its terms and the rule the selection follows. `pnpm fetch` downloads them into `.corpus/`.

Every drawing is of one of a file's first three pages, at 2 pixels per point, on white, at the page's own `/Rotate`. Output goes to `.out/`, which git ignores.

## The four groups

Each file falls in one group, read from the file with `pdffonts` and `qpdf` (`src/groups.ts`):

- `no-appearance`: an annotation other than a link or a popup has no appearance stream, so each renderer draws it its own way, or not at all.
- `other-fonts`: a font outside the standard fourteen is not embedded, so each renderer substitutes what it has.
- `standard-fonts`: one of the standard fourteen fonts (Helvetica, Times, Courier, Symbol, ZapfDingbats, or a common alias such as Arial) is not embedded. Each renderer supplies its own copy, and the copies differ in shape and width.
- `comparable`: everything else. Every font is embedded and every annotation has an appearance, so the file decides what every pixel should be.

The groups are checked in that order and a file takes the first that fits. Only `comparable` pages count towards the agreement figures; the other groups are counted so the share of pages left out is visible.

## The five renderers

- **Inkbar**: Inkbar's engine, its PDFium fork compiled to WebAssembly, drawing through `@inkbar/core` in headless Chromium.
- **PDF.js**: Mozilla's renderer from `pdfjs-dist`, drawing in the same Chromium as its viewer does, annotation appearances included and scripting off.
- **Poppler**: `pdftoppm` on Linux, the renderer behind many Linux desktop PDF viewers.
- **Ghostscript**: `gs` with the `png16m` device and text and graphics anti-aliasing at its finest setting.
- **Quartz**: PDFKit on macOS, drawing as Preview does. PDFKit draws some annotations with its own look in place of the file's appearance stream, as Preview shows them.

Poppler and Quartz ignore `/UserUnit`, so they draw pages that set it at the wrong size; those pairs count as not agreeing.

## Running it

Run the parts in this order. Times are from 2026-12-08, on leto (Fedora 45, 32 cores) for everything but Quartz, which ran on apollo (Apple Silicon, macOS 27.2.1).

| Command                            | What it does                                  | Time                                                                              |
| ---------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------- |
| `pnpm fetch`                       | Downloads the outside set                     | Depends on the network; files already present with the right checksum are skipped |
| `pnpm test:browser --maxWorkers=4` | Draws with Inkbar and PDF.js                  | 134 s                                                                             |
| `pnpm draw:cli`                    | Draws with Poppler and Ghostscript            | 58 s                                                                              |
| `pnpm draw:quartz`                 | Draws with Quartz on a Mac over SSH           | 70 s                                                                              |
| `pnpm score`                       | Compares every pair and writes `results.json` | 3 min 46 s                                                                        |

`pnpm list` rebuilds `corpus.json` from GovDocs1 by the rule in `SOURCES.md`; it is not part of a normal run. `pnpm test --maxWorkers=4` runs the tool's own tests.

### Drawing with Inkbar and PDF.js

`pnpm test:browser --maxWorkers=4` draws in headless Chromium. Inkbar opens each file with `openDocument` and draws each page whole through core's internal reader, with nothing hidden. Its assets name the fallback fonts the test server serves at `/inkbar-fonts/`. The engine fetches one only when a page needs a script its built-in fonts lack, such as Japanese; an unembedded Arial or Times draws with the built-in fonts and fetches nothing. PDF.js is loaded from `pdfjs-dist` with its own worker, fonts and character maps, and draws each page as its viewer does, annotation appearances included. Scripting stays off. A page PDF.js draws while one of its character maps, fonts or decoders could not be fetched counts as failed, since PDF.js would draw it with a substitute. `fontconfig.xml` fixes the browser's font settings and hides the system fonts PDF.js would draw an unembedded Helvetica with, so PDF.js draws the same on every Linux machine.

For each file the run writes, under `.out/<set>/<file>/`:

- `page-<n>-inkbar.png` and `page-<n>-pdfjs.png`, each page as the renderer drew it.
- `pages.json`, `{ "pages": [{ "width", "height" }] }`, each page's pixel size as Inkbar drew it, or as PDF.js did when Inkbar could not open the file.
- `failed.json`, when a renderer could not open the file or draw a page: `[{ "renderer", "reason" }]`, the page number in the reason. A renderer that cannot open a file draws nothing for it, and one page that fails leaves the others drawn. An open or a page that takes longer than two minutes is given up, and that renderer draws no more of the file. A picture whose size is not the one `pages.json` gives is kept and recorded, with both sizes.

A file whose `pages.json` and drawings are already there is skipped, so a run that stops can be started again. `pages.json` is deleted before a file is drawn and written last, and every file is written beside its name and renamed into place, so a run that stops part way leaves no file looking drawn. Delete a file's folder to draw it again. `.out/checks/` holds what the tests of the run's own handling write.

The run on 2026-12-08 drew 207 fixtures (254 pages) and 122 outside files (321 pages), each page by both renderers, with nothing in `failed.json`. The drawings take 198 MB. A second run, with every file already drawn, takes under 2 s.

### Drawing with Poppler, Ghostscript and Quartz

These runs draw the pages `pages.json` sizes, so they come after the browser drawing. A page `pages.json` gives as `0 x 0` is skipped. Each picture goes beside the browser drawings as `page-<n>-poppler.png`, `page-<n>-ghostscript.png` or `page-<n>-quartz.png`, and what could not be drawn goes in the same `failed.json`, the other renderers' entries kept. A picture whose size is not the one `pages.json` gives is kept and recorded with both sizes. A renderer whose pictures for a file are already there, or recorded as not drawn, skips that file.

`pnpm draw:cli` draws with Poppler's `pdftoppm` and with Ghostscript on this machine, two files at a time, one process per page, each given two minutes:

- `pdftoppm -png -r 144 -cropbox -singlefile -f <n> -l <n> [-upw <password>]`
- `gs -q -dNOPAUSE -dBATCH -dSAFER -sDEVICE=png16m -r144 -dUseCropBox -dTextAlphaBits=4 -dGraphicsAlphaBits=4 -dFirstPage=<n> -dLastPage=<n> [-sPDFPassword=<password>]`

`pnpm draw:quartz` draws with Quartz on a Mac, `apollo` unless `QUARTZ_HOST` names another. It copies the files and `quartz/draw.swift` with rsync to `~/.cache/inkbar-comparison/quartz-in/` on the Mac, compiles the Swift file there once, draws each page with its own command over one SSH connection, one page at a time, copies the pictures back and deletes the folder. `quartz/draw.swift` opens the file with PDFKit and draws the page's crop box at its `/Rotate` with `PDFPage.draw(with:to:)`, as Preview does, into an sRGB bitmap at 2 pixels per point filled white. PDFKit draws annotations; Core Graphics' own `drawPDFPage` leaves them out, which would set Quartz apart on every annotated page. The PNG it writes is marked sRGB, with no gamma chunk and no profile, so its pixels decode as drawn. The Mac's macOS version goes to `.out/quartz-version.txt`.

Name files as `<set>/<name>` after either command to draw only those. `QUARTZ_HOST=apollo pnpm test --maxWorkers=4 src/quartz.test.ts` checks that Quartz and Poppler draw a flat grey page, in DeviceGray and in DeviceRGB, to the same pixels; without `QUARTZ_HOST` that check is skipped.

On 2026-12-08 both commands drew all 575 pages of both sets. Every page has a picture from each renderer. `failed.json` holds only size differences: Poppler and Quartz ignore `/UserUnit`, so each draws four pages at half the size, and Poppler gives two pages one pixel more. All the drawings together take 485 MB. A second run of either command, with every page drawn, takes under 2 s.

### Scoring

`pnpm score` reads every page's pictures, one page of a file at a time, and compares each pair of renderers that drew it, ten pairs when all five did. Two drawings whose width and height each differ by at most 2 pixels (`FIT_TOLERANCE`) are cropped from the top-left to the common size and compared with the check in `src/compare.ts`; a larger difference is a different page size and the pair does not agree. A page `pages.json` gives as `0 x 0`, which no renderer drew, is left out. A picture that is there counts as drawn, a size mismatch included. The run stops, naming the files, when a file of either set has no `pages.json`, and stops, naming the file, when a picture is there for a page that `failed.json` says the renderer did not draw. For each pair that differs and could be fitted, the run writes `page-<n>-<a>-<b>-diff.png` beside the drawings, and it deletes each file's old ones first. Since the difference images are replaced file by file as the run goes, a run that fails leaves a mix of old and new ones: run it again to the end before reading them. It writes `.out/results.json`: the run's date, the versions of the five renderers, the two machines by OS and version, the check's constants, the counts of each set and the verdict of every pair of every page, sorted by set, file and page. Apart from `date`, two runs over the same pictures give the same file.

The run scores four files at a time, each in a thread of its own, and prepares each picture's blur, ranges and flat areas once for its four pairs. It used at most 4.6 GB of memory and wrote 602 difference images for the fixtures and 1157 for the outside files. In a difference image red marks pixels that differ after the blur, blue marks unmatched pixels and orange marks flat areas that differ, over a faded copy of the first drawing.

## The check

`src/compare.ts` was lifted from the tool that compared Inkbar's engine with PDF.js before the engine replaced it. It runs three checks, and two drawings agree only when all three pass:

- **Blurred.** Both drawings are box-blurred by `BLUR_RADIUS` pixels, so anti-aliasing and pixel snapping wash out, and a pixel differs when any channel is more than `CHANNEL_TOLERANCE` apart. The differing pixels may cover at most `MAX_SHARE` of the page and `MAX_BLOCK` of any 16 by 16 block. The block limit catches one missing glyph; the share limit catches a difference spread thin over the page.
- **Unmatched.** Without the blur, a pixel is unmatched when, on some channel, it lies more than `SHIFT_TOLERANCE` below the darkest or above the lightest pixel of the other drawing's 3 by 3 neighbourhood. A stroke one renderer snaps to whole pixels stays inside the other's range; a line the other leaves out does not. The longest straight run of unmatched pixels, across or down, may be at most `MAX_UNMATCHED_RUN`. This catches a missing 0.5 pt rule at least 30 pt long, which the blur hides.
- **Flat.** Where both drawings are a single colour over the whole blur window, their colours may differ by at most `FLAT_TOLERANCE`, over at most `MAX_FLAT_SHARE` of the page and `MAX_FLAT_BLOCK` of any block. This catches a missing pale fill, which lies within `CHANNEL_TOLERANCE` of white.

| Constant            | Value     | Meaning                                                                  |
| ------------------- | --------- | ------------------------------------------------------------------------ |
| `BLUR_RADIUS`       | 4 px      | Box blur before the first check                                          |
| `CHANNEL_TOLERANCE` | 48 of 255 | A blurred pixel differs beyond this                                      |
| `MAX_SHARE`         | 0.001     | Share of the page that may differ, about 2,000 px on an A4 page          |
| `MAX_BLOCK`         | 0.2       | Share of any 16 by 16 block that may differ                              |
| `SHIFT_TOLERANCE`   | 48 of 255 | How far a pixel may lie outside the other's 3 by 3 range                 |
| `MAX_UNMATCHED_RUN` | 60 px     | Longest run of unmatched pixels, 30 pt at 2 px per point                 |
| `FLAT_TOLERANCE`    | 8 of 255  | Colour difference allowed where both are flat                            |
| `MAX_FLAT_SHARE`    | 0.0001    | Share of the page that may differ where flat, about 200 px on an A4 page |
| `MAX_FLAT_BLOCK`    | 0.1       | Share of any block that may differ where flat                            |

The constants were set on Inkbar's fixtures, comparing two renderers: each limit sits between the highest value measured on a page judged the same and the lowest real difference. The unit tests in `src/compare.test.ts` pin what they must catch: a missing glyph, a missing 1 pt and 0.5 pt rule, a missing hairline drawn at half strength across two rows, a missing pale fill and tint, a changed fill colour, and a stroke snapped to whole pixels that must still agree.

### What the check cannot see

A drawing that leaves out any of these still agrees:

- a rule shorter than 30 pt, or a diagonal one: runs are counted only across and down;
- a dashed or dotted rule, whose dashes each make a short run;
- a pale hairline, lighter than about `#D0` on white, which stays within `SHIFT_TOLERANCE` of its neighbourhood;
- a line within 1 px of other dark content, such as an underline touching descenders or a rule beside a border: the dark content widens the other drawing's neighbourhood range;
- a pale shape narrower than 9 px, which is never flat over the blur window;
- a flat tint within 8 levels of the other drawing;
- a small glyph part such as a dot: about 8% of glyph parts of 40 px or more are missed, and most smaller ones.

### What the check calls different that a person would not

A thin line drawn at another weight. Rules, underlines, table borders and box edges thinner than about two pixels are drawn four ways: Inkbar draws them at one or two whole pixels, often darker; PDF.js, Ghostscript and Quartz spread them over two rows at half strength; Poppler draws them one pixel wide and fully black. At normal zoom a person sees the same page. The unmatched check flags the line along its whole length, because a line at full strength against one at half strength gives the same pixel differences as a half-strength line against nothing, and the second must stay caught.

## Counting

A page counts towards a set's figures when it is in the `comparable` group and all five renderers drew it. For each renderer on those pages:

- it **agrees with most** when at least three of its four pairs agree;
- it **stands alone** when none of its four pairs agree and the other four all agree with each other;
- it **agrees with Inkbar** when its pair with Inkbar agrees.

A page is **split** when no renderer agrees with three others, and **blank** when every drawing is white; both are counted within the page total. A renderer's **not drawn** counts pages of any group it could not draw. The figures come from the ten pair verdicts alone. Agreement is not assumed to carry over: if A agrees with B and B with C, A and C still count as their own pair says.

## How far the counts can be trusted

On 2026-12-08 a sample of 60 pairs was looked at by eye. Every pair in it is Inkbar against one other renderer; pairs between two other renderers were not sampled. The sample is taken by rule from `results.json`: among comparable pages all five drew, the pairs of Inkbar with another renderer, 30 marked different and 30 marked same, each 30 spread as evenly as possible over the four other renderers (8, 8, 7 and 7) and taken at even intervals in set, file and page order. Each pair's two drawings and difference image were read, enlarged where needed, and judged strictly: changed glyph shapes, missing or extra marks, a colour change visible side by side, or text moved enough to see at normal zoom count as different.

- Of the 30 pairs marked different, 14 are the same page to a person. Every one of the 14 is a thin line drawn at another weight or half a pixel away, as described above. The other 16 differ: missing or extra shapes, a pattern filled black, colours converted from CMYK differently (a shift of about 8 to 11 in Lab terms, visible side by side), and soft masks and shadings drawn differently. Three of the 16 are such slight CMYK shifts and were borderline: a less strict reader could call them the same page.
- Of the 30 pairs marked same, 1 differs: on `corpus-type3` Ghostscript leaves out two small pale marks, a short pale line the check cannot see.

To pass the 14 pairs, `SHIFT_TOLERANCE` would have to rise from 48 to 132, and one of them also fails `MAX_BLOCK`. From 127, a half-strength hairline is judged the same as no line at all, so the test that pins that case fails. No setting of the constants separates the two kinds of pair. The constants are unchanged, and the counts below are the counts of the check as it stands.

| Set      | Pages | Split | Inkbar agrees with most | Inkbar stands alone |
| -------- | ----- | ----- | ----------------------- | ------------------- |
| Fixtures | 45    | 15    | 29                      | 1                   |
| Outside  | 90    | 28    | 61                      | 0                   |

Read them with the sample in mind. In the sample, 14 of the 30 pairs marked as differing from Inkbar are thin-line weight, which a person would not notice. Thirty pairs give a rough share, not a measured rate, but it is enough to say that the split pages and the pages where Inkbar falls short of three agreements overstate real disagreement, on the outside files most of all. Poppler's 14 pages standing alone on the outside set were not each examined; they are probably the same thin-line effect, since Poppler draws hairlines one pixel wide and fully black where the others draw them grey.
