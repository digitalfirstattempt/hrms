import { describe, expect, it } from "vitest";
import {
  BUILDER_COLUMNS,
  BUILDER_DATASETS,
  BUILDER_DATASET_LABEL,
  BUILDER_DATASET_PURPOSE,
  BUILDER_DATE_LABEL,
  BUILDER_FILTER,
  BUILDER_ROLES,
  BUILDER_SEARCH_HINT,
  builderColumnsFor,
  canReceiveBuilderReport,
  canUseReportBuilder,
  SAVED_BUILDER_REPORTS_MAX,
} from "./report-builder.js";
import { ROLES } from "./roles.js";

describe("report builder datasets", () => {
  it("has text, columns and a filter entry for every dataset", () => {
    for (const map of [BUILDER_DATASET_LABEL, BUILDER_DATASET_PURPOSE, BUILDER_DATE_LABEL, BUILDER_SEARCH_HINT, BUILDER_COLUMNS, BUILDER_FILTER]) {
      expect(Object.keys(map).sort()).toEqual([...BUILDER_DATASETS].sort());
    }
  });

  it("has unique column keys and at least one preset column per dataset", () => {
    for (const dataset of BUILDER_DATASETS) {
      const keys = BUILDER_COLUMNS[dataset].map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(BUILDER_COLUMNS[dataset].some((c) => c.preset)).toBe(true);
    }
  });

  it("never offers candidate phone, email or pay", () => {
    const keys = BUILDER_COLUMNS.CANDIDATES.map((c) => c.key.toLowerCase());
    for (const banned of ["phone", "email", "ctc", "salary"]) {
      expect(keys.some((k) => k.includes(banned))).toBe(false);
    }
  });

  it("offers the clients dataset without fee, contact or tax columns (T-2421)", () => {
    const keys = BUILDER_COLUMNS.CLIENTS.map((c) => c.key);
    expect(keys).toEqual(["code", "name", "status", "manager", "added"]);
    expect(builderColumnsFor("MANAGER", "CLIENTS")).toHaveLength(keys.length);
  });

  it("offers a Jobs dataset with the fee behind canSeeRequirementFee (T-2422)", () => {
    expect(BUILDER_DATASETS).toContain("REQUIREMENTS");
    expect(BUILDER_DATASET_LABEL.REQUIREMENTS).toBe("Jobs");
    const has = (role: (typeof ROLES)[number]) => builderColumnsFor(role, "REQUIREMENTS").some((c) => c.key === "jobFee");
    expect(has("BOSS")).toBe(true);
    expect(has("RECRUITER")).toBe(false);
  });

  it("gives every filter value a label", () => {
    for (const filter of Object.values(BUILDER_FILTER)) {
      for (const value of filter?.values ?? []) expect(filter?.label[value]).toBeTruthy();
    }
  });
});

describe("report builder roles", () => {
  it("is for the Owner and Manager only", () => {
    expect([...BUILDER_ROLES]).toEqual(["BOSS", "MANAGER"]);
    for (const role of ROLES) expect(canUseReportBuilder(role)).toBe(role === "BOSS" || role === "MANAGER");
  });

  it("offers the job fee to the roles that may read it, and hides it from the rest", () => {
    const has = (role: (typeof ROLES)[number]) => builderColumnsFor(role, "SUBMISSIONS").some((c) => c.key === "jobFee");
    expect(has("BOSS")).toBe(true);
    expect(has("MANAGER")).toBe(true);
    expect(has("RECRUITER")).toBe(false);
    expect(has("TL")).toBe(false);
    // Accounts follow the fee rule (T-1730); the builder itself is closed to them (BUILDER_ROLES).
    expect(has("ACCOUNTS")).toBe(true);
    expect(builderColumnsFor("RECRUITER", "JOININGS").some((c) => c.key === "jobFee")).toBe(false);
  });
});

describe("canReceiveBuilderReport", () => {
  it("is for builder roles only", () => {
    for (const role of ROLES) {
      expect(canReceiveBuilderReport(role, "CANDIDATES", ["name"])).toBe(canUseReportBuilder(role));
    }
  });

  it("refuses a column the role is not offered", () => {
    expect(canReceiveBuilderReport("MANAGER", "SUBMISSIONS", ["jobFee"])).toBe(builderColumnsFor("MANAGER", "SUBMISSIONS").some((c) => c.key === "jobFee"));
    expect(canReceiveBuilderReport("BOSS", "SUBMISSIONS", ["nope"])).toBe(false);
  });

  it("leaves custom candidate columns to the API, and caps saved reports", () => {
    expect(canReceiveBuilderReport("BOSS", "CANDIDATES", ["name", "cf:abc"])).toBe(true);
    expect(SAVED_BUILDER_REPORTS_MAX).toBeGreaterThan(0);
  });
});
