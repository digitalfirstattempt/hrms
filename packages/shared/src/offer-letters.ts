import type { Role } from "./roles.js";
import type { Stage } from "./stages.js";

/**
 * Roles that prepare and read offer letters (T-785, D-120): the people who run a team and the
 * recruiter who works the candidate. Which candidates they reach is the API's data scope, so a
 * Recruiter never prepares one for someone else's candidate. Accounts has no part in it. The web
 * hides the buttons from everyone else; the API refuses them.
 */
export const OFFER_LETTER_ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];

export function canPrepareOfferLetter(role: Role): boolean {
  return OFFER_LETTER_ROLES.some((r) => r === role);
}

/** The one stage a letter is prepared at: the pipeline has no separate "Offered" stage. */
export const OFFER_LETTER_STAGE = "SELECTED" as const satisfies Stage;

export const OFFER_LETTER_DESIGNATION_MAX = 120;
export const OFFER_LETTER_BODY_MAX = 4000;

/** The values a letter's text may name, as `{{key}}`. The API fills them from the stored letter. */
export const OFFER_LETTER_PLACEHOLDERS = [
  { key: "candidateName", label: "Candidate name" },
  { key: "designation", label: "Designation" },
  { key: "clientName", label: "Client" },
  { key: "joiningDate", label: "Joining date" },
  { key: "ctc", label: "Annual CTC" },
  // Filled when the letter is saved, so a stored version keeps the name it was given under (T-2508d).
  { key: "agencyName", label: "Agency name" },
] as const;
export type OfferLetterPlaceholder = (typeof OFFER_LETTER_PLACEHOLDERS)[number]["key"];

/** The text used when a letter is prepared without its own. Edit it here: the web form shows it as the start. */
export const OFFER_LETTER_DEFAULT_BODY = [
  "Dear {{candidateName}},",
  "We are pleased to offer you the position of {{designation}} with {{clientName}}, through {{agencyName}}.",
  "Your date of joining will be {{joiningDate}}. Your annual cost to company (CTC) will be {{ctc}}.",
  "This offer is subject to verification of your documents and references. Please confirm your acceptance with your recruiter before your joining date.",
  "We look forward to you joining the team.",
].join("\n\n");

/** The download name of a letter, "offer-letter-deepa-sharma-v2.pdf": the candidate's name as it was on the letter, and its version. */
export function offerLetterFileName(letter: { candidateName: string; version: number }): string {
  const slug = letter.candidateName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `offer-letter-${slug || "candidate"}-v${letter.version}.pdf`;
}

/**
 * The values the offer-letter mail's subject and note may name, as `{{key}}` (T-803): a subset of
 * `OFFER_LETTER_PLACEHOLDERS`. Pay and joining date stay in the attached PDF, never in the mail text (D-123).
 */
export const OFFER_LETTER_EMAIL_PLACEHOLDERS = [
  OFFER_LETTER_PLACEHOLDERS[0],
  OFFER_LETTER_PLACEHOLDERS[1],
  OFFER_LETTER_PLACEHOLDERS[2],
  OFFER_LETTER_PLACEHOLDERS[5],
] as const;

export const OFFER_LETTER_EMAIL_SUBJECT_MAX = 150;
export const OFFER_LETTER_EMAIL_BODY_MAX = 2000;

/** The shipped subject of the mail that carries a letter (T-790, D-123). The Owner's `offerLetters.emailSubject` setting (T-803) replaces it. */
export const OFFER_LETTER_EMAIL_SUBJECT = "Your offer letter from {{agencyName}}";

/**
 * The shipped note that goes with the letter's PDF (T-790, D-123), with `{{placeholders}}` from
 * `OFFER_LETTER_EMAIL_PLACEHOLDERS`. It names the agency, the position and the client the letter names, and nothing else
 * (no CTC, no joining date: those are in the PDF). The Owner's `offerLetters.emailText` setting (T-803) replaces it.
 */
export const OFFER_LETTER_EMAIL_BODY = [
  "Hello {{candidateName}},",
  "Please find attached your offer letter from {{agencyName}} for the position of {{designation}} with {{clientName}}.",
  "If you have a question about it, reply to this email.",
  "Thank you,\n{{agencyName}}",
].join("\n\n");

/** The names `text` uses as `{{name}}` that are not in `allowed`, once each, in order. The one scanner for letter and mail text. */
export function unknownPlaceholders(text: string, allowed: readonly string[]): string[] {
  const unknown: string[] = [];
  for (const [, name] of text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
    if (name && !allowed.includes(name) && !unknown.includes(name)) unknown.push(name);
  }
  return unknown;
}

/** `SENT` means the mail relay accepted the message, not that the candidate received it (D-099). The Prisma enum `OfferLetterEmailStatus` uses this list. */
export const OFFER_LETTER_EMAIL_STATUSES = ["SENT", "FAILED"] as const;
export type OfferLetterEmailStatus = (typeof OFFER_LETTER_EMAIL_STATUSES)[number];

export const OFFER_LETTER_EMAIL_STATUS_LABEL: Record<OfferLetterEmailStatus, string> = {
  SENT: "Sent",
  FAILED: "Failed",
};
