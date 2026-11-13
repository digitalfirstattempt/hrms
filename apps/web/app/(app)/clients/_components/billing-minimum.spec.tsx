// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BillingMinimum } from "./billing-minimum";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const q = vi.hoisted(() => ({
  useAddException: vi.fn(),
  useApproveRequest: vi.fn(),
  useBillingMinimum: vi.fn(),
  useCancelException: vi.fn(),
  useMinimumChanges: vi.fn(),
  useMinimumExceptions: vi.fn(),
  useMinimumRequests: vi.fn(),
  useRejectRequest: vi.fn(),
  useRequestException: vi.fn(),
  useSetMinimum: vi.fn(),
  useWithdrawRequest: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./billing-minimum-queries", () => q);
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

let m: Record<string, Mutation>;

const standing = (over: Record<string, unknown> = {}) => ({ minMonthlyPaise: 15000000, minHeadcount: 10, minQuarterlyPaise: null, effectiveFrom: "2026-04-01", later: [], warning: null, ...over });
const exception = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  month: "2026-10-01",
  kind: "WAIVED",
  reason: "Client shut for Diwali.",
  minMonthlyPaise: null,
  minHeadcount: null,
  createdBy: { name: "Deepa Owner" },
  createdAt: "2026-10-02T10:00:00.000Z",
  ...over,
});
const request = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  month: "2026-11-01",
  kind: "WAIVED",
  status: "PENDING",
  reason: "Please waive.",
  minMonthlyPaise: null,
  minHeadcount: null,
  requestedBy: { id: "me", name: "Deepa Manager" },
  createdAt: "2026-11-02T10:00:00.000Z",
  decidedBy: null,
  decisionNote: null,
  ...over,
});
const list = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });

