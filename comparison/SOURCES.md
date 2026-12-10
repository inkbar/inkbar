# Where the outside set comes from

The outside set is a selection of PDF files from GovDocs1, a research corpus of files collected from United States government web sites: the files a fixed rule picks, one added by hand, less 228 that read-throughs found unfit to publish: from the first pass of the rule, 48 after a reading of their text and 21 after a look at the drawings of their pages, and from two further passes, 159 after a reading of both together. 135 files remain. `corpus.json` lists each file with the address it was first downloaded from, the archive that holds it today and its SHA-256. `pnpm --filter @inkbar/comparison run fetch` downloads them into `.corpus/`.

## The corpus and its terms

Digital Corpora publishes GovDocs1 at https://digitalcorpora.org/corpora/file-corpora/files/ and keeps it in the Amazon S3 bucket `s3://digitalcorpora/` under `corpora/files/govdocs1/`, served at https://digitalcorpora.s3.amazonaws.com/. We read the pages quoted below on 8 December 2026.

The corpus page says:

> we have created and released a corpus of 1 million documents that are freely available for research and may be (to the best of our knowledge) freely redistributed. These documents were obtained by performing searches for words randomly chosen from the Unix dictionary, numbers randomly chosen between 1 and 1 million, and randomized combinations of the two, for documents of specified file types that resided on web servers in the .gov domain using the Yahoo an Google search engines.

> Please note that the files in this corpus are verbatim copies of files downloaded from USG webservers.

> Note: Due to accidental over-collection involving files from the State of California, approximately 13,722 files have been removed from the original corpus of 1 million files.

The site's terms of use, https://digitalcorpora.org/about-digitalcorpora/terms-of-use/, say:

> Unless otherwise notice, all original content on this site, including metadata, original scenario data, and teachers guides, are made available under the CC0 license. CC0 is in effect because these materials were made by US Government employees as part of their official duties. Any material that explicitly claims a copyright is not subject to the CC0 license.

The corpus's entry in the AWS Open Data registry, https://github.com/awslabs/open-data-registry/blob/main/datasets/digitalcorpora.yaml, says:

> License: There are no restrictions on the use of this data.

The corpus asks that published research cite Garfinkel, Farrell, Roussev and Dinolt, "Bringing Science to Digital Forensics with Standardized Forensic Corpora", DFRWS 2009, Montreal, Canada.

So the corpus allows redistribution and use, to the best of its makers' knowledge. Its CC0 covers the metadata and the site's own content. It does not license the collected documents themselves, and it says material that claims a copyright is outside it. The right to publish drawings of a document rests on the document's own status, which the next section covers.

## Works of the federal government

17 U.S.C. § 105(a), https://www.law.cornell.edu/uscode/text/17/105:

> Copyright protection under this title is not available for any work of the United States Government, but the United States Government is not precluded from receiving and holding copyrights transferred to it by assignment, bequest, or otherwise.

17 U.S.C. § 101, https://www.law.cornell.edu/uscode/text/17/101:

> A "work of the United States Government" is a work prepared by an officer or employee of the United States Government as part of that person's official duties.

A document federal staff wrote as part of their work is in the public domain in the United States, and anyone may publish drawings of its pages. The rule does not cover:

- works of state, city, county or tribal governments, which can hold copyright;
- works by contractors and grantees, including laboratories run by contractors for a federal agency, even when a federal site publishes them;
- third-party material inside a federal document, such as a reprinted article, a photograph or a copyright transferred to the government (the last clause of § 105(a));
- writing by civilian faculty of the schools listed in § 105(d)(2), who own it under § 105(b);
- works of foreign governments;
- status outside the United States, where other countries' law applies.

## The rule for a candidate

A file is a candidate when all of these hold:

