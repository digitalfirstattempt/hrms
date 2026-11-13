// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceDraftsView } from "./invoice-drafts-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  queries: { useInvoiceDraftChanges: vi.fn(), useInvoiceDraftStep: vi.fn(), useInvoiceDrafts: vi.fn(), useIssueInvoiceDraft: vi.fn(), useUpdateInvoiceDraft: vi.fn() },
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch }: { onSearch: (v: string) => void }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      run search
    </button>
  ),
}));

let step: Mutation;
let update: Mutation;
let issue: Mutation;

const draft = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  code: 7,
  kind: "PLACEMENT",
  billingMonth: null,
  site: null,
  lineCount: 3,
  clientName: "Deepa Foods",
  status: "DRAFT",
  invoice: null,
  invoiceDate: null,
  dueDate: null,
  notes: null,
  createdBy: { name: "Deepa Accounts" },
  createdAt: "2026-10-10T10:00:00.000Z",
  submittedBy: null,
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  ...over,
});
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 20, pendingCount: 4 });

function setup(items: unknown[] = [draft()], extra: Record<string, unknown> = {}) {
  step = mut();
  update = mut();
  issue = mut();
  mocks.queries.useInvoiceDraftStep.mockReturnValue(step);
  mocks.queries.useUpdateInvoiceDraft.mockReturnValue(update);
  mocks.queries.useIssueInvoiceDraft.mockReturnValue(issue);
  mocks.queries.useInvoiceDrafts.mockReturnValue({ data: page(items), isPending: false, error: null, isFetching: false, ...extra });
  mocks.queries.useInvoiceDraftChanges.mockReturnValue({
    data: { items: [{ id: "h1", toStatus: "PENDING", changedBy: { name: "Deepa Accounts" }, createdAt: "2026-10-11T10:00:00.000Z", note: "Please check." }, { id: "h2", toStatus: "DRAFT", changedBy: { name: "Deepa Accounts" }, createdAt: "2026-10-10T10:00:00.000Z", note: null }] },
    isPending: false,
    error: null,
  });
  return userEvent.setup();
}
const first = (name: RegExp | string) => screen.getAllByRole("button", { name })[0];

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("InvoiceDraftsView list", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    setup();
    render(<InvoiceDraftsView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("prints the pending count and rows for a placement and a staffing draft", () => {
    setup([draft(), draft({ id: "d2", code: 8, kind: "STAFFING", billingMonth: "2026-10", site: "Pune", lineCount: 1 }), draft({ id: "d3", code: 9, lineCount: 1, invoice: { number: "INV-0100" }, status: "ISSUED" })]);
    render(<InvoiceDraftsView />);
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getAllByText(/DRAFT-0007 · 3 candidates/).length).toBeGreaterThan(0);
    expect(screen.getByText(/staffing for October 2026, Pune/)).toBeTruthy();
    expect(screen.getByText(/1 candidate$/)).toBeTruthy();
    expect(screen.getByText("INV-0100")).toBeTruthy();
  });

  it("a staffing draft without a site names only the month", () => {
    setup([draft({ kind: "STAFFING", billingMonth: "2026-10" })]);
    render(<InvoiceDraftsView />);
    expect(screen.getByText(/staffing for October 2026$/)).toBeTruthy();
  });

  it("shows dates, or the defaults when empty", () => {
    setup([draft({ invoiceDate: "2026-10-20", dueDate: "2026-11-20" }), draft({ id: "d2", code: 8 })]);
    render(<InvoiceDraftsView />);
    expect(screen.getByText("Invoice 20 Oct 2026")).toBeTruthy();
    expect(screen.getByText("Due 20 Nov 2026")).toBeTruthy();
    expect(screen.getByText("Invoice today")).toBeTruthy();
    expect(screen.getByText("Due by client terms")).toBeTruthy();
  });

  it("shows who decided and the decision note on decided drafts only", () => {
    setup([
      draft({ status: "REJECTED", decidedBy: { name: "Deepa Owner" }, decidedAt: "2026-10-12T10:00:00.000Z", decisionNote: "Wrong dates." }),
      draft({ id: "d2", code: 8, status: "PENDING", decidedBy: { name: "Deepa Hidden" }, decidedAt: "2026-10-12T10:00:00.000Z" }),
    ]);
    render(<InvoiceDraftsView />);
    expect(screen.getByText(/Deepa Owner · /)).toBeTruthy();
    expect(screen.getByText("Wrong dates.")).toBeTruthy();
    expect(screen.queryByText(/Deepa Hidden/)).toBeNull();
  });

  it("passes URL filters to the query and ignores a bad status", () => {
    mocks.q = new URLSearchParams("q=deepa&status=PENDING");
    setup();
    render(<InvoiceDraftsView />);
    expect(mocks.queries.useInvoiceDrafts).toHaveBeenCalledWith(expect.objectContaining({ q: "deepa", status: "PENDING" }));
    cleanup();
    mocks.q = new URLSearchParams("status=NOPE");
    setup();
    render(<InvoiceDraftsView />);
    expect(mocks.queries.useInvoiceDrafts).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined }));
  });

  it("writes search and status to the URL", async () => {
    const user = setup();
    render(<InvoiceDraftsView />);
    await user.click(screen.getByRole("button", { name: "run search" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[2]);
    expect(mocks.setParams).toHaveBeenCalledWith({ status: expect.any(String), page: null });
  });

  it("clears the status filter with All statuses", async () => {
    const user = setup();
    mocks.q = new URLSearchParams("status=PENDING");
    render(<InvoiceDraftsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("shows a skeleton, the error and both empty states", () => {
    setup([], { data: undefined, isPending: true });
    const a = render(<InvoiceDraftsView />);
    expect(screen.queryByRole("table")).toBeNull();
    a.unmount();
    setup([], { data: undefined, error: new ApiError(500, ["Drafts failed to load."]) });
    const b = render(<InvoiceDraftsView />);
    expect(screen.getByText(/Drafts failed to load\./)).toBeTruthy();
    b.unmount();
    setup([]);
    const c = render(<InvoiceDraftsView />);
    expect(screen.getByText("No invoice drafts yet")).toBeTruthy();
    c.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    setup([]);
    render(<InvoiceDraftsView />);
    expect(screen.getByText("No drafts match these filters")).toBeTruthy();
  });
});

describe("InvoiceDraftsView actions by role and status", () => {
  it("the Owner submits, edits and cancels a draft", async () => {
    const user = setup();
    render(<InvoiceDraftsView />);
    await user.click(first("Submit DRAFT-0007"));
    const [arg, opts] = step.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "d1", step: "submit" });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DRAFT-0007 submitted for approval.");
    opts.onError(new Error("Not allowed."));
    expect(mocks.toast.error).toHaveBeenCalledWith("Not allowed.");
    await user.click(first("Cancel DRAFT-0007"));
    expect(step.mutate.mock.calls[1][0]).toEqual({ id: "d1", step: "cancel" });
    step.mutate.mock.calls[1][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DRAFT-0007 cancelled.");
  });

  it("a rejected draft can be submitted again", () => {
    setup([draft({ status: "REJECTED" })]);
    render(<InvoiceDraftsView />);
    expect(screen.getAllByRole("button", { name: "Submit DRAFT-0007" }).length).toBeGreaterThan(0);
  });

  it("a Manager decides a pending draft but cannot submit, edit or issue", () => {
    mocks.role = "MANAGER";
    setup([draft({ status: "PENDING" }), draft({ id: "d2", code: 8, status: "APPROVED" })]);
    render(<InvoiceDraftsView />);
    expect(screen.getAllByRole("button", { name: "Approve DRAFT-0007" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Reject DRAFT-0007" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Submit|^Edit|^Issue|^Cancel/ })).toBeNull();
  });

  it("Accounts cannot decide", () => {
    mocks.role = "ACCOUNTS";
    setup([draft({ status: "PENDING" })]);
    render(<InvoiceDraftsView />);
    expect(screen.queryByRole("button", { name: /^Approve|^Reject/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Cancel DRAFT-0007" }).length).toBeGreaterThan(0);
  });

  it("an issued or cancelled draft has only History", () => {
    setup([draft({ status: "ISSUED" }), draft({ id: "d2", code: 8, status: "CANCELLED" })]);
    render(<InvoiceDraftsView />);
    expect(screen.queryByRole("button", { name: /^Cancel|^Submit|^Issue/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^History of/ }).length).toBeGreaterThan(0);
  });

  it("disables Submit and Cancel while a step runs", () => {
    setup();
    step.isPending = true;
    render(<InvoiceDraftsView />);
    expect((first("Submit DRAFT-0007") as HTMLButtonElement).disabled).toBe(true);
    expect((first("Cancel DRAFT-0007") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("InvoiceDraftsView dialogs", () => {
  it("edits the dates and notes, sending empty ones as null", async () => {
    const user = setup([draft({ invoiceDate: "2026-10-20", notes: "Old." })]);
    render(<InvoiceDraftsView />);
    await user.click(first("Edit DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/To bill other candidates, cancel this draft/)).toBeTruthy();
    expect((within(dialog).getByLabelText("Invoice date") as HTMLInputElement).value).toBe("2026-10-20");
    await user.type(within(dialog).getByLabelText("Due date"), "2026-11-20");
    await user.clear(within(dialog).getByLabelText("Notes on the invoice"));
    await user.click(within(dialog).getByRole("button", { name: "Save draft" }));
    const [arg, opts] = update.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "d1", body: { invoiceDate: "2026-10-20", dueDate: "2026-11-20", notes: null } });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DRAFT-0007 saved.");
  });

  it("the edit dialog for a staffing draft says to bill another month with a new draft, and shows refusals", async () => {
    const user = setup([draft({ kind: "STAFFING", billingMonth: "2026-10" })]);
    update.error = new ApiError(409, ["Draft is locked."]);
    update.isPending = true;
    render(<InvoiceDraftsView />);
    await user.click(first("Edit DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/To bill another month, cancel this draft/)).toBeTruthy();
    expect(within(dialog).getAllByText("Draft is locked.").length).toBeGreaterThan(0);
    expect(within(dialog).getByRole("button", { name: "Saving…" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("approves with an optional note", async () => {
    const user = setup([draft({ status: "PENDING" })]);
    mocks.role = "MANAGER";
    render(<InvoiceDraftsView />);
    await user.click(first("Approve DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(step.mutate.mock.calls[0][0]).toEqual({ id: "d1", step: "approve", note: null });
    step.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DRAFT-0007 approved.");
  });

  it("approves with a note typed", async () => {
    const user = setup([draft({ status: "PENDING" })]);
    render(<InvoiceDraftsView />);
    await user.click(first("Approve DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Note"), "Looks right.");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(step.mutate.mock.calls[0][0]).toEqual({ id: "d1", step: "approve", note: "Looks right." });
  });

  it("rejects with a reason and names who drafted it", async () => {
    const user = setup([draft({ status: "PENDING", submittedBy: { name: "Deepa Accounts" } }), draft({ id: "d2", code: 8, status: "PENDING" })]);
    render(<InvoiceDraftsView />);
    await user.click(first("Reject DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/goes back to Deepa Accounts to change/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong dates.");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(step.mutate.mock.calls[0][0]).toEqual({ id: "d1", step: "reject", note: "Wrong dates." });
    step.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DRAFT-0007 rejected.");
  });

  it("a reject dialog with nobody who drafted it uses the generic wording", async () => {
    const user = setup([draft({ id: "d2", code: 8, status: "PENDING" })]);
    render(<InvoiceDraftsView />);
    await user.click(first("Reject DRAFT-0008"));
    expect(within(screen.getByRole("dialog")).getByText(/goes back to the person who drafted it/)).toBeTruthy();
  });

  it("issues an approved draft, with an override reason for the Owner", async () => {
    const user = setup([draft({ status: "APPROVED" })]);
    render(<InvoiceDraftsView />);
    await user.click(first("Issue DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/the candidates are checked again/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Reason to bill past a failed check/), "  Client agreed.  ");
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    const [arg, opts] = issue.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "d1", overrideReason: "Client agreed." });
    opts.onSuccess({ number: "INV-0555" });
    expect(mocks.toast.success).toHaveBeenCalledWith("Invoice INV-0555 issued for Deepa Foods.");
  });

  it("Accounts issues without an override field, and a staffing issue says the month is read again", async () => {
    mocks.role = "ACCOUNTS";
    const user = setup([draft({ status: "APPROVED", kind: "STAFFING", billingMonth: "2026-10" })]);
    render(<InvoiceDraftsView />);
    await user.click(first("Issue DRAFT-0007"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText(/Reason to bill past/)).toBeNull();
    expect(within(dialog).getByText(/the month's people and costs are read again/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    expect(issue.mutate.mock.calls[0][0]).toEqual({ id: "d1", overrideReason: null });
  });

  it("opens the history with notes, and shows a skeleton or error", async () => {
    const user = setup();
    render(<InvoiceDraftsView />);
    await user.click(first("History of DRAFT-0007"));
    const list = within(screen.getByRole("dialog")).getByRole("list", { name: "Draft history" });
    expect(within(list).getByText("Please check.")).toBeTruthy();
    cleanup();
    mocks.queries.useInvoiceDraftChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    render(<InvoiceDraftsView />);
    await user.click(first("History of DRAFT-0007"));
    expect(screen.queryByRole("list", { name: "Draft history" })).toBeNull();
    cleanup();
    mocks.queries.useInvoiceDraftChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["History failed."]) });
    render(<InvoiceDraftsView />);
    await user.click(first("History of DRAFT-0007"));
    expect(screen.getAllByText(/History failed\./).length).toBeGreaterThan(0);
  });
});
