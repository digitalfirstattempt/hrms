import { describe, expect, it } from "vitest";
import {
  canPrepareOfferLetter,
  offerLetterFileName,
  OFFER_LETTER_BODY_MAX,
  OFFER_LETTER_DEFAULT_BODY,
  OFFER_LETTER_EMAIL_BODY,
  OFFER_LETTER_EMAIL_BODY_MAX,
  OFFER_LETTER_EMAIL_PLACEHOLDERS,
  OFFER_LETTER_EMAIL_SUBJECT_MAX,
  OFFER_LETTER_EMAIL_SUBJECT,
  OFFER_LETTER_PLACEHOLDERS,
  OFFER_LETTER_ROLES,
  unknownPlaceholders,
} from "./offer-letters.js";
import { ROLES } from "./roles.js";

describe("offer letters", () => {
  it("is for the Owner, Managers, TLs and Recruiters, not Accounts", () => {
    expect(ROLES.filter(canPrepareOfferLetter)).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
    expect([...OFFER_LETTER_ROLES]).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("has a default text that names only known placeholders and fits the limit", () => {
    const known: string[] = OFFER_LETTER_PLACEHOLDERS.map((p) => p.key);
    const used = [...OFFER_LETTER_DEFAULT_BODY.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] as string);
    expect(used.length).toBeGreaterThan(0);
    for (const key of used) expect(known).toContain(key);
    expect(OFFER_LETTER_DEFAULT_BODY.length).toBeLessThanOrEqual(OFFER_LETTER_BODY_MAX);
  });

  it("hard-codes no agency's name in the letter or the mail (T-2508d)", () => {
    for (const text of [OFFER_LETTER_DEFAULT_BODY, OFFER_LETTER_EMAIL_SUBJECT, OFFER_LETTER_EMAIL_BODY]) {
      expect(text).not.toContain("First Attempt");
      expect(text).toContain("{{agencyName}}");
    }
  });

  it("names the file after the candidate and the version", () => {
    expect(offerLetterFileName({ candidateName: "Deepa Sharma", version: 2 })).toBe("offer-letter-deepa-sharma-v2.pdf");
    expect(offerLetterFileName({ candidateName: "!!!", version: 1 })).toBe("offer-letter-candidate-v1.pdf");
  });

  it("has a mail wording of one line subject and a body that names only known placeholders", () => {
    const known: string[] = OFFER_LETTER_PLACEHOLDERS.map((p) => p.key);
    expect(OFFER_LETTER_EMAIL_SUBJECT).toBe("Your offer letter from {{agencyName}}");
    const used = [...OFFER_LETTER_EMAIL_BODY.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] as string);
    expect(used).toEqual(["candidateName", "agencyName", "designation", "clientName", "agencyName"]);
    for (const key of used) expect(known).toContain(key);
  });

  it("limits the mail text to the candidate, the position, the client and the agency, within its caps", () => {
    expect(OFFER_LETTER_EMAIL_PLACEHOLDERS.map((p) => p.key)).toEqual(["candidateName", "designation", "clientName", "agencyName"]);
    expect(OFFER_LETTER_EMAIL_SUBJECT.length).toBeLessThanOrEqual(OFFER_LETTER_EMAIL_SUBJECT_MAX);
    expect(OFFER_LETTER_EMAIL_BODY.length).toBeLessThanOrEqual(OFFER_LETTER_EMAIL_BODY_MAX);
  });
});

describe("unknownPlaceholders", () => {
  it("lists each name that is not allowed once, in order", () => {
    expect(unknownPlaceholders("{{a}} {{ b }} {{c}} {{b}} {{a}}", ["a"])).toEqual(["b", "c"]);
  });

  it("is empty when every name is allowed or there is none", () => {
    expect(unknownPlaceholders("{{a}} text", ["a"])).toEqual([]);
    expect(unknownPlaceholders("plain", [])).toEqual([]);
  });
});
