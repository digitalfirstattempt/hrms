import { describe, expect, it } from "vitest";
import { deductionVersionsForCycle } from "./payroll.js";
import {
  cycleWindow,
  cycleDates,
  cyclePolicyForCycle,
  cyclePolicyInForce,
  inForcePerScope,
  scopedCyclePolicyForCycle,
} from "./payroll-cycle-policy.js";

describe("scoped payroll cycle policy (T-2149)", () => {
  const agency = { scopeKind: "AGENCY" as const, scopeValue: "" };
  const sales = { scopeKind: "DEPARTMENT" as const, scopeValue: "sales" };
  const interns = { scopeKind: "EMPLOYEE_TYPE" as const, scopeValue: "INTERN" };
  const deepa = { scopeKind: "EMPLOYEE" as const, scopeValue: "u-1" };
  const versions = [
    { ...agency, effectiveFrom: "2026-01-01", cycleStartDay: 1 },
    { ...sales, effectiveFrom: "2026-01-01", cycleStartDay: 26 },
    { ...interns, effectiveFrom: "2026-01-01", cycleStartDay: 21 },
    { ...deepa, effectiveFrom: "2026-01-01", cycleStartDay: 11 },
  ];
  const person = { id: "u-1", department: "Sales", employeeType: "INTERN" as const };

  it("runs a person on the most specific scope with a version for the cycle", () => {
    expect(scopedCyclePolicyForCycle(versions, "2026-11", person)?.cycleStartDay).toBe(11);
    expect(scopedCyclePolicyForCycle(versions.slice(0, 3), "2026-11", person)?.cycleStartDay).toBe(21);
    expect(scopedCyclePolicyForCycle(versions.slice(0, 2), "2026-11", person)?.cycleStartDay).toBe(26);
    const other = { id: "u-2", department: "Accounts", employeeType: "FULL_TIME" as const };
    expect(scopedCyclePolicyForCycle(versions, "2026-11", other)?.cycleStartDay).toBe(1);
  });

  it("falls to a wider scope while the narrow one has no version for the cycle yet", () => {
    const later = [
      { ...agency, effectiveFrom: "2026-01-01", cycleStartDay: 1 },
      { ...deepa, effectiveFrom: "2026-12-01", cycleStartDay: 11 },
    ];
    expect(scopedCyclePolicyForCycle(later, "2026-11", person)?.cycleStartDay).toBe(1);
    expect(scopedCyclePolicyForCycle(later, "2027-01", person)?.cycleStartDay).toBe(11);
    expect(scopedCyclePolicyForCycle([], "2026-11", person)).toBeNull();
  });

  it("flags one version in force per scope", () => {
    const list = [...versions, { ...agency, effectiveFrom: "2026-06-01", cycleStartDay: 5 }];
    expect(
      inForcePerScope(list, "2026-07-01")
        .map((v) => v.cycleStartDay)
        .sort((a, b) => a - b),
    ).toEqual([5, 11, 21, 26]);
  });
});

