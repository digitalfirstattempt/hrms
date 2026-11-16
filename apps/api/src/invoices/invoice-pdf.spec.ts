import { taxStatementOf } from '@fa/shared';
import type { InvoiceResponse } from './dto/invoice.response.js';
import { invoiceFileName, invoicePdf } from './invoice-pdf.js';

const PERSON = {
  agencyId: '00000000-0000-4000-8000-000000000001',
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
    lineKind: null,
    site: null,
    headcount: null,
    costPaise: null,
    markupBasisPoints: null,
    pureAgent: false,
    sacCode: null as string | null,
  };
}

/** What an invoice raised before T-518 stores: none of the statutory details. */
const NO_STATUTORY: InvoiceResponse['statutory'] = {
  companyName: null,
  companyAddress: null,
  companyPan: null,
  clientAddress: null,
  clientPan: null,
  placeOfSupply: null,
  sacCode: null,
  totalInWords: null,
  bankHolder: null,
  bankName: null,
  bankBranch: null,
  bankAccountNumber: null,
  bankIfsc: null,
  terms: null,
  signatoryName: null,
  signatoryTitle: null,
};

/** What a raise stores (fake test values). */
const STATUTORY: InvoiceResponse['statutory'] = {
  companyName: 'Deepa Staffing Private Limited',
  companyAddress: '12 Test Road, Pune, Maharashtra 411001',
  companyPan: 'AAPFU0939F',
  clientAddress: '7 Sample Lane, Pune, Maharashtra 411002',
  clientPan: 'BBBBB1111B',
  placeOfSupply: 'Maharashtra (27)',
  sacCode: '998512',
  totalInWords: 'Rupees Forty Two Thousand Four Hundred and Eighty Only',
  bankHolder: 'Deepa Staffing Private Limited',
  bankName: 'Test Bank',
  bankBranch: 'Pune Main',
  bankAccountNumber: '000123456789',
  bankIfsc: 'TEST0000001',
  terms: 'Payment within 30 days of the invoice date.',
  signatoryName: 'Deepa',
  signatoryTitle: 'Director',
};

/** A same-state invoice for one ₹36,000 joining: ₹3,240 CGST and SGST, ₹42,480 in all. */
function invoice(overrides: Partial<InvoiceResponse> = {}): InvoiceResponse {
  return {
    id: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
    code: 7,
    number: 'FA/26-27/0007',
    client: {
      id: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
      name: 'Deepa Textiles (Pune)',
    },
    invoiceDate: '2026-10-13',
    dueDate: '2026-11-12',
    subtotalPaise: 3_600_000,
    exemptPaise: 0,
    cgstPaise: 324_000,
    sgstPaise: 324_000,
    igstPaise: 0,
    totalPaise: 4_248_000,
    settledPaise: 0,
    outstandingPaise: 4_248_000,
    status: 'ISSUED',
    kind: 'PLACEMENT',
    billingMonth: null,
    supplementary: false,
    site: null,
    costCentre: null,
    taxTreatment: 'STANDARD',
    taxStatement: null,
    standing: 'OPEN',
    lineCount: 1,
    firstLine: { candidateName: 'Deepa 1', requirementTitle: 'Telecaller' },
    createdAt: '2026-10-13T08:00:00.000Z',
    receivedPaise: 0,
    debitOwedPaise: 0,
    tdsPaise: 0,
    clientGstin: '27BBBBB1111B1Z5',
    companyGstin: '27AAPFU0939F1ZV',
    interState: false,
    gstRatePercent: 18,
    notes: null,
    feeRevisionId: null,
    staffingBasis: null,
    statutory: NO_STATUTORY,
    createdBy: PERSON,
    lines: [line(1)],
    voided: null,
    eligibilityOverride: null,
    ...overrides,
  };
}

const text = (value: InvoiceResponse) => invoicePdf(value).toString('latin1');
const pageCount = (pdf: string) => pdf.match(/\/Type \/Page /g)?.length ?? 0;

describe('invoice names', () => {
  it('names the file after the statutory number, with dashes for the slashes', () => {
    expect(invoiceFileName(invoice())).toBe('invoice-FA-26-27-0007.pdf');
  });
});

