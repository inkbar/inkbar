# @inkbar/comparison

Draws the same pages with five PDF renderers and counts how often each agrees with the others. Private: never published.

The tool answers one question: on a page whose file leaves nothing to the renderer's choice, does Inkbar draw what the other renderers draw? It draws each page with every renderer, compares every pair of drawings with a tolerant pixel check, and counts per renderer how often it agrees with most of the others. It does not say which drawing is right. Agreement with the majority is evidence, not proof: four renderers can share a mistake, and a renderer standing alone can be the only one that follows the file. It does not measure speed, text extraction, forms or anything other than the drawn pixels, and it looks at the first three pages of each file only. The check has blind spots, listed below, and calls some pairs different that a person would call the same page; the counts carry both.

## The two sets of files

The fixtures set is Inkbar's opening fixtures: every file `fixtures/manifest.json` marks as opening, passwords included. Many are small test files written to exercise one feature of the format, so they are harder than ordinary documents.

The outside set is ordinary documents: a selection from GovDocs1, files collected from United States government web sites, 135 files with 356 pages among their first three, from three passes of one selection rule. `corpus.json` lists each file with where it came from and its SHA-256, and `SOURCES.md` gives the corpus, its terms, the rule the selection follows and the 228 files left out after a reading of their text and their drawings, because they are not federal works, their authorship is unclear, they name or picture people, or they could not be confirmed fit to publish. `pnpm fetch` downloads them into `.corpus/`. A file whose pages are not yet read is marked pending in `corpus.json`, and no run below draws, scores or publishes it; none is pending now.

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

Run the parts in this order. Times for the browser drawing and the score are from 2026-12-09, with the sets as they are now; times for Poppler, Ghostscript and Quartz are from 2026-12-08, when they drew 122 outside files. All ran on leto (Fedora 45, 32 cores) for everything but Quartz, which ran on apollo (Apple Silicon, macOS 27.2.1).

| Command                            | What it does                                  | Time                                                                              |
| ---------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------- |
| `pnpm fetch`                       | Downloads the outside set                     | Depends on the network; files already present with the right checksum are skipped |
| `pnpm test:browser --maxWorkers=4` | Draws with Inkbar and PDF.js                  | 139 s                                                                             |
| `pnpm draw:cli`                    | Draws with Poppler and Ghostscript            | 58 s                                                                              |
| `pnpm draw:quartz`                 | Draws with Quartz on a Mac over SSH           | 70 s                                                                              |
| `pnpm score`                       | Compares every pair and writes `results.json` | 7 min 19 s                                                                        |

`pnpm export -- --to <site>` copies `results.json` and the drawings of the pages the site shows into the site's repository, with the list of those pages as `src/data/rendering/shown.json`. It lists every comparable page all five drew where Inkbar agrees with fewer than three others, and every split page, afresh from the results each time, so no such page can be left off by hand; the titles and causes written into `shown.json`, and its `hard` and `leftOut` lists, are kept. Each drawing is scaled down to at most 612 px wide and written as lossless WebP with the site's own `sharp`, then decoded again to check every pixel is as drawn. Each entry records its page's group, so a page outside the counts can say so. `shown.json` also carries `selection`, from `corpus.json`: how many outside files the rule picked, how many were added by hand and how many were left out, how many of the files added by hand were left out, and for each pass how many it picked and left out, whether its files were read before the comparison drew them, and whether the files it left out after drawing included pages where a renderer other than Inkbar stood alone and pages where Inkbar differed. `pnpm list` writes those two facts onto each pass in `corpus.json` from `PASSES` in `scripts/list.ts`, and the export refuses a pass without the first. Each entry whose file was added by hand has `byHand: true`. An entry whose difference picture's marks all fade out at the 180 px width a row shows it, such as a line one pixel wide, has `diffTooFine: true`, and the site links the full-size picture with a note; when the marks fade out at 612 px too, the entry also has `diffHidden: true` and the picture is not copied. Each pass in `selection` also carries `counted`, its counted outside pages in the current results and those on which Inkbar agrees with at least three others, and `selection.byHandCounted` gives the same for the files added by hand. `shown.json` also carries `fixtures`: the counted fixture pages and their files, and how many of each come from PDFium's tests, as the fixtures manifest says. It refuses to run while any outside file is pending, and writes nothing when a picture is not a drawing of a file in the current sets, or when the pictures would take more than 14,000,000 bytes. It also refuses a target that is not the site, a site with uncommitted pictures or results, and a site without `sharp` or prettier installed, saying which.

`pnpm list` rebuilds `corpus.json` from GovDocs1 by the rule in `SOURCES.md`; it is not part of a normal run. It tries a read whose connection fails up to three times, and a run that stops part way uses the files it already read out of the archives again.

