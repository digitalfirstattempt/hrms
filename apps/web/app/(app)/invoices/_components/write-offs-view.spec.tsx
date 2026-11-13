// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { WriteOffsView } from "./write-offs-view";

type Options = { onSuccess?: (value: unknown) => void; onError?: (e: Error) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  meId: "me",
  list: vi.fn(),
  invoices: vi.fn(),
  request: undefined as unknown,
  approve: undefined as unknown,
  reject: undefined as unknown,
  cancel: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useWriteOffs: mocks.list,
  useInvoices: mocks.invoices,
  useRequestWriteOff: () => mocks.request,
  useApproveWriteOff: () => mocks.approve,
  useRejectWriteOff: () => mocks.reject,
  useCancelWriteOff: () => mocks.cancel,
}));
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: mocks.meId, role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      {label}
    </button>
  ),
}));

let request: Mutation;
let approve: Mutation;
let reject: Mutation;
let cancel: Mutation;

const row = (over: Record<string, unknown> = {}) => ({
  id: "w1",
  number: "INV/26-27/0004",
  clientName: "Deepa Foods",
  amountPaise: 250050,
  outstandingPaise: 500000,
  reason: "Client closed down",
  status: "PENDING",
  requestedBy: { id: "u9", name: "Deepa Accounts" },
  createdAt: "2026-10-05T19:00:00.000Z",
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, pendingCount: 2, pendingPaise: 700000, approvedPaise: 123456, ...over });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  mocks.meId = "me";
  request = mut();
  approve = mut();
  reject = mut();
  cancel = mut();
  mocks.request = request;
  mocks.approve = approve;
  mocks.reject = reject;
  mocks.cancel = cancel;
  mocks.list.mockReturnValue(state(page([row()])));
  mocks.invoices.mockReturnValue({ data: { items: [] }, isPending: false });
});
afterEach(cleanup);

