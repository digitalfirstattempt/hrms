/**
 * A minimal PDF writer (T-504, D-027; several pages and text widths since T-510, D-045): text in the
 * two built-in Helvetica fonts and thin lines, nothing else. Enough for a payslip and a tax invoice
 * without a PDF dependency. A4 portrait, origin bottom-left, units are points (1/72 inch).
 */

export const A4 = { width: 595, height: 842 } as const;

export type PdfText = {
  x: number;
  y: number;
  size: number;
  text: string;
  bold?: boolean;
  /** 0 (black) to 1 (white). Default 0. */
  gray?: number;
  /** Red, green, blue, each 0 to 1. Wins over `gray` (T-827, the agency's accent colour). */
  color?: readonly [number, number, number];
};

export type PdfLine = { x1: number; y1: number; x2: number; y2: number };

/**
 * An image ready to embed (T-827): a JPEG as it is (`DCTDecode`), or raw 8-bit RGB deflated with an optional
 * deflated 8-bit alpha plane as a soft mask. `logo-image.ts` makes both from an uploaded PNG or JPEG.
 */
export type PdfImageData =
  | {
      kind: 'jpeg';
      width: number;
      height: number;
      components: 1 | 3;
      bytes: Buffer;
    }
  | {
      kind: 'flate';
      width: number;
      height: number;
      rgb: Buffer;
      alpha: Buffer | null;
    };

/** An image drawn with its lower-left corner at `x`, `y`, scaled to `width` by `height` points. */
export type PdfImage = {
  x: number;
  y: number;
  width: number;
  height: number;
  data: PdfImageData;
};

/** One A4 page. */
export type PdfPage = {
  texts: PdfText[];
  lines: PdfLine[];
  images?: PdfImage[];
};

const GROUPING = new Intl.NumberFormat('en-IN');

/**
 * Integer paise as "INR 35,000.00" with Indian grouping, without floating point. The built-in PDF
 * fonts have no rupee sign, hence "INR".
 */
export function formatInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `INR ${sign}${GROUPING.format(rupees)}.${rest}`;
}

/**
 * Text as a PDF string literal. The built-in fonts use WinAnsiEncoding, which matches Latin-1 for
 * printable characters, so anything outside printable ASCII and Latin-1 becomes `?`.
 * Backslash and parentheses are escaped.
 */
export function pdfString(text: string): string {
  const latin1 = Array.from(text, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)
      ? ch
      : '?';
  }).join('');
  return `(${latin1.replace(/[\\()]/g, '\\$&')})`;
}

// Glyph widths in 1/1000 em for the printable ASCII range (codes 32 to 126), from the standard
// Helvetica and Helvetica-Bold font metrics. Anything else is measured as an average letter.
// prettier-ignore
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// prettier-ignore
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** The width of `text` in points when set in Helvetica (bold or not) at `size`. */
export function textWidth(text: string, size: number, bold = false): number {
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    units += table[code - 32] ?? 556;
  }
  return (units * size) / 1000;
}

/** `text` cut with "..." so it is no wider than `maxWidth` points; unchanged when it fits. */
export function fitText(
  text: string,
  size: number,
  maxWidth: number,
  bold = false,
): string {
  if (textWidth(text, size, bold) <= maxWidth) return text;
  const chars = Array.from(text);
  while (
    chars.length > 0 &&
    textWidth(`${chars.join('')}...`, size, bold) > maxWidth
  ) {
    chars.pop();
  }
  return `${chars.join('').trimEnd()}...`;
}

