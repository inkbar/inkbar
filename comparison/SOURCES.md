# Where the outside set comes from

The outside set is a selection of PDF files from GovDocs1, a research corpus of files collected from United States government web sites. `corpus.json` lists each file with the address it was first downloaded from, the archive that holds it today and its SHA-256. `pnpm --filter @inkbar/comparison run fetch` downloads them into `.corpus/`.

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

The host rule and the notice check do not catch every file that is not a federal work. NASA centre hosts under `nasa.gov` carry papers by contractors, grantees and university staff, such as conference papers and workshop abstracts, and this rule keeps them. Any federal site can also carry a contractor's report or a reprint with no notice in its first three pages. `corpus.json` records each file's original address for anyone to check.

## The selection

GovDocs1 comes in numbered archives of about 1,000 files each. The list script (`node scripts/list.ts`) reads them from `000` upward, keeps the candidates, and stops once there are at least 600. It then takes `pick(candidates, 120)`: the candidates sorted by name, every `Math.floor(n / 120)`th starting at the first.

The run on 8 December 2026 read subsets `000`, `001`, `002` and `003`:

|                               | Files |
| ----------------------------- | ----- |
| PDFs in the four subsets      | 1,004 |
| Removed: over 2,000,000 bytes | 100   |
| Removed: host not federal     | 115   |
| Removed: encrypted            | 31    |
| Removed: no pages             | 0     |
| Removed: copyright notice     | 32    |
| Candidates                    | 726   |
| Chosen by `pick`, every 6th   | 121   |
| Added by hand                 | 1     |

Five of the chosen files have a scanned page, one whose only image is at least a million pixels by `pdfimages -list`: `000357`, `000444`, `001081`, `001107` and `003010`.

The corpus serves its files only inside the archives, with no address of their own. `corpus.json` gives each file's archive as `url`, and the fetch script reads only that file out of the archive with HTTP range requests, then checks its SHA-256.

Each file's `licence` reads `US federal government work, public domain in the US (17 U.S.C. 105)`.

## Files added by hand

None of the chosen files has CJK text. One candidate has Chinese text drawn with embedded CID fonts, and we add it by hand:

- `001955`, from http://catdir.loc.gov/catdir/pinyin/romx111.pdf, a Library of Congress romanization guide. Its first three pages use the embedded fonts PMingLiU and SimSun.

The set has no Japanese or Korean text.
