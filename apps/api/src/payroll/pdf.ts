/**
 * A minimal one-page PDF writer (T-504, D-024): text in the two built-in Helvetica fonts and thin
 * lines, nothing else. Enough for a payslip without a PDF dependency. A4 portrait, origin bottom-left,
 * units are points (1/72 inch).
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
};

export type PdfLine = { x1: number; y1: number; x2: number; y2: number };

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

/** A number with at most two decimals, as PDF operators want it. */
function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function contentStream(texts: PdfText[], lines: PdfLine[]): string {
  const ops: string[] = [];
  if (lines.length > 0) {
    ops.push('0.8 G 0.75 w');
    for (const l of lines) {
      ops.push(`${num(l.x1)} ${num(l.y1)} m ${num(l.x2)} ${num(l.y2)} l S`);
    }
  }
  for (const t of texts) {
    ops.push(
      `BT /${t.bold ? 'F2' : 'F1'} ${num(t.size)} Tf ${num(t.gray ?? 0)} g ${num(t.x)} ${num(t.y)} Td ${pdfString(t.text)} Tj ET`,
    );
  }
  return ops.join('\n');
}

/** One A4 page with these texts and lines, as the bytes of a PDF 1.4 file. */
export function renderPdf(page: {
  texts: PdfText[];
  lines: PdfLine[];
}): Buffer {
  const content = contentStream(page.texts, page.lines);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];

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
