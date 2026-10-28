import { describe, expect, it } from "vitest";
import { payslipCode, payslipFileName, payslipPeriod, payslipPeriodPhrase } from "./format";

describe("payslipCode", () => {
  it("pads to four digits and keeps longer codes whole", () => {
    expect(payslipCode(1)).toBe("PAY-0001");
    expect(payslipCode(491)).toBe("PAY-0491");
    expect(payslipCode(12345)).toBe("PAY-12345");
  });
});

describe("payslipFileName", () => {
  it("names a monthly payslip by its month and a weekly one by its Monday, as the API does", () => {
    expect(payslipFileName(7, "2026-10")).toBe("payslip-PAY-0007-2026-10.pdf");
    expect(payslipFileName(7, "2026-10-05")).toBe("payslip-PAY-0007-2026-10-05.pdf");
  });
});

describe("payslipPeriod and payslipPeriodPhrase (T-506)", () => {
  const monthly = { month: "2026-10", weekStart: null };
  const weekly = { month: "2026-10", weekStart: "2026-10-26" };

  it("reads a monthly payslip as its month, in a cell and in a sentence", () => {
    expect(payslipPeriod(monthly)).toBe("October 2026");
    expect(payslipPeriodPhrase(monthly)).toBe("October 2026");
  });

  it("reads a weekly payslip as its Monday, not the month it is filed under", () => {
    expect(payslipPeriod(weekly)).toBe("Week of 26 Oct 2026");
    expect(payslipPeriodPhrase(weekly)).toBe("the week of 26 Oct 2026");
  });

  it("keeps a week that starts in one month and ends in the next under its Monday", () => {
    // 28 Dec to 3 Jan: shown by its Monday, whichever month it is filed under.
    expect(payslipPeriod({ month: "2026-12", weekStart: "2026-12-28" })).toBe("Week of 28 Dec 2026");
  });
});
