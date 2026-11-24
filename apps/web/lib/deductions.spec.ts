import { describe, expect, it } from "vitest";
import { basisPointsToPercentText, departmentsError, describeApplies, describeChanges, describeRate, describeVersion, effectiveFromError, parseDepartments, percentTextToBasisPoints } from "./deductions";

describe("basisPointsToPercentText", () => {
  it.each([
    [1200, "12"],
    [1250, "12.5"],
    [1275, "12.75"],
    [5, "0.05"],
    [50, "0.5"],
    [10_000, "100"],
  ])("%i → %s", (bp, text) => {
    expect(basisPointsToPercentText(bp)).toBe(text);
  });
});

describe("percentTextToBasisPoints", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    [" 0.05 ", 5],
    ["100", 10_000],
    ["100.00", 10_000],
  ])("%s → %i", (text, bp) => {
    expect(percentTextToBasisPoints(text)).toBe(bp);
  });

  it.each(["", "0", "0.00", "100.01", "101", "-5", "1.234", "abc", "12%", "1,5"])("refuses %j", (text) => {
    expect(percentTextToBasisPoints(text)).toBeNull();
  });

  it("round-trips every basis point", () => {
    for (let bp = 1; bp <= 10_000; bp += 1) {
      expect(percentTextToBasisPoints(basisPointsToPercentText(bp))).toBe(bp);
    }
  });
});

const terms = { kind: "PERCENT_OF_GROSS" as const, value: 1200, capPaise: null, yearlyCapPaise: null };

describe("describeRate", () => {
  it("says a flat amount a month, and a percentage with its caps", () => {
    expect(describeRate({ ...terms, kind: "FLAT_PAISE", value: 20_000 })).toBe("₹200 a month");
    expect(describeRate(terms)).toBe("12% of gross pay");
    expect(describeRate({ ...terms, capPaise: 180_000 })).toBe("12% of gross pay, at most ₹1,800 a month");
  });

  it("adds the yearly ceiling to either kind", () => {
    expect(describeRate({ ...terms, kind: "FLAT_PAISE", value: 20_000, yearlyCapPaise: 250_000 })).toBe("₹200 a month, at most ₹2,500 a year");
    expect(describeRate({ ...terms, capPaise: 180_000, yearlyCapPaise: 1_000_000 })).toBe(
      "12% of gross pay, at most ₹1,800 a month, at most ₹10,000 a year",
    );
  });
});

describe("describeChanges", () => {
  const base = { ...terms, name: "Provident fund", active: true, sortOrder: 0 };

  it("lists only what moved", () => {
    expect(describeChanges(base, { ...base, value: 1250, yearlyCapPaise: 250_000 })).toEqual([
      "Rate: 12% of gross pay → 12.5% of gross pay, at most ₹2,500 a year",
    ]);
    expect(describeChanges(base, { ...base, name: "PF", active: false, sortOrder: 2 })).toEqual(["Name: Provident fund → PF", "Paused", "Order: 0 → 2"]);
    expect(describeChanges(base, { ...base, active: true })).toEqual([]);
  });

  it("says resumed when a paused one comes back", () => {
    expect(describeChanges({ ...base, active: false }, base)).toEqual(["Resumed"]);
  });
});

describe("department scope and versions (T-2337)", () => {
  it("parses typed departments into unique keys", () => {
    expect(parseDepartments(" Sales, sales ,Field  Ops,, ")).toEqual(["sales", "field ops"]);
    expect(parseDepartments("")).toEqual([]);
  });

  it("flags too many or too long departments", () => {
    expect(departmentsError("Sales")).toBeNull();
    expect(departmentsError(Array.from({ length: 51 }, (_, i) => `d${i}`).join(","))).toMatch(/at most 50/);
    expect(departmentsError("x".repeat(81))).toMatch(/under 80/);
  });

  it("checks the effective date: empty is fine, a past day is not on an edit", () => {
    expect(effectiveFromError("", "2026-11-24", true)).toBeNull();
    expect(effectiveFromError("2026-12-01", "2026-11-24", true)).toBeNull();
    expect(effectiveFromError("2026-11-23", "2026-11-24", true)).toMatch(/today or a later day/);
    expect(effectiveFromError("2026-11-23", "2026-11-24", false)).toBeNull();
    expect(effectiveFromError("2026-13-45", "2026-11-24", false)).toBe("Enter a real date.");
  });

  it("says who a deduction applies to, departments included", () => {
    expect(describeApplies({})).toBe("Everyone");
    expect(describeApplies({ appliesToRoles: ["MANAGER"], appliesToDepartments: ["sales", "ops"] })).toBe("Manager · sales, ops");
  });

  it("describes a version", () => {
    const fmt = (d: string) => `on ${d}`;
    expect(describeVersion({ version: 2, effectiveFrom: "2026-12-01", inForce: false }, fmt)).toBe("Version 2 · from on 2026-12-01 · Not in force");
    expect(describeVersion({ version: 1, effectiveFrom: "2000-01-01", inForce: true }, fmt)).toBe("Version 1 · from the start · In force");
    expect(describeVersion({}, fmt)).toBe("");
  });

  it("lists a new effective date and department change in the log", () => {
    const base = { name: "PF", kind: "FLAT_PAISE" as const, value: 100, capPaise: null, active: true, sortOrder: 0 };
    expect(describeChanges({ ...base, appliesToDepartments: [] }, { ...base, appliesToDepartments: ["sales"], effectiveFrom: "2026-12-01" })).toEqual([
      "Applies to: Everyone → sales",
      "Effective from: 2026-12-01",
    ]);
  });
});
