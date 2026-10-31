import type { OfferLetterResponse } from './dto/offer-letter.response.js';
import { offerLetterPdf } from './offer-letter-pdf.js';

function letter(
  overrides: Partial<OfferLetterResponse> = {},
): OfferLetterResponse {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    submissionId: '00000000-0000-4000-8000-000000000002',
    version: 2,
    joiningDate: '2026-11-03',
    designation: 'Senior analyst',
    annualCtcPaise: 60_000_000,
    candidateName: 'Deepa Sharma',
    clientName: 'Deepa Textiles (Pune)',
    jobTitle: 'Analyst',
    body: 'Dear {{candidateName}}',
    renderedBody: 'Dear Deepa Sharma,\n\nWelcome aboard.',
    createdBy: { id: '00000000-0000-4000-8000-000000000003', name: 'Deepa' },
    createdAt: '2026-10-31T19:00:00.000Z',
    ...overrides,
  };
}

const text = (value: OfferLetterResponse) =>
  offerLetterPdf(value).toString('latin1');
const pageCount = (pdf: string) => pdf.match(/\/Type \/Page /g)?.length ?? 0;

describe('offerLetterPdf', () => {
  it('prints the stored values and the filled text on one page', () => {
    const pdf = text(letter());
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('(OFFER LETTER)');
    expect(pdf).toContain('(Version 2)');
    expect(pdf).toContain('(Deepa Sharma)');
    expect(pdf).toContain('(Senior analyst)');
    expect(pdf).toContain('(Deepa Textiles \\(Pune\\))');
    expect(pdf).toContain('(3 Nov 2026)');
    expect(pdf).toContain('(INR 6,00,000.00)');
    expect(pdf).toContain('(Dear Deepa Sharma,)');
    expect(pdf).toContain('(Welcome aboard.)');
    // 19:00 UTC on 31 Oct is already 1 Nov in India.
    expect(pdf).toContain('(Date: 1 Nov 2026)');
    expect(pdf).toContain('(Page 1 of 1)');
    expect(pageCount(pdf)).toBe(1);
  });

  it('continues a long text on the next page', () => {
    const paragraph =
      'This offer is subject to verification of your documents. ';
    const pdf = text(
      letter({
        renderedBody: Array(60).fill(paragraph.repeat(3)).join('\n\n'),
      }),
    );
    expect(pageCount(pdf)).toBeGreaterThan(1);
    expect(pdf).toContain(`(Page 2 of ${pageCount(pdf)})`);
    expect(pdf).toContain('(Offer letter, Deepa Sharma \\(continued\\))');
  });
});
