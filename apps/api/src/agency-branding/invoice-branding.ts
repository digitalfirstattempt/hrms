import type { PdfImageData } from '../common/pdf.js';

/**
 * What an agency's invoice PDF prints besides the invoice's own values (T-827, D-690): a logo, the
 * accent colour of the heading, a tagline under it and a footer line. All optional; the PDF of an
 * agency with no branding is exactly the plain one.
 */
export type InvoiceBranding = {
  logo: { data: PdfImageData; width: number; height: number } | null;
  /** `#RRGGBB` or null. */
  accentColor: string | null;
  tagline: string | null;
  footerNote: string | null;
};

/** `#1F4E79` as red, green and blue between 0 and 1; null for anything that is not that form. */
export function colorOf(hex: string | null): [number, number, number] | null {
  if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return null;
  const part = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
  return [part(1), part(3), part(5)];
}

/** The logo's size on the page: as large as fits `maxWidth` by `maxHeight` points, never enlarged past its pixels. */
export function logoBox(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const scale = Math.min(maxWidth / width, maxHeight / height, 1);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