1. It is a PDF: its name in the archive ends in `.pdf`.
2. It is at most 2,000,000 bytes.
3. The host in its original address is federal, by `isFederalHost` in `src/corpus.ts`:
   - a `.mil` host is federal;
   - a `.gov` host is federal when its registered name, the last two labels (`epa.gov` for `www.epa.gov`), is on the federal list in `federal-gov-domains.txt`. That list is the Domain name column of `current-federal.csv` in https://github.com/cisagov/dotgov-data at commit `55cd950fba14838a6f5dbaf05c8168b656926d66` (CC0 1.0), the registry's own list of .gov names held by federal executive, legislative and judicial bodies. States, cities, counties and tribes also hold .gov names, so `.gov` alone proves nothing. A name no longer registered is not on the list and does not count;
   - in both cases the host is not, and does not end in, a name on `NOT_FEDERAL_WORK_HOSTS`: laboratories run by contractors (the Department of Energy's national laboratories and sites, NASA's Jet Propulsion Laboratory, the Frederick National Laboratory); `osti.gov`, the Department of Energy's report library, which mostly holds papers from those laboratories; and the § 105(d)(2) schools that publish under `.mil`;
   - any other host is not federal, `fed.us` among them.
4. It is not encrypted: `qpdf --is-encrypted` exits 2.
5. It has at least one page, by `qpdf --show-npages`.
6. The text of its first three pages, from `pdftotext -l 3`, has no copyright notice, by `hasCopyrightNotice`: `©`, `(c)` or `Copyright` followed by a year, or `All rights reserved`.

The checks run in this order. Each file read out of an archive must also match the SHA-1 the corpus metadata gives for it, which ties the file to its original address; a mismatch stops the run.

The host rule and the notice check do not catch every file that is not a federal work. NASA centre hosts under `nasa.gov` carry papers by contractors, grantees and university staff, such as conference papers and workshop abstracts, and this rule keeps them. Any federal site can also carry a contractor's report or a reprint with no notice in its first three pages. `corpus.json` records each file's original address for anyone to check. Where the file name in that address names a person, `corpus.json` keeps the address only up to its folder, the last slash before the file name, and marks the file `urlTrimmed`; `NAMED_IN_ADDRESS` in `scripts/list.ts` lists those files by corpus number, and both runs of the script shorten them. Nothing is downloaded from these addresses: the fetch reads each file out of its archive.

## The selection

GovDocs1 comes in numbered archives of about 1,000 files each. The list script (`node scripts/list.ts`) reads them from `000` upward, keeps the candidates, and stops once there are at least 600. It then makes three passes over the candidates sorted by name, each taking every `Math.floor(n / 120)`th, the stride (`strideOf` in `src/corpus.ts`). The first pass starts at the first candidate; it is the pick the set began with, and its files are as they were. The second starts a third of the stride later and the third two thirds of it later, each taken to the whole candidate below (`passOffsets`), so no two passes take the same file and each is spread as evenly over the names as the first. It adds the files listed under "Files added by hand", then leaves out the files `REMOVALS` in the script names, listed under "Files left out after a read-through" and "Files left out after a look at the drawings". The removals come last, so the pick does not shift: the set is the rule's selection and the additions, less the removals. `corpus.json` records under `govdocs1` the stride, each pass with its offset, how many files it picked, whether those files have been read, how many of them were left out and their names; how many files the rule picked in all, how many were added by hand and the names of any of those left out (`removedByHand`), how many were removed in all and how many are pending. A pending file is one whose pages have not been read yet: `outsideFiles()` in `src/corpus.ts` leaves it out, so no drawing for the results, no score and no export takes it, and `export` refuses to run while any file is pending. Each file of the second or third pass has `pass`, 1 or 2.

The run on 8 December 2026 read subsets `000`, `001`, `002` and `003` and made the first pass. The run on 9 December 2026 read the same four subsets, found the same 726 candidates and added the second and third passes, every 6th candidate from the 3rd and from the 5th; the first pass came out file for file as before. The second pass would also take `001955`, which was added by hand before that pass existed and read with the first pass's files. It stays added by hand, as it was, and the second pass counts 120 files (`placeByHand`). The removals were applied later to the `corpus.json` it wrote, with `node scripts/list.ts --removals-only`, which reads that file and downloads nothing. It applies the removals not yet applied and checks the names: every file `corpus.json` records as removed must still be named in `REMOVALS`, and every name there must be a file it lists or one it records as removed. They come after the pick, so the result is the list a full run of `list.ts` gives.

