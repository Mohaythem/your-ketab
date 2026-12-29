# FOLIO_AUDIT.md — Folio upstream, and what of it is worth taking

Written 2026-12-28. Docs only: nothing in this file was adopted. Every "take it" below is Mohammed's decision.

## 1. Licence and attribution — the open question is answered

The Dec 24 finding was that `proclus381/folio` had no `LICENSE` file at all (issue #5 open, maintainer silent), which
made any reuse of its code legally grey and blocked the README attribution.

Checked again on 2026-12-28 against `https://api.github.com/repos/proclus381/folio` and the raw files:

- Upstream now **has** a `LICENSE`: GNU GPL v3, byte-identical to our own `LICENSE` (verified with `diff`).
- Upstream also has a `COPYRIGHT` file: `Copyright (C) 2026 proclus381`, plus notices for the parts it borrows
  (`vendor/three` MIT, `vendor/pdf-lib` MIT, `vendor/pdfjs` Apache 2.0, the interface typefaces OFL 1.1,
  `assets/type` and `assets/catalogue` under their own terms).
- Upstream `desktop/package.json` declares `"license": "GPL-3.0-only"`.
- Our repository had no `COPYRIGHT` file. One is now added at the root, keeping Folio's notice and pointing at the
  same third-party files we actually ship. `README.md` credits Folio and `proclus381` and now names the licence and
  the `COPYRIGHT` file.

So: attribution is compliant as it stands, and there is no licence conflict left to report. Nothing here needs a lawyer.

## 2. How this comparison was made

- Upstream: `git clone https://github.com/proclus381/folio` at `d973579` ("…desktop 1.0.3").
- Ours: this repository at `c793395` (v0.2.92) plus the README commit.
- Method: whole-tree file lists compared, then a per-file line diff of the shared front-end modules. No upstream file
  was opened for copying; this is an inventory, not a port.

| | upstream `d973579` | ours `c793395` |
| --- | --- | --- |
| files | 517 | 455 (`web/`) |
| files only upstream | 74 | — |
| files only ours | — | 12 |

## 3. What upstream has that we do not

**Additive, low risk (data and fonts; nothing reads them until something asks for them):**

- `assets/type/`: `arabic-b.bin` (a bold Arabic face — we ship only `arabic-r.bin`), `hebrew-b.bin`,
  `armenian-r.bin`, `georgian-r.bin`, `hangul-r.bin`, `hangul2-r.bin`, `signs-r.bin`, `editor-r.bin`.
- `assets/type/`: hyphenation for `da`, `es`, `nb`, `nl`, `pl`, `pt`, `sv` (`hyph-*.txt`). We have `de, el, en, en-gb,
  fr, grc, it, la`.
- `assets/type/scenes.txt` — the scene text its typesetter uses.

**A feature we do not have at all — the catalogue:**

- `assets/catalogue/*.txt` (Project Gutenberg, Standard Ebooks, Perseus / First1KGreek, Greek Library, Eulogikon,
  Edition Deutscher Idealismus) with `js/catalogue.js` and `js/catalogue-worker.js`. Its own `README.txt` says the
  lists carry titles, authors and addresses only, and that the texts are fetched from those libraries when a reader
  asks for one, under those libraries' terms. This is a discovery feature (browse a public catalogue, pull a public
  book), not a change to how our shelf works — but it is new UI, new network behaviour and a new licence surface
  (CC BY-SA 4.0 material in the Perseus list), so it is a project of its own, not a merge.

**1.0.x behaviour that upstream moved on to (ports, not merges):**

- `js/painter.js`, `js/painter-worker.js`, `js/hand.js`, `js/note.js`, `js/pagetex.js` — handwriting notes, tap-a-highlight,
  a bin for deleted things.
- `js/closeup.js`, `js/turned.js`, `js/pdfcrypt.js`, `js/blank.js` — reader and PDF handling.
- `js/type/`: `casts.js`, `dta.js`, `era.js`, `greeknames.js`, `plays.js`, `prose.js`, `scenes.js` — more of the
  typesetter's structure (plays, prose, dates).
- `desktop/` — an Electron app with electron-builder. We are Tauri v2; nothing here applies to us.

**Where the shared front end has drifted most** (lines changed, ours vs upstream, from `diff -U0`):

| module | + | − |
| --- | --- | --- |
| `js/main.js` | 660 | 275 |
| `js/bookmats.js` | 212 | 342 |
| `js/library.js` | 187 | 43 |
| `js/reader.js` | 146 | 151 |
| `js/arrange.js` | 107 | 17 |
| `js/reader-view.js` | 65 | 148 |
| `js/pdfdoc.js` | 61 | 78 |
| `js/pages.js` | 50 | 83 |
| `js/reader-fit.js` | 49 | 0 |
| `js/gestures.js` | 37 | 71 |

Every one of those files carries Your Ketab work on our side (Tauri hooks, RTL, zoom, the shelf), so a straight
`git merge` or a file-for-file copy would take our features back out. Any item taken from this list needs its own
port with its own tests.

**Files only we have:** `js/bookcases.js`, `js/recent.js`, `assets/type/minuscule-r.bin`, `assets/type/school-r.bin`,
`fonts/ibm-plex-sans-arabic.woff2`, the `sparrr-*` interface fonts and their `LICENSE-*.txt`.

## 4. What must not be taken (it would regress Your Ketab)

Tauri v2 shell and the Rust binary delta updater; Windows HKCU Open With registration and external-file library
matching; Arabic RTL 3D reading, logical `1..N` page numbering and `IBM Plex Sans Arabic`; the 3-zone tap-only zoom;
shelves-only Arrange; the collapsible All Books tree; `#panel` light-dismiss; the quiet startup update check. Any
upstream change touching these areas gets read line by line before it is considered, never copied.

## 5. Decisions left to Mohammed

1. Take the additive typefaces and hyphenation now (no UI change, no new code path), or leave them?
2. Is the catalogue a feature you want at all? If yes it gets its own plan; the Perseus list's CC BY-SA 4.0 needs its
   own notice in `COPYRIGHT` before anything ships.
3. Of the 1.0.x reader work (handwriting notes, tap-a-highlight, the bin), is any of it wanted? Each is a port with
   tests, not a merge.
4. `COPYRIGHT` names the holder as "the Your Ketab authors" — put your legal name there if you want it named.