`pnpm draw:pending` draws the first three pages of each pending outside file with Poppler alone, two files at a time, and writes each file's pages, group and failures to `.out/pending.json`, for reading those pages before any other renderer draws them. With no browser drawing to size the pages, it writes `pages.json` from the sizes Poppler draws at. When the browser drawing later writes `pages.json` anew, a Poppler, Ghostscript or Quartz picture whose size differs from it and that `failed.json` does not record is drawn again. `pnpm test --maxWorkers=4` runs the tool's own tests.

### Drawing with Inkbar and PDF.js

`pnpm test:browser --maxWorkers=4` draws in headless Chromium. Inkbar opens each file with `openDocument` and draws each page whole through core's internal reader, with nothing hidden. Its assets name the fallback fonts the test server serves at `/inkbar-fonts/`. The engine fetches one only when a page needs a script its built-in fonts lack, such as Japanese; an unembedded Arial or Times draws with the built-in fonts and fetches nothing. PDF.js is loaded from `pdfjs-dist` with its own worker, fonts and character maps, and draws each page as its viewer does, annotation appearances included. Scripting stays off. A page PDF.js draws while one of its character maps, fonts or decoders could not be fetched counts as failed, since PDF.js would draw it with a substitute. `fontconfig.xml` fixes the browser's font settings and hides the system fonts PDF.js would draw an unembedded Helvetica with, so PDF.js draws the same on every Linux machine.

For each file the run writes, under `.out/<set>/<file>/`:

- `page-<n>-inkbar.png` and `page-<n>-pdfjs.png`, each page as the renderer drew it.
- `pages.json`, `{ "pages": [{ "width", "height" }] }`, each page's pixel size as Inkbar drew it, or as PDF.js did when Inkbar could not open the file.
- `failed.json`, when a renderer could not open the file or draw a page: `[{ "renderer", "reason" }]`, the page number in the reason. A renderer that cannot open a file draws nothing for it, and one page that fails leaves the others drawn. An open or a page that takes longer than two minutes is given up, and that renderer draws no more of the file. A picture whose size is not the one `pages.json` gives is kept and recorded, with both sizes.

A file whose `pages.json` and drawings are already there is skipped, so a run that stops can be started again. `pages.json` is deleted before a file is drawn and written last, and every file is written beside its name and renamed into place, so a run that stops part way leaves no file looking drawn. Delete a file's folder to draw it again. `.out/checks/` holds what the tests of the run's own handling write.

The run on 2026-12-08 drew 207 fixtures (254 pages) and 122 outside files (321 pages), each page by both renderers, with nothing in `failed.json`. 48 of the outside files have since left the set and their drawings were deleted, which left 74 outside files (191 pages). 21 more left the set after a look at the drawings of their pages, and their drawings were deleted too, which left 53 outside files (139 pages). On 2026-12-09, with the engine at 0.21.0, every Inkbar picture of both sets was deleted and drawn again, and the 82 files kept from two further passes of the selection rule were drawn by all five renderers, which gives 135 outside files (356 pages). Nothing went into `failed.json` for Inkbar or PDF.js. On 2026-12-12, with the engine at 0.22.0, every Inkbar picture of both sets was deleted and drawn again, with nothing in `failed.json` for Inkbar. A second run, with every file already drawn, takes under 2 s.

### Drawing with Poppler, Ghostscript and Quartz

These runs draw the pages `pages.json` sizes, so they come after the browser drawing. A page `pages.json` gives as `0 x 0` is skipped. Each picture goes beside the browser drawings as `page-<n>-poppler.png`, `page-<n>-ghostscript.png` or `page-<n>-quartz.png`, and what could not be drawn goes in the same `failed.json`, the other renderers' entries kept. A picture whose size is not the one `pages.json` gives is kept and recorded with both sizes. A renderer whose pictures for a file are already there, or recorded as not drawn, skips that file.

`pnpm draw:cli` draws with Poppler's `pdftoppm` and with Ghostscript on this machine, two files at a time, one process per page, each given two minutes:

- `pdftoppm -png -r 144 -cropbox -singlefile -f <n> -l <n> [-upw <password>]`
- `gs -q -dNOPAUSE -dBATCH -dSAFER -sDEVICE=png16m -r144 -dUseCropBox -dTextAlphaBits=4 -dGraphicsAlphaBits=4 -dFirstPage=<n> -dLastPage=<n> [-sPDFPassword=<password>]`

`pnpm draw:quartz` draws with Quartz on a Mac, `apollo` unless `QUARTZ_HOST` names another. It copies the files and `quartz/draw.swift` with rsync to `~/.cache/inkbar-comparison/quartz-in/` on the Mac, compiles the Swift file there once, draws each page with its own command over one SSH connection, one page at a time, copies the pictures back and deletes the folder. `quartz/draw.swift` opens the file with PDFKit and draws the page's crop box at its `/Rotate` with `PDFPage.draw(with:to:)`, as Preview does, into an sRGB bitmap at 2 pixels per point filled white. PDFKit draws annotations; Core Graphics' own `drawPDFPage` leaves them out, which would set Quartz apart on every annotated page. The PNG it writes is marked sRGB, with no gamma chunk and no profile, so its pixels decode as drawn. The Mac's macOS version goes to `.out/quartz-version.txt`.

