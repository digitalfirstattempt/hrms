import {
  fitText,
  formatInr,
  pdfString,
  renderPdf,
  textWidth,
  wrapText,
} from './pdf.js';

describe('pdfString', () => {
  it('escapes backslashes and parentheses', () => {
    expect(pdfString('a (b) \\ c')).toBe('(a \\(b\\) \\\\ c)');
  });

  it('keeps Latin-1 and replaces what the built-in fonts cannot show', () => {
    expect(pdfString('José ₹ दीपा')).toBe('(José ? ????)');
  });
});

describe('formatInr', () => {
  it('formats paise as INR with Indian grouping, without floats', () => {
    expect(formatInr(3_512_345)).toBe('INR 35,123.45');
    expect(formatInr(1_00_00_000_00)).toBe('INR 1,00,00,000.00');
    expect(formatInr(5)).toBe('INR 0.05');
    expect(formatInr(0)).toBe('INR 0.00');
  });
});

describe('renderPdf', () => {
  /** Checks the cross-reference table and the stream lengths, and returns the PDF as text. */
  function check(bytes: Buffer, objectCount: number): string {
    const text = bytes.toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);

    const startxref = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
      Number(m[1]),
    );
    expect(offsets).toHaveLength(objectCount);
    offsets.forEach((offset, i) => {
      expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true);
    });

    for (const match of text.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
      const length = Number(match[1]);
      const start = match.index + match[0].length;
      expect(text.slice(start + length, start + length + 10)).toBe(
        '\nendstream',
      );
    }
    return text;
  }

  it('writes a PDF whose cross-reference offsets point at its objects', () => {
    const text = check(
      renderPdf({
        texts: [{ x: 10, y: 20, size: 12, text: 'Hello' }],
        lines: [{ x1: 0, y1: 0, x2: 10, y2: 0 }],
      }),
      6,
    );
    expect(text).toContain('(Hello) Tj');
    expect(text).toContain('/Count 1');
  });

  it('writes one page object and one content stream for each page', () => {
    const page = (label: string) => ({
      texts: [{ x: 10, y: 20, size: 12, text: label }],
      lines: [],
    });
    const text = check(
      renderPdf([page('One'), page('Two'), page('Three')]),
      10,
    );
    expect(text).toContain('/Count 3');
    expect(text).toContain('/Kids [5 0 R 7 0 R 9 0 R]');
    expect(text).toContain('/Contents 8 0 R');
    for (const label of ['One', 'Two', 'Three']) {
      expect(text).toContain(`(${label}) Tj`);
    }
  });

  it('refuses an empty list of pages', () => {
    expect(() => renderPdf([])).toThrow('at least one page');
  });
});

describe('text measuring', () => {
  it('adds up the Helvetica glyph widths, bold wider than regular', () => {
    expect(textWidth('Hello', 10)).toBeCloseTo(22.78, 5);
    expect(textWidth('Hello', 10, true)).toBeGreaterThan(
      textWidth('Hello', 10),
    );
    expect(textWidth('', 10)).toBe(0);
  });

  it('gives every digit the same width, so amounts line up', () => {
    expect(textWidth('0000', 10)).toBe(textWidth('1234', 10));
  });

  it('cuts text that is too wide and leaves text that fits', () => {
    expect(fitText('Hello', 10, 100)).toBe('Hello');
    const cut = fitText('A very long job title for a telecaller', 10, 80);
    expect(cut.endsWith('...')).toBe(true);
    expect(textWidth(cut, 10)).toBeLessThanOrEqual(80);
  });

  it('wraps at spaces, keeps blank lines and splits a word that is wider than the line', () => {
    expect(wrapText('one two\n\nthree', 10, 200)).toEqual([
      'one two',
      '',
      'three',
    ]);
    const lines = wrapText('alpha beta gamma delta', 10, 60);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('alpha beta gamma delta');
    const long = wrapText('W'.repeat(40), 10, 50);
    expect(long.length).toBeGreaterThan(1);
    expect(long.join('')).toBe('W'.repeat(40));
    for (const line of long) {
      expect(textWidth(line, 10)).toBeLessThanOrEqual(50);
    }
  });
});
