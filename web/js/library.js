// Import PDFs into the library (texts and EPUBs too, made into books first: textbook.js) and export them back out with
// annotations flattened in.

import { openPdf, readMeta, readOutline, readsRightToLeft, renderPageToCanvas, canvasToBlob, TONE_V } from './pdfdoc.js';
import { chooseLook } from './textures.js';
import { bookDims } from './book3d.js';
import { strokePolygons, strokeLook } from './ink.js';
import { fromFor, fromOf, leavesOf, startOf } from './leaves.js';
import * as store from './store.js';
import { COVER_V, analyseCover, coverCut, judgeCover } from './cover.js';
import { coverOf, isText, newChoice, printOf, saidOf, typeset } from './textbook.js';
export { matchLibraryBook } from './recent.js';

function newId() {
  return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** A right-to-left book's pages turned round, as they lie in a bound volume: the first page last,
 *  so it opens at the end and is read back through it (leaves.js, and columns.js for Chinese). */
async function turnedRound(buf) {
  const { PDFDocument, PDFName, ReadingDirection } = await import('../vendor/pdf-lib/pdf-lib.esm.min.js');
  const pdf = await PDFDocument.load(buf, { ignoreEncryption: true });
  const all = pdf.getPages();
  for (let i = all.length - 1; i >= 0; i--) pdf.removePage(i);
  for (const p of all.reverse()) pdf.addPage(p);
  pdf.catalog.delete(PDFName.of('PageLabels'));
  pdf.catalog.getOrCreateViewerPreferences().setReadingDirection(ReadingDirection.R2L);
  return pdf.save();
}

/**
 * A book already on the shelf, turned round to be read the other way (or back): its stored pages
 * reversed, and everything that points at a page — outline, bookmarks, flags, marks, the place
 * left off — counted from the other end. For a book that was here before its direction was known.
 */
export async function turnBookRound(meta) {
  const blob = await store.getFile(meta.id);
  if (!blob) throw new Error('The PDF file is missing.');
  const kept = await turnedRound(await blob.arrayBuffer());
  const n = meta.pages;
  const leaves = leavesOf(n, fromOf(meta));
  const turned = { ...meta, size: kept.byteLength };
  if (meta.rtl) delete turned.rtl;
  else {
    turned.rtl = true;
    turned.cut = 1; // its cover lies inside at the end, as at import
  }
  turned.spread = leaves - (meta.spread || 0);
  if (meta.side != null) turned.side = 1 - meta.side;
  if (meta.bookmarks) turned.bookmarks = [...new Set(meta.bookmarks.map((s) => leaves - s))].sort((a, b) => a - b);
  if (meta.flagNames) turned.flagNames = Object.fromEntries(Object.entries(meta.flagNames).map(([s, name]) => [leaves - +s, name]));
  if (meta.outline) turned.outline = meta.outline.map((o) => (o.page ? { ...o, page: n - o.page + 1 } : o));
  for (const k of ['nums', 'own', 'near']) delete turned[k];
  const marks = new Map([...(await store.getMarks(meta.id))].map(([page, strokes]) => [n - page + 1, strokes]));
  await store.resetBook(turned, new Blob([kept], { type: 'application/pdf' }), null, marks);
  Object.assign(meta, turned);
  for (const k of ['nums', 'own', 'near']) delete meta[k];
  if (!turned.rtl) delete meta.rtl;
  return meta;
}

/**
 * Import files one at a time (keeps memory low on iPad).
 *   shelf, shelfName  put the new books on one of your shelves
 *   sectionFor(file)  their section on it (a folder's subfolder), or null
 *   onAdded(meta)     after each book is stored
 * @returns {Promise<{added: object[], skipped: string[], failed: string[], known: {meta, file}[]}>}
 *   known: files that were already in the library, with the book they are
 */
export async function importFiles(files, existing, onProgress, { shelf = null, shelfName = null, order = null, sectionFor = null, externalPathFor = null, onAdded = null } = {}) {
  const added = [];
  const skipped = [];
  const failed = [];
  const already = [];
  const byPrint = new Map(existing.filter((m) => m.fingerprint).map((m) => [m.fingerprint, m]));
  const known = new Set(byPrint.keys());
  const list = [...files];
  for (let i = 0; i < list.length; i++) {
    const file = list[i];
    const extPath = (externalPathFor && externalPathFor(file)) || (typeof file.externalPath === 'string' && file.externalPath.trim()) || null;
    const text = isText(file);
    if (!text && !isPdf(file)) {
      failed.push(file.name);
      continue;
    }
    onProgress && onProgress(i, list.length, file.name);
    let doc = null;
    try {
      const buf = await file.arrayBuffer();
      if (text) {
        const fp = await printOf(buf);
        if (known.has(fp)) {
          skipped.push(file.name);
          if (byPrint.has(fp)) already.push({ meta: byPrint.get(fp), file });
          continue;
        }
        const { meta, pdf, cover, made } = await makeBook(file, buf, fp, (x) => onProgress && onProgress(i + x - 0.5, list.length, file.name));
        Object.assign(meta, {
          addedAt: Date.now() + i,
          shelf,
          shelfName,
          section: (shelf && sectionFor && sectionFor(file)) || null,
          ...(extPath ? { externalPath: extPath } : {}),
          ...(order != null ? { order: order + i } : {}),
        });
        await store.addBook(meta, pdf, cover, made);
        known.add(fp);
        added.push(meta);
        onAdded && onAdded(meta);
        continue;
      }
      doc = await openPdf(buf);
      const fp = `${(doc.fingerprints && doc.fingerprints[0]) || ''}:${file.size}`;
      if (known.has(fp)) {
        skipped.push(file.name);
        if (byPrint.has(fp)) already.push({ meta: byPrint.get(fp), file });
        continue;
      }
      const m = await readMeta(doc, file.name);
      let outline = await readOutline(doc);
      const rtl = m.pages > 1 && (await readsRightToLeft(doc, [m.title, m.author, file.name, ...outline.map((o) => o.title)].join(' ')).catch(() => false));
      const coverW = 1024;
      const cover = await renderPageToCanvas(doc, 1, coverW, Math.round(coverW / m.coverAspect));
      const analysis = await judgeCover(cover, doc);
      const coverBlob = await canvasToBlob(cover, 'image/jpeg', 0.86);
      cover.width = cover.height = 1;
      const id = newId();
      const look = chooseLook(id, m.title, analysis);
      const meta = {
        id,
        title: m.title,
        author: m.author,
        pages: m.pages,
        aspect: m.aspect,
        pageW: m.pageW,
        pageH: m.pageH,
        size: file.size,
        fileName: file.name,
        addedAt: Date.now() + i,
        openedAt: 0,
        spread: 0,
        bookmarks: [],
        outline: outline.slice(0, 400),
        fingerprint: fp,
        look,
        coverV: COVER_V,
        shelf,
        shelfName,
        section: (shelf && sectionFor && sectionFor(file)) || null,
        ...(extPath ? { externalPath: extPath } : {}),
        ...(order != null ? { order: order + i } : {}),
      };
      if (rtl) {
        // read from the other end: its cover lies inside at the end, and it opens there
        meta.rtl = true;
        meta.cut = 1;
      } else if (analysis.text) meta.cut = 1; // (should you want it on the outside, it is still there to read)
      else if (look.coverMode === 'image') meta.cut = await coverCut(doc).catch(() => undefined);
      if (fromFor(meta) > 1) meta.from = fromFor(meta);
      meta.spread = startOf(meta);
      const kept = rtl ? await turnedRound(buf).catch(() => null) : null;
      if (rtl && !kept) delete meta.rtl, (meta.spread = 0);
      if (kept) {
        meta.size = kept.byteLength;
        meta.outline = meta.outline.map((o) => (o.page ? { ...o, page: m.pages - o.page + 1 } : o));
      }
      await store.addBook(meta, new Blob([kept || buf], { type: 'application/pdf' }), coverBlob);
      known.add(fp);
      added.push(meta);
      onAdded && onAdded(meta);
    } catch (err) {
      console.error('import failed', file.name, err);
      failed.push(file.name);
    } finally {
      if (doc) doc.destroy();
    }
  }
  return { added, skipped, failed, known: already };
}

const isPdf = (f) => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name);

