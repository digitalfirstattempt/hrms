import { offerLetterFileName } from '@fa/shared';
import type { OfferLetterResponse } from '../offer-letters/dto/offer-letter.response.js';
import { offerLetterPdf } from '../offer-letters/offer-letter-pdf.js';
import { renderOfferBody } from '../offer-letters/offer-letter-text.js';
import type { InvoiceBranding } from '../agency-branding/invoice-branding.js';
import type { MailMessage } from './mail.service.js';

/**
 * The agency's name, which the attached letter prints (T-2508d), and its wording of the mail with `{{agencyName}}`
 * already filled: its own template, or the `offerLetters.emailSubject` and `offerLetters.emailText` settings (T-803).
 */
export type OfferLetterWording = {
  agencyName: string;
  subject: string;
  body: string;
};

/**
 * The mail that carries an offer letter to its candidate (T-790, D-123): the Owner's wording with the
 * letter's `{{placeholders}}` filled, and the letter's PDF. It goes to the candidate's own address, so
 * the wording may name only the position, the client, the candidate and the agency (`OFFER_LETTER_EMAIL_PLACEHOLDERS`).
 * The subject is one line whatever the filled values hold.
 */
export function offerLetterMail(
  letter: OfferLetterResponse,
  to: string,
  wording: OfferLetterWording,
  branding: InvoiceBranding | null = null,
): MailMessage {
  return {
    to,
    subject: renderOfferBody(wording.subject, letter)
      .replace(/\s+/g, ' ')
      .trim(),
    text: renderOfferBody(wording.body, letter),
    attachments: [
      {
        filename: offerLetterFileName(letter),
        content: offerLetterPdf(letter, wording.agencyName, branding),
        contentType: 'application/pdf',
      },
    ],
  };
}