function setup(opts: { min?: unknown; exceptions?: unknown; requests?: unknown; changes?: unknown } = {}) {
  m = { set: mut(), add: mut(), asked: mut(), cancel: mut(), approve: mut(), reject: mut(), withdraw: mut() };
  q.useSetMinimum.mockReturnValue(m.set);
  q.useAddException.mockReturnValue(m.add);
  q.useRequestException.mockReturnValue(m.asked);
  q.useCancelException.mockReturnValue(m.cancel);
  q.useApproveRequest.mockReturnValue(m.approve);
  q.useRejectRequest.mockReturnValue(m.reject);
  q.useWithdrawRequest.mockReturnValue(m.withdraw);
  q.useBillingMinimum.mockReturnValue(opts.min ?? { data: standing(), isPending: false, error: null });
  q.useMinimumExceptions.mockReturnValue(opts.exceptions ?? list([]));
  q.useMinimumRequests.mockReturnValue(opts.requests ?? list([]));
  q.useMinimumChanges.mockReturnValue(opts.changes ?? list([]));
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

const owner = (model: "PER_HEAD" | "MARKUP" | "RETAINER" = "PER_HEAD") => <BillingMinimum clientId="c1" model={model} isOwner canRequest={false} />;

describe("BillingMinimum reading", () => {
  it("prints the standing figures, a later change and a warning", () => {
    setup({ min: { data: standing({ minQuarterlyPaise: 45000000, later: [{ effectiveFrom: "2027-01-01", minMonthlyPaise: 20000000, minHeadcount: null, minQuarterlyPaise: null }], warning: "Not applied under this model." }), isPending: false, error: null } });
    render(owner());
    expect(screen.getByText(/a month · 10 people · .* a quarter · from/)).toBeTruthy();
    expect(screen.getByText(/^From .*: .* a month$/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Not applied under this model.");
  });

  it("says No minimum when none is set", () => {
    setup({ min: { data: standing({ minMonthlyPaise: null, minHeadcount: null, effectiveFrom: null }), isPending: false, error: null } });
    render(owner());
    expect(screen.getByText("No minimum.")).toBeTruthy();
  });

  it("shows a skeleton while loading and the API error on failure", () => {
    setup({ min: { data: undefined, isPending: true, error: null } });
    const view = render(owner());
    expect(screen.queryByText("No minimum.")).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit minimum/ })).toBeNull();
    view.unmount();
    setup({ min: { data: undefined, isPending: false, error: new ApiError(500, ["Minimum failed to load."]) } });
    render(owner());
    expect(screen.getByText(/Minimum failed to load\./)).toBeTruthy();
  });

  it("lists exceptions with their figures and says when there are none", () => {
    setup({ exceptions: list([exception(), exception({ id: "e2", kind: "OVERRIDE", minMonthlyPaise: 5000000, minHeadcount: 4, reason: "Smaller site." })]) });
    const view = render(owner());
    expect(screen.getByText("Client shut for Diwali.")).toBeTruthy();
    expect(screen.getByText(/a month · 4 people/)).toBeTruthy();
    view.unmount();
    setup();
    render(owner());
    expect(screen.getByText("No month exceptions.")).toBeTruthy();
  });

  it("shows exception loading and error states", () => {
    setup({ exceptions: { data: undefined, isPending: true, error: null }, requests: { data: undefined, isPending: true, error: null } });
    const view = render(owner());
    view.unmount();
    setup({ exceptions: { data: undefined, isPending: false, error: new ApiError(500, ["Exceptions failed."]) }, requests: { data: undefined, isPending: false, error: new ApiError(500, ["Requests failed."]) } });
    render(owner());
    expect(screen.getByText(/Exceptions failed\./)).toBeTruthy();
    expect(screen.getByText(/Requests failed\./)).toBeTruthy();
  });

  it("pages exceptions and requests past one page", async () => {
    const user = setup({ exceptions: list([exception()], { total: 25 }), requests: list([request()], { total: 25 }) });
    render(owner());
    const nexts = screen.getAllByRole("button", { name: /Next/ });
    await user.click(nexts[0]);
    expect(q.useMinimumExceptions).toHaveBeenLastCalledWith("c1", 2);
    await user.click(screen.getAllByRole("button", { name: /Next/ })[1]);
    expect(q.useMinimumRequests).toHaveBeenLastCalledWith("c1", 2);
  });

  it("opens the history with set, added and requested rows", async () => {
    const user = setup({
      changes: list([
        { id: "h1", action: "TERMS_SET", month: "2026-04-01", fromMinMonthlyPaise: null, fromMinHeadcount: null, fromMinQuarterlyPaise: null, toMinMonthlyPaise: 15000000, toMinHeadcount: 10, toMinQuarterlyPaise: null, note: "First setup.", changedBy: { name: "Deepa Owner" }, createdAt: "2026-04-01T10:00:00.000Z" },
        { id: "h2", action: "EXCEPTION_ADDED", month: "2026-10-01", note: null, changedBy: { name: "Deepa Owner" }, createdAt: "2026-10-02T10:00:00.000Z" },
        { id: "h3", action: "REQUEST_WITHDRAWN", month: null, note: null, changedBy: { name: "Deepa Manager" }, createdAt: "2026-10-03T10:00:00.000Z" },
      ], { total: 30 }),
    });
    render(owner());
    await user.click(screen.getByRole("button", { name: "Minimum history" }));
    expect(screen.getByText(/Minimum set · from/)).toBeTruthy();
    expect(screen.getByText(/Exception added · /)).toBeTruthy();
    expect(screen.getByText("Request withdrawn")).toBeTruthy();
    expect(screen.getByText("First setup.")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: /Next/ }).pop() as HTMLElement);
    expect(q.useMinimumChanges).toHaveBeenLastCalledWith("c1", 2, true);
    await user.click(screen.getByRole("button", { name: "Hide minimum history" }));
    expect(screen.queryByText("Request withdrawn")).toBeNull();
  });

  it("shows history load states", async () => {
    const user = setup({ changes: { data: undefined, isPending: true, error: null } });
    render(owner());
    await user.click(screen.getByRole("button", { name: "Minimum history" }));
    cleanup();
    setup({ changes: { data: undefined, isPending: false, error: new ApiError(500, ["History failed."]) } });
    render(owner());
    await user.click(screen.getByRole("button", { name: "Minimum history" }));
    expect(screen.getByText(/History failed\./)).toBeTruthy();
  });
});

