import { describe, expect, it } from "vitest";
import { monthSettledBy, siteBillingError, siteKeyOf, siteRateError, siteTerms, taxStatementOf } from "./site-billing.js";

describe("siteKeyOf", () => {
  it("makes capitals, edges and inner spaces one site", () => {
    expect(siteKeyOf("Pune Plant")).toBe("pune plant");
    expect(siteKeyOf("  PUNE   plant ")).toBe("pune plant");
  });
  it("gives a blank site the key of the No site label the cost sheet prints", () => {
    expect(siteKeyOf("")).toBe("no site");
    expect(siteKeyOf("   ")).toBe("no site");
    expect(siteKeyOf("No site")).toBe("no site");
  });
});

describe("siteBillingError", () => {
  it("refuses a retainer split by site, and a placement model", () => {
    expect(siteBillingError("RETAINER", "PER_SITE")).toMatch(/retainer/);
    expect(siteBillingError("FLAT", "PER_SITE")).toMatch(/payroll staffing/);
  });
  it("allows the staffing models and every model for one invoice", () => {
    for (const model of ["PER_HEAD", "MARKUP", "COST_PLUS"] as const) {
      expect(siteBillingError(model, "PER_SITE")).toBeNull();
    }
    expect(siteBillingError("RETAINER", "CONSOLIDATED")).toBeNull();
    expect(siteBillingError(null, "PER_SITE")).toBeNull();
  });
});

describe("monthSettledBy", () => {
  it("the only site settles the month", () => {
    expect(monthSettledBy("a", ["a"], [])).toEqual({ settles: true, sitesLeft: 0 });
  });
  it("settles once every other billable site has an invoice", () => {
    expect(monthSettledBy("c", ["a", "b", "c"], ["a"])).toEqual({ settles: false, sitesLeft: 1 });
    expect(monthSettledBy("c", ["a", "b", "c"], ["a", "b"])).toEqual({ settles: true, sitesLeft: 0 });
  });
  it("a site that is deployed but not billable yet keeps the month open until it is invoiced", () => {
    expect(monthSettledBy("a", ["a", "b"], [])).toEqual({ settles: false, sitesLeft: 1 });
    expect(monthSettledBy("a", ["a", "b", "b"], ["b"])).toEqual({ settles: true, sitesLeft: 0 });
  });
  it("ignores an invoice for a site that is no longer billable", () => {
    expect(monthSettledBy("a", ["a", "b"], ["b", "gone"])).toEqual({ settles: true, sitesLeft: 0 });
  });
});

describe("taxStatementOf", () => {
  it("prints nothing for STANDARD and the statutory wording for the rest", () => {
    expect(taxStatementOf("STANDARD")).toBeNull();
    expect(taxStatementOf("EXEMPT")).toContain("Exempt supply");
    expect(taxStatementOf("ZERO_RATED")).toContain("GST is charged at 0%");
    expect(taxStatementOf("SEZ")).toContain("Letter of Undertaking");
    expect(taxStatementOf("REVERSE_CHARGE")).toContain("Section 9(3)");
  });
});

describe("site rates (T-2074, D-2231)", () => {
  const terms = {
    model: "PER_HEAD" as const,
    feePaise: 1_000_000,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
  };
  it("replaces the per-head fee or the percentage, and nothing else", () => {
    expect(siteTerms(terms, { ratePaise: 1_200_000, rateBasisPoints: null }).feePaise).toBe(1_200_000);
    const markup = { ...terms, model: "MARKUP" as const, feePaise: null, feeBasisPoints: 800, feeBase: "GROSS_PAY" as const };
    expect(siteTerms(markup, { ratePaise: null, rateBasisPoints: 1000 })).toEqual({ ...markup, feeBasisPoints: 1000 });
    expect(siteTerms(terms, null)).toBe(terms);
  });
  it("keeps the contract price when the rate does not fit the model", () => {
    expect(siteTerms(terms, { ratePaise: null, rateBasisPoints: 1000 })).toBe(terms);
    expect(siteTerms({ ...terms, model: "RETAINER" }, { ratePaise: 5, rateBasisPoints: null }).feePaise).toBe(1_000_000);
  });
  it("names the site when the rate does not fit", () => {
    expect(siteRateError("PER_HEAD", "Pune", { ratePaise: null, rateBasisPoints: null })).toBeNull();
    expect(siteRateError("PER_HEAD", "Pune", { ratePaise: 1, rateBasisPoints: 1 })).toMatch(/^Pune: .*not both/);
    expect(siteRateError("RETAINER", "Pune", { ratePaise: 1, rateBasisPoints: null })).toMatch(/per-head, markup and cost-plus/);
    expect(siteRateError("COST_PLUS", "Pune", { ratePaise: 1, rateBasisPoints: null })).toMatch(/percentage/);
    expect(siteRateError("PER_HEAD", "Pune", { ratePaise: null, rateBasisPoints: 1 })).toMatch(/amount per head/);
  });
});
