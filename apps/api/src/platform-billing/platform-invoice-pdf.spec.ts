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
