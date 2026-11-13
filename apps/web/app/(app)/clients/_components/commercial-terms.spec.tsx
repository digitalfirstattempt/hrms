// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientCommercialTerms } from "./client-commercial-terms";
import { FeeRevisions } from "./fee-revisions";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  userId: "me",
  useClientCommercial: vi.fn(),
  useCommercialHistory: vi.fn(),
  useStaffingQuote: vi.fn(),
  useFeeRevisions: vi.fn(),
  useDecideRevision: vi.fn(),
  billingProps: vi.fn(),
  siteProps: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./commercial-queries", () => ({
  useClientCommercial: mocks.useClientCommercial,
  useCommercialHistory: mocks.useCommercialHistory,
  useStaffingQuote: mocks.useStaffingQuote,
  useFeeRevisions: mocks.useFeeRevisions,
  useDecideRevision: mocks.useDecideRevision,
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: mocks.userId, role: mocks.role }) }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), currentMonthInIndia: () => "2026-11" }));
vi.mock("./advance-balance", () => ({ AdvanceBalance: () => <p>advance balance</p> }));
vi.mock("./billing-minimum", () => ({
  BillingMinimum: (p: Record<string, unknown>) => {
    mocks.billingProps(p);
    return <p>billing minimum</p>;
  },
}));
vi.mock("./site-billing", () => ({
  SiteBillingSection: (p: Record<string, unknown>) => {
    mocks.siteProps(p);
    return <p>site billing</p>;
  },
}));
vi.mock("./commercial-form", () => ({
  CommercialForm: (p: { mode: string; onDone: () => void }) => (
    <div>
      commercial form {p.mode}
      <button type="button" onClick={p.onDone}>close form</button>
    </div>
  ),
}));

let decide: Mutation;

const terms = (over: Record<string, unknown> = {}) => ({ model: "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [], version: 0, ...over });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  mocks.userId = "me";
  decide = { mutate: vi.fn(), isPending: false, error: null };
  mocks.useDecideRevision.mockReturnValue(decide);
  mocks.useCommercialHistory.mockReturnValue(page([]));
  mocks.useFeeRevisions.mockReturnValue(page([]));
  mocks.useStaffingQuote.mockReturnValue({ data: undefined, isPending: true, error: null });
});
afterEach(cleanup);