Name files as `<set>/<name>` after either command to draw only those. `QUARTZ_HOST=apollo pnpm test --maxWorkers=4 src/quartz.test.ts` checks that Quartz and Poppler draw a flat grey page, in DeviceGray and in DeviceRGB, to the same pixels; without `QUARTZ_HOST` that check is skipped.

On 2026-12-08 both commands drew all 575 pages of both sets, 445 of them in the files still in the sets. Every page has a picture from each renderer. `failed.json` holds only size differences: Poppler and Quartz ignore `/UserUnit`, so each draws four pages at half the size, and Poppler gives two pages one pixel more. All the drawings of the files still in the sets, difference images included, take 417 MB. A second run of either command, with every page drawn, takes under 2 s.

### Scoring

`pnpm score` reads every page's pictures, one page of a file at a time, and compares each pair of renderers that drew it, ten pairs when all five did. Two drawings whose width and height each differ by at most 2 pixels (`FIT_TOLERANCE`) are cropped from the top-left to the common size and compared with the check in `src/compare.ts`; a larger difference is a different page size and the pair does not agree. A page `pages.json` gives as `0 x 0`, which no renderer drew, is left out. A picture that is there counts as drawn, a size mismatch included. The run stops, naming the files, when a file of either set has no `pages.json`, and stops, naming the file, when a picture is there for a page that `failed.json` says the renderer did not draw. For each pair that differs and could be fitted, the run writes `page-<n>-<a>-<b>-diff.png` beside the drawings, and it deletes each file's old ones first. Since the difference images are replaced file by file as the run goes, a run that fails leaves a mix of old and new ones: run it again to the end before reading them. It writes `.out/results.json`: the run's date, the versions of the five renderers as each drawing run recorded them in `.out/versions.json` when it drew, the two machines by OS and version, the check's constants, the counts of each set and the verdict of every pair of every page, sorted by set, file and page. Apart from `date`, two runs over the same pictures give the same file. Every drawing command reads its renderers' installed versions before it draws: `pnpm draw:cli` Poppler's and Ghostscript's, `pnpm draw:pending` Poppler's, `pnpm draw:quartz` Quartz's once the Mac answers, and the browser drawing Inkbar's and PDF.js's before each file it draws (`claimVersions` in `src/versions.ts`). It records a version when none is recorded or the one recorded is the same, and when the renderer has no drawings kept. When a renderer has another version recorded and page pictures of its own are kept under `.out/`, it stops before drawing and says to delete that renderer's pictures, so the pictures kept are always the recorded version's. The run stops before scoring when a renderer has no version recorded, or when Inkbar, PDF.js, Poppler or Ghostscript as installed now has another version than the one recorded; Quartz's is checked only as recorded, since it runs on the Mac. The drawings of 2026-12-09 were made before this was recorded, so `.out/versions.json` was written once from that run's `results.json`, after checking the installed versions match it.

The run scores four files at a time, each in a thread of its own, and prepares each picture's blur, ranges, flat areas and thin marks once for its four pairs. On 2026-12-09, over the 74 outside files of the time, it used at most 5.7 GB of memory. Over the current sets it wrote 594 difference images for the fixtures and 737 for the outside files. By group, the fixtures have 45 comparable pages, 151 with a standard font not embedded, 6 with another font not embedded and 52 with an annotation without an appearance; the outside files have 85, 203, 68 and 0. Each picture keeps only its thin-line pixels for the matching, not a value for every pixel. In a difference image red marks pixels that differ after the blur, blue marks unmatched pixels and orange marks flat areas that differ, over a faded copy of the first drawing.

## The check

`src/compare.ts` was lifted from the tool that compared Inkbar's engine with PDF.js before the engine replaced it, and now treats a thin line drawn at another weight as the same line. It runs three checks, and two drawings agree only when all three pass:

- **Blurred.** Both drawings are box-blurred by `BLUR_RADIUS` pixels, so anti-aliasing and pixel snapping wash out, and a pixel differs when any channel is more than `CHANNEL_TOLERANCE` apart. The differing pixels may cover at most `MAX_SHARE` of the page and `MAX_BLOCK` of any 16 by 16 block. The block limit catches one missing glyph; the share limit catches a difference spread thin over the page.
- **Unmatched.** Without the blur, a pixel is unmatched when, on some channel, it lies more than `SHIFT_TOLERANCE` below the darkest or above the lightest pixel of the other drawing's 3 by 3 neighbourhood. A stroke one renderer snaps to whole pixels stays inside the other's range; a line the other leaves out does not. The longest straight run of unmatched pixels, across or down, may be at most `MAX_UNMATCHED_RUN`. This catches a missing 0.5 pt rule at least 30 pt long, which the blur hides.
- **Flat.** Where both drawings are a single colour over the whole blur window, their colours may differ by at most `FLAT_TOLERANCE`, over at most `MAX_FLAT_SHARE` of the page and `MAX_FLAT_BLOCK` of any block. This catches a missing pale fill, which lies within `CHANNEL_TOLERANCE` of white.

