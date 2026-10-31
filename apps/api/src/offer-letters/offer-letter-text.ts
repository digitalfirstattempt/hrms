import {
  OFFER_LETTER_PLACEHOLDERS,
  type OfferLetterPlaceholder,
} from '@fa/shared';
import { sentenceDay } from '../common/date-only.js';
import { formatInr } from '../common/pdf.js';

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

const KNOWN: readonly string[] = OFFER_LETTER_PLACEHOLDERS.map((p) => p.key);

/** The values a letter's text may name, as the stored letter holds them. `joiningDate` is `YYYY-MM-DD`. */
export type OfferLetterValues = {
  candidateName: string;
  designation: string;
  clientName: string;
  joiningDate: string;
  annualCtcPaise: number;
};

/** Names used as `{{name}}` in `text` that are not one of `OFFER_LETTER_PLACEHOLDERS`, once each, in order. */
export function unknownPlaceholders(text: string): string[] {
  const unknown: string[] = [];
  for (const [, name] of text.matchAll(PLACEHOLDER)) {
    if (name && !KNOWN.includes(name) && !unknown.includes(name)) {
      unknown.push(name);
    }
  }
  return unknown;
}

/**
 * The letter's text with each `{{placeholder}}` filled from the stored values: the date as
 * "3 Nov 2026" and the CTC as "INR 6,00,000.00" (the built-in PDF fonts have no rupee sign). A name
 * that is not a placeholder stays as typed; the API refuses such text when it is saved.
 */
export function renderOfferBody(
  body: string,
  values: OfferLetterValues,
): string {
  const filled: Record<OfferLetterPlaceholder, string> = {
    candidateName: values.candidateName,
    designation: values.designation,
    clientName: values.clientName,
    joiningDate: sentenceDay(values.joiningDate),
    ctc: formatInr(values.annualCtcPaise),
  };
  return body.replace(PLACEHOLDER, (whole, name: string) =>
    KNOWN.includes(name) ? filled[name as OfferLetterPlaceholder] : whole,
  );
}
