import { describe, expect, it } from "vitest";
import {
  canEditCompanySettings,
  canReadCompanySettings,
  canSeeInvoiceTiles,
  canSeeRevenueTiles,
  canWriteInvoices,
  COMPANY_SETTINGS_READ_ROLES,
  COMPANY_SETTINGS_WRITE_ROLES,
  INVOICE_PREFIX_PATTERN,
  INVOICE_STANDING_LABEL,
  MATURITY_STATUSES,
  MATURITY_STATUS_LABEL,
  INVOICE_STANDINGS,
  INVOICE_STATUS_LABEL,
  INVOICE_STATUSES,
  INVOICE_TILE_ROLES,
  REVENUE_TILE_ROLES,
  INVOICE_WRITE_ROLES,
  MAX_INVOICE_LINES,
  MAX_INVOICE_PAISE,
} from "./invoices.js";
import { ROLES, type Role } from "./roles.js";

describe("canWriteInvoices (D-038)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["ACCOUNTS", true],
    ["MANAGER", false],
    ["TL", false],
    ["RECRUITER", false],
  ])("%s -> %s", (role, allowed) => {
    expect(canWriteInvoices(role)).toBe(allowed);
  });

  it("agrees with INVOICE_WRITE_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canWriteInvoices(role)).toBe((INVOICE_WRITE_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("canSeeInvoiceTiles (D-053)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["ACCOUNTS", true],
    ["MANAGER", false],
    ["TL", false],
    ["RECRUITER", false],
  ])("%s -> %s", (role, allowed) => {
    expect(canSeeInvoiceTiles(role)).toBe(allowed);
  });

  it("agrees with INVOICE_TILE_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canSeeInvoiceTiles(role)).toBe((INVOICE_TILE_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("canSeeRevenueTiles (T-808)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["MANAGER", true],
    ["ACCOUNTS", true],
    ["TL", false],
    ["RECRUITER", false],
  ])("%s -> %s", (role, allowed) => {
    expect(canSeeRevenueTiles(role)).toBe(allowed);
  });

  it("agrees with REVENUE_TILE_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canSeeRevenueTiles(role)).toBe((REVENUE_TILE_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("company settings permissions (D-038)", () => {
  it("allows Owner and Accounts to read company settings", () => {
    for (const role of ROLES) {
      expect(canReadCompanySettings(role)).toBe((COMPANY_SETTINGS_READ_ROLES as readonly string[]).includes(role));
    }
  });

  it("allows only Owner to edit company settings", () => {
    for (const role of ROLES) {
      expect(canEditCompanySettings(role)).toBe((COMPANY_SETTINGS_WRITE_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("invoice lists and limits", () => {
  it("has a label for every status and every standing", () => {
    expect(Object.keys(INVOICE_STATUS_LABEL).sort()).toEqual([...INVOICE_STATUSES].sort());
    expect(Object.keys(INVOICE_STANDING_LABEL).sort()).toEqual([...INVOICE_STANDINGS].sort());
  });

  it("pins the status and standing lists", () => {
    expect([...INVOICE_STATUSES]).toEqual(["ISSUED", "VOID"]);
    expect([...INVOICE_STANDINGS]).toEqual(["OPEN", "PART_PAID", "PAID", "OVERDUE", "VOID"]);
  });

  it("has a label for every maturity status", () => {
    expect(Object.keys(MATURITY_STATUS_LABEL).sort()).toEqual([...MATURITY_STATUSES].sort());
    expect([...MATURITY_STATUSES]).toEqual(["DUE", "UPCOMING"]);
  });

  it("accepts 1 to 4 capital letters or digits as a number prefix", () => {
    for (const ok of ["F", "FA", "FA26", "A1B2"]) expect(INVOICE_PREFIX_PATTERN.test(ok)).toBe(true);
    for (const bad of ["", "fa", "FA/1", "FA-1", "ABCDE", "F A"]) expect(INVOICE_PREFIX_PATTERN.test(bad)).toBe(false);
  });

  it("caps an invoice at one Postgres integer of paise and 100 lines", () => {
    expect(MAX_INVOICE_PAISE).toBe(2 ** 31 - 1);
    expect(MAX_INVOICE_LINES).toBe(100);
  });
});

describe("company settings permissions", () => {
  it("allows only BOSS and ACCOUNTS to read company settings", () => {
    expect(canReadCompanySettings("BOSS")).toBe(true);
    expect(canReadCompanySettings("ACCOUNTS")).toBe(true);
    expect(canReadCompanySettings("MANAGER")).toBe(false);
    expect(canReadCompanySettings("TL")).toBe(false);
    expect(canReadCompanySettings("RECRUITER")).toBe(false);
  });

  it("allows only BOSS to edit company settings", () => {
    expect(canEditCompanySettings("BOSS")).toBe(true);
    expect(canEditCompanySettings("ACCOUNTS")).toBe(false);
    expect(canEditCompanySettings("MANAGER")).toBe(false);
    expect(canEditCompanySettings("TL")).toBe(false);
    expect(canEditCompanySettings("RECRUITER")).toBe(false);
  });
});
