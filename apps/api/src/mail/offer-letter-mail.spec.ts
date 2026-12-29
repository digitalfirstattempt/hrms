import {
  OFFER_LETTER_EMAIL_BODY,
  OFFER_LETTER_EMAIL_SUBJECT,
  renderTemplate,
} from '@fa/shared';
import { offerLetterPdf } from '../offer-letters/offer-letter-pdf.js';
import type { OfferLetterResponse } from '../offer-letters/dto/offer-letter.response.js';
import { offerLetterMail } from './offer-letter-mail.js';

vi.mock('../offer-letters/offer-letter-pdf.js', () => ({
  offerLetterPdf: vi.fn(() => Buffer.from('%PDF-1.4 test')),
}));

const LETTER = {
  version: 2,
  joiningDate: '2026-11-03',
  designation: 'Senior telecaller',
  annualCtcPaise: 60_000_000,
  candidateName: 'Deepa Sharma',
  clientName: 'Deepa Textiles',
} as unknown as OfferLetterResponse;

/** The shipped wording as `OfferLetterEmailsService.send` passes it: the agency's name filled. */
const shipped = (agencyName: string) => ({
  agencyName,
  subject: renderTemplate(OFFER_LETTER_EMAIL_SUBJECT, { agencyName }),
  body: renderTemplate(OFFER_LETTER_EMAIL_BODY, { agencyName }),
});

describe('offerLetterMail', () => {
  const mail = offerLetterMail(
    LETTER,
    'deepa@example.test',
    shipped('First Attempt'),
  );

  it('is addressed to the candidate with the shipped subject', () => {
    expect(mail.to).toBe('deepa@example.test');
    expect(mail.subject).toBe('Your offer letter from First Attempt');
  });

  it('reads for First Attempt exactly as it did before (T-2508d)', () => {
    expect(mail.text).toBe(
      [
        'Hello Deepa Sharma,',
        'Please find attached your offer letter from First Attempt for the position of Senior telecaller with Deepa Textiles.',
        'If you have a question about it, reply to this email.',
        'Thank you,\nFirst Attempt',
      ].join('\n\n'),
    );
  });

  it("carries another agency's name in the subject, the text and the PDF (T-2508d)", () => {
    vi.mocked(offerLetterPdf).mockClear();
    const other = offerLetterMail(
      LETTER,
      'deepa@example.test',
      shipped('Deepa Staffing'),
    );
    expect(other.subject).toBe('Your offer letter from Deepa Staffing');
    expect(other.text).toContain('your offer letter from Deepa Staffing for');
    expect(other.text.endsWith('Thank you,\nDeepa Staffing')).toBe(true);
    expect(other.text).not.toContain('First Attempt');
    expect(offerLetterPdf).toHaveBeenCalledWith(LETTER, 'Deepa Staffing', null);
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

  it('uses the given wording with its placeholders filled', () => {
    const custom = offerLetterMail(LETTER, 'deepa@example.test', {
      agencyName: 'Deepa Staffing',
      subject: 'Offer for {{designation}} at {{ clientName }}',
      body: 'Hi {{candidateName}}, see {{designation}}.',
    });
    expect(custom.subject).toBe(
      'Offer for Senior telecaller at Deepa Textiles',
    );
    expect(custom.text).toBe('Hi Deepa Sharma, see Senior telecaller.');
  });

  it('keeps the subject on one line even if a value holds a line break', () => {
    const spaced = offerLetterMail(
      { ...LETTER, candidateName: 'Deepa\r\nBcc: x@example.test' },
      'deepa@example.test',
      {
        agencyName: 'Deepa Staffing',
        subject: ' For {{candidateName}} ',
        body: 'x',
      },
    );
    expect(spaced.subject).toBe('For Deepa Bcc: x@example.test');
  });
});