/** `text` broken at spaces (and a long word at any letter) into lines no wider than `maxWidth`. */
export function wrapText(
  text: string,
  size: number,
  maxWidth: number,
  bold = false,
): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      line = '';
      let rest = word;
      while (textWidth(rest, size, bold) > maxWidth) {
        const chars = Array.from(rest);
        let n = chars.length - 1;
        while (
          n > 1 &&
          textWidth(chars.slice(0, n).join(''), size, bold) > maxWidth
        )
          n--;
        out.push(chars.slice(0, n).join(''));
        rest = chars.slice(n).join('');
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

/** A number with at most two decimals, as PDF operators want it. */
function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function contentStream(
  page: PdfPage,
  imageNames: ReadonlyMap<PdfImageData, string>,
): string {
  const ops: string[] = [];
  for (const image of page.images ?? []) {
    ops.push(
      `q ${num(image.width)} 0 0 ${num(image.height)} ${num(image.x)} ${num(image.y)} cm /${imageNames.get(image.data)} Do Q`,
    );
  }
  if (page.lines.length > 0) {
    ops.push('0.8 G 0.75 w');
    for (const l of page.lines) {
      ops.push(`${num(l.x1)} ${num(l.y1)} m ${num(l.x2)} ${num(l.y2)} l S`);
    }
  }
  for (const t of page.texts) {
    const fill = t.color
      ? `${num(t.color[0])} ${num(t.color[1])} ${num(t.color[2])} rg`
      : `${num(t.gray ?? 0)} g`;
    ops.push(
      `BT /${t.bold ? 'F2' : 'F1'} ${num(t.size)} Tf ${fill} ${num(t.x)} ${num(t.y)} Td ${pdfString(t.text)} Tj ET`,
    );
  }
  return ops.join('\n');
}

/** One image XObject; `data` is read for its size, `bytes` is the already encoded stream. */
function imageObject(
  data: PdfImageData,
  bytes: Buffer,
  colorSpace: string,
  filter: string,
  extra: string,
): string {
  return `<< /Type /XObject /Subtype /Image /Width ${data.width} /Height ${data.height} /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter ${filter}${extra} /Length ${bytes.length} >>\nstream\n${bytes.toString('latin1')}\nendstream`;
}

/** These A4 pages (one page or several, at least one), as the bytes of a PDF 1.4 file. */
export function renderPdf(input: PdfPage | readonly PdfPage[]): Buffer {
  const pages = 'texts' in input ? [input] : input;
  if (pages.length === 0) throw new Error('A PDF needs at least one page.');
  // 1 catalog, 2 page tree, 3 and 4 the fonts, then a page and its content for each page.
  const kids = pages.map((_, i) => `${5 + 2 * i} 0 R`).join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  // Each distinct image is written once, after the pages (a soft mask first, then the image itself).
  const imageNames = new Map<PdfImageData, string>();
  const imageObjects = new Map<PdfImageData, number>();
  const imageBodies: string[] = [];
  let nextObject = 5 + 2 * pages.length;
  for (const page of pages) {
    for (const { data } of page.images ?? []) {
      if (imageNames.has(data)) continue;
      imageNames.set(data, `Im${imageNames.size}`);
      let mask = '';
      if (data.kind === 'flate' && data.alpha) {
        mask = ` /SMask ${nextObject} 0 R`;
        imageBodies.push(
          imageObject(data, data.alpha, '/DeviceGray', '/FlateDecode', ''),
        );
        nextObject += 1;
      }
      imageObjects.set(data, nextObject);
      imageBodies.push(
        data.kind === 'jpeg'
          ? imageObject(
              data,
              data.bytes,
              data.components === 1 ? '/DeviceGray' : '/DeviceRGB',
              '/DCTDecode',
              '',
            )
          : imageObject(data, data.rgb, '/DeviceRGB', '/FlateDecode', mask),
      );
      nextObject += 1;
    }
  }
  pages.forEach((page, i) => {
    const content = contentStream(page, imageNames);
    const used = [...new Set((page.images ?? []).map((image) => image.data))];
    const xobjects = used.length
      ? ` /XObject << ${used.map((d) => `/${imageNames.get(d)} ${imageObjects.get(d)} 0 R`).join(' ')} >>`
      : '';
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects} >> /Contents ${6 + 2 * i} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  });
  objects.push(...imageBodies);

  // Every character is one Latin-1 byte, so string lengths are byte offsets.
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