### Thin lines

Renderers draw a rule, an underline or a table border thinner than a pixel or two in different ways: one pixel wide and black, two rows at half strength, or two whole pixels a little darker. To the unmatched check a line at full strength against the same line at half strength looks like a half-strength line against nothing, so it used to flag the whole line. The check now compares a thin line's presence, position and colour, not its weight:

- In each drawing, a mark is thin where it is at most `THIN_LINE_WIDTH` pixels across, measured by filling it in from the background on either side, and it is ink where some channel departs from that background by at least `INK_TOLERANCE`. A thin mark is a line when it runs on for at least `THIN_LINE_LENGTH` pixels across or down. A line carries on through the place where another thin line crosses it, so a table border is one line from end to end. A pixel where two lines cross, which neither counts as its own ink, belongs to both: it is not counted as unmatched when a line pixel beside it is matched.
- A pixel on a line in one drawing is matched when the other drawing has a line pixel of the same colour within its 3 by 3 neighbourhood, whatever that line's weight. Dots and short dashes are not lines, so they cannot stand in for a solid line across their gaps.
- Same colour is checked twice, each time measured from the background on the same side of the line, every channel's departure within `SHIFT_TOLERANCE`. The departure is signed: where a blue line crosses yellow, blue moves up while red and green move down, so a blue line and a black one differ.
- First the two pixels, scaled to the same strength, since a pixel a line covers only in part departs by that part of its colour.
- Then the two lines' own colours, read across each line through the pixel. A pixel with pixels on both sides of it across the line that depart by more than `COVER_TOLERANCE` has full coverage, so it shows the line's colour exactly; the line's colour is read from its strongest such pixel and is not scaled. A line with no full-coverage pixel shows only that its colour is at least as strong as its strongest pixel, so that colour may be scaled up to the other line's, but not down. So a 3 px grey rule and a 1 px black one inside it differ. A black rule and a grey one of the same coverage across differ only where the grey rule's edge pixels on both sides depart by more than `COVER_TOLERANCE`; otherwise the grey rule has no full-coverage pixel and is taken as possibly black. See "What the check cannot see" for how often that is.
- A matched pixel is not counted as unmatched. It does not end a run along its line either, so a solid line against a dashed one still makes a long run of the gaps.
- For the blurred check, both drawings are compared again with their matched line pixels painted over with the background, and a pixel counts as differing only if it differs both ways.

The rule only takes differences away: a pair the check found the same before is still the same, and a line with no ink opposite it is flagged exactly as before. It does not know which renderer drew a picture, and marks wider than `THIN_LINE_WIDTH`, fills, images and the flat check are judged as before.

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
| `THIN_LINE_WIDTH`   | 3 px      | Widest mark treated as a thin line, 1.5 pt at 2 px per point             |
| `THIN_LINE_LENGTH`  | 40 px     | Shortest thin mark treated as a line, 20 pt                              |
| `INK_TOLERANCE`     | 48 of 255 | How far a pixel must depart from the background to count as ink          |
| `COVER_TOLERANCE`   | 24 of 255 | How far a pixel beside a line must depart to count as partly covered     |

The first nine constants were set on Inkbar's fixtures, comparing two renderers: each limit sits between the highest value measured on a page judged the same and the lowest real difference. `THIN_LINE_WIDTH` covers a 0.5 pt rule drawn over two rows and a 1 pt rule over three. `THIN_LINE_LENGTH` is longer than the strokes of body text, so glyphs are not treated as lines, and shorter than the 30 pt the unmatched check needs to see a line. `INK_TOLERANCE` is `SHIFT_TOLERANCE` again: a mark paler than that is one the check could not see missing anyway. `COVER_TOLERANCE` is half of it, a compromise between two needs that overlap. Edge pixels of a tinted rule should count as covered, and the edge of a mid-grey line covered a third or more departs by more than 24. A renderer's faint fringe beside a hairline should not: Quartz's fringe on outside file 001135, about 20, stays below it, but PDF.js's smoothing of the scanned rules on outside file 000444 leaves 27, which does not. The unit tests in `src/compare.test.ts` pin what the check must catch: a missing glyph, a missing 1 pt and 0.5 pt rule, a missing hairline drawn at half strength across two rows, a missing pale fill and tint, a changed fill colour, a black hairline against a red one, a line moved by two or three pixels, a dashed line against a solid one, a missing line beside one still there, a missing white line on a dark fill, a thin line on a coloured fill drawn in another hue (black against blue on yellow, black against red on cyan, green against blue on red), a 3 px rule drawn in a tint of its colour, a solid hairline against a dotted one at another weight, a hairline against a heavier rule that reaches past it, an antialiased rule drawn in a tint of its colour at the same coverage across, at an offset where the paler rule has a full-coverage pixel (see below: at other offsets it is missed), a 3 px tint against a full-strength rule 1 or 2 px wide inside it, a missing inner border of a table, a cell filled in one table only, a border missing where a shaded cell meets it, and text that differs where it touches a border. They also pin what must agree: a stroke snapped to whole pixels, a hairline against the same line half a pixel over across two rows, table borders at another weight, a rule along the edge of a fill, a white hairline on a dark fill, a rule whose weight differs enough to trip the blurred check, and a tall table at another weight, through every crossing of its borders.