describe("BillingMinimum standing form", () => {
  it("is Owner only", () => {
    setup();
    render(<BillingMinimum clientId="c1" model="PER_HEAD" isOwner={false} canRequest={false} />);
    expect(screen.queryByRole("button", { name: /Edit minimum/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add month exception|Request month exception/ })).toBeNull();
  });

  it("saves the figures, with the quarterly commitment, for a per head client", async () => {
    const user = setup();
    render(owner());
    await user.click(screen.getByRole("button", { name: /Edit minimum/ }));
    const form = screen.getByRole("form", { name: "Minimum billing" });
    const month = within(form).getByLabelText(/Minimum monthly charge/) as HTMLInputElement;
    expect(month.value).toBe("150000");
    await user.clear(month);
    await user.type(month, "200000");
    await user.type(within(form).getByLabelText(/Quarterly commitment/), "600000");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    const [body, opts] = m.set.mutate.mock.calls[0];
    expect(body).toMatchObject({ minMonthlyPaise: 20000000, minHeadcount: 10, minQuarterlyPaise: 60000000 });
    expect(body.effectiveFrom).toMatch(/^\d{4}-\d{2}$/);
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Minimum billing saved.");
    expect(screen.queryByRole("form", { name: "Minimum billing" })).toBeNull();
  });

  it("refuses text that is not a rupee amount", async () => {
    const user = setup();
    render(owner());
    await user.click(screen.getByRole("button", { name: /Edit minimum/ }));
    const form = screen.getByRole("form", { name: "Minimum billing" });
    const month = within(form).getByLabelText(/Minimum monthly charge/);
    await user.clear(month);
    await user.type(month, "abc");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByText("Enter the minimum in rupees.")).toBeTruthy();
    await user.clear(month);
    await user.type(month, "1000");
    await user.type(within(form).getByLabelText(/Quarterly commitment/), "xyz");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByText("Enter the quarterly commitment in rupees.")).toBeTruthy();
    expect(m.set.mutate).not.toHaveBeenCalled();
  });

  it("refuses a head count under a markup model with the shared sentence", async () => {
    const user = setup({ min: { data: standing({ minMonthlyPaise: 100000, minHeadcount: 5 }), isPending: false, error: null } });
    render(owner("MARKUP"));
    await user.click(screen.getByRole("button", { name: /Edit minimum/ }));
    const form = screen.getByRole("form", { name: "Minimum billing" });
    expect(within(form).queryByLabelText(/Committed head count/)).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByText(/head count commitment applies to per head fees only/)).toBeTruthy();
  });

  it("a retainer takes no minimum and has no Save", async () => {
    const user = setup();
    render(owner("RETAINER"));
    await user.click(screen.getByRole("button", { name: /Edit minimum/ }));
    const form = screen.getByRole("form", { name: "Minimum billing" });
    expect(within(form).getByText(/already a fixed monthly amount/)).toBeTruthy();
    expect(within(form).queryByRole("button", { name: "Save" })).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Minimum billing" })).toBeNull();
  });

  it("starts empty when nothing is set, lets the month be changed, and shows the API's refusal", async () => {
    const user = setup({ min: { data: standing({ minMonthlyPaise: null, minHeadcount: null, effectiveFrom: null }), isPending: false, error: null } });
    m.set.error = new ApiError(400, ["Month is in the past."]);
    render(owner());
    await user.click(screen.getByRole("button", { name: /Edit minimum/ }));
    const form = screen.getByRole("form", { name: "Minimum billing" });
    expect((within(form).getByLabelText(/Minimum monthly charge/) as HTMLInputElement).value).toBe("");
    await user.click(within(form).getByRole("button", { name: "Previous month" }));
    expect(within(form).getAllByText("Month is in the past.").length).toBeGreaterThan(0);
  });
});