|                                | Files |
| ------------------------------ | ----- |
| PDFs in the four subsets       | 1,004 |
| Removed: over 2,000,000 bytes  | 100   |
| Removed: host not federal      | 115   |
| Removed: encrypted             | 31    |
| Removed: no pages              | 0     |
| Removed: copyright notice      | 32    |
| Candidates                     | 726   |
| First pass, from the 1st       | 121   |
| Added by hand                  | 1     |
| Left out after a read-through  | 48    |
| Left out after the drawings    | 21    |
| Kept from the first pass       | 53    |
| Second pass, from the 3rd      | 120   |
| Third pass, from the 5th       | 121   |
| Left out of the further passes | 159   |
| In the set                     | 135   |

One file of the set has a scanned page, one whose only image is at least a million pixels by `pdfimages -list` over the first three pages: `000444`. Four more chosen files had one: `000357` and `001107`, left out after the read-through, and `001081` and `003010`, left out after the look at the drawings.

The corpus serves its files only inside the archives, with no address of their own. `corpus.json` gives each file's archive as `url`, and the fetch script reads only that file out of the archive with HTTP range requests, then checks its SHA-256.

Each file's `licence` reads `US federal government work, public domain in the US (17 U.S.C. 105)`.

## Files added by hand

None of the files the first pass chose has CJK text. One candidate has Chinese text drawn with embedded CID fonts, and we add it by hand:

- `001955`, from http://catdir.loc.gov/catdir/pinyin/romx111.pdf, a Library of Congress romanization guide. Its first three pages use the embedded fonts PMingLiU and SimSun.

Both read-throughs kept `001955`, so it is still the set's one file with CJK text. The set has no Japanese or Korean text.

## Files left out after a read-through

The host rule and the notice check decide from the address a file came from and from what its text says about copyright. Neither shows who wrote a file. A federal site also serves papers by university staff, reports by contractors and grantees, public comments and petitions filed by outside parties, journal articles it reprints and labelling written by a company, and few of these carry a notice in their first three pages. And a federal work is free to publish as far as copyright goes, but it can still name private individuals.

So every file of the selection was read before any of its pages is published: its original address, its document properties (title, author, creator and producer), and the text of its first three pages, the only pages ever drawn. For a scanned page the picture was read in place of the text. A file was left out when its first three pages, or plain evidence of who wrote it, show that it is not a work of the federal government; when its authorship could not be settled from what was read; or when it is a federal work that names private individuals or carries a restrictive marking. The maintainer approved the list. Nothing was downloaded for it.

| Category                                             | Files |
| ---------------------------------------------------- | ----- |
| Written by non-federal authors                       | 10    |
| Written jointly with non-federal authors             | 3     |
| Contractor or grantee report                         | 5     |
| Journal article reprint                              | 2     |
| Public comment or petition filed by an outside party | 6     |
| Third-party illustration used with permission        | 2     |
| Company-authored labelling                           | 2     |
| Biographies of outside speakers                      | 1     |
| Not a federal work, in all                           | 31    |
| Authorship unclear                                   | 5     |
| Names private individuals                            | 10    |
| Names individual staff                               | 1     |
| Carries a restrictive marking                        | 1     |
| Federal work left out for privacy, in all            | 12    |
| Left out, in all                                     | 48    |

The twelve federal works are in the public domain, and several are public records, such as court opinions and a sanctions listing. They are left out all the same. Their first three pages name private individuals together with the details of their cases, finances or work, and a published picture of those pages would spread those details further for no gain: the comparison needs ordinary pages, and any page will do. The restrictive marking is a release embargo on congressional testimony, long past, and is left out rather than judged.