### What the check cannot see

A drawing that leaves out any of these still agrees:

- a rule shorter than 30 pt, or a diagonal one: runs are counted only across and down;
- a dashed or dotted rule, whose dashes each make a short run;
- a pale hairline, lighter than about `#D0` on white, which stays within `SHIFT_TOLERANCE` of its neighbourhood;
- a line within 1 px of other dark content, such as an underline touching descenders or a rule beside a border: the dark content widens the other drawing's neighbourhood range, and counts as ink opposite the line;
- a pale shape narrower than 9 px, which is never flat over the blur window;
- a flat tint within 8 levels of the other drawing;
- a small glyph part such as a dot: about 8% of glyph parts of 40 px or more are missed, and most smaller ones.

The thin-line rule adds these. Each is pinned by a test, so a change in it shows:

- **Tints of thin rules are caught only at some offsets, .** A tint of a line with no full-coverage pixel across it agrees with the full colour: a grey hairline with a black one, a pink with a red, two rows of grey with one or two of black, and a 3 px black rule with two rows of grey. A pixel at half strength may be a black line covering half of it, and one picture alone cannot tell the two apart, so a renderer that gets such a line's opacity, transfer or tint wrong is not caught. A 0.5 pt line in 0.5 G against one in 0 G, both drawn by Poppler, agrees.
- A tint is caught only where the paler rule has a full-coverage pixel, that is where its edge pixels on both sides depart by more than `COVER_TOLERANCE` (24), and then only when the two colours differ by more than `SHIFT_TOLERANCE`. For a 1 pt rule, 2 px wide at 2 px per point, both renderers drawing it at the same offset `e` across three rows (`e`, 1 and `1 - e` covered), the paler rule's edges depart by `e` and `1 - e` times its own departure from the background, `D`. Both pass 24 only for `e` between `24/D` and `1 - 24/D`. As a rough estimate over evenly spread offsets, black against 0.5 G (`D` 127) is caught at about 62% of positions, and black against 0.8 G (`D` 51) at about 6%, within about 0.03 px of a half-pixel offset. Black against 0.8 G at offset 0.2, and black against 0.5 G at offset 0.1, agree; tests pin both as known misses.
- A thin line drawn at very different weights agrees when the thinner lies within the heavier one's reach: a hairline along the middle of a 1.5 pt rule of the same colour agrees, one along its edge does not.
- A double hairline agrees with one line at half strength between its two.
- A missing line agrees when a thin stripe of the same hue touches it, even a much paler one: the stripe counts as the line at another weight. A black rule touching a grey stripe, or a red rule touching a pink one, agrees; a black rule touching a red stripe, or a stripe a pixel away, does not.

A dashed line against a solid one at the same weight agrees when its gaps are shorter than 30 pt, as it did before. At another weight they usually differ, since the dashes are not a line and so do not match it: grey dashes against a solid black line differ. But a solid 2 px rule in grey 128 agrees with 1 px black dashes of 10 px on, 10 off, and with 1 px black dots of 2 on, 2 off, as it did before the rule: the black lies within the grey rule's 3 by 3 range, and the gaps are short. Tests pin both.

A thin line on the last two rows or columns of the picture is not found as a line, so at another weight it is judged by the unmatched check alone, as before the rule: a 1 px black line on row 798 of an 800 px page against 2 px of grey on rows 798 and 799 differs. Lines on the first rows match. A test pins both.

### What the check calls different that a person would not

