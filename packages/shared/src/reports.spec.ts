import { describe, expect, it } from "vitest";
import {
  canOpenReport,
  canReceiveReport,
  reportRecipientRoles,
  REPORT_KINDS,
  REPORT_LABEL,
  REPORT_NOTE,
  REPORT_PURPOSE,
  REPORT_ROLES,
  REPORT_SEARCH_HINT,
  REPORT_STATUS_FILTER,
  DEFAULT_RECRUITER_JOB_CAPACITY,
  assignWouldExceed,
  jobCapacityOf,
  reportsForRole,
  workloadLevel,
  periodRange,
  periodMonth,
  matchPeriod,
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
    expect(reportsForRole("TL")).toEqual(["RECRUITER", "TEAM", "CLIENT", "JOB", "APPLICATION_SOURCES"]);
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
    const cap = DEFAULT_RECRUITER_JOB_CAPACITY;
    expect(workloadLevel(0, cap)).toBe("AVAILABLE");
    expect(workloadLevel(cap - 1, cap)).toBe("AVAILABLE");
    expect(workloadLevel(cap, cap)).toBe("FULL");
    expect(workloadLevel(cap + 1, cap)).toBe("OVER");
  });

  it("follows a person's own capacity", () => {
    expect(workloadLevel(3, 2)).toBe("OVER");
    expect(workloadLevel(3, 8)).toBe("AVAILABLE");
  });
});

describe("jobCapacityOf", () => {
  it("uses the person's own capacity, else the agency's", () => {
    expect(jobCapacityOf(3, 5)).toBe(3);
    expect(jobCapacityOf(null, 5)).toBe(5);
  });
});

describe("assignWouldExceed", () => {
  it("warns only when one more job passes the capacity", () => {
    expect(assignWouldExceed(4, 5)).toBe(false);
    expect(assignWouldExceed(5, 5)).toBe(true);
    expect(assignWouldExceed(7, 5)).toBe(true);
  });
});

describe("Billing disputes report (T-1170)", () => {
  it("is a finance report for the dispute roles, with no status filter", () => {
    expect(REPORT_ROLES.BILLING_DISPUTES).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(REPORT_STATUS_FILTER.BILLING_DISPUTES).toBeNull();
  });
});

describe("Applications by source report (T-1801)", () => {
  it("is for the roles that read applications and open Reports, with no status filter", () => {
    expect(REPORT_ROLES.APPLICATION_SOURCES).toEqual(["BOSS", "MANAGER", "TL"]);
    expect(REPORT_STATUS_FILTER.APPLICATION_SOURCES).toBeNull();
  });
});

describe("saved periods (T-1923)", () => {
  it("counts back from the India day", () => {
    // A month is the whole month, as the reports open on (T-2508).
    expect(periodRange("THIS_MONTH", "2026-11-16")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("THIS_MONTH", "2028-02-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodRange("THIS_MONTH", "2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("LAST_MONTH", "2026-11-16")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodRange("LAST_MONTH", "2026-01-05")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodRange("LAST_7_DAYS", "2026-03-03")).toEqual({ from: "2026-02-25", to: "2026-03-03" });
    expect(periodRange("LAST_30_DAYS", "2026-11-16")).toEqual({ from: "2026-10-18", to: "2026-11-16" });
  });

  it("names the month of a month period only", () => {
    expect(periodMonth("THIS_MONTH", "2026-11-16")).toBe("2026-11");
    expect(periodMonth("LAST_MONTH", "2026-01-05")).toBe("2025-12");
    expect(periodMonth("LAST_7_DAYS", "2026-11-16")).toBeNull();
  });

  it("recognises the dates of a period", () => {
    expect(matchPeriod("2026-10-18", "2026-11-16", "2026-11-16")).toBe("LAST_30_DAYS");
    expect(matchPeriod("2026-11-01", "2026-11-30", "2026-11-16")).toBe("THIS_MONTH");
    expect(matchPeriod("2026-10-19", "2026-11-16", "2026-11-16")).toBeNull();
  });
});

describe("report recipients (T-1767, T-2100)", () => {
  it("limits a revenue report to the roles that open it, and leaves other reports open to anyone", () => {
    expect(reportRecipientRoles("CLIENT_BILLING")).toEqual(REPORT_ROLES.CLIENT_BILLING);
    expect(canReceiveReport("TL", "CLIENT_BILLING")).toBe(false);
    expect(canReceiveReport("RECRUITER", "CLIENT_PROFITABILITY")).toBe(false);
    expect(canReceiveReport("ACCOUNTS", "CLIENT_BILLING")).toBe(true);
    expect(reportRecipientRoles("RECRUITER")).toBeNull();
    expect(canReceiveReport("RECRUITER", "RECRUITER")).toBe(true);
  });
});
