import { describe, expect, it } from "vitest";
import { CANDIDATE_GENDERS, CANDIDATE_GENDER_LABEL, ageOn } from "./candidate-profile.js";
import { CONTACT_OUTCOMES, CONTACT_RETRY_OUTCOMES, contactNeedsReason } from "./reengagement.js";

describe("candidate profile", () => {
  it("labels every gender", () => {
    expect(CANDIDATE_GENDERS.every((g) => CANDIDATE_GENDER_LABEL[g])).toBe(true);
  });
  it("works out age on a day", () => {
    expect(ageOn("1995-03-10", "2026-03-09")).toBe(30);
    expect(ageOn("1995-03-10", "2026-03-10")).toBe(31);
    expect(ageOn("2030-01-01", "2026-03-10")).toBeNull();
    expect(ageOn("bad", "2026-03-10")).toBeNull();
  });
  it("asks a reason for Not connected only, and lets it be retried", () => {
    expect(contactNeedsReason("NOT_CONNECTED")).toBe(true);
    expect(CONTACT_OUTCOMES.filter(contactNeedsReason)).toEqual(["NOT_CONNECTED"]);
    expect(CONTACT_RETRY_OUTCOMES).toContain("NOT_CONNECTED");
  });
});