function hashPathId(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'ext:' + (h >>> 0).toString(36) + str.length.toString(36);
}

/**
 * Inspect an external PDF/EPUB/text file purely in memory (zero IndexedDB writes)
 * and return an ephemeral book meta + PDF Blob ready for Reader.openExternal().
 */
export async function inspectExternalFile(file, { filePath = null, prevRecent = null } = {}) {
  const text = isText(file);
  if (!text && !isPdf(file)) throw new Error('Unsupported file type');
  const buf = await file.arrayBuffer();
  const id = hashPathId(filePath || `${file.name}:${file.size}:${file.lastModified || 0}`);

  if (text) {
    const fp = await printOf(buf);
    const choice = newChoice();
    const made = await typeset({ key: id, file: { name: file.name, bytes: buf }, choice, cover: false });
    const pdfBlob = new Blob([made.pdf], { type: 'application/pdf' });
    const doc = await openPdf(made.pdf);
    try {
      const m = await readMeta(doc, file.name);
      const title = made.about.title || m.title;
      const outline = (await readOutline(doc).catch(() => [])).slice(0, 400);
      const look = chooseLook(id, title, { designed: false, filled: false, text: true });
      const meta = {
        id,
        external: true,
        externalPath: filePath || null,
        title,
        author: made.about.author || '',
        pages: made.pages,
        aspect: m.aspect,
        pageW: m.pageW,
        pageH: m.pageH,
        size: pdfBlob.size,
        fileName: file.name,
        addedAt: Date.now(),
        openedAt: Date.now(),
        spread: 0,
        bookmarks: [],
        outline,
        fingerprint: fp,
        look,
        coverV: COVER_V,
        cut: 1,
        pageTone: '#ffffff',
        toneV: TONE_V,
        inner: 1,
        text: saidOf(made, choice),
        ...(made.rtl ? { rtl: true } : {}),
      };
      meta.spread = prevRecent && prevRecent.spread != null ? prevRecent.spread : startOf(meta);
      return { meta, pdfBlob, sourceFile: file };
    } finally {
      doc.destroy();
    }
  }

  let doc = null;
  try {
    doc = await openPdf(buf);
    const fp = `${(doc.fingerprints && doc.fingerprints[0]) || ''}:${file.size}`;
    const m = await readMeta(doc, file.name);
    let outline = await readOutline(doc).catch(() => []);
    const rtl =
      prevRecent && prevRecent.rtl != null
        ? !!prevRecent.rtl
        : m.pages > 1 && (await readsRightToLeft(doc, [m.title, m.author, file.name, ...outline.map((o) => o.title)].join(' ')).catch(() => false));
    const look = chooseLook(id, m.title, { designed: false, filled: false, text: true });
    const meta = {
      id,
      external: true,
      externalPath: filePath || null,
      title: m.title,
      author: m.author,
      pages: m.pages,
      aspect: m.aspect,
      pageW: m.pageW,
      pageH: m.pageH,
      size: file.size,
      fileName: file.name,
      addedAt: Date.now(),
      openedAt: Date.now(),
      spread: 0,
      bookmarks: [],
      outline: outline.slice(0, 400),
      fingerprint: fp,
      look,
      coverV: COVER_V,
      cut: 1,
      ...(rtl ? { rtl: true } : {}),
    };
    const kept = rtl ? await turnedRound(buf).catch(() => null) : null;
    if (rtl && !kept) delete meta.rtl;
    if (kept) {
      meta.size = kept.byteLength;
      meta.outline = meta.outline.map((o) => (o.page ? { ...o, page: m.pages - o.page + 1 } : o));
    }
    meta.spread = prevRecent && prevRecent.spread != null ? prevRecent.spread : startOf(meta);
    const pdfBlob = new Blob([kept || buf], { type: 'application/pdf' });
    return { meta, pdfBlob, sourceFile: file };
  } finally {
    if (doc) doc.destroy();
  }
}