describe("payroll cycle policy", () => {
  const v = [
    { effectiveFrom: "2026-01-01", cycleStartDay: 1 },
    { effectiveFrom: "2026-12-01", cycleStartDay: 26 },
  ];
  it("picks the latest version on or before the day", () => {
    expect(cyclePolicyInForce(v, "2025-12-31")).toBeNull();
    expect(cyclePolicyInForce(v, "2026-11-30")?.cycleStartDay).toBe(1);
    expect(cyclePolicyInForce(v, "2026-12-01")?.cycleStartDay).toBe(26);
  });
  it("dates a cycle", () => {
    expect(cycleDates("2026-02", 1)).toEqual({ first: "2026-02-01", last: "2026-02-28" });
    expect(cycleDates("2026-01", 26)).toEqual({ first: "2025-12-26", last: "2026-01-25" });
  });
  it("looks a cycle up by its own start date (T-1722)", () => {
    const w = [
      { effectiveFrom: "2026-01-01", cycleStartDay: 1 },
      { effectiveFrom: "2026-10-10", cycleStartDay: 26 },
    ];
    // 2026-11 starts 26 Oct, after the 10th: the 26 version. The 1st of the month would also say so.
    expect(cyclePolicyForCycle(w, "2026-11")?.cycleStartDay).toBe(26);
    // 2026-10 would start 26 Sep, before the 10 Oct change: the old version, a calendar October.
    expect(cyclePolicyForCycle(w, "2026-10")?.cycleStartDay).toBe(1);
    // A version from the 20th: cycle 2026-11 starts 26 Oct (after it) but the 1st-of-month lookup agrees; cycle 2026-10 differs.
    const x = [{ effectiveFrom: "2026-10-20", cycleStartDay: 26 }];
    expect(cyclePolicyForCycle(x, "2026-11")?.effectiveFrom).toBe("2026-10-20");
    expect(cyclePolicyForCycle(x, "2026-10")).toBeNull();
    // A version from 28 Oct does not apply to a cycle starting 26 Oct.
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-10-28", cycleStartDay: 26 }], "2026-11")).toBeNull();
    expect(cyclePolicyForCycle([], "2026-11")).toBeNull();
  });
  it("treats the boundary on the cycle's own start day as in force (T-1722)", () => {
    // 2026-11 with start day 26 starts 2026-10-26: a version from exactly that day applies, one day later does not.
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-10-26", cycleStartDay: 26 }], "2026-11")?.effectiveFrom).toBe("2026-10-26");
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-10-27", cycleStartDay: 26 }], "2026-11")).toBeNull();
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-10-25", cycleStartDay: 26 }], "2026-11")?.cycleStartDay).toBe(26);
    // Start day 1: a version from the 1st applies to that calendar month, from the 2nd it does not.
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-11-01", cycleStartDay: 1 }], "2026-11")?.cycleStartDay).toBe(1);
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-11-02", cycleStartDay: 1 }], "2026-11")).toBeNull();
  });
  it("picks the later version when a change lands on the cycle start (T-1722)", () => {
    const w = [
      { effectiveFrom: "2026-01-01", cycleStartDay: 1 },
      { effectiveFrom: "2026-10-26", cycleStartDay: 26 },
    ];
    // Cycle 2026-11 starts on the change day: the new version. The cycle before it keeps the old one.
    expect(cyclePolicyForCycle(w, "2026-11")?.cycleStartDay).toBe(26);
    expect(cyclePolicyForCycle(w, "2026-10")?.cycleStartDay).toBe(1);
    // A change on 28 Oct: the 1st-of-month lookup would pick it for 2026-11 and 2026-10 alike, the cycle lookup does neither.
    const late = [...w.slice(0, 1), { effectiveFrom: "2026-10-28", cycleStartDay: 26 }];
    expect(cyclePolicyForCycle(late, "2026-11")?.cycleStartDay).toBe(1);
    expect(cyclePolicyInForce(late, "2026-11-01")?.cycleStartDay).toBe(26);
  });
});

describe("deductionVersionsForCycle (T-2337, D-22337)", () => {
  const v = (seriesId: string, effectiveFrom: string, value: number) => ({ seriesId, effectiveFrom, value });
  const list = [v("pf", "2026-01-01", 1200), v("pf", "2026-11-01", 1000), v("pt", "2026-12-01", 20000)];

  it("picks the version in force on the month's first day, so an earlier month keeps the old one", () => {
    expect(deductionVersionsForCycle(list, "2026-10").map((x) => x.value)).toEqual([1200]);
    expect(deductionVersionsForCycle(list, "2026-11").map((x) => x.value)).toEqual([1000]);
  });

  it("leaves out a series that starts after the month and adds it from its first month", () => {
    expect(deductionVersionsForCycle(list, "2026-11").some((x) => x.seriesId === "pt")).toBe(false);
    expect(deductionVersionsForCycle(list, "2026-12").map((x) => x.value)).toEqual([1000, 20000]);
  });

  it("does not depend on the order of the versions", () => {
    expect(deductionVersionsForCycle([...list].reverse(), "2026-11").map((x) => x.value)).toEqual([1000]);
  });
});

describe("cycleWindow (T-2507)", () => {
  const person = { id: "p", department: null, employeeType: "FULL_TIME" as const };
  const agency = (effectiveFrom: string, cycleStartDay: number) => ({ scopeKind: "AGENCY" as const, scopeValue: "", effectiveFrom, cycleStartDay });
  const days = (versions: ReturnType<typeof agency>[], month: string) => {
    const { first, last, cycleFirst } = cycleWindow(versions, month, person);
    return [first, last, cycleFirst];
  };

  it("is the cycle's own days when the start day does not change", () => {
    expect(days([], "2027-02")).toEqual(["2027-02-01", "2027-02-28", "2027-02-01"]);
    expect(days([agency("2026-01-01", 26)], "2027-01")).toEqual(["2026-12-26", "2027-01-25", "2026-12-26"]);
  });

  it.each([
    ["later (1 to 7)", [agency("2026-12-01", 7)]],
    ["earlier (7 to 1)", [agency("2026-01-01", 7), agency("2026-12-10", 1)]],
    ["twice", [agency("2026-01-01", 26), agency("2026-12-01", 5), agency("2027-02-01", 1)]],
  ])("leaves no gap and no overlap when the start day moves %s", (_, versions) => {
    const months = ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"].map((m) => cycleWindow(versions, m, person));
    for (const [i, month] of months.entries()) {
      if (i === 0) continue;
      const next = new Date(`${months[i - 1]!.last}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      expect(month.first).toBe(next.toISOString().slice(0, 10));
      expect(month.first <= month.last).toBe(true);
    }
  });
});