describe("WriteOffsView access and list", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<WriteOffsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("prints the three tiles in INR and the row with amount, balance, reason, who and India time", () => {
    render(<WriteOffsView />);
    expect(screen.getByText("Waiting for a decision")).toBeTruthy();
    expect(screen.getByText("₹7,000")).toBeTruthy();
    expect(screen.getByText("₹1,234.56")).toBeTruthy();
    expect(screen.getAllByText("Deepa Foods").length).toBeGreaterThan(0);
    expect(screen.getByText("₹2,500.50")).toBeTruthy();
    expect(screen.getByText("owes ₹5,000")).toBeTruthy();
    expect(screen.getAllByText("Client closed down").length).toBeGreaterThan(0);
    expect(screen.getByText(/Deepa Accounts · 6 Oct 2026/)).toBeTruthy();
  });

  it("shows who decided, when, and the decision note on a decided row", () => {
    mocks.list.mockReturnValue(state(page([row({ status: "REJECTED", decidedBy: { name: "Deepa Owner" }, decidedAt: "2026-10-07T04:00:00.000Z", decisionNote: "Collect it first" })])));
    render(<WriteOffsView />);
    expect(screen.getByText("Rejected")).toBeTruthy();
    expect(screen.getByText(/Deepa Owner · 7 Oct 2026/)).toBeTruthy();
    expect(screen.getByText("Collect it first")).toBeTruthy();
  });

  it("filters by search and status through the URL and passes the filters to the query", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=pune&status=APPROVED");
    render(<WriteOffsView />);
    expect(mocks.list).toHaveBeenCalledWith({ q: "pune", status: "APPROVED", page: 1, pageSize: 20 });
    await user.click(screen.getByRole("button", { name: "Search write-offs" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("picks a status and ignores an unknown one", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Pending" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "PENDING", page: null });
    cleanup();
    mocks.q = new URLSearchParams("status=NOPE");
    render(<WriteOffsView />);
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined }));
  });

  it("shows loading, error and both empty states", () => {
    mocks.list.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<WriteOffsView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(3);
    view.unmount();
    mocks.list.mockReturnValue(state(undefined, { error: new ApiError(500, ["Write-offs failed."]) }));
    view = render(<WriteOffsView />);
    expect(screen.getByText(/Write-offs failed/)).toBeTruthy();
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(3);
    view.unmount();
    mocks.list.mockReturnValue(state(page([])));
    view = render(<WriteOffsView />);
    expect(screen.getByText("No write-offs yet")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<WriteOffsView />);
    expect(screen.getByText("No write-offs match these filters")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.list.mockReturnValue(state(page([row()], { total: 50, page: 2 })));
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});

describe("WriteOffsView row actions by role", () => {
  it("Accounts can withdraw its own waiting request but cannot decide", async () => {
    const user = userEvent.setup();
    mocks.list.mockReturnValue(state(page([row({ requestedBy: { id: "me", name: "Deepa Accounts" } })])));
    render(<WriteOffsView />);
    expect(screen.queryByRole("button", { name: /Approve write-off/ })).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Cancel write-off of INV/26-27/0004" })[0]);
    expect(cancel.mutate).toHaveBeenCalledWith("w1", expect.any(Object));
    const options = cancel.mutate.mock.calls[0]?.[1] as Options;
    options.onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Write-off cancelled.");
    options.onError?.(new Error("Already decided."));
    expect(mocks.toast.error).toHaveBeenCalledWith("Already decided.");
  });

  it("Accounts sees nothing to do on someone else's request", () => {
    render(<WriteOffsView />);
    expect(screen.queryByRole("button", { name: /Cancel write-off/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve write-off/ })).toBeNull();
  });

  it("disables Cancel while a cancel runs", () => {
    cancel.isPending = true;
    mocks.list.mockReturnValue(state(page([row({ requestedBy: { id: "me", name: "Deepa Accounts" } })])));
    render(<WriteOffsView />);
    expect(screen.getAllByRole("button", { name: /Cancel write-off/ })[0].hasAttribute("disabled")).toBe(true);
  });

  it("a Manager can decide another person's request, but has no Request button", () => {
    mocks.role = "MANAGER";
    render(<WriteOffsView />);
    expect(screen.getAllByRole("button", { name: "Approve write-off of INV/26-27/0004" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Request write-off" })).toBeNull();
  });

  it("a Manager cannot decide their own request", () => {
    mocks.role = "MANAGER";
    mocks.list.mockReturnValue(state(page([row({ requestedBy: { id: "me", name: "Deepa Manager" } })])));
    render(<WriteOffsView />);
    expect(screen.queryByRole("button", { name: /Approve write-off/ })).toBeNull();
  });

  it("the Owner may decide their own request, and withdraw it", () => {
    mocks.role = "BOSS";
    mocks.list.mockReturnValue(state(page([row({ requestedBy: { id: "me", name: "Deepa Owner" } })])));
    render(<WriteOffsView />);
    expect(screen.getAllByRole("button", { name: /Approve write-off/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Cancel write-off/ }).length).toBeGreaterThan(0);
  });

  it("gives a decided request no actions", () => {
    mocks.role = "BOSS";
    mocks.list.mockReturnValue(state(page([row({ status: "APPROVED" })])));
    render(<WriteOffsView />);
    expect(screen.queryByRole("button", { name: /write-off of/ })).toBeNull();
  });
});

describe("WriteOffsView decision dialog", () => {
  beforeEach(() => {
    mocks.role = "BOSS";
  });

  it("approves with an empty note as null, then toasts the written-off amount", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getAllByRole("button", { name: "Approve write-off of INV/26-27/0004" })[0]);
    expect(screen.getByRole("heading", { name: "Approve this write-off?" })).toBeTruthy();
    expect(screen.getByText(/₹2,500.50 of INV\/26-27\/0004 \(Deepa Foods\) will be settled as written off/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(approve.mutate).toHaveBeenCalledWith({ id: "w1", note: null }, expect.any(Object));
    (approve.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("₹2,500.50 written off on INV/26-27/0004.");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("approves with the note typed", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getAllByRole("button", { name: "Approve write-off of INV/26-27/0004" })[0]);
    await user.type(screen.getByLabelText("Note"), "Uncollectable");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(approve.mutate).toHaveBeenCalledWith({ id: "w1", note: "Uncollectable" }, expect.any(Object));
  });

  it("rejects with a required reason, then toasts", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getAllByRole("button", { name: "Reject write-off of INV/26-27/0004" })[0]);
    expect(screen.getByText(/keeps owing ₹5,000. Say why, so Deepa Accounts knows/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Chase the client");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(reject.mutate).toHaveBeenCalledWith({ id: "w1", note: "Chase the client" }, expect.any(Object));
    (reject.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Write-off rejected.");
  });

  it("will not submit a rejection without a reason (browser validation)", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getAllByRole("button", { name: "Reject write-off of INV/26-27/0004" })[0]);
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(reject.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's 409 in the dialog with a busy button, and Cancel closes it", async () => {
    const user = userEvent.setup();
    approve.error = new ApiError(409, ["Someone else decided it."]);
    approve.isPending = true;
    render(<WriteOffsView />);
    await user.click(screen.getAllByRole("button", { name: "Approve write-off of INV/26-27/0004" })[0]);
    expect(screen.getByText("Someone else decided it.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("WriteOffsView request dialog", () => {
  const matchesFor = (items: unknown[], extra: Record<string, unknown> = {}) => mocks.invoices.mockReturnValue({ data: { items }, isPending: false, ...extra });
  const inv = { id: "i1", number: "INV/26-27/0009", client: { name: "Deepa Retail" }, outstandingPaise: 1250000 };
  const dialog = () => screen.getByRole("dialog");

  it("Accounts and the Owner can open it; the search needs two characters", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    expect(screen.getByRole("heading", { name: "Request a write-off" })).toBeTruthy();
    expect(mocks.invoices).toHaveBeenLastCalledWith({ q: "", outstanding: true, page: 1, pageSize: 5 });
    await user.type(within(dialog()).getByLabelText(/Invoice/), "d");
    expect(screen.queryByRole("list", { name: "Matching invoices" })).toBeNull();
    await user.type(within(dialog()).getByLabelText(/Invoice/), "e");
    expect(screen.getByText("No invoice with a balance matches.")).toBeTruthy();
    expect(mocks.invoices).toHaveBeenLastCalledWith({ q: "de", outstanding: true, page: 1, pageSize: 5 });
  });

  it("shows a loading row while the search runs", async () => {
    const user = userEvent.setup();
    matchesFor([], { isPending: true });
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    await user.type(within(dialog()).getByLabelText(/Invoice/), "de");
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  });

  it("will not send until an invoice is picked", async () => {
    const user = userEvent.setup();
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    expect(screen.getByRole("button", { name: "Request write-off", hidden: false, description: "" }) ?? null).toBeTruthy();
    const submit = within(dialog()).getAllByRole("button", { name: "Request write-off" }).at(-1) as HTMLElement;
    expect(submit.hasAttribute("disabled")).toBe(true);
  });

  it("picks an invoice, starts the amount at what it owes and sends the exact body in paise", async () => {
    const user = userEvent.setup();
    matchesFor([inv]);
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    await user.type(within(dialog()).getByLabelText(/Invoice/), "deepa");
    await user.click(screen.getByRole("button", { name: /Deepa Retail/ }));
    expect(screen.getByText("Owes ₹12,500")).toBeTruthy();
    const amount = screen.getByLabelText(/Amount to write off/) as HTMLInputElement;
    expect(amount.value).toBe("12500");
    await user.clear(amount);
    await user.type(amount, "1,000.50");
    await user.type(screen.getByLabelText(/Reason/), "Client closed");
    await user.click(within(dialog()).getAllByRole("button", { name: "Request write-off" }).at(-1) as HTMLElement);
    expect(request.mutate).toHaveBeenCalledWith({ invoiceId: "i1", amountPaise: 100050, reason: "Client closed" }, expect.any(Object));
    (request.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Write-off requested.");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("refuses an amount that is not a positive number", async () => {
    const user = userEvent.setup();
    matchesFor([inv]);
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    await user.type(within(dialog()).getByLabelText(/Invoice/), "deepa");
    await user.click(screen.getByRole("button", { name: /Deepa Retail/ }));
    const amount = screen.getByLabelText(/Amount to write off/);
    await user.clear(amount);
    await user.type(amount, "abc");
    await user.type(screen.getByLabelText(/Reason/), "x");
    await user.click(within(dialog()).getAllByRole("button", { name: "Request write-off" }).at(-1) as HTMLElement);
    expect(screen.getByText("Enter the amount to write off in rupees.")).toBeTruthy();
    expect(request.mutate).not.toHaveBeenCalled();
  });

  it("lets the person change the invoice, and shows the API's 422", async () => {
    const user = userEvent.setup();
    matchesFor([inv]);
    request.error = new ApiError(422, ["That is more than the invoice owes."]);
    request.isPending = true;
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    await user.type(within(dialog()).getByLabelText(/Invoice/), "deepa");
    await user.click(screen.getByRole("button", { name: /Deepa Retail/ }));
    expect(screen.getByText("That is more than the invoice owes.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sending…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(within(dialog()).getByLabelText(/Invoice/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("treats a result still undefined as no matches", async () => {
    const user = userEvent.setup();
    mocks.invoices.mockReturnValue({ data: undefined, isPending: false });
    render(<WriteOffsView />);
    await user.click(screen.getByRole("button", { name: "Request write-off" }));
    await user.type(within(dialog()).getByLabelText(/Invoice/), "zz");
    expect(screen.getByText("No invoice with a balance matches.")).toBeTruthy();
  });
});