- A thin line against the same line at another weight, where one drawing's line is broken into pieces shorter than `THIN_LINE_LENGTH`, for instance where bold text touches it. A piece that short is not a line, so it cannot match.
- A hairline one renderer smooths into grey with a faint fringe on both sides, which reads as a full-coverage grey line, against the same line drawn black. On outside file 000444, page 1, the double rules are part of a scanned image: PDF.js smooths them to 228, 90 and 159 across, while Poppler draws 255, 0 and 127 and Ghostscript 255, 0 and 255. Smoothed scans on counted pages could meet this in later runs.
- A line wider than `THIN_LINE_WIDTH` drawn at another weight or a pixel over, such as the green lines of the map on outside file 003959, five pixels wide in Inkbar and three in PDF.js, a file that has since left the set.
- The edge of a large glyph or a fill a pixel over along more than 30 pt, such as the left edge of a headline letter 77 px tall on outside file 001928, a file that has since left the set.
- A pale seam one renderer leaves where a fill meets a line or another fill.
- An image resampled with softer edges, where the blurred check's block limit is reached, as on outside file 003410, page 3, a file that has since left the set.

## Counting

A page counts towards a set's figures when it is in the `comparable` group and all five renderers drew it. For each renderer on those pages:

- it **agrees with most** when at least three of its four pairs agree;
- it **stands alone** when none of its four pairs agree and the other four all agree with each other;
- it **agrees with Inkbar** when its pair with Inkbar agrees.

A page is **split** when no renderer agrees with three others, and **blank** when every drawing is white; both are counted within the page total. A renderer's **not drawn** counts pages of any group it could not draw. The figures come from the ten pair verdicts alone. Agreement is not assumed to carry over: if A agrees with B and B with C, A and C still count as their own pair says.

## The counts now

The run of 2026-12-09 drew every page with PDF.js 6.4.299, Poppler 26.08.0, Ghostscript 10.07.1 and PDFKit on macOS 27.2.1. On 2026-12-12 every Inkbar picture of both sets was deleted and drawn again with Inkbar 0.22.0 (PDFium build v8165.17), and every page was scored again. Every renderer drew every page of both sets.

| Set      | Files | Pages | Comparable, drawn by all five | Split | Blank |
| -------- | ----- | ----- | ----------------------------- | ----- | ----- |
| Fixtures | 207   | 254   | 45                            | 15    | 0     |
| Outside  | 135   | 356   | 85                            | 12    | 0     |

Pages by group: fixtures 45 `comparable`, 151 `standard-fonts`, 6 `other-fonts` and 52 `no-appearance`; outside 85 `comparable`, 203 `standard-fonts`, 68 `other-fonts` and none `no-appearance`.

Fixtures:

| Renderer    | Agrees with most | Stands alone | Agrees with Inkbar |
| ----------- | ---------------- | ------------ | ------------------ |
| Inkbar      | 30               | 0            | 45                 |
| PDF.js      | 28               | 2            | 33                 |
| Poppler     | 28               | 1            | 35                 |
| Ghostscript | 27               | 3            | 33                 |
| Quartz      | 28               | 2            | 28                 |

Outside files:

| Renderer    | Agrees with most | Stands alone | Agrees with Inkbar |
| ----------- | ---------------- | ------------ | ------------------ |
| Inkbar      | 72               | 0            | 85                 |
| PDF.js      | 71               | 0            | 74                 |
| Poppler     | 71               | 0            | 77                 |
| Ghostscript | 73               | 0            | 83                 |
| Quartz      | 71               | 0            | 72                 |

Inkbar agrees with fewer than three others on 28 pages: 15 fixtures and 13 outside pages. With the 0.20.0 engine it stood alone on fixture `corpus-bug-1746`, page 1; with 0.21.0 all five agree there. With 0.21.0 it stood alone on one outside page, `002867`, page 2, a file of the further passes, whose dotted rule it drew with the dots too far apart; with 0.22.0 all five agree there. It now stands alone on no counted page. The pages, by set, file and page:

- Fixtures: `corpus-bug-1258968` 1, `corpus-bug-1399` 1, `corpus-bug-1469` 1, `corpus-bug-1883` 1, 2 and 3, `corpus-bug-42270471` 1, `corpus-bug-557320961` 1, `corpus-jpxdecode` 1, `corpus-matte` 1, `corpus-pattern-fill` 1, `corpus-shade` 1, `corpus-shade-tensor` 1, `corpus-smask-blend` 1, `corpus-transfer-function` 2.
- Outside: `000162` 1, `000355` 1, `001039` 1 and 2, `001957` 1, `001989` 1 and 2, `002853` 1, `002857` 1 and 2, `002865` 1, 2 and 3.

On 9 and 10 December 2026 each of these 28 pages, `002867` page 2 and the 3 other outside pages the site showed then, 32 pages in all, was looked at as its five drawings, enlarged where needed, and the site's description of each page was corrected against them.

### Inkbar on the outside files, pass by pass

The files the first pass of the selection rule left out were left out after all five renderers had drawn them. These are Inkbar's figures on the counted outside pages before and after each read-through, from the runs of the time; the rows for the files kept come from the current `results.json`, split by pass with `corpus.json`, and the rows for the files left out are the difference between the rows around them:

