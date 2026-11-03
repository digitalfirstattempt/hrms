import { describe, expect, it } from "vitest";
import { payslipCode, payslipFileName } from "./format";

describe("payroll format", () => {
  it("pads the payslip code to four digits", () => {
    expect(payslipCode(1)).toBe("PAY-0001");
    expect(payslipCode(987)).toBe("PAY-0987");
  });

  it("names the download the same way the API does", () => {
    expect(payslipFileName(1, "2026-10")).toBe("payslip-PAY-0001-2026-10.pdf");
  });
});
