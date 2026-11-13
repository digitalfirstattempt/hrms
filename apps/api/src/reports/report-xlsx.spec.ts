import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { ReportColumn } from './dto/report.response.js';
import { reportXlsx, sheetName } from './report-xlsx.js';

/** Reads every entry of a zip through its central directory: name to inflated text. */
function unzip(zip: Buffer): Record<string, string> {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(endAt + 10);
  let at = zip.readUInt32LE(endAt + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const csize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26);
    out[name] = inflateRawSync(zip.subarray(start, start + csize)).toString(
      'utf8',
    );
    at += 46 + nameLength;
  }
  return out;
}

const columns: ReportColumn[] = [
  { key: 'name', label: 'Name', format: 'TEXT' },
  { key: 'count', label: 'Count', format: 'COUNT' },
  { key: 'total', label: 'Total', format: 'MONEY' },
];

describe('reportXlsx', () => {
  it('writes the parts of a workbook and a header plus one row per record', () => {
    const files = unzip(
      reportXlsx('Invoices', columns, [
        ['Asha', 3, 3500050],
        ['Ravi', null, 5],
      ]),
    );
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(files['xl/workbook.xml']).toContain('name="Invoices"');
    const sheet = files['xl/worksheets/sheet1.xml'];
    expect(sheet.match(/<row /g)).toHaveLength(3);
    expect(sheet).toContain('<t xml:space="preserve">Name</t>');
    expect(sheet).toContain('<c r="B2"><v>3</v></c>');
    // Money is rupees with two decimals, by integer maths.
    expect(sheet).toContain('<c r="C2" s="2"><v>35000.50</v></c>');
    expect(sheet).toContain('<c r="C3" s="2"><v>0.05</v></c>');
    // A null cell is left out.
    expect(sheet).not.toContain('r="B3"');
  });

  it('writes basis points as a percent with two decimals, as the CSV does (T-1034)', () => {
    const margin: ReportColumn[] = [
      { key: 'm', label: 'Margin (%)', format: 'BASIS_POINTS' },
    ];
    const sheet = unzip(reportXlsx('M', margin, [[6429], [-5], [null]]))[
      'xl/worksheets/sheet1.xml'
    ];
    expect(sheet).toContain('<c r="A2"><v>64.29</v></c>');
    expect(sheet).toContain('<c r="A3"><v>-0.05</v></c>');
    expect(sheet).not.toContain('r="A4"');
  });

  it('keeps a formula-looking name as text and escapes markup and control characters', () => {
    const sheet = unzip(reportXlsx('X', columns, [['=1+1 <b>&"\u0007', 1, 1]]))[
      'xl/worksheets/sheet1.xml'
    ];
    expect(sheet).toContain(
      't="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt;&amp;&quot;</t>',
    );
    expect(sheet).not.toContain('<f>');
  });

  it('names columns past Z', () => {
    const wide: ReportColumn[] = Array.from({ length: 28 }, (_, i) => ({
      key: `c${i}`,
      label: `C${i}`,
      format: 'TEXT',
    }));
    const sheet = unzip(reportXlsx('Wide', wide, [wide.map(() => 'x')]))[
      'xl/worksheets/sheet1.xml'
    ];
    expect(sheet).toContain('r="Z1"');
    expect(sheet).toContain('r="AA1"');
    expect(sheet).toContain('r="AB2"');
  });

  it('cleans a sheet name', () => {
    expect(sheetName('a/b:c?')).toBe('a b c ');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
    expect(sheetName('')).toBe('Report');
  });
});

{
  describe('Reports: workbook writer', () => {
    const columns = [
      { key: 'a', label: 'Name', format: 'TEXT' as const },
      { key: 'b', label: 'Code', format: 'CODE' as const },
      { key: 'c', label: 'Count', format: 'COUNT' as const },
      { key: 'd', label: 'Days', format: 'DAYS' as const },
      { key: 'e', label: 'Percent', format: 'PERCENT' as const },
      { key: 'f', label: 'Margin', format: 'BASIS_POINTS' as const },
      { key: 'g', label: 'Money', format: 'MONEY' as const },
    ];
    const row = (i: number) => [
      `Deepa ${i} <&> "quoted" \u0001`,
      `CODE-${i}`,
      i,
      i * 2,
      12.345,
      1250,
      3_500_000,
    ];

    it('writes a workbook and keeps sheet names within what Excel accepts', () => {
      const book = reportXlsx('Deepa report', columns, [
        row(1),
        [null, 'x', null, null, null, null, null],
      ]);
      expect(book.subarray(0, 2).toString()).toBe('PK');
      expect(book.length).toBeGreaterThan(500);
      expect(sheetName('a/b\\c?d*e[f]g:h')).toBe('a b c d e f g h');
      expect(sheetName('x'.repeat(50))).toHaveLength(31);
      expect(sheetName('')).toBe('Report');
    });
  });
}