/** A text or an EPUB becomes a book: → { meta, pdf, cover (Blobs), made (what it is kept with) }. */
async function makeBook(file, buf, fingerprint, step) {
  const choice = newChoice();
  const src = new Blob([buf], { type: /\.epub$/i.test(file.name) ? 'application/epub+zip' : 'text/plain' });
  const made = await typeset({ key: fingerprint, file: { name: file.name, bytes: buf }, choice, cover: true }, step);
  const pdf = new Blob([made.pdf], { type: 'application/pdf' });
  const doc = await openPdf(made.pdf);
  try {
    const m = await readMeta(doc, file.name);
    const id = newId();
    const title = made.about.title || m.title;
    // its own cover, or its title page for want of one (the board is stamped then)
    const own = await coverOf(made);
    const inner = made.rtl ? Math.max(1, made.pages - (made.front > 2 ? 2 : 0)) : Math.min(made.pages, made.front > 2 ? 3 : 1);
    const cover = own || (await renderPageToCanvas(doc, inner, 1024, Math.round(1024 / m.aspect)));
    const analysis = analyseCover(cover);
    const coverBlob = await canvasToBlob(cover, 'image/jpeg', 0.88);
    cover.width = cover.height = 1;
    const meta = {
      id,
      title,
      author: made.about.author || '',
      pages: made.pages,
      aspect: m.aspect,
      pageW: m.pageW,
      pageH: m.pageH,
      size: pdf.size,
      fileName: file.name,
      openedAt: 0,
      spread: 0,
      bookmarks: [],
      outline: (await readOutline(doc)).slice(0, 400),
      fingerprint,
      look: chooseLook(id, title, { ...analysis, designed: !!own }),
      coverV: COVER_V,
      cut: 1, // (its cover is a picture of its own: every page is inside)
      // (nothing to measure on its pages: they are white, their margins wide enough)
      pageTone: '#ffffff',
      toneV: TONE_V,
      inner: 1,
      text: saidOf(made, choice),
      ...(made.rtl ? { rtl: true } : {}),
    };
    meta.spread = startOf(meta);
    return { meta, pdf, cover: coverBlob, made: { src, srcName: file.name, map: made.map } };
  } finally {
    doc.destroy();
  }
}