| Outside files                                          | Engine | Counted pages | Inkbar agrees with most |
| ------------------------------------------------------ | ------ | ------------- | ----------------------- |
| First pass, 122 files, before any was left out         | 0.20.0 | 90            | 78                      |
| Left out by the text read-through, 48 files            | 0.20.0 | 41            | 40                      |
| First pass, 74 files, after the text read-through      | 0.20.0 | 49            | 38                      |
| Left out after the look at the drawings, 21 files      | 0.20.0 | 17            | 10                      |
| First pass, 53 files, after the look at the drawings   | 0.20.0 | 32            | 28                      |
| First pass, the same 53 files                          | 0.21.0 | 32            | 28                      |
| Second and third passes, 82 files, read before drawing | 0.21.0 | 53            | 43                      |
| First pass, the same 53 files                          | 0.22.0 | 32            | 28                      |
| Second and third passes, the same 82 files             | 0.22.0 | 53            | 44                      |

The first row is the run of 2026-12-08 after the thin-line rule, and the rows after it the same drawings with the files left out removed, from the `results-before-larger.json` of that run, which is no longer kept. The 53 files of the first pass are 52 the rule chose and `001955`, added by hand, none of whose pages is counted. The engine went from 0.20.0 to 0.21.0 and every Inkbar picture was drawn again, and on the 53 files kept it gives the same 28 of 32, so the change of engine made no difference to the first pass's figure. The 0.21.0 rows come from the `results.json` of 2026-12-09. With 0.22.0 the first pass's figure is the same again, and the further passes gain `002867`, page 2.

The two read-throughs did not leave out pages alike. The text read-through left out 41 counted pages, and Inkbar agreed with most on 40 of them: 40 of the 78 pages where Inkbar agreed and 1 of the 12 where it differed. The look at the drawings left out 17 counted pages, and Inkbar differed on 7 of them, 7 of the 11 pages where Inkbar differed before it: it left out more pages where Inkbar differed than where it agreed, in proportion, 7 of 17 against 11 of 49 before it. After it Inkbar differs on 4 of the 32 pages kept. `SOURCES.md` gives the reason each file was left out, and how a renderer drew a file was not one of them; the figures above show what the removals did to Inkbar's.

## How far the counts can be trusted

Two samples of pairs were looked at by eye. Each pair's two drawings and difference image were read, enlarged where needed, and judged strictly: changed glyph shapes, missing or extra marks, a colour change visible side by side, or text moved enough to see at normal zoom count as different.

Both samples predate the outside set as it is now. They were taken while it had the 122 files of the selection rule's first pass, and the set has changed twice since: 69 of those files left it after two read-throughs, and 82 files from two further passes of the rule joined it (see `SOURCES.md`). The samples were not taken again, and none of their pairs is on a file of the further passes. Each says below how many of its pairs are on files still in the set. The counts in this section are for the sets as they were with 74 outside files, between those two changes; "The counts now" above gives the current figures.

### The first sample, and what it found

On 2026-12-08 a sample of 60 pairs was taken by rule from `results.json`, all of them Inkbar against one other renderer: among comparable pages all five drew, 30 pairs marked different and 30 marked same, each 30 spread as evenly as possible over the four other renderers (8, 8, 7 and 7) and taken at even intervals in set, file and page order.

- Of the 30 pairs marked different, 14 were the same page to a person. Every one of the 14 was a thin line drawn at another weight or half a pixel away. The other 16 differ: missing or extra shapes, a pattern filled black, colours converted from CMYK differently (a shift of about 8 to 11 in Lab terms, visible side by side), and soft masks and shadings drawn differently. Three of the 16 are such slight CMYK shifts and were borderline.
- Of the 30 pairs marked same, 1 differs: on `corpus-type3` Ghostscript leaves out two small pale marks, a short pale line the check cannot see.

35 of the 60 pairs were on outside files, and 14 of those are on files still in the set: 5 of the 17 marked different and 9 of the 18 marked same.

No setting of the old constants separated the two kinds of pair: to pass the 14, `SHIFT_TOLERANCE` would have had to rise to 132, and from 127 a half-strength hairline is judged the same as no line at all. So the measure changed, as described under "Thin lines" above.

### What changed

Run over the same 60 pairs, the check now calls 13 of the 14 the same. All 16 real differences stay different, and all 30 pairs marked same stay the same. The one of the 14 still marked different, outside file 003410, page 3, against PDF.js, a file since removed, has a second cause: a diagram image whose edges PDF.js resamples more softly, which reaches the block limit (0.227 against 0.2) as it did before.

Across both sets, with the 122 outside files of the time, 520 pairs went from different to same and none the other way. On the files still in the sets the figure is 342: 88 on comparable pages all five drew, all of them outside files, and the rest on pages left out of the counts for their fonts. On the fixtures no comparable page changed. Counts before and after, on comparable pages all five drew, for the sets as they were with 74 outside files:

| Set      | Pages | Split before | Split after |
| -------- | ----- | ------------ | ----------- |
| Fixtures | 45    | 15           | 15          |
| Outside  | 49    | 13           | 10          |

