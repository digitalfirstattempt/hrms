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
  it('writes a business day in words (T-2508)', () => {
    const pdf = reportPdf({
      title: 'Joinings',
      detail: '',
      columns: [{ key: 'd', label: 'Joining date', format: 'DATE' }],
      rows: [['2026-10-09'], [null]],
    });
    expect(text(pdf)).toContain('(9 Oct 2026)');
  });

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
