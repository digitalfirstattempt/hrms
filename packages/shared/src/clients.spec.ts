import { describe, expect, it } from "vitest";
import {
  CLIENT_FEE_HISTORY_ROLES,
  CLIENT_SUBMISSION_FIELDS,
  canSeeClientFee,
  canSetSubmissionFields,
  missingSubmissionFieldSentence,
  missingSubmissionFields,
  type SubmissionFieldCandidate,
} from "./clients.js";
import { PERMISSION_MODULES } from "./permissions.js";

describe("canSeeClientFee (T-1762, Excel FLOW-016)", () => {
  it.each([
    ["BOSS", true],
    ["MANAGER", true],
    ["ACCOUNTS", true],
    ["TL", false],
    ["RECRUITER", false],
    ["NOBODY", false],
  ])("%s sees the client fee: %s", (role, expected) => {
    expect(canSeeClientFee(role)).toBe(expected);
  });
});

describe("CLIENT_FEE_HISTORY_ROLES", () => {
  it("is management and finance, never a TL or Recruiter (Excel FLOW-016)", () => {
    expect([...CLIENT_FEE_HISTORY_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS", "MANAGER"]);
  });

  it("is narrower than who may view a client by default", () => {
    const viewers: readonly string[] = PERMISSION_MODULES.clients.defaults.view;
    for (const role of CLIENT_FEE_HISTORY_ROLES) expect(viewers).toContain(role);
    expect(viewers).toContain("TL");
  });
});

describe("client submission fields (T-2316)", () => {
  const full: SubmissionFieldCandidate = {
    currentCtcPaise: 1,
    expectedCtcPaise: 1,
    noticePeriodDays: 0,
    currentLocation: "Pune",
    dateOfBirth: "1990-01-01",
    skills: "java",
    resumeKey: "k",
  };
  const empty: SubmissionFieldCandidate = {
    currentCtcPaise: null,
    expectedCtcPaise: null,
    noticePeriodDays: null,
    currentLocation: " ",
    dateOfBirth: null,
    skills: null,
    resumeKey: null,
  };

  it("lists the seven allowed fields", () => {
    expect([...CLIENT_SUBMISSION_FIELDS]).toEqual([
      "currentCtc",
      "expectedCtc",
      "noticePeriod",
      "currentLocation",
      "dateOfBirth",
      "skills",
      "resume",
    ]);
  });

  it("only the Owner and Managers set them", () => {
    expect(canSetSubmissionFields("BOSS")).toBe(true);
    expect(canSetSubmissionFields("MANAGER")).toBe(true);
    expect(canSetSubmissionFields("TL")).toBe(false);
    expect(canSetSubmissionFields("RECRUITER")).toBe(false);
  });

  it("finds nothing missing when nothing is required or all is filled (zero notice days counts as filled)", () => {
    expect(missingSubmissionFields(empty, [])).toEqual([]);
    expect(missingSubmissionFields(full, [...CLIENT_SUBMISSION_FIELDS])).toEqual([]);
  });

  it("names missing fields in allow-list order and ignores unknown values", () => {
    expect(missingSubmissionFields(empty, ["resume", "expectedCtc", "bogus", "currentLocation"])).toEqual([
      "expectedCtc",
      "currentLocation",
      "resume",
    ]);
  });

  it("words one sentence naming the first missing field", () => {
    expect(missingSubmissionFieldSentence([])).toBeNull();
    expect(missingSubmissionFieldSentence(["noticePeriod", "resume"])).toBe(
      "This client needs the candidate's notice period before they can be put forward. Add it on the candidate first.",
    );
  });
});
