import { describe, expect, it } from "vitest";
import { canOpenReport, REPORT_KINDS, REPORT_ROLES, REPORT_STATUS_FILTER, reportsForRole } from "./reports.js";
import { ROLES } from "./roles.js";

describe("reports", () => {
  it("has roles and a status filter entry for every kind", () => {
    expect(Object.keys(REPORT_ROLES).sort()).toEqual([...REPORT_KINDS].sort());
    expect(Object.keys(REPORT_STATUS_FILTER).sort()).toEqual([...REPORT_KINDS].sort());
  });

  it("gives every status value a label", () => {
    for (const filter of Object.values(REPORT_STATUS_FILTER)) {
      for (const value of filter?.values ?? []) expect(filter?.label[value]).toBeTruthy();
    }
  });

  it("shows the Owner and Manager every report, a TL all but vendors, and Recruiter and Accounts none", () => {
    expect(reportsForRole("BOSS")).toEqual([...REPORT_KINDS]);
    expect(reportsForRole("MANAGER")).toEqual([...REPORT_KINDS]);
    expect(reportsForRole("TL")).toEqual(["RECRUITER", "TEAM", "CLIENT", "JOB"]);
    expect(reportsForRole("RECRUITER")).toEqual([]);
    expect(reportsForRole("ACCOUNTS")).toEqual([]);
  });

  it("agrees with canOpenReport", () => {
    for (const role of ROLES) {
      for (const kind of REPORT_KINDS) {
        expect(canOpenReport(role, kind)).toBe(reportsForRole(role).includes(kind));
      }
    }
  });
});
