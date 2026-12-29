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
  offerLetterPdf(value, 'First Attempt').toString('latin1');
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

describe('offerLetterPdf with agency branding (T-1531)', () => {
  const branding = {
    logo: {
      data: {
        kind: 'jpeg' as const,
        width: 300,
        height: 100,
        components: 3 as const,
        bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      },
      width: 300,
      height: 100,
    },
    accentColor: null,
    tagline: null,
    footerNote: 'deepa.example.test | 080 0000 0000',
  };

  it('is the plain letter without branding', () => {
    expect(
      offerLetterPdf(letter(), 'First Attempt', null).equals(
        offerLetterPdf(letter(), 'First Attempt'),
      ),
    ).toBe(true);
  });

  it('draws the logo once and the footer line on every page', () => {
    const body = Array(60)
      .fill('This offer is subject to verification of your documents.')
      .join('\n\n');
    const pdf = offerLetterPdf(
      letter({ renderedBody: body }),
      'First Attempt',
      branding,
    ).toString('latin1');
    expect(pdf).toMatch(/q 144 0 0 48 56 \d+ cm \/Im0 Do Q/);
    expect(pdf.match(/ \/Im0 Do Q/g)).toHaveLength(1);
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(1);
    expect(
      pdf.match(/\(deepa\.example\.test \| 080 0000 0000\)/g),
    ).toHaveLength(pages);
  });
});

describe('offerLetterPdf for another agency (T-2508d)', () => {
  const long = letter({
    renderedBody: Array(60)
      .fill('This offer is subject to verification of your documents.')
      .join('\n\n'),
  });

  it('names that agency in the heading, on the next pages and in the footer', () => {
    const pdf = offerLetterPdf(long, 'Deepa Staffing').toString('latin1');
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(1);
    // The heading on the first page, then a small one on each page after it.
    expect(pdf.match(/\(Deepa Staffing\)/g)).toHaveLength(pages);
    expect(pdf.match(/ Deepa Staffing\)/g)).toHaveLength(pages);
    expect(pdf).not.toContain('First Attempt');
  });

  it("keeps First Attempt on First Attempt's letters", () => {
    expect(text(long)).toContain('(First Attempt)');
  });
});
