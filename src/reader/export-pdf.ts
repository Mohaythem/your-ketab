import { LineCapStyle, PDFDocument, rgb, type PDFPage } from 'pdf-lib';
import type { Book, InkStroke, PlatformBridge } from '../bridge';
import type { PageSource } from './pdf-engine';

function hexToRgbColor(hex: string) {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0.1,
    Number.isFinite(g) ? g : 0.1,
    Number.isFinite(b) ? b : 0.1,
  );
}

function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${slug || 'your-ketab'}-annotated.pdf`;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function drawStrokesOnPdfPage(page: PDFPage, strokes: InkStroke[]): void {
  if (strokes.length === 0) return;
  const { width, height } = page.getSize();

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    const color = hexToRgbColor(stroke.color);
    const opacity = Math.max(0.05, Math.min(1, stroke.opacity ?? 0.9));
    // Support both normalized stroke widths (<= 0.1) and canvas-pixel widths
    const thickness =
      stroke.width <= 0.1
        ? Math.max(0.8, stroke.width * width)
        : Math.max(0.8, stroke.width * (width / 900));

    if (stroke.points.length === 1) {
      const [nx, ny] = stroke.points[0];
      page.drawCircle({
        x: nx * width,
        y: (1 - ny) * height,
        size: thickness * 0.5,
        color,
        opacity,
      });
      continue;
    }

    for (let i = 1; i < stroke.points.length; i++) {
      const [x0, y0] = stroke.points[i - 1];
      const [x1, y1] = stroke.points[i];
      page.drawLine({
        start: { x: x0 * width, y: (1 - y0) * height },
        end: { x: x1 * width, y: (1 - y1) * height },
        thickness,
        color,
        opacity,
        lineCap: LineCapStyle.Round,
      });
    }
  }
}

export async function exportAnnotatedPdf(
  book: Book,
  source: PageSource,
  marksByPage: Record<number, InkStroke[]>,
  bridge: PlatformBridge,
): Promise<string | null> {
  const defaultFilename = slugifyFilename(book.title);

  if (!book.filePath.startsWith('sample://')) {
    const rawBytes = await bridge.readFileBytes(book.filePath);
    const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
    const pageCount = pdfDoc.getPageCount();

    for (const [pageKey, strokes] of Object.entries(marksByPage)) {
      const pageNum = Number(pageKey);
      if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > pageCount) continue;
      if (!strokes || strokes.length === 0) continue;
      const pdfPage = pdfDoc.getPage(pageNum - 1);
      drawStrokesOnPdfPage(pdfPage, strokes);
    }

    const outBytes = await pdfDoc.save();
    return bridge.saveExportedPdf(defaultFilename, outBytes);
  }

  // Sample book: build a fresh PDF containing the first 6 pages + all annotated pages
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(book.title);
  if (book.author) {
    pdfDoc.setAuthor(book.author);
  }

  const pageSet = new Set<number>();
  const initialCount = Math.min(6, source.pageCount);
  for (let p = 1; p <= initialCount; p++) {
    pageSet.add(p);
  }
  for (const [pageKey, strokes] of Object.entries(marksByPage)) {
    const pageNum = Number(pageKey);
    if (
      Number.isInteger(pageNum) &&
      pageNum >= 1 &&
      pageNum <= source.pageCount &&
      strokes &&
      strokes.length > 0
    ) {
      pageSet.add(pageNum);
    }
  }

  const pagesToExport = Array.from(pageSet).sort((a, b) => a - b);

  for (const pageNum of pagesToExport) {
    const canvas = await source.renderPage(pageNum, 1.0);
    const jpgBytes = dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.86));
    const jpgImage = await pdfDoc.embedJpg(jpgBytes);

    const aspect = canvas.height > 0 ? canvas.width / canvas.height : source.aspect;
    const pageWidth = 595;
    const pageHeight = Math.round(pageWidth / Math.max(0.45, aspect));
    const pdfPage = pdfDoc.addPage([pageWidth, pageHeight]);

    pdfPage.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
    });

    const strokes = marksByPage[pageNum];
    if (strokes && strokes.length > 0) {
      drawStrokesOnPdfPage(pdfPage, strokes);
    }
  }

  const outBytes = await pdfDoc.save();
  return bridge.saveExportedPdf(defaultFilename, outBytes);
}