Each removed file, by its GovDocs1 number:

| File     | Category                                             |
| -------- | ---------------------------------------------------- |
| `000016` | Third-party illustration used with permission        |
| `000025` | Third-party illustration used with permission        |
| `000142` | Written by non-federal authors                       |
| `000157` | Contractor or grantee report                         |
| `000266` | Written by non-federal authors                       |
| `000332` | Names private individuals                            |
| `000350` | Names private individuals                            |
| `000357` | Authorship unclear                                   |
| `000370` | Public comment or petition filed by an outside party |
| `000570` | Names private individuals                            |
| `000594` | Names private individuals                            |
| `000676` | Public comment or petition filed by an outside party |
| `000840` | Written by non-federal authors                       |
| `000885` | Written by non-federal authors                       |
| `001107` | Public comment or petition filed by an outside party |
| `001298` | Written by non-federal authors                       |
| `001311` | Authorship unclear                                   |
| `001379` | Authorship unclear                                   |
| `001385` | Written by non-federal authors                       |
| `001465` | Public comment or petition filed by an outside party |
| `001488` | Authorship unclear                                   |
| `001508` | Public comment or petition filed by an outside party |
| `001659` | Contractor or grantee report                         |
| `001666` | Biographies of outside speakers                      |
| `001796` | Company-authored labelling                           |
| `001854` | Company-authored labelling                           |
| `001980` | Written jointly with non-federal authors             |
| `002165` | Names private individuals                            |
| `002173` | Names private individuals                            |
| `002319` | Contractor or grantee report                         |
| `002671` | Written by non-federal authors                       |
| `002704` | Written jointly with non-federal authors             |
| `002713` | Contractor or grantee report                         |
| `002928` | Names private individuals                            |
| `003070` | Carries a restrictive marking                        |
| `003105` | Journal article reprint                              |
| `003173` | Authorship unclear                                   |
| `003181` | Written by non-federal authors                       |
| `003401` | Written by non-federal authors                       |
| `003410` | Written jointly with non-federal authors             |
| `003420` | Journal article reprint                              |
| `003432` | Contractor or grantee report                         |
| `003623` | Names individual staff                               |
| `003664` | Public comment or petition filed by an outside party |
| `003701` | Names private individuals                            |
| `003823` | Written by non-federal authors                       |
| `003945` | Names private individuals                            |
| `003952` | Names private individuals                            |

## Files left out after a look at the drawings

The read-through above worked from text: the original address, the document properties and the words `pdftotext` takes out of each page. Extracted text loses what a page shows. A photograph of a person has no text at all; a name printed across a map, a contact block set beside a headline or a credit line in a margin comes out of order or out of context, if it comes out at all. A drawing on the site shows all of it as the page does.

So every page of the 74 files then in the set, 191 pages, was looked at as a picture: each of the first three pages as Poppler drew it at 2 pixels per point, enlarged where the print was small, with its text checked through `pdftotext` where the wording mattered. The drawings were used only to read the pages. How any renderer drew a page played no part, and no file was kept or left out for it. A file was left out when a page shows:

- a private individual, named or pictured;
- a photograph of a person who can be recognised;
- a named member of staff with a direct telephone number or email address, outside the exception below;
- material by a third party, such as a company's products and artwork;
- plain evidence that the document is not a work of the federal government.

A file was also left out when the pages could not be confirmed fit to publish: where it was unclear whether a person named on a page acts for the government or as a private individual, where a page carries a marking whose meaning out of context is unclear, or where a page links to a personal web page. These seven were left out without a ruling on each. The maintainer approved the list.

| Category                                | Files |
| --------------------------------------- | ----- |
| Names private individuals               | 4     |
| Shows photographs of people             | 2     |
| Names staff with direct contact details | 6     |
| Third-party material                    | 1     |
| Not a federal work                      | 1     |
| Could not be confirmed fit to publish   | 7     |
| Left out, in all                        | 21    |

Each removed file, by its GovDocs1 number:

