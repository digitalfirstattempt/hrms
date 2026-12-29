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
    replacementBilling: null,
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

const text = (value: InvoiceResponse) =>
  invoicePdf(value, 'First Attempt').toString('latin1');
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
    expect(
      invoicePdf(invoice(), 'First Attempt', null).equals(
        invoicePdf(invoice(), 'First Attempt'),
      ),
    ).toBe(true);
    expect(text(invoice())).not.toContain('/XObject');
  });

  it('draws the logo above the heading, scaled into its box', () => {
    const pdf = invoicePdf(invoice(), 'First Attempt', {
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
      'First Attempt',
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

/** Every text the PDF draws, with the y of its baseline (the content stream writes `x y Td (text) Tj`). */
function drawn(pdf: string) {
  return [...pdf.matchAll(/ ([\d.]+) ([\d.]+) Td \((.*?)\) Tj ET/g)].map(
    (m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      text: m[3] ?? '',
    }),
  );
}

const FOOTER_TEXT =
  /^(Page \d+ of \d+|This is a computer-generated invoice.*)$/;

describe('invoicePdf layout edges', () => {
  it('prints an invoice with no lines: heading, totals of zero and the page footer', () => {
    const pdf = text(
      invoice({
        lines: [],
        lineCount: 0,
        firstLine: null,
        subtotalPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 0,
      }),
    );
    expect(pageCount(pdf)).toBe(1);
    expect(pdf).toContain('(TAX INVOICE)');
    expect(pdf).toContain('(Subtotal)');
    expect(pdf).toContain('(Total)');
    expect(pdf).toContain('(INR 0.00)');
    expect(pdf).toContain('(Page 1 of 1)');
    expect(pdf).not.toContain('(1)');
  });

  it('prints the stored paise with two decimals, a single paisa included', () => {
    const pdf = text(
      invoice({
        lines: [
          { ...line(1), feePaise: 1 },
          { ...line(2), feePaise: 0 },
        ],
        lineCount: 2,
      }),
    );
    expect(pdf).toContain('(INR 0.01)');
    expect(pdf).toContain('(INR 0.00)');
  });

  it.each([
    ['every line has a submission', [true, true], 'Selected on'],
    ['some lines have a submission', [true, false], 'Date'],
    ['no line has a submission', [false, false], 'Joined on'],
  ])('titles the date column by the lines: %s', (_n, flags, title) => {
    const lines = flags.map((withSubmission, i) => ({
      ...line(i + 1),
      submissionId: withSubmission
        ? `00000000-0000-4000-a000-00000000000${i}`
        : null,
      joiningId: withSubmission ? null : line(i + 1).joiningId,
      selectedOn: withSubmission ? '2026-10-02' : null,
    }));
    const pdf = text(invoice({ lines, lineCount: 2 }));
    expect(pdf).toContain(`(${title})`);
  });

  it('prints the selection day on a line with no joining date', () => {
    const pdf = text(
      invoice({
        lines: [
          {
            ...line(1),
            joiningId: null,
            joiningDate: null,
            submissionId: '00000000-0000-4000-a000-000000000001',
            selectedOn: '2026-10-02',
          },
        ],
      }),
    );
    expect(pdf).toContain('(2 Oct 2026)');
  });

  it('prints the billing month on each staffing line, and the line date when a staffing invoice has no month', () => {
    const staffing = text(
      invoice({
        kind: 'STAFFING',
        billingMonth: '2026-09-01',
        lines: [line(1), line(2)],
        lineCount: 2,
      }),
    );
    expect(staffing).toContain('(Month)');
    expect(staffing.match(/\(September 2026\)/g)).toHaveLength(2);
    const noMonth = text(invoice({ kind: 'STAFFING', billingMonth: null }));
    expect(noMonth).toContain('(Joined on)');
    expect(noMonth).toContain('(5 Oct 2026)');
  });

  it('does not print the epoch for a line with neither a joining date nor a selection day', () => {
    const pdf = text(
      invoice({ lines: [{ ...line(1), joiningDate: null, selectedOn: null }] }),
    );
    expect(pdf).not.toContain('1970');
    expect(pdf).toContain('(Deepa 1)');
  });

  it('prints the void line with the Kolkata day of the void (19:00 UTC is already the next day)', () => {
    const pdf = text(
      invoice({
        status: 'VOID',
        voided: {
          voidedAt: '2026-10-13T19:00:00.000Z',
          voidedBy: PERSON,
          reason: 'Wrong month',
        },
      }),
    );
    expect(pdf).toContain(
      '(VOID. Voided on 14 Oct 2026 by Deepa: Wrong month)',
    );
  });

  it('colours the heading but draws no image for a branding with an accent and no logo', () => {
    const pdf = invoicePdf(invoice(), 'First Attempt', {
      logo: null,
      accentColor: '#FF0000',
      tagline: null,
      footerNote: null,
    }).toString('latin1');
    expect(pdf).toContain('1 0 0 rg');
    expect(pdf).not.toContain('/XObject');
  });

  it('prints the pure-agent amount and the taxable value before the tax rows', () => {
    const pdf = text(
      invoice({
        subtotalPaise: 100_000,
        exemptPaise: 20_000,
        cgstPaise: 7_200,
        sgstPaise: 7_200,
        totalPaise: 114_400,
        lines: [{ ...line(1), feePaise: 100_000 }],
      }),
    );
    expect(pdf).toContain('(Pure-agent reimbursement, no GST)');
    expect(pdf).toContain('(INR 200.00)');
    expect(pdf).toContain('(Taxable value)');
    expect(pdf).toContain('(INR 800.00)');
    expect(pdf).toContain('(CGST 9%)');
    expect(pdf).toContain('(SGST 9%)');
  });

  it('prints GST 0% only for an untaxed invoice, even when it is inter-state', () => {
    const pdf = text(
      invoice({
        taxTreatment: 'EXEMPT',
        interState: true,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 3_600_000,
      }),
    );
    expect(pdf).toContain('(GST 0%)');
    expect(pdf).not.toContain('(IGST');
    expect(pdf).not.toContain('(CGST');
  });

  it('halves the rate for CGST and SGST and prints a half percent exactly', () => {
    const pdf = text(invoice({ gstRatePercent: 5 }));
    expect(pdf).toContain('(CGST 2.5%)');
    expect(pdf).toContain('(SGST 2.5%)');
    const inter = text(
      invoice({ gstRatePercent: 5, interState: true, igstPaise: 1 }),
    );
    expect(inter).toContain('(IGST 5%)');
  });

  it('prints the unsigned notice on every page when there is no signatory, and on none when there is', () => {
    const many = Array.from({ length: 60 }, (_, i) => line(i + 1));
    const unsigned = text(invoice({ lines: many, lineCount: 60 }));
    const pages = pageCount(unsigned);
    expect(pages).toBeGreaterThan(1);
    expect(
      unsigned.match(/\(This is a computer-generated invoice/g),
    ).toHaveLength(pages);
    for (let n = 1; n <= pages; n++)
      expect(unsigned).toContain(`(Page ${n} of ${pages})`);
    const signed = text(
      invoice({ lines: many, lineCount: 60, statutory: STATUTORY }),
    );
    expect(signed).not.toContain('computer-generated');
  });

  it('leaves a bank row out when its value is empty, not just null', () => {
    const pdf = text(
      invoice({
        statutory: { ...STATUTORY, bankAccountNumber: '', bankBranch: null },
      }),
    );
    expect(pdf).toContain('(PAY TO)');
    expect(pdf).not.toContain('(Account number)');
    expect(pdf).not.toContain('(Branch)');
    expect(pdf).toContain('(IFSC)');
  });

  it('moves a block that does not fit to the next page whole (the pay-to rows stay with their heading)', () => {
    for (let n = 1; n <= 40; n++) {
      const pdf = text(
        invoice({
          lines: Array.from({ length: n }, (_, i) => line(i + 1)),
          lineCount: n,
          statutory: STATUTORY,
        }),
      );
      const parts = pdf.split(/\/Type \/Page /).slice(1);
      const withHeading = parts.findIndex((p) => p.includes('(PAY TO)'));
      expect(withHeading, `n=${n}`).toBeGreaterThanOrEqual(0);
      for (const label of ['Bank', 'Account number', 'IFSC']) {
        expect(
          parts.filter((p) => p.includes(`(${label})`)),
          `n=${n} ${label}`,
        ).toHaveLength(1);
        expect(parts[withHeading], `n=${n} ${label}`).toContain(`(${label})`);
      }
    }
  });

  it('keeps the totals on one page, clear of the footer band, whatever the line count', () => {
    for (let n = 0; n <= 45; n++) {
      const pdf = text(
        invoice({
          lines: Array.from({ length: n }, (_, i) => line(i + 1)),
          lineCount: n,
          exemptPaise: 1000,
          notes: 'n\n'.repeat(n % 7),
        }),
      );
      const parts = pdf.split(/\/Type \/Page /).slice(1);
      const holders = parts.filter((p) => p.includes('(Subtotal)'));
      expect(holders, `n=${n}`).toHaveLength(1);
      for (const label of ['Subtotal', 'Total', 'CGST 9%', 'SGST 9%']) {
        const where = parts.filter((p) => p.includes(`(${label})`));
        expect(where, `n=${n} ${label}`).toHaveLength(1);
        expect(where[0], `n=${n} ${label}`).toBe(holders[0]);
      }
      for (const t of drawn(pdf)) {
        if (FOOTER_TEXT.test(t.text)) continue;
        expect(t.y, `n=${n} ${t.text}`).toBeGreaterThanOrEqual(64);
      }
    }
  });

  it('keeps every line of long notes across pages, clear of the footer band', () => {
    const notes = Array.from(
      { length: 60 },
      (_, i) => `Note line ${i + 1}`,
    ).join('\n');
    const pdf = text(invoice({ notes }));
    expect(pageCount(pdf)).toBeGreaterThan(1);
    for (let i = 1; i <= 60; i++) {
      expect(
        pdf.match(new RegExp(`\\(Note line ${i}\\)`, 'g')),
        `line ${i}`,
      ).toHaveLength(1);
    }
    for (const t of drawn(pdf)) {
      if (!FOOTER_TEXT.test(t.text)) expect(t.y).toBeGreaterThanOrEqual(64);
    }
  });
});

describe('invoicePdf with no stored company name (T-2508d)', () => {
  it("falls back to the invoice's own agency, never to First Attempt", () => {
    const pdf = invoicePdf(
      invoice({
        statutory: { ...STATUTORY, companyName: null, bankHolder: null },
      }),
      'Deepa Staffing',
    ).toString('latin1');
    expect(pdf).toContain('(Deepa Staffing)');
    expect(pdf).toContain('(For Deepa Staffing)');
    expect(pdf).not.toContain('First Attempt');
  });

  it('prints the stored legal name when there is one', () => {
    const pdf = invoicePdf(
      invoice({ statutory: STATUTORY }),
      'Deepa Agency',
    ).toString('latin1');
    expect(pdf).toContain('(Deepa Staffing Private Limited)');
    expect(pdf).not.toContain('Deepa Agency');
  });
});
