export type TypesetStyleId = 'classic' | 'modern' | 'manuscript' | 'arabic';

export interface TypesetStyle {
  id: TypesetStyleId;
  label: string;
  bodyFont: string;
  headingFont: string;
  fontSize: number;
  lineHeight: number;
  paragraphGap: number;
  firstLineIndent: number;
  marginOuter: number;
  marginInner: number;
  marginTop: number;
  marginBottom: number;
  textColor: string;
  headingColor: string;
  mutedColor: string;
  rtlPreferred?: boolean;
}

export const TYPESET_STYLE_ORDER: readonly TypesetStyleId[] = [
  'classic',
  'modern',
  'manuscript',
  'arabic',
] as const;

export const ARABIC_FONT_STACK =
  "'Amiri', 'Noto Naskh Arabic', 'Traditional Arabic', 'Geeza Pro', Georgia, serif";

export const TYPESET_STYLES: Record<TypesetStyleId, TypesetStyle> = {
  classic: {
    id: 'classic',
    label: 'Classic',
    bodyFont: 'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif',
    headingFont: 'Georgia, "Palatino Linotype", serif',
    fontSize: 22,
    lineHeight: 35,
    paragraphGap: 16,
    firstLineIndent: 32,
    marginOuter: 92,
    marginInner: 108,
    marginTop: 146,
    marginBottom: 122,
    textColor: '#261f18',
    headingColor: '#1f1812',
    mutedColor: '#786857',
  },
  modern: {
    id: 'modern',
    label: 'Modern',
    bodyFont: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
    headingFont: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
    fontSize: 20,
    lineHeight: 34,
    paragraphGap: 20,
    firstLineIndent: 0,
    marginOuter: 90,
    marginInner: 104,
    marginTop: 142,
    marginBottom: 118,
    textColor: '#222428',
    headingColor: '#15171a',
    mutedColor: '#6d727a',
  },
  manuscript: {
    id: 'manuscript',
    label: 'Manuscript',
    bodyFont: '"IBM Plex Mono", "Courier Prime", "Courier New", monospace',
    headingFont: '"IBM Plex Mono", "Courier Prime", "Courier New", monospace',
    fontSize: 18,
    lineHeight: 32,
    paragraphGap: 18,
    firstLineIndent: 0,
    marginOuter: 86,
    marginInner: 102,
    marginTop: 144,
    marginBottom: 120,
    textColor: '#2a2622',
    headingColor: '#1d1915',
    mutedColor: '#7a7066',
  },
  arabic: {
    id: 'arabic',
    label: 'Arabic · عربي',
    bodyFont: ARABIC_FONT_STACK,
    headingFont: ARABIC_FONT_STACK,
    fontSize: 24,
    lineHeight: 42,
    paragraphGap: 20,
    firstLineIndent: 0,
    marginOuter: 94,
    marginInner: 110,
    marginTop: 150,
    marginBottom: 126,
    textColor: '#231b14',
    headingColor: '#1b140d',
    mutedColor: '#756452',
    rtlPreferred: true,
  },
};

const RTL_CHAR_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LTR_CHAR_RE = /[A-Za-z]/g;

/**
 * Detects whether a text predominantly or significantly uses RTL scripts
 * (Arabic / Hebrew).
 */
export function detectRtl(text: string): boolean {
  if (!text) return false;
  const sample = text.slice(0, 6000);
  const rtlMatches = sample.match(RTL_CHAR_RE);
  if (!rtlMatches || rtlMatches.length === 0) return false;
  const ltrMatches = sample.match(LTR_CHAR_RE);
  const rtlCount = rtlMatches.length;
  const ltrCount = ltrMatches ? ltrMatches.length : 0;
  if (ltrCount === 0) return rtlCount >= 2;
  return rtlCount / (rtlCount + ltrCount) >= 0.28;
}
