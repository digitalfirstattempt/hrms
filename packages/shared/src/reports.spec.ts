import { describe, expect, it } from "vitest";
import {
  canOpenReport,
  REPORT_KINDS,
  REPORT_LABEL,
  REPORT_NOTE,
  REPORT_PURPOSE,
  REPORT_ROLES,
  REPORT_SEARCH_HINT,
  REPORT_STATUS_FILTER,
  RECRUITER_JOB_CAPACITY,
  reportsForRole,
  workloadLevel,
} from "./reports.js";
import { ROLES } from "./roles.js";

describe("reports", () => {
  it("has roles and a status filter entry for every kind", () => {
    expect(Object.keys(REPORT_ROLES).sort()).toEqual([...REPORT_KINDS].sort());
    expect(Object.keys(REPORT_STATUS_FILTER).sort()).toEqual([...REPORT_KINDS].sort());
  });

  it("has a label, purpose, search hint and note for every kind", () => {
    for (const text of [REPORT_LABEL, REPORT_PURPOSE, REPORT_SEARCH_HINT, REPORT_NOTE]) {
      expect(Object.keys(text).sort()).toEqual([...REPORT_KINDS].sort());
    }
  });

  it("gives every status value a label", () => {
    for (const filter of Object.values(REPORT_STATUS_FILTER)) {
      for (const value of filter?.values ?? []) expect(filter?.label[value]).toBeTruthy();
    }
  });

  it("filters expenses by category and calls it that", () => {
    expect(REPORT_STATUS_FILTER.EXPENSES?.noun).toBe("category");
    expect(REPORT_STATUS_FILTER.CLIENT_BILLING).toBeNull();
  });

  it("shows the Owner and Manager every report, a TL the recruitment ones but vendors, Accounts the finance ones and Recruiter none", () => {
    expect(reportsForRole("BOSS")).toEqual([...REPORT_KINDS]);
    expect(reportsForRole("MANAGER")).toEqual([...REPORT_KINDS]);
    expect(reportsForRole("TL")).toEqual(["RECRUITER", "TEAM", "CLIENT", "JOB"]);
    expect(reportsForRole("RECRUITER")).toEqual([]);
    expect(reportsForRole("ACCOUNTS")).toEqual(["CLIENT_BILLING", "EXPENSES", "CLIENT_PROFITABILITY", "PLACEMENT_PROFITABILITY", "BILLING_DISPUTES"]);
  });

  it("agrees with canOpenReport", () => {
    for (const role of ROLES) {
      for (const kind of REPORT_KINDS) {
        expect(canOpenReport(role, kind)).toBe(reportsForRole(role).includes(kind));
      }
    }
  });
});

describe("workloadLevel", () => {
  it("has room below the capacity, is full at it and over above it", () => {
    expect(workloadLevel(0)).toBe("AVAILABLE");
    expect(workloadLevel(RECRUITER_JOB_CAPACITY - 1)).toBe("AVAILABLE");
    expect(workloadLevel(RECRUITER_JOB_CAPACITY)).toBe("FULL");
    expect(workloadLevel(RECRUITER_JOB_CAPACITY + 1)).toBe("OVER");
  });
});

describe("Billing disputes report (T-1170)", () => {
  it("is a finance report for the dispute roles, with no status filter", () => {
    expect(REPORT_ROLES.BILLING_DISPUTES).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(REPORT_STATUS_FILTER.BILLING_DISPUTES).toBeNull();
  });
});