| File     | Category                                |
| -------- | --------------------------------------- |
| `000340` | Names private individuals               |
| `000588` | Shows photographs of people             |
| `000748` | Third-party material                    |
| `001081` | Names private individuals               |
| `001256` | Could not be confirmed fit to publish   |
| `001280` | Could not be confirmed fit to publish   |
| `001499` | Names staff with direct contact details |
| `001565` | Names private individuals               |
| `001928` | Names staff with direct contact details |
| `002181` | Not a federal work                      |
| `002207` | Could not be confirmed fit to publish   |
| `002250` | Names staff with direct contact details |
| `002388` | Names staff with direct contact details |
| `002478` | Could not be confirmed fit to publish   |
| `003010` | Could not be confirmed fit to publish   |
| `003049` | Shows photographs of people             |
| `003166` | Could not be confirmed fit to publish   |
| `003188` | Names staff with direct contact details |
| `003677` | Could not be confirmed fit to publish   |
| `003959` | Names private individuals               |
| `003969` | Names staff with direct contact details |

### The Federal Register exception

A notice in the Federal Register ends with a block headed "For further information contact", which names an official of the agency with an office telephone number and often an email address. Every notice carries one. It is the contact point the agency publishes for the public to use about that notice, printed in the official journal for that purpose, so a drawing of it spreads nothing the government did not set out to publish. Six files of the set are Federal Register notices whose only finding was that block, and they stay: `001030`, `001363`, `002372`, `002450`, `003830` and `003855`. The exception covers that block in a Federal Register notice and nothing else. A press contact on a news release or a named officer on a job announcement is left out, as above.

## Files of the further passes

The 241 files of the second and third passes were held out of every run as pending while they were read. They were downloaded with `pnpm fetch` and passed the same host rule, notice check and SHA-1 check as every candidate, and `pnpm draw:pending` drew their first three pages with Poppler alone. They were read before any other renderer drew them and before anything about them was scored. So no removal can depend on how a renderer drew a page. For each file the reading covered its original address, its document properties from `pdfinfo` (title, author, creator and producer), the text of its first three pages from `pdftotext`, and the Poppler drawing of each of those pages at 2 pixels per point, looked at as a picture and enlarged where the print was small. Text and pictures were read together, so the standard of both earlier read-throughs applied at once. A file was left out when its properties or any of its first three pages show:

- a private individual in a personal capacity, such as a party to a case or a member of the public, or that person's address, telephone number or other identifier;
- a named member of staff or other contact with a direct telephone number or email address, or a photograph of a person who can be recognised, other than a senior public official in that role;
- material by a third party, such as a company's logo or products, a reprinted article, or a photograph or map credited to an outside source;
- signs that the document is not a work of the federal government, such as authors at a university, company or contractor, a conference paper, a filing by an outside party, or a document of another government;
- a restrictive marking;
- content unsuitable to show out of context.

A file whose reading could not settle it was left out as well, without a ruling on each. The Federal Register exception above applied to these passes too: six files kept from them are Federal Register pages whose contact block was the only finding, `000196`, `001367`, `001940`, `003073`, `003300` and `003821`. The maintainer approved the list. Where a file showed more than one of these, it is listed under the first that applies, in the order of the list above.

Of the 241, 82 stay and 159 are left out: 79 of the second pass's 120 and 80 of the third pass's 121.

| Category                                | Second pass | Third pass | Both |
| --------------------------------------- | ----------- | ---------- | ---- |
| Names private individuals               | 27          | 21         | 48   |
| Names staff with direct contact details | 19          | 19         | 38   |
| Shows photographs of people             | 4           | 2          | 6    |
| Third-party material                    | 6           | 7          | 13   |
| Not a federal work                      | 12          | 17         | 29   |
| Carries a restrictive marking           | 0           | 1          | 1    |
| Could not be confirmed fit to publish   | 11          | 13         | 24   |
| Left out, in all                        | 79          | 80         | 159  |

Each removed file, by its GovDocs1 number:

