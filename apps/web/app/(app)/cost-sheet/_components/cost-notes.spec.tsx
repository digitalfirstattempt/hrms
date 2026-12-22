// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PeopleNotes, leftOutNotes } from "./cost-notes";
import type { CostSheetFigures } from "./queries";

afterEach(cleanup);

const totals = (over: Partial<CostSheetFigures> = {}) => ({ totalCostPaise: 34_678_241, weeklyPaise: 700_000, weeklyCount: 1, ...over }) as CostSheetFigures;

describe("leftOutNotes (PE-12, CL-4)", () => {
  it("names each amount left out and the payroll cost with them", () => {
    expect(leftOutNotes({ totals: totals(), undeployed: { people: 1, costPaise: 3_000_000 } })).toEqual([
      "Weekly pay of ₹7,000 for 1 person is not in the total.",
      "Pay of ₹30,000 for 1 person on days with no deployment at a client is not in the total.",
      "With both, payroll cost ₹3,83,782.41 this month.",
    ]);
  });

  it("tells a Manager, or a search, only of the weekly pay of the clients shown", () => {
    expect(leftOutNotes({ totals: totals({ weeklyCount: 2 }), undeployed: null })).toEqual(["Weekly pay of ₹7,000 for 2 people is not in the total."]);
  });

  it("says nothing when nothing is left out", () => {
    expect(leftOutNotes({ totals: totals({ weeklyPaise: 0, weeklyCount: 0 }), undeployed: { people: 0, costPaise: 0 } })).toEqual([]);
  });
});

describe("PeopleNotes", () => {
  const text = (counts: Parameters<typeof PeopleNotes>[0]) => render(<PeopleNotes {...counts} />).container.textContent;

  it("does not say a settled or weekly paid person has no payslip", () => {
    expect(text({ settlementCount: 3, weeklyCount: 1, unpaidCount: 0 })).toBe(" · 3 settled · 1 paid weekly, not in the cost");
  });

  it("counts only the people nothing was paid to", () => {
    expect(text({ settlementCount: 0, weeklyCount: 0, unpaidCount: 2 })).toBe(" · 2 without a payslip");
  });
});
