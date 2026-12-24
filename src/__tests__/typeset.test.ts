import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Book } from '../bridge/types';
import { SamplePageSource } from '../reader/sample-pages';
import { TypesetPageSource } from '../typeset/engine';
import { parseEpub, parseMarkdown, parsePlainText } from '../typeset/parsers';
import { detectRtl, TYPESET_STYLES } from '../typeset/styles';

function buildMinimalEpub(options: {
  title: string;
  author: string;
  language?: string;
  rtl?: boolean;
  chapters: Array<{ id: string; heading: string; body: string }>;
}): Uint8Array {
  const manifestItems = options.chapters
    .map(
      (c) =>
        `<item id="${c.id}" href="${c.id}.xhtml" media-type="application/xhtml+xml"/>`,
    )
    .join('\n');
  const spineRefs = options.chapters
    .map((c) => `<itemref idref="${c.id}"/>`)
    .join('\n');

  const files: Record<string, Uint8Array> = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    ),
    'OEBPS/content.opf': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>${options.title}</dc:title>
          <dc:creator>${options.author}</dc:creator>
          <dc:language>${options.language ?? 'en'}</dc:language>
        </metadata>
        <manifest>${manifestItems}</manifest>
        <spine${options.rtl ? ' page-progression-direction="rtl"' : ''}>${spineRefs}</spine>
      </package>`,
    ),
  };

  for (const ch of options.chapters) {
    files[`OEBPS/${ch.id}.xhtml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>${ch.heading}</title></head>
        <body>
          <h1>${ch.heading}</h1>
          <p>${ch.body}</p>
        </body>
      </html>`,
    );
  }

  return zipSync(files);
}

describe('detectRtl', () => {
  it('detects Arabic and Hebrew RTL text accurately', () => {
    expect(detectRtl('مقدمة في فن العمارة والخط العربي')).toBe(true);
    expect(detectRtl('שלום עולם ספרות')).toBe(true);
    expect(detectRtl('The Architecture of Quiet Spaces')).toBe(false);
    expect(detectRtl('')).toBe(false);
  });
});

describe('parsePlainText & parseMarkdown', () => {
  it('parses plain text with chapter headings and paragraphs', () => {
    const raw = `Chapter 1: Morning Light

First paragraph about daylight and oak tables.

Second paragraph continuing the study.

Chapter 2: Evening Calm

A quiet lamp illuminates the desk.`;

    const doc = parsePlainText(raw, 'quiet-notes.txt');
    expect(doc.title).toBe('quiet notes');
    expect(doc.rtl).toBe(false);
    expect(doc.chapters).toHaveLength(2);
    expect(doc.chapters[0].heading).toBe('Chapter 1: Morning Light');
    expect(doc.chapters[0].paragraphs).toHaveLength(2);
    expect(doc.chapters[1].heading).toBe('Chapter 2: Evening Calm');
  });

  it('parses Markdown with frontmatter, headings, and inline stripping', () => {
    const md = `---
title: Notes on Paper
author: Elena Marchetti
---

# Ignored Duplicate or Main Title

## First Section

Read **carefully** in [the library](https://example.com) with *warm* light.

## Second Section

- Item one
- Item two`;

    const doc = parseMarkdown(md, 'fallback.md');
    expect(doc.title).toBe('Notes on Paper');
    expect(doc.author).toBe('Elena Marchetti');
    expect(doc.chapters).toHaveLength(2);
    expect(doc.chapters[0].heading).toBe('First Section');
    expect(doc.chapters[0].paragraphs[0]).toContain('Read carefully in the library with warm light.');
    expect(doc.chapters[1].paragraphs[0]).toContain('• Item one');
  });
});

describe('parseEpub & TypesetPageSource', () => {
  it('unpacks an EPUB archive via fflate, paginates chapters, switches styles, and searches text', async () => {
    const epubBytes = buildMinimalEpub({
      title: 'Island Lanterns',
      author: 'Henrik Solberg',
      chapters: [
        {
          id: 'ch1',
          heading: 'Harbor Arrival',
          body: 'The brass lantern glows warmly across the quiet stone pier at dusk.',
        },
        {
          id: 'ch2',
          heading: 'Starlight Charts',
          body: 'Celestial coordinates guide the night watchman through winter gales.',
        },
      ],
    });

    const doc = parseEpub(epubBytes, 'fallback.epub');
    expect(doc.title).toBe('Island Lanterns');
    expect(doc.author).toBe('Henrik Solberg');
    expect(doc.rtl).toBe(false);
    expect(doc.chapters).toHaveLength(2);

    const source = new TypesetPageSource(doc, { spineColor: '#2f3e56' });
    // Title + Contents + at least 2 chapter pages
    expect(source.pageCount).toBeGreaterThanOrEqual(4);
    expect(source.getStyle()).toBe('classic');

    const hits = await source.searchText('brass lantern');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].snippet.toLowerCase()).toContain('brass lantern');

    const canvas = await source.renderPage(1, 1);
    expect(canvas.width).toBeGreaterThan(800);
    expect(canvas.height).toBe(1280);

    // Style switching works across all 4 styles
    expect(Object.keys(TYPESET_STYLES)).toEqual(['classic', 'modern', 'manuscript', 'arabic']);
    source.setStyle('modern');
    expect(source.getStyle()).toBe('modern');
    source.setStyle('manuscript');
    expect(source.getStyle()).toBe('manuscript');

    source.dispose();
    await expect(source.renderPage(1)).rejects.toThrow(/disposed/i);
  });

  it('detects RTL on Arabic EPUBs and renders searchable Arabic sample books', async () => {
    const arEpub = buildMinimalEpub({
      title: 'رسائل في الخط العربي',
      author: 'طارق المنصور',
      language: 'ar',
      rtl: true,
      chapters: [
        {
          id: 'ch1',
          heading: 'الفصل الأول',
          body: 'يتناغم ضوء الصباح مع نقوش المشربية الخشبية في قاعة المطالعة.',
        },
      ],
    });

    const doc = parseEpub(arEpub, 'arabic.epub');
    expect(doc.rtl).toBe(true);
    const source = new TypesetPageSource(doc);
    expect(source.rtl).toBe(true);
    expect(source.getStyle()).toBe('arabic');
    const epubHits = await source.searchText('المشربية');
    expect(epubHits.length).toBeGreaterThan(0);
    source.dispose();

    // Verify Arabic RTL SamplePageSource
    const arSampleBook: Book = {
      id: 'ar-sample-1',
      title: 'مقدمة في فن العمارة والخط العربي',
      author: 'د. طارق المنصور',
      filePath: 'sample://arabic-architecture-calligraphy.pdf',
      format: 'pdf',
      pageCount: 120,
      currentPage: 1,
      aspect: 0.72,
      spineColor: '#1f4f3d',
      shelfId: 'default',
      coverData: null,
      rtl: true,
      addedAt: Date.now(),
      lastOpenedAt: null,
    };
    const arSample = new SamplePageSource(arSampleBook);
    expect(arSample.rtl).toBe(true);
    const sampleHits = await arSample.searchText('المشربية');
    expect(sampleHits.length).toBeGreaterThan(0);
    const page1 = await arSample.renderPage(1);
    expect(page1.height).toBe(1280);
    arSample.dispose();
  });
});
