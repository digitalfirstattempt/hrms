import { describe, expect, it } from "vitest";
import {
  DISBURSEMENT_ROLES,
  canApprovePayslip,
  disbursementExceptionOf,
  disbursementStateOf,
  netPayPaise,
} from "./payroll-disbursement.js";

describe("netPayPaise", () => {
  it("is gross plus earnings, less unpaid leave and deductions", () => {
    expect(netPayPaise({ grossPaise: 100_000, earningsPaise: 5_000, unpaidLeavePaise: 2_000, deductionsPaise: 8_000 })).toBe(95_000);
  });
});

describe("disbursementStateOf", () => {
  it("follows the paid sum against the net", () => {
    expect(disbursementStateOf(95_000, 0)).toBe("PENDING");
    expect(disbursementStateOf(95_000, 1)).toBe("PART_PAID");
    expect(disbursementStateOf(95_000, 94_999)).toBe("PART_PAID");
    expect(disbursementStateOf(95_000, 95_000)).toBe("PAID");
  });
  it("treats a payslip with no net pay as paid", () => {
    expect(disbursementStateOf(0, 0)).toBe("PAID");
    expect(disbursementStateOf(-1, 0)).toBe("PAID");
  });
});

describe("disbursementExceptionOf", () => {
  it("never flags a paid payslip", () => {
    expect(disbursementExceptionOf({ state: "PAID", failedCount: 2, reversedCount: 1 })).toBeNull();
  });
  it("ranks a reversal over a failure over a part payment", () => {
    expect(disbursementExceptionOf({ state: "PART_PAID", failedCount: 1, reversedCount: 1 })).toBe("REVERSED");
    expect(disbursementExceptionOf({ state: "PENDING", failedCount: 1, reversedCount: 0 })).toBe("FAILED");
    expect(disbursementExceptionOf({ state: "PART_PAID", failedCount: 0, reversedCount: 0 })).toBe("PART_PAID");
  });
  it("leaves an untouched payslip alone", () => {
    expect(disbursementExceptionOf({ state: "PENDING", failedCount: 0, reversedCount: 0 })).toBeNull();
  });
});

describe("DISBURSEMENT_ROLES", () => {
  it("is the Owner and Accounts", () => {
    expect([...DISBURSEMENT_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS"]);
  });
});

describe("canApprovePayslip", () => {
  it("lets the Owner approve anything and Accounts only a run it did not generate", () => {
    expect(canApprovePayslip({ id: "a", role: "BOSS" }, "a")).toBe(true);
    expect(canApprovePayslip({ id: "a", role: "ACCOUNTS" }, "b")).toBe(true);
    expect(canApprovePayslip({ id: "a", role: "ACCOUNTS" }, "a")).toBe(false);
  });

  it("makes the Owner find a second approver for their own run when the agency requires one", () => {
    expect(canApprovePayslip({ id: "a", role: "BOSS" }, "a", true)).toBe(false);
    expect(canApprovePayslip({ id: "a", role: "BOSS" }, "b", true)).toBe(true);
  });
});
