import type { PlatformInvoiceResponse } from './dto/platform-billing.response.js';
import {
  platformInvoiceFileName,
  platformInvoicePdf,
} from './platform-invoice-pdf.js';

const INVOICE: PlatformInvoiceResponse = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  code: 1,
  number: 'SUB/26-27/0001',
  agencyId: '00000000-0000-4000-8000-000000000002',
  agencyName: 'Deepa Staffing',
  planName: 'Growth',
  interval: 'MONTHLY',
  periodStart: '2026-11-01T00:00:00.000Z',
  periodEnd: '2026-12-01T00:00:00.000Z',
  invoiceDate: '2026-11-11',
  dueDate: '2026-11-26',
  sellerName: 'First Attempt',
  sellerGstin: '27AAPFU0939F1ZV',
  sellerAddress: '12 Test Road, Pune',
  sellerPan: 'AAPFU0939F',
  sacCode: '998431',
  placeOfSupply: 'Maharashtra (27)',
  buyerName: 'Deepa Staffing',
  buyerGstin: null,
  buyerAddress: null,
  interState: false,
  subtotalPaise: 100000,
  gstRatePercent: 18,
  cgstPaise: 9000,
  sgstPaise: 9000,
  igstPaise: 0,
  totalPaise: 118000,
  totalInWords: 'Rupees One Thousand One Hundred Eighty Only',
  status: 'ISSUED',
  standing: 'OPEN',
  paidPaise: 0,
  outstandingPaise: 118000,
  voidedAt: null,
  voidReason: null,
  issuedAt: '2026-11-11T05:00:00.000Z',
  issuedByName: 'Deepa',
};

const text = (invoice: PlatformInvoiceResponse) =>
  platformInvoicePdf(invoice).toString('latin1');

describe('platformInvoicePdf', () => {
  it('writes a PDF with the number, the tax split and the total', () => {
    const bytes = platformInvoicePdf(INVOICE);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    const out = text(INVOICE);
    expect(out).toContain('SUB/26-27/0001');
    expect(out).toContain('CGST 9%');
    expect(out).toContain('SGST 9%');
    expect(out).toContain('1,180.00');
    expect(out).not.toContain('IGST');
  });

  it('prints IGST between states and marks a void invoice', () => {
    const out = text({
      ...INVOICE,
      interState: true,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 18000,
      status: 'VOID',
      voidedAt: '2026-11-12T05:00:00.000Z',
      voidReason: 'Wrong GSTIN',
    });
    expect(out).toContain('IGST 18%');
    expect(out).toContain('VOID');
    expect(out).toContain('Wrong GSTIN');
  });

  it('names the file after the statutory number', () => {
    expect(platformInvoiceFileName(INVOICE)).toBe(
      'platform-invoice-SUB-26-27-0001.pdf',
    );
  });
});

describe('platformInvoicePdf void banner', () => {
  const voided = (over: Partial<PlatformInvoiceResponse>) => ({
    ...INVOICE,
    status: 'VOID' as const,
    ...over,
  });

  it('falls back to the issue day when voidedAt is missing, and prints no "null"', () => {
    const out = text(voided({ voidedAt: null, voidReason: null }));
    expect(out).toContain('VOID. Voided on 11 Nov 2026: ');
    expect(out).not.toContain('null');
  });

  it('dates the banner by the India day of voidedAt', () => {
    // 20:00 UTC on 12 Nov is 01:30 on 13 Nov in India.
    const out = text(
      voided({
        voidedAt: '2026-11-12T20:00:00.000Z',
        voidReason: 'Wrong GSTIN',
      }),
    );
    expect(out).toContain('Voided on 13 Nov 2026: Wrong GSTIN');
  });

  it('cuts a very long reason with an ellipsis so it stays on the page', () => {
    const out = text(
      voided({
        voidedAt: '2026-11-12T05:00:00.000Z',
        voidReason: 'x'.repeat(400),
      }),
    );
    expect(out).not.toContain('x'.repeat(400));
    expect(out).toMatch(/x\.\.\./);
  });

  it('has no banner on an issued invoice', () => {
    expect(text(INVOICE)).not.toContain('VOID');
  });
});

