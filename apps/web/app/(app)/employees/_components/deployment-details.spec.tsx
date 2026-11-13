// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DeploymentDetails } from "./deployment-details";
import type { Deployment } from "./queries";

const q = vi.hoisted(() => ({
  useContractImpact: vi.fn(),
  useDeploymentEvents: vi.fn(),
  useSettlement: vi.fn(),
  useCalculateSettlement: vi.fn(),
  useApproveSettlement: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
let calculate: Mutation;
let approve: Mutation;

const deployment = (status = "ACTIVE") => ({ id: "dep-1", status }) as unknown as Deployment;
const ok = (data: unknown) => ({ data, error: null, isPending: false });

const impact = (over: Record<string, unknown> = {}) => ({
  agreement: { title: "MSA 2026", expiresOn: "2026-12-31" },
  client: { name: "Deepa Textiles" },
  clientHeadcount: 12,
  clientHeadcountAfterExit: 11,
  countsInHeadcount: true,
  agreementHeadcount: 8,
  agreementHeadcountAfterExit: 7,
  committedHeadcount: 10,
  underCommitmentAfterExit: false,
  ...over,
});

const settlement = (over: Record<string, unknown> = {}) => ({
  status: "DRAFT",
  monthlySalaryPaise: 3000000,
  workedDays: 10,
  workingDays: 30,
  salaryDuePaise: 1000000,
  coveredByPayslip: false,
  earningLines: [{ name: "Bonus", amountPaise: 50000 }],
  incentivesPaise: 25000,
  unpaidLeavePaise: 100000,
  unpaidLeaveHalfDays: 3,
  deductionLines: [{ name: "Provident fund", amountPaise: 120000 }],
  tdsPaise: 5000,
  noticeShortDays: 0,
  noticePeriodDays: 30,
  dailySalaryPaise: 100000,
  noticeShortfallPaise: 0,
  noticeShortfallUnrecoveredPaise: 0,
  netPaise: 850000,
  approvedBy: null,
  approvedAt: null,
  ...over,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  calculate = { mutate: vi.fn(), isPending: false };
  approve = { mutate: vi.fn(), isPending: false };
  q.useCalculateSettlement.mockReturnValue(calculate);
  q.useApproveSettlement.mockReturnValue(approve);
  q.useContractImpact.mockReturnValue(ok(impact()));
  q.useDeploymentEvents.mockReturnValue(ok({ items: [] }));
  q.useSettlement.mockReturnValue(ok(settlement()));
});
afterEach(cleanup);

describe("DeploymentDetails contract impact", () => {
  it("prints the contract, expiry and headcount before and after the exit", () => {
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("MSA 2026, expires 31 Dec 2026")).toBeTruthy();
    expect(screen.getByText("Deepa Textiles: 12 deployed, 11 after this exit.")).toBeTruthy();
    expect(screen.getByText("On this contract: 8 deployed, 7 after this exit.")).toBeTruthy();
    expect(screen.getByText("Committed headcount 10.")).toBeTruthy();
  });

  it("warns when the exit leaves the contract under its commitment", () => {
    q.useContractImpact.mockReturnValue(ok(impact({ underCommitmentAfterExit: true })));
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("Committed headcount 10: under commitment after this exit.")).toBeTruthy();
  });

  it("says 'now' for a deployment that is not in the headcount, and handles no contract", () => {
    q.useContractImpact.mockReturnValue(
      ok(impact({ agreement: null, countsInHeadcount: false, agreementHeadcount: null, agreementHeadcountAfterExit: null, underCommitmentAfterExit: true })),
    );
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("No contract linked.")).toBeTruthy();
    expect(screen.getByText("Deepa Textiles: 12 deployed.")).toBeTruthy();
    expect(screen.queryByText(/On this contract/)).toBeNull();
    expect(screen.getByText("Committed headcount 10: under commitment now.")).toBeTruthy();
  });

  it("leaves out the expiry and the commitment when the API sends none", () => {
    q.useContractImpact.mockReturnValue(ok(impact({ agreement: { title: "MSA 2026", expiresOn: null }, committedHeadcount: null })));
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("MSA 2026")).toBeTruthy();
    expect(screen.queryByText(/Committed headcount/)).toBeNull();
  });

  it("shows the API's sentence when impact fails to load, and No access on a 403", () => {
    q.useContractImpact.mockReturnValue({ data: undefined, error: new ApiError(500, ["Impact failed."]), isPending: false });
    const { unmount } = render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("Impact failed.")).toBeTruthy();
    unmount();
    q.useContractImpact.mockReturnValue({ data: undefined, error: new ApiError(403, ["No"]), isPending: false });
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("shows a skeleton while impact and events load", () => {
    q.useContractImpact.mockReturnValue({ data: undefined, error: null, isPending: true });
    q.useDeploymentEvents.mockReturnValue({ data: undefined, error: null, isPending: true });
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.queryByText("Client contract")).toBeNull();
    expect(screen.queryByText("History")).toBeNull();
  });
});

