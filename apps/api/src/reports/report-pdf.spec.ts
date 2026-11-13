import type { ReportColumn } from './dto/report.response.js';
import { reportPdf } from './report-pdf.js';

const columns: ReportColumn[] = [
  { key: 'name', label: 'Name', format: 'TEXT' },
  { key: 'total', label: 'Total', format: 'MONEY' },
  { key: 'rate', label: 'Rate', format: 'PERCENT' },
];

const text = (pdf: Buffer) => pdf.toString('latin1');
const pagesOf = (pdf: Buffer) =>
  (text(pdf).match(/\/Type \/Page\b/g) ?? []).length;

describe('reportPdf', () => {
  it('writes the title, detail, labels, cells and a page number', () => {
    const pdf = reportPdf({
      title: 'Invoices',
      detail: 'Invoice date: 1 Oct 2026 to 15 Oct 2026 - 2 rows',
      columns,
      rows: [
        ['Asha', 3500050, 12.34],
        ['Ravi', null, null],
      ],
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const out = text(pdf);
    expect(out).toContain('(Invoices)');
    expect(out).toContain('1 Oct 2026 to 15 Oct 2026 - 2 rows');
    expect(out).toContain('(Name)');
    expect(out).toContain('(Asha)');
    expect(out).toContain('(INR 35,000.50)');
    expect(out).toContain('(12.3%)');
    expect(out).toContain('(Page 1 of 1)');
    expect(pagesOf(pdf)).toBe(1);
  });

  it('starts a new page with the labels again when the rows do not fit', () => {
    const rows = Array.from({ length: 130 }, (_, i) => [`Deepa ${i}`, i, null]);
    const pdf = reportPdf({ title: 'Long', detail: '', columns, rows });
    const pages = pagesOf(pdf);
    expect(pages).toBeGreaterThan(1);
    expect(text(pdf)).toContain(`(Page ${pages} of ${pages})`);
    expect(text(pdf).match(/\(Name\)/g)).toHaveLength(pages);
    expect(text(pdf)).toContain('(Deepa 129)');
  });

  it('cuts a value that is wider than its column and keeps an empty report as one page', () => {
    const long = 'x'.repeat(200);
    const cut = reportPdf({
      title: 'Cut',
      detail: '',
      columns,
      rows: [[long, 1, 1]],
    });
    expect(text(cut)).not.toContain(long);
    expect(text(cut)).toContain('...');
    const empty = reportPdf({ title: 'Empty', detail: '', columns, rows: [] });
    expect(pagesOf(empty)).toBe(1);
    expect(text(empty)).toContain('(Name)');
  });
});

{
  describe('Reports: PDF writer', () => {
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

    it('writes a PDF of every format, empty, one page and many pages', () => {
      const empty = reportPdf({
        title: 'Empty',
        detail: 'none',
        columns,
        rows: [],
      });
      expect(empty.subarray(0, 5).toString()).toBe('%PDF-');
      const withNulls = reportPdf({
        title: 'Nulls',
        detail: 'x',
        columns,
        rows: [[null, null, null, null, null, null, null], row(1)],
      });
      expect(withNulls.toString('latin1')).toContain('INR');
      const many = reportPdf({
        title: 'Many',
        detail: 'x',
        columns,
        rows: Array.from({ length: 120 }, (_, i) => row(i)),
      });
      expect(many.toString('latin1')).toContain('Page 1 of');
      expect(many.length).toBeGreaterThan(withNulls.length);
    });
  });
}