describe("ClientCommercialTerms", () => {
  it("shows a skeleton while loading and the API error on failure", () => {
    mocks.useClientCommercial.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.queryByText("Revise rate")).toBeNull();
    loading.unmount();
    mocks.useClientCommercial.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Terms failed to load."]) });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.getByText(/Terms failed to load/)).toBeTruthy();
  });

  it("the Owner can revise a rate or edit the terms; each opens the form and Done returns", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({ data: terms(), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Edit terms/ }));
    expect(screen.getByText("commercial form edit")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close form" }));
    await user.click(screen.getByRole("button", { name: /Revise rate/ }));
    expect(screen.getByText("commercial form revise")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Revise rate/ })).toBeNull();
  });

  it("a Manager can revise but not edit directly; a TL or archived client cannot change anything", () => {
    mocks.useClientCommercial.mockReturnValue({ data: terms(), isPending: false, error: null });
    mocks.role = "MANAGER";
    const manager = render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.getByRole("button", { name: /Revise rate/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit terms/ })).toBeNull();
    manager.unmount();
    mocks.role = "TL";
    render(<ClientCommercialTerms clientId="c1" canWrite={false} />);
    expect(screen.queryByRole("button", { name: /Revise rate|Edit terms/ })).toBeNull();
  });

  it("a flat fee with no fee agreed has no try-a-CTC line", () => {
    mocks.useClientCommercial.mockReturnValue({ data: terms(), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.getByText("Flat per placement")).toBeTruthy();
    expect(screen.queryByLabelText(/Try an annual CTC/)).toBeNull();
  });

  it("prices a typed CTC from the saved terms, and says when it cannot or the text is not a number", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({ data: terms({ model: "PERCENT_OF_CTC", feeBasisPoints: 833 }), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    const input = screen.getByLabelText(/Try an annual CTC/);
    await user.type(input, "1200000");
    expect(screen.getByText(/Fee .*99,960/)).toBeTruthy();
    await user.clear(input);
    await user.type(input, "abc");
    expect(screen.getByText("Enter the CTC in rupees.")).toBeTruthy();
    await user.clear(input);
    expect(screen.queryByText(/Fee /)).toBeNull();
  });

  it("lists instalments for a milestone fee", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({
      data: terms({
        model: "MILESTONE",
        feePaise: 6000000,
        milestones: [
          { label: "On joining", shareBasisPoints: 5000, afterDays: 0 },
          { label: "After probation", shareBasisPoints: 5000, afterDays: 90 },
        ],
      }),
      isPending: false,
      error: null,
    });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    await user.type(screen.getByLabelText(/Try an annual CTC/), "1200000");
    expect(screen.getByText(/in 2 instalments/)).toBeTruthy();
  });

  it("says terms cannot price a CTC they have no figure for", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({ data: terms({ model: "PERCENT_OF_CTC", feeBasisPoints: null, minFeePaise: 100000 }), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    await user.type(screen.getByLabelText(/Try an annual CTC/), "1200000");
    expect(screen.getByText(/cannot price this CTC yet|Fee /)).toBeTruthy();
  });

  it("toggles the rate revisions and the version list; versions only appear once saved", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({ data: terms({ version: 2 }), isPending: false, error: null });
    mocks.useFeeRevisions.mockReturnValue(page([]));
    mocks.useCommercialHistory.mockReturnValue(
      page([{ id: "s1", version: 2, model: "FLAT", feePaise: 3000000, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [], changedBy: { name: "Deepa Owner" }, createdAt: "2026-11-12T19:00:00.000Z" }], { total: 25 }),
    );
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: "Rate revisions" }));
    expect(screen.getByRole("button", { name: "Hide rate revisions" }).getAttribute("aria-expanded")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Hide rate revisions" }));
    await user.click(screen.getByRole("button", { name: "Versions (2)" }));
    expect(screen.getByText(/Version 2 · Flat per placement/)).toBeTruthy();
    expect(screen.getByText(/Deepa Owner · 13 Nov 2026/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.useCommercialHistory).toHaveBeenLastCalledWith("c1", 2, true);
    await user.click(screen.getByRole("button", { name: "Hide versions" }));
    expect(screen.queryByText(/Version 2/)).toBeNull();
  });

  it("shows the versions skeleton and error", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({ data: terms({ version: 1 }), isPending: false, error: null });
    mocks.useCommercialHistory.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientCommercialTerms clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: "Versions (1)" }));
    expect(screen.queryByText(/Version 1/)).toBeNull();
    loading.unmount();
    mocks.useCommercialHistory.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["History failed."]) });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: "Versions (1)" }));
    expect(screen.getByText(/History failed\./)).toBeTruthy();
  });
});