describe("DeploymentDetails events", () => {
  it("says there are no steps yet", () => {
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("No lifecycle steps yet.")).toBeTruthy();
  });

  it("lists events with reason, related site and author in India time", () => {
    q.useDeploymentEvents.mockReturnValue(
      ok({
        items: [
          { id: "ev1", kind: "TRANSFER_OUT", effectiveOn: "2026-05-31", related: { clientName: "Deepa Foods", site: "Mumbai" }, reason: "Client request", createdBy: { name: "Deepa" }, createdAt: "2026-05-30T19:00:00Z" },
          { id: "ev2", kind: "JOINING_CONFIRMED", effectiveOn: "2026-02-01", related: null, reason: null, createdBy: { name: "Deepa" }, createdAt: "2026-02-01T05:00:00Z" },
        ],
      }),
    );
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("Transferred out")).toBeTruthy();
    expect(screen.getByText(/31 May 2026 · Deepa Foods, Mumbai/)).toBeTruthy();
    expect(screen.getByText("Client request")).toBeTruthy();
    // 19:00 UTC on 30 May is 31 May, 12:30 am in India.
    expect(screen.getByText(/Deepa · 31 May, 12:30 am/)).toBeTruthy();
    expect(screen.getByText("Joining confirmed")).toBeTruthy();
  });

  it("shows the events error", () => {
    q.useDeploymentEvents.mockReturnValue({ data: undefined, error: new ApiError(500, ["Events failed."]), isPending: false });
    render(<DeploymentDetails deployment={deployment()} maySeeSettlement={false} />);
    expect(screen.getByText("Events failed.")).toBeTruthy();
  });
});

