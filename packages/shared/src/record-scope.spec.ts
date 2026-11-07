import { describe, expect, it } from "vitest";
import {
  canSetRecordScope,
  defaultRecordScope,
  hasRecordScope,
  RECORD_SCOPE_ROLES,
} from "./record-scope.js";

describe("record scope", () => {
  it("applies to Team Leads and Recruiters only", () => {
    expect([...RECORD_SCOPE_ROLES]).toEqual(["TL", "RECRUITER"]);
    expect(hasRecordScope("MANAGER")).toBe(false);
    expect(hasRecordScope("ACCOUNTS")).toBe(false);
  });
  it("defaults to the team for a TL and own records for a Recruiter", () => {
    expect(defaultRecordScope("TL")).toBe("TEAM");
    expect(defaultRecordScope("RECRUITER")).toBe("OWN");
  });
  it("is set by the Owner only", () => {
    expect(canSetRecordScope("BOSS")).toBe(true);
    expect(canSetRecordScope("MANAGER")).toBe(false);
  });
});
