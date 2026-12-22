import { describe, expect, it } from "vitest";
import { countsOwnCandidates, REQUIREMENT_OVERRIDE_STATE_LABEL, REQUIREMENT_OVERRIDE_STATES, canAskReplacementDays, POSITION_OUTCOME_LABEL, POSITION_OUTCOMES, clientDisplayName, CONFIDENTIAL_CLIENT_LABEL, canDecideReplacementDays, canSeeReplacementDays, canSeeRequirementBilling, canSeeRequirementFee, canSeeRequirementHistory, canSeeRequirementTerms, REQUIREMENT_ASSIGN_ROLES, REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT, REQUIREMENT_FEE_FIELD, REQUIREMENT_FEE_ROLES, REQUIREMENT_TERMS_ROLES, requirementFeeBasisOptionLabel, requirementFeeBasisPhrase } from "./requirements.js";

describe("requirementFeeBasisPhrase (T-2323)", () => {
  it("uses the job's basis, else the client's, else annual CTC", () => {
    expect(requirementFeeBasisPhrase("MONTHLY_TAKE_HOME", "MONTHLY_CTC")).toBe("monthly take-home");
    expect(requirementFeeBasisPhrase("MONTHLY_CTC", null)).toBe("monthly CTC");
    expect(requirementFeeBasisPhrase("ANNUAL_CTC", "TAKE_HOME")).toBe("annual CTC");
    expect(requirementFeeBasisPhrase(null, "TAKE_HOME")).toBe("monthly take-home");
    expect(requirementFeeBasisPhrase(null, "MONTHLY_CTC")).toBe("monthly CTC");
    expect(requirementFeeBasisPhrase(null, null)).toBe("annual CTC");
  });
});
import { feeBasisPhrase } from "./clients.js";
import { ROLES, type Role } from "./roles.js";

describe("canSeeRequirementFee (D-022)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["MANAGER", true],
    ["TL", false],
    ["RECRUITER", false],
    ["ACCOUNTS", true],
  ])("%s -> %s", (role, allowed) => {
    expect(canSeeRequirementFee(role)).toBe(allowed);
  });

  it("pins the allowed set: Owner, Manager and Accounts", () => {
    expect(ROLES.filter(canSeeRequirementFee)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
  });

  it("agrees with REQUIREMENT_FEE_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canSeeRequirementFee(role)).toBe((REQUIREMENT_FEE_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("canSeeRequirementBilling (T-794)", () => {
  it("pins the allowed set: Owner and Manager", () => {
    expect(ROLES.filter(canSeeRequirementBilling)).toEqual(["BOSS", "MANAGER"]);
  });
});

describe("requirement history and assign roles (T-1730)", () => {
  it("history is Owner and Manager only: a Team Lead sees no fee values", () => {
    expect(ROLES.filter(canSeeRequirementHistory)).toEqual(["BOSS", "MANAGER"]);
  });

  it("a Team Lead still assigns a requirement", () => {
    expect(REQUIREMENT_ASSIGN_ROLES).toContain("TL");
  });
});

describe("replacement days override (T-1746, D-2360)", () => {
  it.each<[Role, boolean, boolean, boolean]>([
    ["BOSS", true, false, true],
    ["MANAGER", true, false, true],
    ["TL", true, true, false],
    ["RECRUITER", false, false, false],
    ["ACCOUNTS", true, false, false],
  ])("%s: sees %s, asks %s, decides %s", (role, sees, asks, decides) => {
    expect(canSeeReplacementDays(role)).toBe(sees);
    expect(canAskReplacementDays(role)).toBe(asks);
    expect(canDecideReplacementDays(role)).toBe(decides);
  });
});

