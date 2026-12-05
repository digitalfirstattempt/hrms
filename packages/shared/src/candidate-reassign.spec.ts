import { describe, expect, it } from "vitest";
import {
  CANDIDATE_REASSIGN_ERRORS,
  CANDIDATE_REASSIGN_ROLES,
  CANDIDATE_REASSIGN_TARGET_ROLES,
  canReassignCandidate,
} from "./candidate-reassign.js";
import { ROLES } from "./roles.js";

describe("candidate reassign roles", () => {
  it("is the Owner and Managers only", () => {
    expect([...CANDIDATE_REASSIGN_ROLES]).toEqual(["BOSS", "MANAGER"]);
    expect(ROLES.filter(canReassignCandidate)).toEqual(["BOSS", "MANAGER"]);
  });

  it("refuses TL, Recruiter and Accounts", () => {
    expect(canReassignCandidate("TL")).toBe(false);
    expect(canReassignCandidate("RECRUITER")).toBe(false);
    expect(canReassignCandidate("ACCOUNTS")).toBe(false);
  });

  it("hands candidates only to Managers, TLs and Recruiters", () => {
    expect([...CANDIDATE_REASSIGN_TARGET_ROLES]).toEqual(["MANAGER", "TL", "RECRUITER"]);
  });

  it("names a distinct code per refusal", () => {
    const codes = Object.values(CANDIDATE_REASSIGN_ERRORS);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual(["REASSIGN_TARGET_INVALID", "REASSIGN_SAME_OWNER", "REASSIGN_OWNER_MOVED"]);
  });
});