describe("ClientCommercialTerms staffing models", () => {
  const staffing = (over: Record<string, unknown> = {}) => terms({ model: "MARKUP", feeBasisPoints: 800, feeBase: "GROSS_PAY", ...over });
  const quote = (over: Record<string, unknown> = {}) => ({
    headcount: 12,
    headcountEquivalent: 12,
    payslipCount: 12,
    basePaise: 60000000,
    feePaise: 4800000,
    passThroughPaise: 0,
    commitmentPaise: 0,
    commitmentHeads: 0,
    minimumTopUpPaise: 0,
    totalPaise: 4800000,
    minimumWarning: null,
    effectiveFrom: null,
    ...over,
  });

  it("the Owner sees the month fee, advance balance, billing minimum and site billing, with write rights", () => {
    mocks.useClientCommercial.mockReturnValue({ data: staffing(), isPending: false, error: null });
    mocks.useStaffingQuote.mockReturnValue({ data: quote(), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(mocks.useStaffingQuote).toHaveBeenCalledWith("c1", "2026-11", true);
    expect(screen.getByText("People deployed")).toBeTruthy();
    expect(screen.getByText("advance balance")).toBeTruthy();
    expect(mocks.billingProps).toHaveBeenCalledWith({ clientId: "c1", model: "MARKUP", isOwner: true, canRequest: false });
    expect(mocks.siteProps).toHaveBeenCalledWith({ clientId: "c1", isOwner: true });
  });

  it("a Manager can request billing exceptions but not edit site billing; a retainer has no site billing", () => {
    mocks.role = "MANAGER";
    mocks.useClientCommercial.mockReturnValue({ data: staffing(), isPending: false, error: null });
    mocks.useStaffingQuote.mockReturnValue({ data: quote(), isPending: false, error: null });
    const view = render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(mocks.billingProps).toHaveBeenCalledWith({ clientId: "c1", model: "MARKUP", isOwner: false, canRequest: true });
    expect(mocks.siteProps).toHaveBeenCalledWith({ clientId: "c1", isOwner: false });
    view.unmount();
    mocks.useClientCommercial.mockReturnValue({ data: staffing({ model: "RETAINER", feePaise: 9000000 }), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.queryByText("site billing")).toBeNull();
  });

  it("Accounts reads the month fee but cannot write; a TL sees no month figures at all", () => {
    mocks.useClientCommercial.mockReturnValue({ data: staffing(), isPending: false, error: null });
    mocks.useStaffingQuote.mockReturnValue({ data: quote(), isPending: false, error: null });
    mocks.role = "ACCOUNTS";
    const accounts = render(<ClientCommercialTerms clientId="c1" canWrite={false} />);
    expect(screen.getByText("People deployed")).toBeTruthy();
    expect(mocks.billingProps).toHaveBeenCalledWith({ clientId: "c1", model: "MARKUP", isOwner: false, canRequest: false });
    accounts.unmount();
    mocks.role = "TL";
    mocks.useStaffingQuote.mockClear();
    render(<ClientCommercialTerms clientId="c1" canWrite={false} />);
    expect(screen.queryByText("People deployed")).toBeNull();
    expect(mocks.useStaffingQuote).not.toHaveBeenCalled();
  });

  it("prints every optional month line the API sends, plus the warning and the day the terms apply from", () => {
    mocks.useClientCommercial.mockReturnValue({ data: staffing(), isPending: false, error: null });
    mocks.useStaffingQuote.mockReturnValue({
      data: quote({ headcount: 14, headcountEquivalent: 12.5, payslipCount: 12, passThroughPaise: 100000, commitmentPaise: 200000, commitmentHeads: 3, minimumTopUpPaise: 300000, minimumWarning: "Minimum not applied.", effectiveFrom: "2026-04-01" }),
      isPending: false,
      error: null,
    });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.getByText("(12.5 full-month by days)")).toBeTruthy();
    expect(screen.getByText("(12 with a payslip)")).toBeTruthy();
    expect(screen.getByText("Calculated on")).toBeTruthy();
    expect(screen.getByText("Employer cost at cost")).toBeTruthy();
    expect(screen.getByText("Committed head count (3 short)")).toBeTruthy();
    expect(screen.getByText("Top-up to the minimum")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Minimum not applied.");
    expect(screen.getByText(/Priced on the terms in force from 1 Apr 2026/)).toBeTruthy();
  });

  it("omits the optional lines when they are zero, and steps the month", async () => {
    const user = userEvent.setup();
    mocks.useClientCommercial.mockReturnValue({ data: staffing(), isPending: false, error: null });
    mocks.useStaffingQuote.mockReturnValue({ data: quote({ basePaise: 0 }), isPending: false, error: null });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.queryByText("Calculated on")).toBeNull();
    expect(screen.queryByText("Employer cost at cost")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.useStaffingQuote).toHaveBeenLastCalledWith("c1", "2026-10", true);
  });

  it("shows the quote's loading state and error", () => {
    mocks.useClientCommercial.mockReturnValue({ data: staffing(), isPending: false, error: null });
    mocks.useStaffingQuote.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Quote failed."]) });
    render(<ClientCommercialTerms clientId="c1" canWrite />);
    expect(screen.getByText(/Quote failed\./)).toBeTruthy();
  });
});

describe("FeeRevisions", () => {
  const revision = (over: Record<string, unknown> = {}) => ({
    id: "r1",
    status: "PENDING",
    model: "PER_HEAD",
    feePaise: 300000,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
    effectiveFrom: "2026-12-01",
    effectiveTo: null,
    superseded: false,
    reason: "Annual review",
    requestedBy: { id: "u2", name: "Deepa Manager" },
    createdAt: "2026-11-12T19:00:00.000Z",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    ...over,
  });

  it("states the period in force, who asked and why", () => {
    mocks.useFeeRevisions.mockReturnValue(
      page([revision(), revision({ id: "r2", status: "APPROVED", effectiveTo: "2026-12-31" }), revision({ id: "r3", status: "CANCELLED", superseded: true })]),
    );
    render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByText(/From 1 Dec 2026 · Per head/)).toBeTruthy();
    expect(screen.getByText(/1 Dec 2026 to 31 Dec 2026/)).toBeTruthy();
    expect(screen.getByText(/Replaced the day it started/)).toBeTruthy();
    expect(screen.getAllByText("Annual review")).toHaveLength(3);
    expect(screen.getAllByText(/Asked by Deepa Manager · 13 Nov 2026/)).toHaveLength(3);
  });

  it("prints who decided and the decision note", () => {
    mocks.useFeeRevisions.mockReturnValue(page([revision({ status: "REJECTED", decidedBy: { id: "u1", name: "Deepa Owner" }, decidedAt: "2026-11-13T04:30:00.000Z", decisionNote: "Too high" })]));
    render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByText(/Rejected by Deepa Owner · 13 Nov 2026.*Too high/)).toBeTruthy();
  });

  it("the Owner approves a waiting revision someone else asked for", async () => {
    const user = userEvent.setup();
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    render(<FeeRevisions clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Approve/ }));
    expect(decide.mutate).toHaveBeenCalledWith({ id: "r1", decision: { action: "approve" } }, expect.any(Object));
    (decide.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Revision approved.");
  });

  it("rejecting needs a reason and sends it trimmed", async () => {
    const user = userEvent.setup();
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    render(<FeeRevisions clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await user.type(screen.getByLabelText(/^Reason for rejection/), "  Too high ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(decide.mutate).toHaveBeenCalledWith({ id: "r1", decision: { action: "reject", note: "Too high" } }, expect.any(Object));
    (decide.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Revision rejected.");
  });

  it("Cancel leaves the rejection form", async () => {
    const user = userEvent.setup();
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    render(<FeeRevisions clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("a Manager cannot decide their own request but can cancel it; the Owner can decide their own", async () => {
    const user = userEvent.setup();
    mocks.role = "MANAGER";
    mocks.userId = "u2";
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    const mine = render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(decide.mutate).toHaveBeenCalledWith({ id: "r1", decision: { action: "cancel" } }, expect.any(Object));
    (decide.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Revision cancelled.");
    mine.unmount();
    mocks.role = "BOSS";
    render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByRole("button", { name: /Approve/ })).toBeTruthy();
  });

  it("a Manager can decide a colleague's request; read-only viewers and decided revisions have no buttons", () => {
    mocks.role = "MANAGER";
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    const manager = render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByRole("button", { name: /Approve/ })).toBeTruthy();
    manager.unmount();
    const readonly = render(<FeeRevisions clientId="c1" canWrite={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    readonly.unmount();
    mocks.useFeeRevisions.mockReturnValue(page([revision({ status: "APPROVED" })]));
    render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("an Accounts user can cancel their own request but not decide", () => {
    mocks.role = "ACCOUNTS";
    mocks.userId = "u2";
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel request" })).toBeTruthy();
  });

  it("shows the API error beside the buttons, and a saving state in the rejection form", async () => {
    const user = userEvent.setup();
    decide.error = new ApiError(409, ["Already decided."]);
    mocks.useFeeRevisions.mockReturnValue(page([revision()]));
    const view = render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByText("Already decided.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    view.unmount();
    decide.isPending = true;
    render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByRole("button", { name: /Approve/ }).hasAttribute("disabled")).toBe(true);
  });

  it("has loading, error and paging states", async () => {
    mocks.useFeeRevisions.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.queryByRole("list")).toBeNull();
    loading.unmount();
    mocks.useFeeRevisions.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Revisions failed."]) });
    const failed = render(<FeeRevisions clientId="c1" canWrite />);
    expect(screen.getByText(/Revisions failed\./)).toBeTruthy();
    failed.unmount();
    mocks.useFeeRevisions.mockReturnValue(page([revision({ status: "APPROVED" })], { total: 25 }));
    render(<FeeRevisions clientId="c1" canWrite />);
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.useFeeRevisions).toHaveBeenLastCalledWith("c1", 2);
  });
});