describe("DeploymentDetails settlement", () => {
  it("is hidden from roles that may not see it and for a live deployment", () => {
    const { unmount } = render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement={false} />);
    expect(screen.queryByText("Final settlement")).toBeNull();
    unmount();
    render(<DeploymentDetails deployment={deployment("ACTIVE")} maySeeSettlement />);
    expect(screen.queryByText("Final settlement")).toBeNull();
  });

  it("prints the draft in rupees from paise with every line", () => {
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Salary ₹30,000, 10 of 30 working days")).toBeTruthy();
    expect(screen.getByText("₹10,000")).toBeTruthy();
    expect(screen.getByText("Bonus")).toBeTruthy();
    expect(screen.getByText("+ ₹500")).toBeTruthy();
    expect(screen.getByText("+ ₹250")).toBeTruthy();
    expect(screen.getByText("Unpaid leave (1.5 days)")).toBeTruthy();
    expect(screen.getByText("− ₹1,000")).toBeTruthy();
    expect(screen.getByText("Provident fund")).toBeTruthy();
    expect(screen.getByText("− ₹1,200")).toBeTruthy();
    expect(screen.getByText("TDS")).toBeTruthy();
    expect(screen.getByText("− ₹50")).toBeTruthy();
    expect(screen.getByText("Notice of 30 days served: no shortfall.")).toBeTruthy();
    expect(screen.getByText("Net settlement")).toBeTruthy();
    expect(screen.getByText("₹8,500")).toBeTruthy();
    expect(screen.getByText("A draft for review. Approving records the decision; it does not pay.")).toBeTruthy();
  });

  it("shows a TDS refund, a payslip note and the notice shortfall", () => {
    q.useSettlement.mockReturnValue(
      ok(
        settlement({
          coveredByPayslip: true,
          incentivesPaise: 0,
          unpaidLeavePaise: 0,
          tdsPaise: -7500,
          noticeShortDays: 5,
          noticeShortfallPaise: 500000,
          noticeShortfallUnrecoveredPaise: 120000,
          earningLines: [],
          deductionLines: [],
        }),
      ),
    );
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText("A payslip already pays this month, so no salary is pending.")).toBeTruthy();
    expect(screen.getByText("TDS refund")).toBeTruthy();
    expect(screen.getByText("+ ₹75")).toBeTruthy();
    expect(screen.getByText("Notice shortfall (5 days short of 30 x ₹1,000 a day)")).toBeTruthy();
    expect(screen.getByText("− ₹5,000")).toBeTruthy();
    expect(screen.getByText("The pay left could not cover ₹1,200 of the shortfall.")).toBeTruthy();
    expect(screen.queryByText("Approved incentives")).toBeNull();
    expect(screen.queryByText(/^Unpaid leave/)).toBeNull();
    expect(screen.queryByText(/served: no shortfall/)).toBeNull();
  });

  it("omits the notice sentences when no notice period applies and TDS is zero", () => {
    q.useSettlement.mockReturnValue(ok(settlement({ noticePeriodDays: null, tdsPaise: 0 })));
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.queryByText("TDS")).toBeNull();
    expect(screen.queryByText("TDS refund")).toBeNull();
    expect(screen.queryByText(/Notice of/)).toBeNull();
  });

  it("approves a draft, saying nothing is paid", async () => {
    const user = userEvent.setup();
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const [id, opts] = approve.mutate.mock.calls[0];
    expect(id).toBe("dep-1");
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Settlement approved. Nothing was paid.");
    opts.onError(new ApiError(409, ["Already approved."]));
    expect(toast.error).toHaveBeenCalledWith("Already approved.");
  });

  it("recalculates a draft", async () => {
    const user = userEvent.setup();
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    await user.click(screen.getByRole("button", { name: "Recalculate" }));
    expect(calculate.mutate.mock.calls[0][0]).toBe("dep-1");
    act(() => calculate.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Settlement recalculated.");
  });

  it("disables both buttons while a calculation runs", () => {
    calculate.isPending = true;
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Recalculate" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an approved settlement with who approved it and no buttons", () => {
    q.useSettlement.mockReturnValue(ok(settlement({ status: "APPROVED", approvedBy: { name: "Deepa" }, approvedAt: "2026-06-15T19:00:00Z" })));
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText("Approved by Deepa on 16 Jun, 12:30 am. Pay it outside the app.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
  });

  it("falls back to the draft sentence for an approved row with no approver", () => {
    q.useSettlement.mockReturnValue(ok(settlement({ status: "APPROVED" })));
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText(/A draft for review/)).toBeTruthy();
  });

  it("offers to draft one when the API says there is none (404) and drafts it", async () => {
    const user = userEvent.setup();
    q.useSettlement.mockReturnValue({ data: undefined, error: new ApiError(404, ["Not found"]), isPending: false });
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText("No settlement draft yet.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Draft settlement" }));
    act(() => calculate.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Settlement drafted.");
  });

  it("shows other load errors and a skeleton while loading", () => {
    q.useSettlement.mockReturnValue({ data: undefined, error: new ApiError(500, ["Settlement failed."]), isPending: false });
    const { unmount } = render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText("Settlement failed.")).toBeTruthy();
    expect(screen.queryByText("No settlement draft yet.")).toBeNull();
    unmount();
    q.useSettlement.mockReturnValue({ data: undefined, error: null, isPending: true });
    render(<DeploymentDetails deployment={deployment("ENDED")} maySeeSettlement />);
    expect(screen.getByText("Final settlement")).toBeTruthy();
  });
});
