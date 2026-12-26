---
name: press
description: Print and e-book files — an HTML magazine or picture book becomes a press PDF with bleed, a printer's check and an EPUB
when_to_use: "Use when pages must leave the screen — a magazine, picture book or booklet set for a printer (bleed, trim, binding side, pages in fours) or turned into a fixed-layout e-book. Not /carousel (social slides), /convert (files to Markdown) or /higgs (making the pictures). Triggers on: press, print-ready, bleed, trim size, saddle stitch, flatplan, send to the printer, magazine pdf, epub, ebook, مطبعة, ملف الطباعة, مجلة للطباعة, كتاب إلكتروني."
argument-hint: "plan|pdf|check|epub <file> [--trim 200x275] [--bleed 3] [--binding rtl]"
lane: build
effort: medium
---

# Press — from HTML pages to paper and to an e-book

One tool, `node ~/kun/scripts/press.mjs`, local and free. It prints and sends nothing: a person does.

## Before the first page

1. **Read the project's own rules**: `brand/kit.json`, its decisions, and whether its pictures may be printed at all.
   Leave to post on screen is not leave to sell on paper. Ask when it is not written.
2. **Settle four numbers**: trim size, page count, binding side, bleed. Arabic binds on the right (`--binding rtl`).
   Defaults: 3 mm of bleed, 300 dpi.
3. **Plan the pages**: `press.mjs plan --pages 48 --binding rtl`. Stapled booklets come in fours. The plan says which
   pages face each other and which pair is in the middle, the only pair with no join in a picture across it.

## Make

| Step  | Command                                                                              | Leaves                               |
| ----- | ------------------------------------------------------------------------------------ | ------------------------------------ |
| PDF   | `press.mjs pdf issue.html --trim 200x275 --binding rtl --title "…" --out issue.pdf`  | the PDF, and each page's words       |
| Check | `press.mjs check issue.pdf --trim 200x275 --binding rtl --pages 48`                  | one line a check; exit 1 when one fails |
| Book  | `press.mjs epub issue.pdf --title "…" --author "…" --lang ar --binding rtl`          | a fixed-layout EPUB, through epubcheck |

The HTML's contract is at the top of `press.mjs`: one `<section>` a page, sized with `var(--bleed, 0mm)`, nothing fetched
from the web. The same file then prints at home with no bleed.

## Then look

Numbers do not see a face in the fold. Give the pages to the `media-qa` agent (its picture-book check), or render them with
`pdftoppm -r 60 -png` and read every page: letters joined, nothing important within 5 mm of the cut, the fold clear.

## What it can not do

- **Press colour.** The PDF is RGB. Ask the printer for their profile, bleed, binding and smallest run, and whether they
  accept Type 3 fonts (what Chrome makes of an OpenType CFF font; the letters are sharp shapes).
- **Sharpen a small picture.** A page 206 mm wide with bleed needs 2433 px at 300 dpi. A picture from a chat seat is often
  1500 px or so and fails the check. Place it smaller or have it drawn larger; do not only scale it up to pass.
- **Say a shop will take the e-book.** epubcheck proves the format. Open it in the shop's own previewer too.

Needs Google Chrome, `brew install poppler epubcheck` and python3. Tests: `node --test ~/kun/scripts/press.test.mjs`.
The EPUB builder is from picture-book-kit (MIT, licence beside it in `scripts/press/`).
