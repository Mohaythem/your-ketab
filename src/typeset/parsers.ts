import { strFromU8, unzipSync } from 'fflate';
import { detectRtl } from './styles';

export interface ParsedChapter {
  heading: string;
  paragraphs: string[];
}

export interface ParsedDocument {
  title: string;
  author: string;
  rtl: boolean;
  chapters: ParsedChapter[];
}

function cleanTitleFallback(fallback: string): string {
  const base = fallback.split(/[\\/]/).pop() ?? fallback;
  const stripped = base.replace(/\.(epub|txt|md|pdf)$/i, '').replace(/[_\-]+/g, ' ').trim();
  return stripped || 'Untitled Book';
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/^\s*>\s?/, '')
    .replace(/^\s*[-*+]\s+/, '• ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPlainTextHeading(block: string): boolean {
  if (block.includes('\n') || block.length > 72 || block.length < 3) return false;
  if (/^(chapter|part|book|section|prologue|epilogue)\b/i.test(block)) return true;
  if (/^(الفصل|الباب|الكتاب|مقدمة|خاتمة)\b/.test(block)) return true;
  if (/^[A-Z0-9\s:,'\-—]{4,56}$/.test(block) && /[A-Z]{3}/.test(block)) return true;
  return false;
}

export function parsePlainText(text: string, fallbackTitle: string): ParsedDocument {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  const title = cleanTitleFallback(fallbackTitle);
  const blocks = normalized
    ? normalized
        .split(/\n\s*\n+/)
        .map((b) => b.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    : [];

  const chapters: ParsedChapter[] = [];
  let current: ParsedChapter = { heading: title, paragraphs: [] };

  for (const block of blocks) {
    if (isPlainTextHeading(block)) {
      if (current.paragraphs.length > 0) {
        chapters.push(current);
      }
      current = { heading: block, paragraphs: [] };
    } else {
      current.paragraphs.push(block);
    }
  }

  if (current.paragraphs.length > 0 || chapters.length === 0) {
    if (current.paragraphs.length === 0) {
      current.paragraphs.push('(Empty document)');
    }
    chapters.push(current);
  }

  const sampleText = `${title} ${chapters
    .slice(0, 3)
    .map((c) => `${c.heading} ${c.paragraphs.slice(0, 4).join(' ')}`)
    .join(' ')}`;

  return {
    title,
    author: '',
    rtl: detectRtl(sampleText),
    chapters,
  };
}

export function parseMarkdown(md: string, fallbackTitle: string): ParsedDocument {
  let body = md.replace(/\r\n?/g, '\n');
  let title = cleanTitleFallback(fallbackTitle);
  let author = '';
  let hasFrontmatterTitle = false;

  // Optional YAML frontmatter
  const fmMatch = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    const fm = fmMatch[1];
    const tMatch = fm.match(/^title:\s*["']?(.+?)["']?\s*$/m);
    const aMatch = fm.match(/^author:\s*["']?(.+?)["']?\s*$/m);
    if (tMatch?.[1]) {
      title = tMatch[1].trim();
      hasFrontmatterTitle = true;
    }
    if (aMatch?.[1]) author = aMatch[1].trim();
    body = body.slice(fmMatch[0].length);
  }

  const lines = body.split('\n');
  const chapters: ParsedChapter[] = [];
  let current: ParsedChapter | null = null;
  let paraBuf: string[] = [];
  let sawTopTitle = false;

  const flushPara = () => {
    if (paraBuf.length === 0) return;
    const joined = stripInlineMarkdown(paraBuf.join(' '));
    paraBuf = [];
    if (!joined) return;
    if (!current) {
      current = { heading: title, paragraphs: [] };
    }
    current.paragraphs.push(joined);
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushPara();
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      const level = headingMatch[1].length;
      const headingText = stripInlineMarkdown(headingMatch[2]);
      if (level === 1 && !sawTopTitle && !current) {
        if (!hasFrontmatterTitle) {
          title = headingText || title;
        }
        sawTopTitle = true;
        continue;
      }
      if (current && current.paragraphs.length > 0) {
        chapters.push(current);
      }
      current = { heading: headingText || title, paragraphs: [] };
      continue;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      flushPara();
      continue;
    }

    paraBuf.push(line);
  }
  flushPara();

  if (current && current.paragraphs.length > 0) {
    chapters.push(current);
  }

  if (chapters.length === 0) {
    chapters.push({ heading: title, paragraphs: ['(Empty document)'] });
  }

  const sampleText = `${title} ${author} ${chapters
    .slice(0, 3)
    .map((c) => `${c.heading} ${c.paragraphs.slice(0, 4).join(' ')}`)
    .join(' ')}`;

  return {
    title,
    author,
    rtl: detectRtl(sampleText),
    chapters,
  };
}

function resolveZipPath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0].split('?')[0]);
  const combined = baseDir ? `${baseDir}/${cleanHref}` : cleanHref;
  const parts: string[] = [];
  for (const part of combined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}

function extractXmlTagText(xml: string, tagPattern: string): string {
  const re = new RegExp(`<${tagPattern}[^>]*>([\\s\\S]*?)<\\/${tagPattern}>`, 'i');
  const match = xml.match(re);
  return match ? decodeHtmlEntities(match[1].replace(/<[^>]+>/g, '').trim()) : '';
}

function parseXhtmlChapter(xhtml: string, fallbackHeading: string): ParsedChapter | null {
  const withoutNoise = xhtml
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  const headingMatch = withoutNoise.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  const heading = headingMatch
    ? decodeHtmlEntities(headingMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    : fallbackHeading;

  const bodyWithoutHeading = headingMatch
    ? withoutNoise.replace(headingMatch[0], '')
    : withoutNoise;

  const paragraphs: string[] = [];
  const blockRe = /<(?:p|li|blockquote|div)[^>]*>([\s\S]*?)<\/(?:p|li|blockquote|div)>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(bodyWithoutHeading)) !== null) {
    const raw = match[1];
    // Skip wrapper divs that contain nested <p> tags
    if (/<(?:p|div|blockquote)\b/i.test(raw)) continue;
    const text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (text) {
      paragraphs.push(text);
    }
  }

  if (paragraphs.length === 0) {
    const plain = decodeHtmlEntities(
      bodyWithoutHeading.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    );
    if (plain) {
      paragraphs.push(plain);
    }
  }

  if (paragraphs.length === 0 && !heading) return null;
  return {
    heading: heading || fallbackHeading,
    paragraphs: paragraphs.length > 0 ? paragraphs : [heading],
  };
}

export function parseEpub(bytes: Uint8Array, fallbackTitle: string): ParsedDocument {
  const archive = unzipSync(bytes);
  const entries = new Map<string, Uint8Array>();
  for (const [key, val] of Object.entries(archive)) {
    entries.set(key.replace(/^\.?\//, ''), val);
  }

  let title = cleanTitleFallback(fallbackTitle);
  let author = '';
  let rtlFromMeta = false;
  let spinePaths: string[] = [];

  const containerBytes = entries.get('META-INF/container.xml');
  if (containerBytes) {
    const containerXml = strFromU8(containerBytes);
    const rootFileMatch = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (rootFileMatch?.[1]) {
      const opfPath = rootFileMatch[1].replace(/^\.?\//, '');
      const opfBytes = entries.get(opfPath);
      if (opfBytes) {
        const opfXml = strFromU8(opfBytes);
        const opfDir = opfPath.includes('/')
          ? opfPath.slice(0, opfPath.lastIndexOf('/'))
          : '';

        const dcTitle = extractXmlTagText(opfXml, '(?:dc:)?title');
        const dcCreator = extractXmlTagText(opfXml, '(?:dc:)?creator');
        const dcLang = extractXmlTagText(opfXml, '(?:dc:)?language').toLowerCase();

        if (dcTitle) title = dcTitle;
        if (dcCreator) author = dcCreator;
        if (/^(ar|he|fa|ur)\b/.test(dcLang)) rtlFromMeta = true;
        if (/page-progression-direction\s*=\s*["']rtl["']/i.test(opfXml)) {
          rtlFromMeta = true;
        }

        // Manifest map: id -> resolved zip path
        const manifest = new Map<string, { href: string; mediaType: string }>();
        const itemRe = /<item\b([^>]+?)\/?>/gi;
        let itemMatch: RegExpExecArray | null;
        while ((itemMatch = itemRe.exec(opfXml)) !== null) {
          const attrs = itemMatch[1];
          const id = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
          const href = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
          const mediaType = attrs.match(/\bmedia-type\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
          if (id && href) {
            manifest.set(id, {
              href: resolveZipPath(opfDir, href),
              mediaType,
            });
          }
        }

        // Spine order
        const spineRe = /<itemref\b([^>]+?)\/?>/gi;
        let spineMatch: RegExpExecArray | null;
        while ((spineMatch = spineRe.exec(opfXml)) !== null) {
          const idref = spineMatch[1].match(/\bidref\s*=\s*["']([^"']+)["']/i)?.[1];
          if (!idref) continue;
          const item = manifest.get(idref);
          if (
            item &&
            (item.mediaType.includes('html') || /\.(xhtml|html|htm)$/i.test(item.href))
          ) {
            spinePaths.push(item.href);
          }
        }
      }
    }
  }

  // Fallback if spine was empty
  if (spinePaths.length === 0) {
    spinePaths = Array.from(entries.keys())
      .filter((k) => /\.(xhtml|html|htm)$/i.test(k) && !/nav\.xhtml$/i.test(k))
      .sort();
  }

  const chapters: ParsedChapter[] = [];
  for (let i = 0; i < spinePaths.length; i++) {
    const fileBytes = entries.get(spinePaths[i]);
    if (!fileBytes) continue;
    const xhtml = strFromU8(fileBytes);
    const parsed = parseXhtmlChapter(xhtml, `Section ${i + 1}`);
    if (parsed && parsed.paragraphs.length > 0) {
      chapters.push(parsed);
    }
  }

  if (chapters.length === 0) {
    chapters.push({ heading: title, paragraphs: ['(No readable text found in EPUB)'] });
  }

  const sampleText = `${title} ${author} ${chapters
    .slice(0, 3)
    .map((c) => `${c.heading} ${c.paragraphs.slice(0, 4).join(' ')}`)
    .join(' ')}`;

  return {
    title,
    author,
    rtl: rtlFromMeta || detectRtl(sampleText),
    chapters,
  };
}
