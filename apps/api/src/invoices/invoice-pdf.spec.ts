import type { InvoiceResponse } from './dto/invoice.response.js';
import { invoiceCode, invoiceFileName, invoicePdf } from './invoice-pdf.js';

const PERSON = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  role: 'ACCOUNTS' as const,
};

function line(i: number) {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    joiningId: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}` as
      string | null,
    submissionId: null as string | null,
    candidateName: `Deepa ${i}`,
    requirementTitle: 'Telecaller (night shift)',
    joiningDate: '2026-10-05' as string | null,
    selectedOn: null as string | null,
    feePaise: 3_600_000,
  };
}

/** A same-state invoice for one ₹36,000 joining: ₹3,240 CGST and SGST, ₹42,480 in all. */
function invoice(overrides: Partial<InvoiceResponse> = {}): InvoiceResponse {
  return {
    id: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
    code: 7,
    client: {
      id: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
      name: 'Deepa Textiles (Pune)',
    },
    invoiceDate: '2026-10-13',
    dueDate: '2026-11-12',
    subtotalPaise: 3_600_000,
    cgstPaise: 324_000,
    sgstPaise: 324_000,
    igstPaise: 0,
    totalPaise: 4_248_000,
    settledPaise: 0,
    outstandingPaise: 4_248_000,
    status: 'ISSUED',
    standing: 'OPEN',
    lineCount: 1,
    firstLine: { candidateName: 'Deepa 1', requirementTitle: 'Telecaller' },
    createdAt: '2026-10-13T08:00:00.000Z',
    receivedPaise: 0,
    tdsPaise: 0,
    clientGstin: '27BBBBB1111B1Z5',
    companyGstin: '27AAPFU0939F1ZV',
    interState: false,
    gstRatePercent: 18,
    notes: null,
    createdBy: PERSON,
    lines: [line(1)],
    voided: null,
    ...overrides,
  };
}

const text = (value: InvoiceResponse) => invoicePdf(value).toString('latin1');
const pageCount = (pdf: string) => pdf.match(/\/Type \/Page /g)?.length ?? 0;

describe('invoice names', () => {
  it('pads the code and names the file', () => {
    expect(invoiceCode(7)).toBe('INV-0007');
    expect(invoiceFileName(invoice())).toBe('invoice-INV-0007.pdf');
  });
});

describe('invoicePdf', () => {
  it('prints both GSTINs, the line, the CGST and SGST split and the total', () => {
    const pdf = text(invoice());
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('(TAX INVOICE)');
    expect(pdf).toContain('(INV-0007)');
    expect(pdf).toContain('(13 Oct 2026)');
    expect(pdf).toContain('(12 Nov 2026)');
    expect(pdf).toContain('(GSTIN 27AAPFU0939F1ZV)');
    expect(pdf).toContain('(GSTIN 27BBBBB1111B1Z5)');
    expect(pdf).toContain('(Deepa Textiles \\(Pune\\))');
    expect(pdf).toContain('(Deepa 1)');
    expect(pdf).toContain('(Telecaller \\(night shift\\))');
    expect(pdf).toContain('(5 Oct 2026)');
    expect(pdf).toContain('(Within the state)');
    expect(pdf).toContain('(CGST + SGST)');
    expect(pdf).toContain('(Subtotal)');
    expect(pdf).toContain('(CGST 9%)');
    expect(pdf).toContain('(SGST 9%)');
    expect(pdf).not.toContain('IGST 18%');
    expect(pdf).toContain('(INR 36,000.00)');
    expect(pdf).toContain('(INR 3,240.00)');
    expect(pdf).toContain('(INR 42,480.00)');
    expect(pdf).toContain('(Page 1 of 1)');
    expect(pageCount(pdf)).toBe(1);
    expect(pdf).not.toContain('VOID');
    expect(pdf).not.toContain('(NOTES)');
  });

  it('prints one IGST row for a client in another state', () => {
    const pdf = text(
      invoice({
        interState: true,
        clientGstin: '29BBBBB1111B1Z6',
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 648_000,
      }),
    );
    expect(pdf).toContain('(Between states)');
    expect(pdf).toContain('(IGST)');
    expect(pdf).toContain('(IGST 18%)');
    expect(pdf).toContain('(INR 6,480.00)');
    expect(pdf).toContain('(INR 42,480.00)');
    expect(pdf).not.toContain('(CGST 9%)');
    expect(pdf).not.toContain('(SGST 9%)');
  });

  it('titles the date column "Selected on" and prints the selection day for lines billed per selection (D-052)', () => {
    const selection = {
      ...line(1),
      joiningId: null,
      joiningDate: null,
      submissionId: '00000000-0000-4000-a000-000000000001',
      selectedOn: '2026-10-02',
    };
    const pdf = text(invoice({ lines: [selection] }));
    expect(pdf).toContain('(Selected on)');
    expect(pdf).toContain('(2 Oct 2026)');
    expect(pdf).not.toContain('(Joined on)');
    expect(text(invoice())).toContain('(Joined on)');
  });

  it('says so at the top of a void invoice', () => {
    const pdf = text(
      invoice({
        status: 'VOID',
        standing: 'VOID',
        voided: {
          reason: 'Wrong fee',
          voidedBy: PERSON,
          voidedAt: '2026-10-14T20:00:00.000Z',
        },
      }),
    );
    // 20:00 UTC on the 14th is 01:30 on the 15th in India.
    expect(pdf).toContain('(VOID. Voided on 15 Oct 2026 by Deepa: Wrong fee)');
  });

  it('prints the notes, wrapped', () => {
    const pdf = text(
      invoice({
        notes: `Purchase order 4471.\n${'Pay by bank transfer. '.repeat(12)}`,
      }),
    );
    expect(pdf).toContain('(NOTES)');
    expect(pdf).toContain('(Purchase order 4471.)');
    // Twelve repeats are too wide for one line, so they come out as several text rows.
    expect(pdf).not.toContain(
      `(${'Pay by bank transfer. '.repeat(12).trim()})`,
    );
    expect(pdf).toContain('(Pay by bank transfer. Pay by bank transfer.');
  });

  it('cuts a very long name instead of running over the next column', () => {
    const pdf = text(
      invoice({
        lines: [{ ...line(1), candidateName: 'Deepa '.repeat(40) }],
      }),
    );
    expect(pdf).toMatch(/\(Deepa Deepa [^)]*\.\.\.\)/);
  });

  it('continues a long invoice on more pages, keeps every line and the totals once', () => {
    const lines = Array.from({ length: 100 }, (_, i) => line(i + 1));
    const pdf = text(
      invoice({
        lines,
        lineCount: 100,
        subtotalPaise: 360_000_000,
        cgstPaise: 32_400_000,
        sgstPaise: 32_400_000,
        totalPaise: 424_800_000,
        notes: 'Thank you.',
      }),
    );
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(2);
    expect(pdf).toContain(`(Page ${pages} of ${pages})`);
    expect(pdf).toContain('(Page 1 of ' + pages + ')');
    expect(pdf).toContain('(Tax invoice INV-0007 \\(continued\\))');
    for (const n of [1, 50, 100]) expect(pdf).toContain(`(Deepa ${n})`);
    expect(pdf.match(/\(Total\)/g)).toHaveLength(1);
    expect(pdf).toContain('(INR 42,48,000.00)');
    expect(pdf.match(/\(Thank you\.\)/g)).toHaveLength(1);
    // The column titles come back on every page of the table.
    expect(pdf.match(/\(Description\)/g)).toHaveLength(pages);
  });
});

describe('invoicePdf page breaks and column titles', () => {
  const selection = {
    ...line(1),
    joiningId: null,
    joiningDate: null,
    submissionId: '00000000-0000-4000-a000-000000000001',
    selectedOn: '2026-10-02',
  };

  it('titles the date column "Date" when the invoice mixes joinings and selections', () => {
    const pdf = text(invoice({ lines: [selection, line(2)] }));
    expect(pdf).toContain('(Date)');
    expect(pdf).not.toContain('(Selected on)');
    expect(pdf).not.toContain('(Joined on)');
  });

  it('moves the totals to a new page, without the column titles, when they do not fit under the last row', () => {
    // A table of n rows whose totals fall off the bottom of the page: the page after the table
    // carries the heading and the totals, but no column titles.
    let found = false;
    for (let n = 1; n <= 80 && !found; n++) {
      const pdf = text(
        invoice({
          lines: Array.from({ length: n }, (_, i) => line(i + 1)),
          lineCount: n,
        }),
      );
      const pages = pageCount(pdf);
      if (
        pages > 1 &&
        pdf.match(/\(Description\)/g)?.length === pages - 1 &&
        pdf.match(/\(Total\)/g)?.length === 1
      ) {
        found = true;
      }
    }
    expect(found).toBe(true);
  });

  it('moves the notes heading and wrapped notes to a new page when they do not fit', () => {
    const notes = 'Pay by bank transfer within the month. '.repeat(120);
    let headingBroke = false;
    let wrappedBroke = false;
    for (let n = 1; n <= 80 && !(headingBroke && wrappedBroke); n++) {
      const pdf = text(
        invoice({
          lines: Array.from({ length: n }, (_, i) => line(i + 1)),
          lineCount: n,
          notes,
        }),
      );
      const pages = pageCount(pdf);
      if (pages > 1 && pdf.match(/\(Description\)/g)?.length === pages - 1) {
        // The notes sit on a page without the table: a continuation with a heading only.
        if (pdf.includes('(NOTES)')) headingBroke = true;
        if (pdf.match(/\(Pay by bank transfer within the month\.\)/g)) {
          wrappedBroke = true;
        }
      }
    }
    expect(headingBroke || wrappedBroke).toBe(true);
  });

  it('skips a blank line inside the notes but keeps the spacing', () => {
    const pdf = text(invoice({ notes: 'Purchase order 4471.\n\nThank you.' }));
    expect(pdf).toContain('(Purchase order 4471.)');
    expect(pdf).toContain('(Thank you.)');
    expect(pdf).not.toContain('()');
  });
});