describe("requirement terms (T-2477, D-22475)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["MANAGER", true],
    ["TL", false],
    ["RECRUITER", false],
    ["ACCOUNTS", true],
  ])("%s sees payment and replacement days; fee %s", (role, fee) => {
    expect(canSeeRequirementTerms(role)).toBe(true);
    expect(canSeeRequirementFee(role)).toBe(fee);
  });

  it("covers every role and agrees with REQUIREMENT_TERMS_ROLES", () => {
    expect(ROLES.filter(canSeeRequirementTerms)).toEqual([...ROLES]);
    for (const role of ROLES) {
      expect(canSeeRequirementTerms(role)).toBe((REQUIREMENT_TERMS_ROLES as readonly string[]).includes(role));
    }
  });

  it("leaves the joining and request rule alone: a Recruiter still gets no replacement days there", () => {
    expect(canSeeReplacementDays("RECRUITER")).toBe(false);
  });
});

describe("clientDisplayName (spec R4)", () => {
  it("shows the name when staff chose to show it", () => {
    expect(clientDisplayName("Deepa Textiles")).toBe("Deepa Textiles");
  });
  it.each([null, undefined, "", "   "])("shows Confidential Client for %j", (name) => {
    expect(clientDisplayName(name)).toBe(CONFIDENTIAL_CLIENT_LABEL);
    expect(CONFIDENTIAL_CLIENT_LABEL).toBe("Confidential Client");
  });
});

describe("requirementFeeBasisOptionLabel (T-2437, CH-25)", () => {
  it("adds the client's basis to 'Same as client'", () => {
    expect(requirementFeeBasisOptionLabel("MONTHLY_CTC")).toBe("Same as client (monthly CTC)");
    expect(requirementFeeBasisOptionLabel("TAKE_HOME")).toBe("Same as client (monthly take-home)");
  });

  it("builds the bracket from the client's fee basis phrase, not a typed name", () => {
    expect(requirementFeeBasisOptionLabel("TAKE_HOME")).toBe(`${REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT} (${feeBasisPhrase("TAKE_HOME")})`);
  });

  it("is plain 'Same as client' for a client with no basis, or one the caller cannot read", () => {
    expect(requirementFeeBasisOptionLabel(null)).toBe("Same as client");
    expect(requirementFeeBasisOptionLabel(undefined)).toBe("Same as client");
    expect(REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT).toBe("Same as client");
  });
});

describe("REQUIREMENT_FEE_FIELD (T-2437, CH-25)", () => {
  it("holds the fee label and its two hint lines", () => {
    expect(REQUIREMENT_FEE_FIELD.label).toBe("Fee (₹)");
    expect(REQUIREMENT_FEE_FIELD.hint).toBe("Leave empty to use the client's fee.");
    expect(REQUIREMENT_FEE_FIELD.note).toBe("A non-Owner edit needs Owner approval. With no fee on the job or the client, invoicing is refused.");
  });
});

describe("POSITION_OUTCOMES (T-2493)", () => {
  it("lists the four count buckets in the order the counts show", () => {
    expect(POSITION_OUTCOMES).toEqual(["aligned", "selected", "rejected", "joined"]);
  });

  it("labels every bucket", () => {
    expect(POSITION_OUTCOMES.map((o) => POSITION_OUTCOME_LABEL[o])).toEqual(["Aligned", "Selected", "Rejected", "Joined"]);
    expect(Object.keys(POSITION_OUTCOME_LABEL).sort()).toEqual([...POSITION_OUTCOMES].sort());
  });
});

describe("terms in force and own counts (T-2508, D-22508f)", () => {
  it("labels every override state, and calls none of the held ones approved", () => {
    expect(Object.keys(REQUIREMENT_OVERRIDE_STATE_LABEL)).toEqual([...REQUIREMENT_OVERRIDE_STATES]);
    for (const state of ["PENDING", "REJECTED", "JOB_NOT_APPROVED", "NONE"] as const) expect(REQUIREMENT_OVERRIDE_STATE_LABEL[state]).not.toBe("Approved");
  });

  it("only a Team Lead's and a Recruiter's counts are their own candidates", () => {
    expect((["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const).filter(countsOwnCandidates)).toEqual(["TL", "RECRUITER"]);
  });
});