Fixtures, the same before and after:

| Renderer    | Agrees with most | Stands alone | Agrees with Inkbar |
| ----------- | ---------------- | ------------ | ------------------ |
| Inkbar      | 29               | 1            | 45                 |
| PDF.js      | 28               | 2            | 32                 |
| Poppler     | 28               | 1            | 34                 |
| Ghostscript | 27               | 3            | 32                 |
| Quartz      | 28               | 2            | 27                 |

Outside files, before and after:

| Renderer    | Agrees with most | Stands alone | Agrees with Inkbar |
| ----------- | ---------------- | ------------ | ------------------ |
| Inkbar      | 35, now 38       | 0, now 0     | 49, now 49         |
| PDF.js      | 34, now 37       | 0, now 0     | 38, now 39         |
| Poppler     | 22, now 38       | 13, now 0    | 28, now 48         |
| Ghostscript | 35, now 38       | 0, now 0     | 44, now 44         |
| Quartz      | 32, now 37       | 0, now 0     | 35, now 39         |

Two reviews of the rule found holes, now closed. A thin line on a coloured fill matched a line of another hue, because each tone kept only the channels moving its way, so on yellow a blue line and a black one looked alike; departures are now signed. A rule matched a tint of itself, because any strength was scaled to any other; the colour of each line is now read across it, exact where it has a full-coverage pixel and a lower bound where it has none, as described under "Thin lines". Dots could stand in for a line across their gaps, so a line now matches only a line. And a tall table at another weight was called different because the pixel where two borders cross belonged to neither; it now belongs to both.

Since the version before the reviews, 5 pairs went back to different and 3 went back and then returned to the same, all on pages left out of the counts for their fonts:

- outside file 001955, pages 1 and 3, Inkbar against PDF.js, went back to different: Inkbar draws two Chinese characters bold where PDF.js draws them regular. A person calls them different.
- 002489, page 1, Poppler against Quartz, went back to different: the diagram's background grid and labels differ visibly. A person calls it different.
- 000444, page 1, PDF.js against Poppler and against Ghostscript, went back to different: the double rules are part of a scanned image, which PDF.js smooths into grey with a fringe of 27 on both sides, read as a full-coverage grey line, where the others draw them black. A person calls them the same.
- 001135, pages 1 to 3, Poppler against Quartz, went back to different with the hue and tint fixes and then to the same again with the crossing fix: table borders at another weight, which a person calls the same.

The counts above did not change, and the 60 pairs kept their verdicts.

Poppler's 13 pages standing alone were the thin-line effect: Poppler draws hairlines one pixel wide and black where the others draw them grey. With the rule, and before the set shrank, PDF.js stood alone on two pages, outside file 001298, pages 2 and 3, where it draws the pale blue diagram boxes a little darker; the thin lines on those pages had hidden that it was the only one. That file has since left the set.

### The second sample

On 2026-12-09 two more samples were taken by rule from the new `results.json`, among comparable pages all five drew, across all ten pairs of renderers, spread as evenly as the data allows and taken at even intervals in set, file and page order:

- 30 of the pairs that went from different to same. All 30 are on outside files, since no fixture page changed. All 30 are the same page to a person, and all 30 stay the same after the review's fixes: underlines, rules, table borders, double rules under mastheads and a fraction bar, at another weight or half a pixel over. Two of them also show Ghostscript setting small text a shade lighter or a letter a pixel apart, which the old check did not flag either. 12 of the 30 are on files still in the set.
- 20 of the pairs still marked different. All 20 are real differences, and none is thin-line weight: a pattern filled black (6), soft masks, including one with `/Matte`, and blend modes (4), transfer functions (2), shadings (2), a JPEG 2000 image decoded differently, an extra pale edge Ghostscript draws inside a black box (2), a rectangle PDF.js leaves out, CMYK colour, and a red square Quartz draws black. The rule that takes the sample starts each list at its first pair, so 19 of the 20 come from the fixtures, which are listed first. The one outside pair is on a file that has since left the set.

Pages where Inkbar agrees with fewer than three others went from 30 to 27 on the sets as they were with 74 outside files: 16 fixtures, as before, and 11 outside pages, down from 14. Of the 11, 6 are CMYK colour, 2 letters built from hairline strips, 1 a pale seam where a fill meets a line, 1 a headline's glyph edges, and 1 the map whose lines are wider than `THIN_LINE_WIDTH`. Thin lines at another weight no longer account for any of them. With the 122 outside files of the time the figures were 45 and 28; the twelfth outside page, a seam between two touching fills, is on a file since removed.

Read the counts with this in mind. Both samples are small, they predate the larger outside set, and give rough shares, not measured rates. The check now overstates disagreement much less, but it still calls some pairs different that a person would not, listed above, and it still misses the marks listed under "What the check cannot see".
