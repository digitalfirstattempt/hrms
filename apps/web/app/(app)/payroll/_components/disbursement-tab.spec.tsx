// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DisbursementTab } from "./disbursement-tab";

const mocks = vi.hoisted(() => ({ result: {} as Record<string, unknown> }));
vi.mock("./disbursement-queries", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false, error: null });
  return { useReconciliation: () => mocks.result, useApprovePayslips: idle, useDownloadReconciliation: idle };
});
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams("month=2026-12&q=deepa"), page: 1, setParams: vi.fn() }) }));
vi.mock("./bank-file-dialog", () => ({ BankFileDialog: () => null }));
vi.mock("./statement-import-dialog", () => ({ StatementImportDialog: () => null }));
vi.mock("./batch-disbursement-dialog", () => ({ BatchDisbursementDialog: () => null }));
vi.mock("./disbursement-history-dialog", () => ({ DisbursementHistoryDialog: () => null }));
vi.mock("./revoke-approval-dialog", () => ({ RevokeApprovalDialog: () => null }));
vi.mock("./record-disbursement-dialog", () => ({ RecordDisbursementDialog: () => null }));
vi.mock("./settlement-payments", () => ({ SettlementPayments: () => null }));

const totals = { duePaise: 100, disbursedPaise: 0, balancePaise: 100, exceptionCount: 0, unapprovedCount: 1 };
const page = (awaitingApproval: object) => ({ items: [], total: 0, page: 1, pageSize: 20, totals, awaitingApproval });
const button = () => screen.getByRole<HTMLButtonElement>("button", { name: /Approve for payment/ });

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("DisbursementTab approve button (T-2508, D-22508b)", () => {
  it("counts the whole month's payslips the person may approve, not the ones the search shows", () => {
    mocks.result = { data: page({ count: 12, netPaise: 500, needOtherApprover: 3 }), isPending: false, isPlaceholderData: false, error: null };
    render(<DisbursementTab />);
    expect(button().textContent).toContain("Approve for payment (12)");
    expect(button().disabled).toBe(false);
    expect(screen.getByText("3 payslips you ran yourself need another approver.")).toBeTruthy();
  });

  it("is off when only another approver can act", () => {
    mocks.result = { data: page({ count: 0, netPaise: 0, needOtherApprover: 1 }), isPending: false, isPlaceholderData: false, error: null };
    render(<DisbursementTab />);
    expect(button().disabled).toBe(true);
    expect(screen.getByText("1 payslip you ran yourself needs another approver.")).toBeTruthy();
  });

  it("is off while another month loads, so the old month's count is never confirmed", () => {
    mocks.result = { data: page({ count: 12, netPaise: 500, needOtherApprover: 0 }), isPending: false, isPlaceholderData: true, error: null };
    render(<DisbursementTab />);
    expect(button().disabled).toBe(true);
  });
});
