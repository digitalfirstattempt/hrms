import type { Role } from "./roles.js";
import type { Stage } from "./stages.js";

/**
 * Roles that prepare and read offer letters (T-785, D-114): the people who run a team and the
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
] as const;
export type OfferLetterPlaceholder = (typeof OFFER_LETTER_PLACEHOLDERS)[number]["key"];

/** The text used when a letter is prepared without its own. Edit it here: the web form shows it as the start. */
export const OFFER_LETTER_DEFAULT_BODY = [
  "Dear {{candidateName}},",
  "We are pleased to offer you the position of {{designation}} with {{clientName}}, through First Attempt.",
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
