import { describe, expect, it } from "vitest";
import {
  CANDIDATE_GENDERS,
  CANDIDATE_GENDER_LABEL,
  CANDIDATE_SOURCES,
  CANDIDATE_SOURCE_LABEL,
  ageOn,
  candidateSourceOfLead,
  yearsBefore,
} from "./candidate-profile.js";
import { LEAD_SOURCES } from "./leads.js";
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
  it("labels every source and maps every lead source", () => {
    expect(CANDIDATE_SOURCES.every((s) => CANDIDATE_SOURCE_LABEL[s])).toBe(true);
    expect(LEAD_SOURCES.map(candidateSourceOfLead).every((s) => CANDIDATE_SOURCES.includes(s))).toBe(true);
    expect(candidateSourceOfLead("NAUKRI")).toBe("PORTAL");
    expect(candidateSourceOfLead("WALK_IN")).toBe("WALK_IN");
  });
  it("steps whole years back, agreeing with ageOn at the edges", () => {
    expect(yearsBefore("2026-03-10", 30)).toBe("1996-03-10");
    expect(yearsBefore("2028-02-29", 1)).toBe("2027-02-28");
    expect(yearsBefore("bad", 1)).toBeNull();
    // Age N or more on a day = born on or before yearsBefore(day, N).
    expect(ageOn("1996-03-10", "2026-03-10")).toBe(30);
    expect(ageOn("1996-03-11", "2026-03-10")).toBe(29);
    expect(ageOn("2027-02-28", "2028-02-29")).toBe(1);
  });
  it("asks a reason for every outcome but Interested (T-2355), and lets Not connected be retried", () => {
    expect(contactNeedsReason("NOT_CONNECTED")).toBe(true);
    expect(contactNeedsReason("INTERESTED")).toBe(false);
    expect(CONTACT_OUTCOMES.filter((o) => !contactNeedsReason(o))).toEqual(["INTERESTED"]);
    expect(CONTACT_RETRY_OUTCOMES).toContain("NOT_CONNECTED");
    // Contacted (T-1713) connected but has no answer yet: followed up like Call back later.
    expect(CONTACT_RETRY_OUTCOMES).toContain("CONTACTED");
  });
});
