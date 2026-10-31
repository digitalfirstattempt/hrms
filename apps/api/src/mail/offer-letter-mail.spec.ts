import type { OfferLetterResponse } from '../offer-letters/dto/offer-letter.response.js';
import { offerLetterMail } from './offer-letter-mail.js';

vi.mock('../offer-letters/offer-letter-pdf.js', () => ({
  offerLetterPdf: () => Buffer.from('%PDF-1.4 test'),
}));

const LETTER = {
  version: 2,
  joiningDate: '2026-11-03',
  designation: 'Senior telecaller',
  annualCtcPaise: 60_000_000,
  candidateName: 'Deepa Sharma',
  clientName: 'Deepa Textiles',
} as unknown as OfferLetterResponse;

describe('offerLetterMail', () => {
  const mail = offerLetterMail(LETTER, 'deepa@example.test');

  it('is addressed to the candidate with the fixed subject', () => {
    expect(mail.to).toBe('deepa@example.test');
    expect(mail.subject).toBe('Your offer letter from First Attempt');
  });

  it('names the candidate, the position and the client', () => {
    expect(mail.text).toContain('Hello Deepa Sharma,');
    expect(mail.text).toContain(
      'position of Senior telecaller with Deepa Textiles',
    );
    expect(mail.text).not.toContain('{{');
  });

  it('keeps the pay and the date in the PDF, not the text', () => {
    expect(mail.text).not.toContain('6,00,000');
    expect(mail.text).not.toContain('Nov 2026');
  });

  it('attaches the PDF under the letter file name', () => {
    expect(mail.attachments).toEqual([
      {
        filename: 'offer-letter-deepa-sharma-v2.pdf',
        content: Buffer.from('%PDF-1.4 test'),
        contentType: 'application/pdf',
      },
    ]);
  });
});