// ------------------------------------------------------------------ folders
const HIDDEN = (seg) => seg.startsWith('.') || seg === '__MACOSX';

/**
 * Sort a folder's files into shelves: the folder itself becomes a shelf (several dropped folders, several
 * shelves) and each subfolder a section on it ("Ancient / Greek" for a folder inside a folder). Hidden files
 * and macOS's "._" companions are left out. `pathOf(file)` gives "Folder/Sub/file.pdf".
 * @returns {{ name: string, files: File[], sectionOf: Map<File, string|null> }[]}
 */
export function folderShelves(files, pathOf = (f) => f.webkitRelativePath || f.name) {
  const out = new Map();
  const list = [...files]
    .map((f) => ({ f, parts: pathOf(f).split('/').filter(Boolean) }))
    .filter(({ f, parts }) => (isPdf(f) || isText(f)) && !parts.some(HIDDEN))
    .sort((a, b) => collator.compare(a.parts.join('/'), b.parts.join('/')));
  for (const { f, parts } of list) {
    const name = parts.length > 1 ? parts[0] : '';
    if (!out.has(name)) out.set(name, { name, files: [], sectionOf: new Map() });
    const g = out.get(name);
    g.files.push(f);
    const sub = parts.slice(1, -1);
    g.sectionOf.set(f, sub.length ? sub.join(' / ') : null);
  }
  return [...out.values()];
}
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Every file under the folders dropped on the page (desktop browsers), as [File, "Folder/Sub/file.pdf"]. */
export async function filesFromDrop(items) {
  const entries = [...items].map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
  const out = [];
  const readAll = (dir) =>
    new Promise((resolve) => {
      const reader = dir.createReader();
      const all = [];
      const more = () =>
        reader.readEntries(
          (batch) => {
            if (!batch.length) return resolve(all);
            all.push(...batch);
            more();
          },
          () => resolve(all),
        );
      more();
    });
  const walk = async (entry, path) => {
    if (entry.isFile) {
      const file = await new Promise((res) => entry.file(res, () => res(null)));
      if (file) out.push([file, path + entry.name]);
    } else if (entry.isDirectory && !HIDDEN(entry.name)) {
      for (const child of await readAll(entry)) await walk(child, `${path}${entry.name}/`);
    }
  };
  for (const e of entries) await walk(e, '');
  return { pairs: out, hasFolder: entries.some((e) => e.isDirectory) };
}