describe('invoicePdf', () => {
  it('prints both GSTINs, the line, the CGST and SGST split and the total', () => {
    const pdf = text(invoice());
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('(TAX INVOICE)');
    expect(pdf).toContain('(FA/26-27/0007)');
    expect(pdf).not.toContain('INV-0007');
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

  it('titles the date column "Month" and prints the month on every line of a staffing invoice (D-348)', () => {
    const staffing = {
      ...line(1),
      joiningId: null,
      joiningDate: null,
      candidateName: 'Pune plant',
      requirementTitle: 'October 2026: service fee per head, 4 people',
      lineKind: 'STAFFING_FEE' as const,
      site: 'Pune plant',
      headcount: 4,
    };
    const pdf = text(
      invoice({
        kind: 'STAFFING',
        billingMonth: '2026-10-01',
        lines: [
          staffing,
          { ...staffing, feePaise: -500_000, lineKind: 'ADJUSTMENT' },
        ],
      }),
    );
    expect(pdf).toContain('(Month)');
    expect(pdf).toContain('(October 2026)');
    expect(pdf).toContain('(Pune plant)');
    expect(pdf).not.toContain('(Joined on)');
  });

  it('prints the site and its cost centre on a site invoice (T-910)', () => {
    const pdf = text(
      invoice({
        kind: 'STAFFING',
        billingMonth: '2026-10-01',
        site: 'Pune plant',
        costCentre: 'CC-PUNE',
      }),
    );
    expect(pdf).toContain('(Site)');
    expect(pdf).toContain('(Cost centre)');
    expect(pdf).toContain('(CC-PUNE)');
    expect(text(invoice({}))).not.toContain('(Cost centre)');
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
    expect(pdf).toContain('(Tax invoice FA/26-27/0007 \\(continued\\))');
    for (const n of [1, 50, 100]) expect(pdf).toContain(`(Deepa ${n})`);
    expect(pdf.match(/\(Total\)/g)).toHaveLength(1);
    expect(pdf).toContain('(INR 42,48,000.00)');
    expect(pdf.match(/\(Thank you\.\)/g)).toHaveLength(1);
    // The column titles come back on every page of the table.
    expect(pdf.match(/\(Description\)/g)).toHaveLength(pages);
  });

  it('prints no statutory lines on an invoice raised before T-518 (D-098)', () => {
    const pdf = text(invoice());
    for (const label of [
      'PAN',
      'Place of supply',
      'Reverse charge',
      'HSN/SAC',
      'AMOUNT IN WORDS',
      'PAY TO',
      'TERMS',
      'Authorised signatory',
    ]) {
      expect(pdf).not.toContain(label);
    }
    expect(pdf).toContain('(First Attempt)');
    expect(pdf).toContain('(This is a computer-generated invoice');
  });

  it('prints the HSN/SAC code each line stored (T-1908)', () => {
    const pdf = text(
      invoice({
        statutory: STATUTORY,
        lines: [
          { ...line(1), sacCode: '998511' },
          { ...line(2), sacCode: null },
        ],
      }),
    );
    expect(pdf).toContain('(998511)');
    // A line with no code of its own falls back to the invoice's code.
    expect(pdf).toContain('(998512)');
  });

  it('prints every statutory value the invoice stored', () => {
    const pdf = text(invoice({ statutory: STATUTORY }));
    expect(pdf).toContain('(Deepa Staffing Private Limited)');
    expect(pdf).toContain('(12 Test Road, Pune, Maharashtra 411001)');
    expect(pdf).toContain('(PAN AAPFU0939F)');
    expect(pdf).toContain('(7 Sample Lane, Pune, Maharashtra 411002)');
    expect(pdf).toContain('(PAN BBBBB1111B)');
    expect(pdf).toContain('(Place of supply)');
    expect(pdf).toContain('(Maharashtra \\(27\\))');
    expect(pdf).toContain('(Reverse charge)');
    expect(pdf).toContain('(No)');
    expect(pdf).toContain('(HSN/SAC)');
    expect(pdf).toContain('(998512)');
    expect(pdf).toContain('(AMOUNT IN WORDS)');
    expect(pdf).toContain(
      '(Rupees Forty Two Thousand Four Hundred and Eighty Only)',
    );
    expect(pdf).toContain('(PAY TO)');
    for (const value of [
      'Test Bank',
      'Pune Main',
      '000123456789',
      'TEST0000001',
    ]) {
      expect(pdf).toContain(`(${value})`);
    }
    expect(pdf).toContain('(TERMS)');
    expect(pdf).toContain('(Payment within 30 days of the invoice date.)');
    expect(pdf).toContain('(For Deepa Staffing Private Limited)');
    expect(pdf).toContain('(Deepa)');
    expect(pdf).toContain('(Director)');
    expect(pdf).toContain('(Authorised signatory)');
    // A signed invoice does not say it needs no signature.
    expect(pdf).not.toContain('needs no signature');
    expect(pageCount(pdf)).toBe(1);
  });

  it('wraps a long address and keeps the statutory blocks together on later pages', () => {
    const address = 'Plot 14, Test Industrial Estate, Phase 2, '.repeat(6);
    const pdf = text(
      invoice({
        statutory: { ...STATUTORY, clientAddress: address },
        lines: Array.from({ length: 30 }, (_, i) => line(i + 1)),
        lineCount: 30,
        notes: 'Thank you.',
      }),
    );
    expect(pdf).not.toContain(`(${address.trim()})`);
    expect(pdf).toContain('(Plot 14, Test Industrial Estate, Phase 2,');
    expect(pdf.match(/\(PAY TO\)/g)).toHaveLength(1);
    expect(pdf.match(/\(Authorised signatory\)/g)).toHaveLength(1);
    expect(pdf.match(/\(AMOUNT IN WORDS\)/g)).toHaveLength(1);
  });

  it('prints no GST and the reason on an exempt site invoice (T-1270, D-1115)', () => {
    const pdf = text(
      invoice({
        statutory: STATUTORY,
        taxTreatment: 'EXEMPT',
        taxStatement: 'Exempt supply: no GST is charged on this invoice.',
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 3600000,
        subtotalPaise: 3600000,
      }),
    );
    expect(pdf).toContain('(No GST)');
    expect(pdf).toContain('(GST 0%)');
    expect(pdf).not.toContain('(CGST');
    expect(pdf).toContain('(TAX TREATMENT)');
    expect(pdf).toContain('Exempt supply: no GST is charged');
  });

  it('prints Reverse charge Yes and the Section 9(3) wording for a reverse charge invoice (T-1270)', () => {
    const pdf = text(
      invoice({
        statutory: STATUTORY,
        taxTreatment: 'REVERSE_CHARGE',
        taxStatement: taxStatementOf('REVERSE_CHARGE'),
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 3600000,
        subtotalPaise: 3600000,
      }),
    );
    expect(pdf).toContain('(Yes)');
    expect(pdf).toContain('Section 9\\(3\\)');
  });

  it('prints the LUT wording for an SEZ invoice (T-1270)', () => {
    const pdf = text(
      invoice({
        statutory: STATUTORY,
        taxTreatment: 'SEZ',
        taxStatement: taxStatementOf('SEZ'),
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 3600000,
        subtotalPaise: 3600000,
      }),
    );
    expect(pdf).toContain('Letter of Undertaking');
    expect(pdf).toContain('(No GST)');
  });

  it('prints a signatory without a title, and bank lines that are stored', () => {
    const pdf = text(
      invoice({
        statutory: {
          ...STATUTORY,
          signatoryTitle: null,
          bankBranch: null,
          terms: null,
        },
      }),
    );
    expect(pdf).toContain('(Authorised signatory)');
    expect(pdf).not.toContain('(Director)');
    expect(pdf).not.toContain('(Branch)');
    expect(pdf).not.toContain('(TERMS)');
    expect(pdf).toContain('(Account number)');
  });
});

describe('invoicePdf with agency branding (T-827)', () => {
  const logo = {
    data: {
      kind: 'jpeg' as const,
      width: 300,
      height: 100,
      components: 3 as const,
      bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    },
    width: 300,
    height: 100,
  };

  it('prints the plain invoice when there is no branding', () => {
    expect(invoicePdf(invoice(), null).equals(invoicePdf(invoice()))).toBe(
      true,
    );
    expect(text(invoice())).not.toContain('/XObject');
  });

  it('draws the logo above the heading, scaled into its box', () => {
    const pdf = invoicePdf(invoice(), {
      logo,
      accentColor: null,
      tagline: null,
      footerNote: null,
    }).toString('latin1');
    expect(pdf).toContain('/XObject << /Im0 7 0 R >>');
    // 300 x 100 fits 150 x 48 as 144 x 48.
    expect(pdf).toMatch(/q 144 0 0 48 48 \d+ cm \/Im0 Do Q/);
    expect(pdf).toContain('(TAX INVOICE)');
  });

  it('colours the heading, prints the tagline and a footer line on every page', () => {
    const pdf = invoicePdf(
      invoice({ lines: Array.from({ length: 30 }, (_, i) => line(i + 1)) }),
      {
        logo: null,
        accentColor: '#FF0000',
        tagline: 'Hiring made simple',
        footerNote: 'deepa.example.test | 080 0000 0000',
      },
    ).toString('latin1');
    expect(pdf).toContain('1 0 0 rg');
    expect(pdf).toContain('(Hiring made simple)');
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(1);
    expect(
      pdf.match(/\(deepa\.example\.test \| 080 0000 0000\)/g),
    ).toHaveLength(pages);
  });
});