describe('platformInvoicePdf parties', () => {
  it('prints the seller PAN when there is one and leaves the line out when there is not', () => {
    expect(text(INVOICE)).toContain('PAN AAPFU0939F');
    const out = text({ ...INVOICE, sellerPan: null });
    expect(out).not.toContain('PAN ');
    expect(out).toContain('GSTIN 27AAPFU0939F1ZV');
  });

  it('says "GSTIN not registered" for each side without a GSTIN', () => {
    const none = text({ ...INVOICE, sellerGstin: '', buyerGstin: null });
    expect(none.match(/GSTIN not registered/g)).toHaveLength(2);
    expect(none).not.toContain('GSTIN 27');
    const one = text({ ...INVOICE, buyerGstin: '29AABCU9603R1ZX' });
    expect(one.match(/GSTIN not registered/g)).toBeNull();
    expect(one).toContain('GSTIN 29AABCU9603R1ZX');
  });

  it('prints each non-empty address line and skips blank ones', () => {
    const out = text({
      ...INVOICE,
      buyerAddress: 'Line one\n\nLine two',
    });
    expect(out).toContain('(Line one)');
    expect(out).toContain('(Line two)');
    expect(out).not.toContain('()');
  });

  it('renders with no address on either side', () => {
    const out = text({ ...INVOICE, sellerAddress: null, buyerAddress: null });
    expect(out).toContain('GSTIN 27AAPFU0939F1ZV');
    expect(out).toContain('GSTIN not registered');
  });

  it('escapes parentheses in a name so the PDF stays valid', () => {
    expect(text({ ...INVOICE, buyerName: 'Deepa (Pune) Staffing' })).toContain(
      'Deepa \\(Pune\\) Staffing',
    );
  });
});

describe('platformInvoicePdf lines and totals', () => {
  it('shows the SAC column only when there is a SAC code', () => {
    const withSac = text(INVOICE);
    expect(withSac).toContain('HSN/SAC');
    expect(withSac).toContain('(998431)');
    const without = text({ ...INVOICE, sacCode: null });
    expect(without).not.toContain('HSN/SAC');
    expect(without).not.toContain('998431');
  });

  it('labels a within-state supply as CGST + SGST', () => {
    const out = text(INVOICE);
    expect(out).toContain('Within the state');
    expect(out).toContain('CGST + SGST');
    expect(out).not.toContain('Between states');
  });

  it('labels an inter-state supply as IGST', () => {
    const out = text({
      ...INVOICE,
      interState: true,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 18000,
    });
    expect(out).toContain('Between states');
    expect(out).toContain('(IGST)');
    expect(out).toContain('180.00');
    expect(out).not.toContain('CGST');
  });

  it('prints the period and the plan with its interval', () => {
    const out = text(INVOICE);
    expect(out).toContain('Growth plan, monthly subscription');
    expect(out).toContain('Period 1 Nov 2026 to 1 Dec 2026');
  });

  it('wraps a long amount in words onto several lines without dropping a word', () => {
    const words = Array.from({ length: 60 }, (_, i) => `Word${i}`).join(' ');
    const out = text({ ...INVOICE, totalInWords: words });
    for (let i = 0; i < 60; i++) expect(out).toContain(`Word${i}`);
    expect(out.match(/Word\d+/g)?.length).toBe(60);
  });

  it('is deterministic for the same invoice', () => {
    expect(
      platformInvoicePdf(INVOICE).equals(platformInvoicePdf(INVOICE)),
    ).toBe(true);
  });
});

describe('platformInvoiceFileName', () => {
  it('replaces every slash of the number', () => {
    expect(platformInvoiceFileName({ number: 'SUB/27-28/12345' })).toBe(
      'platform-invoice-SUB-27-28-12345.pdf',
    );
  });
});