describe("BillingMinimum month exceptions", () => {
  it("the Owner adds a waiver", async () => {
    const user = setup();
    render(owner());
    await user.click(screen.getByRole("button", { name: "Add month exception" }));
    const form = screen.getByRole("form", { name: "Add exception" });
    await user.type(within(form).getByLabelText(/^Why/), "Site closed.");
    await user.click(within(form).getByRole("button", { name: "Add exception" }));
    const [body, opts] = m.add.mutate.mock.calls[0];
    expect(body).toMatchObject({ kind: "WAIVED", reason: "Site closed." });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Exception added.");
    expect(screen.queryByRole("form", { name: "Add exception" })).toBeNull();
  });

  it("an override needs a figure, validates it and sends it", async () => {
    const user = setup();
    render(owner());
    await user.click(screen.getByRole("button", { name: "Add month exception" }));
    const form = screen.getByRole("form", { name: "Add exception" });
    await user.click(within(form).getByRole("combobox", { name: /What happens that month/ }));
    await user.click(await screen.findByRole("option", { name: /Different|Override|minimum/i }));
    await user.type(within(form).getByLabelText(/^Why/), "Smaller team.");
    await user.click(within(form).getByRole("button", { name: "Add exception" }));
    expect(within(form).getByText("Give the minimum charge or the head count to use that month.")).toBeTruthy();
    await user.type(within(form).getByLabelText(/Minimum monthly charge/), "abc");
    await user.click(within(form).getByRole("button", { name: "Add exception" }));
    expect(within(form).getByText("Enter the minimum in rupees.")).toBeTruthy();
    await user.clear(within(form).getByLabelText(/Minimum monthly charge/));
    await user.type(within(form).getByLabelText(/Minimum monthly charge/), "50000");
    await user.type(within(form).getByLabelText(/Committed head count/), "4");
    await user.click(within(form).getByRole("button", { name: "Add exception" }));
    expect(m.add.mutate.mock.calls[0][0]).toMatchObject({ kind: "OVERRIDE", minMonthlyPaise: 5000000, minHeadcount: 4, reason: "Smaller team." });
  });

  it("an override under a retainer has no figure fields, and a markup client has no head count", async () => {
    const user = setup();
    render(owner("RETAINER"));
    await user.click(screen.getByRole("button", { name: "Add month exception" }));
    const form = screen.getByRole("form", { name: "Add exception" });
    await user.click(within(form).getByRole("combobox", { name: /What happens that month/ }));
    await user.click(await screen.findByRole("option", { name: /Different|Override|minimum/i }));
    expect(within(form).queryByLabelText(/Minimum monthly charge/)).toBeNull();
    expect(within(form).queryByLabelText(/Committed head count/)).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Add exception" })).toBeNull();
  });

  it("a Manager who may ask sends a request instead", async () => {
    const user = setup();
    render(<BillingMinimum clientId="c1" model="PER_HEAD" isOwner={false} canRequest />);
    await user.click(screen.getByRole("button", { name: "Request month exception" }));
    const form = screen.getByRole("form", { name: "Request exception" });
    await user.type(within(form).getByLabelText(/^Why/), "Please waive.");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    expect(m.asked.mutate).toHaveBeenCalledTimes(1);
    expect(m.add.mutate).not.toHaveBeenCalled();
    m.asked.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Request sent to the Owner.");
  });

  it("the Owner cancels an exception with a reason", async () => {
    const user = setup({ exceptions: list([exception()]) });
    render(owner());
    await user.click(screen.getByRole("button", { name: "Cancel exception" }));
    const form = screen.getByRole("form", { name: "Cancel exception" });
    await user.click(within(form).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("form", { name: "Cancel exception" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel exception" }));
    const again = screen.getByRole("form", { name: "Cancel exception" });
    await user.type(within(again).getByLabelText(/Why cancel/), "Entered by mistake.");
    await user.click(within(again).getByRole("button", { name: "Cancel exception" }));
    expect(m.cancel.mutate.mock.calls[0][0]).toEqual({ id: "e1", reason: "Entered by mistake." });
    m.cancel.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Exception cancelled.");
  });

  it("a non-Owner sees exceptions without a cancel button", () => {
    setup({ exceptions: list([exception()]) });
    render(<BillingMinimum clientId="c1" model="PER_HEAD" isOwner={false} canRequest={false} />);
    expect(screen.getByText("Client shut for Diwali.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel exception" })).toBeNull();
  });
});

describe("BillingMinimum exception requests", () => {
  it("the Owner approves a pending request", async () => {
    const user = setup({ requests: list([request()]) });
    render(owner());
    expect(screen.getByText("Exception requests")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(m.approve.mutate.mock.calls[0][0]).toBe("r1");
    m.approve.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Exception added.");
  });

  it("the Owner rejects with a reason and can go back", async () => {
    const user = setup({ requests: list([request()]) });
    render(owner());
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Reject" }));
    const form = screen.getByRole("form", { name: "Reject request" });
    await user.type(within(form).getByLabelText(/Why reject/), "Not agreed.");
    await user.click(within(form).getByRole("button", { name: "Reject request" }));
    expect(m.reject.mutate.mock.calls[0][0]).toEqual({ id: "r1", reason: "Not agreed." });
    m.reject.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Request rejected.");
  });

  it("the requester withdraws their own pending request, and nobody else can", async () => {
    const user = setup({ requests: list([request()]) });
    const view = render(<BillingMinimum clientId="c1" model="PER_HEAD" isOwner={false} canRequest />);
    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    expect(m.withdraw.mutate.mock.calls[0][0]).toBe("r1");
    m.withdraw.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Request withdrawn.");
    view.unmount();
    setup({ requests: list([request({ requestedBy: { id: "other", name: "Deepa Other" } })]) });
    render(<BillingMinimum clientId="c1" model="PER_HEAD" isOwner={false} canRequest />);
    expect(screen.queryByRole("button", { name: "Withdraw request" })).toBeNull();
  });

  it("prints a decided override request with who decided and why, and no buttons", () => {
    setup({ requests: list([request({ status: "APPROVED", kind: "OVERRIDE", minMonthlyPaise: 1000000, minHeadcount: 3, decidedBy: { name: "Deepa Owner" }, decisionNote: "Fine." }), request({ id: "r2", status: "REJECTED", decidedBy: { name: "Deepa Owner" }, decisionNote: null })]) });
    render(owner());
    expect(screen.getByText("Deepa Owner: Fine.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows the refusal of an approve and a withdraw under the request", () => {
    setup({ requests: list([request()]) });
    m.approve.error = new ApiError(409, ["Already decided."]);
    m.withdraw.error = new ApiError(409, ["Cannot withdraw."]);
    render(owner());
    expect(screen.getByText("Already decided.")).toBeTruthy();
    expect(screen.getByText("Cannot withdraw.")).toBeTruthy();
  });
});