| File     | Pass   | Category                                |
| -------- | ------ | --------------------------------------- |
| `000011` | second | Names private individuals               |
| `000013` | third  | Could not be confirmed fit to publish   |
| `000020` | second | Names private individuals               |
| `000135` | second | Names staff with direct contact details |
| `000140` | third  | Names staff with direct contact details |
| `000147` | second | Names private individuals               |
| `000150` | third  | Third-party material                    |
| `000166` | third  | Not a federal work                      |
| `000272` | second | Names staff with direct contact details |
| `000324` | third  | Names staff with direct contact details |
| `000336` | second | Names private individuals               |
| `000338` | third  | Names staff with direct contact details |
| `000345` | second | Names private individuals               |
| `000347` | third  | Names staff with direct contact details |
| `000353` | second | Names private individuals               |
| `000360` | second | Names staff with direct contact details |
| `000362` | third  | Names private individuals               |
| `000368` | third  | Names private individuals               |
| `000562` | second | Names private individuals               |
| `000568` | third  | Names private individuals               |
| `000574` | second | Names private individuals               |
| `000578` | third  | Names private individuals               |
| `000586` | third  | Names private individuals               |
| `000590` | second | Not a federal work                      |
| `000592` | third  | Names private individuals               |
| `000605` | second | Names private individuals               |
| `000610` | third  | Names private individuals               |
| `000632` | third  | Names private individuals               |
| `000742` | second | Names private individuals               |
| `000746` | third  | Not a federal work                      |
| `000751` | second | Names staff with direct contact details |
| `000753` | third  | Names staff with direct contact details |
| `000770` | second | Names private individuals               |
| `000813` | third  | Not a federal work                      |
| `000834` | third  | Names private individuals               |
| `000853` | second | Names staff with direct contact details |
| `000878` | third  | Could not be confirmed fit to publish   |
| `000899` | second | Not a federal work                      |
| `000904` | third  | Names staff with direct contact details |
| `000955` | second | Not a federal work                      |
| `001024` | third  | Not a federal work                      |
| `001032` | second | Names staff with direct contact details |
| `001059` | third  | Names staff with direct contact details |
| `001064` | second | Third-party material                    |
| `001067` | third  | Third-party material                    |
| `001071` | second | Could not be confirmed fit to publish   |
| `001092` | second | Names private individuals               |
| `001097` | third  | Could not be confirmed fit to publish   |
| `001132` | third  | Names staff with direct contact details |
| `001148` | second | Names private individuals               |
| `001150` | third  | Not a federal work                      |
| `001270` | second | Third-party material                    |
| `001273` | third  | Not a federal work                      |
| `001284` | second | Not a federal work                      |
| `001294` | third  | Names staff with direct contact details |
| `001300` | second | Names private individuals               |
| `001341` | second | Names private individuals               |
| `001374` | second | Shows photographs of people             |
| `001376` | third  | Could not be confirmed fit to publish   |
| `001388` | second | Shows photographs of people             |
| `001406` | third  | Not a federal work                      |
| `001481` | second | Could not be confirmed fit to publish   |
| `001490` | second | Names private individuals               |
| `001512` | second | Names staff with direct contact details |
| `001528` | third  | Not a federal work                      |
| `001650` | second | Names staff with direct contact details |
| `001657` | third  | Not a federal work                      |
| `001664` | third  | Not a federal work                      |
| `001673` | second | Could not be confirmed fit to publish   |
| `001676` | third  | Could not be confirmed fit to publish   |
| `001680` | second | Third-party material                    |
| `001785` | third  | Could not be confirmed fit to publish   |
| `001815` | third  | Names private individuals               |
| `001882` | second | Not a federal work                      |
| `001930` | second | Could not be confirmed fit to publish   |
| `001964` | second | Not a federal work                      |
| `001977` | third  | Third-party material                    |
| `001987` | second | Not a federal work                      |
| `002096` | third  | Names private individuals               |
| `002169` | second | Names private individuals               |
| `002171` | third  | Carries a restrictive marking           |
| `002175` | second | Names private individuals               |
| `002179` | third  | Names private individuals               |
| `002185` | second | Names staff with direct contact details |
| `002203` | third  | Names private individuals               |
| `002209` | second | Names private individuals               |
| `002211` | third  | Names private individuals               |
| `002314` | second | Names staff with direct contact details |
| `002317` | third  | Names private individuals               |
| `002332` | second | Names staff with direct contact details |
| `002356` | third  | Names staff with direct contact details |
| `002384` | third  | Not a federal work                      |
| `002453` | second | Could not be confirmed fit to publish   |
| `002456` | third  | Could not be confirmed fit to publish   |
| `002463` | second | Could not be confirmed fit to publish   |
| `002465` | third  | Could not be confirmed fit to publish   |
| `002471` | second | Not a federal work                      |
| `002476` | third  | Not a federal work                      |
| `002483` | second | Could not be confirmed fit to publish   |
| `002487` | third  | Names staff with direct contact details |
| `002491` | second | Shows photographs of people             |
| `002577` | third  | Not a federal work                      |
| `002665` | second | Names staff with direct contact details |
| `002678` | third  | Not a federal work                      |
| `002693` | second | Third-party material                    |
| `002698` | third  | Could not be confirmed fit to publish   |
| `002707` | second | Third-party material                    |
| `002710` | third  | Third-party material                    |
| `002717` | second | Names staff with direct contact details |
| `002732` | second | Not a federal work                      |
| `002738` | third  | Names staff with direct contact details |
| `002843` | second | Names private individuals               |
| `002860` | third  | Third-party material                    |
| `002918` | third  | Could not be confirmed fit to publish   |
| `002959` | third  | Not a federal work                      |
| `002988` | second | Names private individuals               |
| `003045` | second | Could not be confirmed fit to publish   |
| `003052` | second | Not a federal work                      |
| `003054` | third  | Could not be confirmed fit to publish   |
| `003065` | second | Names staff with direct contact details |
| `003068` | third  | Shows photographs of people             |
| `003114` | second | Names private individuals               |
| `003158` | third  | Not a federal work                      |
| `003178` | third  | Names private individuals               |
| `003183` | second | Not a federal work                      |
| `003192` | second | Names private individuals               |
| `003194` | third  | Not a federal work                      |
| `003207` | second | Names staff with direct contact details |
| `003397` | third  | Names staff with direct contact details |
| `003403` | second | Names staff with direct contact details |
| `003406` | third  | Names staff with direct contact details |
| `003413` | second | Names staff with direct contact details |
| `003417` | third  | Could not be confirmed fit to publish   |
| `003424` | second | Third-party material                    |
| `003428` | third  | Names private individuals               |
| `003439` | second | Names staff with direct contact details |
| `003648` | third  | Names staff with direct contact details |
| `003674` | third  | Names private individuals               |
| `003680` | second | Could not be confirmed fit to publish   |
| `003682` | third  | Names private individuals               |
| `003689` | second | Names private individuals               |
| `003695` | second | Could not be confirmed fit to publish   |
| `003699` | third  | Third-party material                    |
| `003827` | third  | Names staff with direct contact details |
| `003834` | third  | Names staff with direct contact details |
| `003853` | third  | Names staff with direct contact details |
| `003858` | second | Could not be confirmed fit to publish   |
| `003860` | third  | Names private individuals               |
| `003864` | second | Names private individuals               |
| `003866` | third  | Third-party material                    |
| `003897` | second | Names staff with direct contact details |
| `003941` | third  | Could not be confirmed fit to publish   |
| `003947` | second | Names private individuals               |
| `003950` | third  | Names private individuals               |
| `003954` | second | Names private individuals               |
| `003957` | third  | Shows photographs of people             |
| `003962` | second | Shows photographs of people             |
| `003971` | second | Not a federal work                      |
| `003978` | third  | Names staff with direct contact details |