/** Map a point in the book's page box (u across, v down) to PDF user space for this page. */
function boxToPdf(u, v, page, boxAspect) {
  const crop = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  // size of the page as displayed (rotation applied)
  const vw = rot % 180 === 0 ? crop.width : crop.height;
  const vh = rot % 180 === 0 ? crop.height : crop.width;
  // the page was fitted (letterboxed) into the box when rendered
  const pageAspect = vw / vh;
  let fw = 1;
  let fh = 1;
  if (pageAspect > boxAspect) fh = boxAspect / pageAspect;
  else fw = pageAspect / boxAspect;
  const pu = (u - (1 - fw) / 2) / fw;
  const pv = (v - (1 - fh) / 2) / fh;
  let X;
  let Y;
  switch (rot) {
    case 90:
      X = crop.x + pv * crop.width;
      Y = crop.y + pu * crop.height;
      break;
    case 180:
      X = crop.x + crop.width - pu * crop.width;
      Y = crop.y + pv * crop.height;
      break;
    case 270:
      X = crop.x + crop.width - pv * crop.width;
      Y = crop.y + crop.height - pu * crop.height;
      break;
    default:
      X = crop.x + pu * crop.width;
      Y = crop.y + crop.height - pv * crop.height;
  }
  return { X, Y, boxW: vw / fw };
}

export async function exportAnnotated(meta) {
  const { PDFDocument, PDFName, ReadingDirection, rgb, BlendMode } = await import('../vendor/pdf-lib/pdf-lib.esm.min.js');
  const blob = await store.getFile(meta.id);
  if (!blob) throw new Error('The PDF file is missing.');
  const bytes = await blob.arrayBuffer();
  const marks = await store.getMarks(meta.id);
  const d = bookDims(meta.pages, meta.aspect);
  const boxAspect = d.Wp / d.Hp;
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  let count = 0;
  for (const [pageNum, strokes] of marks) {
    if (pageNum < 1 || pageNum > pdf.getPageCount()) continue;
    const page = pdf.getPage(pageNum - 1);
    // page box (u across, v down) → PDF user space is a similarity: fix it from three points
    const o = boxToPdf(0, 0, page, boxAspect);
    const ex = boxToPdf(1, 0, page, boxAspect);
    const ey = boxToPdf(0, 1, page, boxAspect);
    const W = o.boxW; // the stroke outlines are built in points, so their curves keep their detail
    const H = W / boxAspect;
    for (const s of strokes) {
      if (!s.pts || s.pts.length < 2) continue;
      const look = strokeLook(s);
      let path = '';
      for (const poly of strokePolygons(s, W, H)) {
        for (let i = 0; i < poly.length; i += 2) {
          const u = poly[i] / W;
          const v = poly[i + 1] / H;
          const X = o.X + (ex.X - o.X) * u + (ey.X - o.X) * v;
          const Y = o.Y + (ex.Y - o.Y) * u + (ey.Y - o.Y) * v;
          // drawSvgPath draws relative to (0,0) with y pointing down → negate Y
          path += `${i ? 'L' : 'M'}${X.toFixed(2)} ${(-Y).toFixed(2)}`;
        }
        path += 'Z';
      }
      // one nonzero fill per stroke: like on screen, a stroke never darkens where it crosses itself
      page.drawSvgPath(path, {
        x: 0,
        y: 0,
        color: rgb(look.rgb[0] / 255, look.rgb[1] / 255, look.rgb[2] / 255),
        // a pencil's grain stays on screen; in the PDF it is an even grey of the same weight
        opacity: look.alpha * look.cover,
        blendMode: look.kind === 'pen' ? BlendMode.Normal : BlendMode.Multiply,
      });
      count++;
    }
  }
  if (meta.rtl) {
    // (here its last page lies first, as in the hand; elsewhere it's read from page 1)
    const all = pdf.getPages();
    for (let i = all.length - 1; i >= 0; i--) pdf.removePage(i);
    for (const p of all.reverse()) pdf.addPage(p);
    pdf.catalog.delete(PDFName.of('PageLabels'));
    pdf.catalog.getOrCreateViewerPreferences().setReadingDirection(ReadingDirection.R2L);
  }
  const out = await pdf.save();
  const base = (meta.fileName || meta.title || 'book').replace(/\.(?:pdf|epub|txt|text|md|markdown)$/i, '');
  return { blob: new Blob([out], { type: 'application/pdf' }), name: count || !meta.text ? `${base} (annotated).pdf` : `${base}.pdf`, count };
}
