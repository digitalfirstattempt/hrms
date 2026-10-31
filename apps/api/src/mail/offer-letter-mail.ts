import {
  OFFER_LETTER_EMAIL_BODY,
  OFFER_LETTER_EMAIL_SUBJECT,
  offerLetterFileName,
} from '@fa/shared';
import type { OfferLetterResponse } from '../offer-letters/dto/offer-letter.response.js';
import { offerLetterPdf } from '../offer-letters/offer-letter-pdf.js';
import { renderOfferBody } from '../offer-letters/offer-letter-text.js';
import type { MailMessage } from './mail.service.js';

/**
 * The fixed mail that carries an offer letter to its candidate (T-790, D-122): the wording from
 * `@fa/shared` and the letter's PDF. It goes to the candidate's own address, so it names the position
 * and the client the letter names and nothing more.
 */
export function offerLetterMail(
  letter: OfferLetterResponse,
  to: string,
): MailMessage {
  return {
    to,
    subject: OFFER_LETTER_EMAIL_SUBJECT,
    text: renderOfferBody(OFFER_LETTER_EMAIL_BODY, letter),
    attachments: [
      {
        filename: offerLetterFileName(letter),
        content: offerLetterPdf(letter),
        contentType: 'application/pdf',
      },
    ],
  };
}
