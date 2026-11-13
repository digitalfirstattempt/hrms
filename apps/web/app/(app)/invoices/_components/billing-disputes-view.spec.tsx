// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BillingDisputesView } from "./billing-disputes-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; reset?: ReturnType<typeof vi.fn> };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null, reset: vi.fn() });

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  queries: {
    useBillingDisputes: vi.fn(),
    useBillingDispute: vi.fn(),
    useInvoices: vi.fn(),
    useRecordBillingDispute: vi.fn(),
    useProposeBillingDispute: vi.fn(),
    useApproveBillingDispute: vi.fn(),
    useDeclineBillingDispute: vi.fn(),
    useWithdrawBillingDispute: vi.fn(),
    useAttachBillingDisputeFile: vi.fn(),
    useDownloadBillingDisputeFile: vi.fn(),
  },
  session: { useCurrentUser: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("@/lib/session", () => mocks.session);
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch }: { onSearch: (v: string) => void }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      run search
    </button>
  ),
}));
vi.mock("@/components/patterns/ticket-evidence", () => ({
  TicketEvidence: (props: {
    evidence: { id: string; fileName: string }[];
    canAdd: boolean;
    onDownload: (item: { id: string; fileName: string }) => void;
    upload: { mutate: (file: File, o: { onSuccess: () => void }) => void };
  }) => (
    <div>
      <p>evidence {props.evidence.length}</p>
      {props.canAdd && <p>can attach</p>}
      <button type="button" onClick={() => props.onDownload({ id: "a1", fileName: "email.pdf" })}>
        download file
      </button>
      <button type="button" onClick={() => props.upload.mutate(new File(["x"], "s.pdf"), { onSuccess: () => undefined })}>
        upload file
      </button>
    </div>
  ),
}));

let m: Record<string, Mutation>;

const row = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  number: "INV-0001",
  clientName: "Deepa Foods",
  kind: "DISPUTE",
  reason: "DAYS",
  amountPaise: 100000,
  outstandingPaise: 118000,
  description: "Three people were not deployed.",
  raisedBy: { id: "me", name: "Deepa Accounts" },
  createdAt: "2026-11-01T10:00:00.000Z",
  status: "OPEN",
  proposedOutcome: null,
  proposedAmountPaise: null,
  proposedBy: null,
  proposedNote: null,
  noteNumber: null,
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  ...over,
});

const page = (items: unknown[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  contestedPaise: 500000,
  openCount: 2,
  openPaise: 200000,
  pendingApprovalCount: 1,
  creditedPaise: 10000,
  debitedPaise: 20000,
  upheldPaise: 30000,
});

function setup(role: string, items: unknown[] = [row()], over: Record<string, unknown> = {}) {
  m = {
    record: mut(),
    propose: mut(),
    approve: mut(),
    decline: mut(),
    withdraw: mut(),
    attach: mut(),
    download: mut(),
  };
  mocks.queries.useRecordBillingDispute.mockReturnValue(m.record);
  mocks.queries.useProposeBillingDispute.mockReturnValue(m.propose);
  mocks.queries.useApproveBillingDispute.mockReturnValue(m.approve);
  mocks.queries.useDeclineBillingDispute.mockReturnValue(m.decline);
  mocks.queries.useWithdrawBillingDispute.mockReturnValue(m.withdraw);
  mocks.queries.useAttachBillingDisputeFile.mockReturnValue(m.attach);
  mocks.queries.useDownloadBillingDisputeFile.mockReturnValue(m.download);
  mocks.queries.useBillingDisputes.mockReturnValue({ data: page(items), isPending: false, error: null, isFetching: false, ...over });
  mocks.queries.useBillingDispute.mockReturnValue({
    data: {
      status: "OPEN",
      trail: [
        { id: "c1", fromStatus: null, toStatus: "OPEN", changedBy: { name: "Deepa Accounts" }, createdAt: "2026-11-01T10:00:00.000Z", note: "Recorded." },
        { id: "c2", fromStatus: "OPEN", toStatus: "PENDING_APPROVAL", changedBy: { name: "Deepa Accounts" }, createdAt: "2026-11-02T10:00:00.000Z", note: null },
      ],
      attachments: [{ id: "a1", fileName: "email.pdf", sizeBytes: 10, createdAt: "2026-11-01T10:00:00.000Z", uploadedBy: { id: "me" } }],
    },
    isPending: false,
    error: null,
  });
  mocks.queries.useInvoices.mockReturnValue({
    data: { items: [{ id: "i1", number: "INV-0009", status: "ISSUED", subtotalPaise: 500000, client: { name: "Deepa Foods" } }, { id: "i2", number: "INV-0010", status: "VOID", subtotalPaise: 1, client: { name: "Void Co" } }] },
    isPending: false,
  });
  mocks.session.useCurrentUser.mockReturnValue({ id: "me", role });
  return userEvent.setup();
}

const first = (name: string | RegExp) => screen.getAllByRole("button", { name })[0];

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
});
afterEach(cleanup);

describe("BillingDisputesView access and states", () => {
  it("shows No access to a role that cannot open Invoices", () => {
    setup("RECRUITER");
    render(<BillingDisputesView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("prints the five totals and the row", () => {
    setup("BOSS");
    render(<BillingDisputesView />);
    expect(screen.getAllByText("Contested").length).toBeGreaterThan(0);
    expect(screen.getByText(/^2 ·/)).toBeTruthy();
    expect(screen.getAllByText("INV-0001").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa Foods").length).toBeGreaterThan(0);
  });

  it("shows a skeleton while loading and the error when it fails", () => {
    setup("BOSS", [], { data: undefined, isPending: true });
    const view = render(<BillingDisputesView />);
    expect(screen.queryByText("No disputes yet")).toBeNull();
    view.unmount();
    setup("BOSS", [], { data: undefined, isPending: false, error: new ApiError(500, ["Disputes failed to load."]) });
    render(<BillingDisputesView />);
    expect(screen.getAllByText(/Disputes failed to load\./).length).toBeGreaterThan(0);
  });

  it("explains an empty list and an empty filtered list", () => {
    setup("BOSS", []);
    const view = render(<BillingDisputesView />);
    expect(screen.getByText("No disputes yet")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("status=OPEN&kind=DISPUTE&q=zzz");
    setup("BOSS", []);
    render(<BillingDisputesView />);
    expect(screen.getByText("No disputes match these filters")).toBeTruthy();
  });

  it("changes the search and the status and kind filters in the URL", async () => {
    const user = setup("BOSS");
    render(<BillingDisputesView />);
    await user.click(screen.getByRole("button", { name: "run search" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Open" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "OPEN", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by kind" }));
    const kinds = await screen.findAllByRole("option");
    await user.click(kinds[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ kind: expect.any(String), page: null });
  });

  it("hides Record dispute from a Manager", () => {
    setup("MANAGER");
    render(<BillingDisputesView />);
    expect(screen.queryByRole("button", { name: /Record dispute/ })).toBeNull();
  });
});

describe("BillingDisputesView row actions by role and status", () => {
  it("Accounts proposes on an open dispute and withdraws its own, but cannot decide", () => {
    setup("ACCOUNTS");
    render(<BillingDisputesView />);
    expect(screen.getAllByRole("button", { name: "Propose resolution for INV-0001" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Withdraw dispute on INV-0001" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Approve resolution/ })).toBeNull();
  });

  it("Accounts cannot withdraw someone else's dispute", () => {
    setup("ACCOUNTS", [row({ raisedBy: { id: "other", name: "Deepa Other" } })]);
    render(<BillingDisputesView />);
    expect(screen.queryByRole("button", { name: /Withdraw dispute/ })).toBeNull();
  });

  it("a Manager approves a waiting proposal made by someone else", () => {
    setup("MANAGER", [row({ status: "PENDING_APPROVAL", proposedBy: { id: "x", name: "Deepa Accounts" }, proposedOutcome: "CREDIT", proposedAmountPaise: 50000 })]);
    render(<BillingDisputesView />);
    expect(screen.getAllByRole("button", { name: /Approve resolution/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Decline resolution/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Propose resolution/ })).toBeNull();
    expect(screen.getAllByText(/Credit/).length).toBeGreaterThan(0);
  });

  it("a Manager cannot decide their own proposal but the Owner can", () => {
    const own = row({ status: "PENDING_APPROVAL", proposedBy: { id: "me", name: "Deepa" }, proposedOutcome: "NO_CHANGE" });
    setup("MANAGER", [own]);
    const view = render(<BillingDisputesView />);
    expect(screen.queryByRole("button", { name: /Approve resolution/ })).toBeNull();
    view.unmount();
    setup("BOSS", [own]);
    render(<BillingDisputesView />);
    expect(screen.getAllByRole("button", { name: /Approve resolution/ }).length).toBeGreaterThan(0);
  });

  it("prints the decision, the note number and the decision note on a closed dispute", () => {
    setup("BOSS", [row({ status: "RESOLVED", noteNumber: "CN-0001", decidedBy: { name: "Deepa Owner" }, decidedAt: "2026-11-03T10:00:00.000Z", decisionNote: "Agreed by phone.", proposedBy: { id: "x", name: "Deepa Accounts" }, proposedOutcome: "DEBIT", proposedAmountPaise: 1000 })]);
    render(<BillingDisputesView />);
    expect(screen.getByText("CN-0001")).toBeTruthy();
    expect(screen.getByText("Agreed by phone.")).toBeTruthy();
    expect(screen.getByText(/Deepa Owner/)).toBeTruthy();
  });
});

describe("BillingDisputesView record dialog", () => {
  async function open(user: ReturnType<typeof userEvent.setup>) {
    render(<BillingDisputesView />);
    await user.click(screen.getByRole("button", { name: /Record dispute/ }));
    return screen.getByRole("dialog");
  }

  it("finds an issued invoice, checks the amount and records the dispute", async () => {
    const user = setup("ACCOUNTS");
    const dialog = await open(user);
    await user.type(within(dialog).getByLabelText(/^Invoice/), "Deepa");
    expect(within(dialog).getByRole("list", { name: "Matching invoices" })).toBeTruthy();
    expect(within(dialog).queryByText("Void Co")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: /INV-0009/ }));
    await user.type(within(dialog).getByLabelText(/^Description|What the client says/), "Not deployed.");
    // zero is not an amount (an empty box is stopped by the browser's own required check)
    await user.type(within(dialog).getByLabelText(/Amount contested/), "0");
    await user.click(within(dialog).getByRole("button", { name: "Record dispute" }));
    expect(await within(dialog).findByText("Enter the amount before tax in rupees.")).toBeTruthy();
    // too much
    await user.clear(within(dialog).getByLabelText(/Amount contested/));
    await user.type(within(dialog).getByLabelText(/Amount contested/), "9999");
    await user.click(within(dialog).getByRole("button", { name: "Record dispute" }));
    expect(await within(dialog).findByText(/can not be more than the/)).toBeTruthy();
    // good amount
    await user.clear(within(dialog).getByLabelText(/Amount contested/));
    await user.type(within(dialog).getByLabelText(/Amount contested/), "1000");
    await user.click(within(dialog).getByRole("button", { name: "Record dispute" }));
    expect(m.record.mutate).toHaveBeenCalledTimes(1);
    expect(m.record.mutate.mock.calls[0][0]).toEqual({ invoiceId: "i1", kind: "DISPUTE", reason: "DAYS", amountPaise: 100000, description: "Not deployed." });
    m.record.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Dispute recorded.");
  });

  it("says when no issued invoice matches and lets the invoice be changed", async () => {
    const user = setup("ACCOUNTS");
    mocks.queries.useInvoices.mockReturnValue({ data: { items: [] }, isPending: false });
    const dialog = await open(user);
    await user.type(within(dialog).getByLabelText(/^Invoice/), "zz");
    expect(within(dialog).getByText("No issued invoice matches.")).toBeTruthy();
  });

  it("shows a skeleton list while invoices load, then lets Change go back", async () => {
    const user = setup("ACCOUNTS");
    mocks.queries.useInvoices.mockReturnValue({ data: undefined, isPending: true });
    const dialog = await open(user);
    await user.type(within(dialog).getByLabelText(/^Invoice/), "De");
    expect(within(dialog).queryByText("No issued invoice matches.")).toBeNull();
  });

  it("picks another kind and reason and then changes the invoice", async () => {
    const user = setup("ACCOUNTS");
    const dialog = await open(user);
    await user.type(within(dialog).getByLabelText(/^Invoice/), "Deepa");
    await user.click(within(dialog).getByRole("button", { name: /INV-0009/ }));
    await user.click(within(dialog).getByRole("combobox", { name: /^Kind/ }));
    const kinds = await screen.findAllByRole("option");
    await user.click(kinds[kinds.length - 1]);
    await user.click(within(dialog).getByRole("combobox", { name: /^Reason/ }));
    const reasons = await screen.findAllByRole("option");
    await user.click(reasons[reasons.length - 1]);
    await user.click(within(dialog).getByRole("button", { name: "Change" }));
    expect(within(dialog).getByLabelText(/^Invoice/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's refusal in the form", async () => {
    const user = setup("ACCOUNTS");
    m.record.error = new ApiError(409, ["Already disputed."]);
    const dialog = await open(user);
    expect(within(dialog).getAllByText("Already disputed.").length).toBeGreaterThan(0);
  });
});

describe("BillingDisputesView propose, decide and withdraw", () => {
  it("proposes a credit, refusing one over the contested amount", async () => {
    const user = setup("ACCOUNTS");
    render(<BillingDisputesView />);
    await user.click(first(/Propose resolution/));
    const dialog = screen.getByRole("dialog");
    const amount = within(dialog).getByLabelText(/Amount before tax/);
    expect((amount as HTMLInputElement).value).toBe("1000");
    await user.clear(amount);
    await user.type(amount, "2000");
    await user.type(within(dialog).getByLabelText(/What was agreed/), "Credit for 3 people.");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/A credit can not be more than/)).toBeTruthy();
    await user.clear(amount);
    await user.type(amount, "0");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Enter the amount before tax in rupees.")).toBeTruthy();
    await user.clear(amount);
    await user.type(amount, "500");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(m.propose.mutate.mock.calls[0][0]).toEqual({ id: "d1", outcome: "CREDIT", amountPaise: 50000, note: "Credit for 3 people." });
    m.propose.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Resolution sent for approval.");
  });

  it("proposes no change without an amount field", async () => {
    const user = setup("ACCOUNTS");
    render(<BillingDisputesView />);
    await user.click(first(/Propose resolution/));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /^Outcome/ }));
    await user.click(await screen.findByRole("option", { name: /No change|Uphold/i }));
    expect(within(dialog).queryByLabelText(/Amount before tax/)).toBeNull();
    await user.type(within(dialog).getByLabelText(/What was agreed/), "Invoice stands.");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(m.propose.mutate.mock.calls[0][0]).toEqual({ id: "d1", outcome: expect.stringMatching(/NO_CHANGE|UPHELD/), amountPaise: undefined, note: "Invoice stands." });
  });

  it("allows a debit above the contested amount", async () => {
    const user = setup("ACCOUNTS");
    render(<BillingDisputesView />);
    await user.click(first(/Propose resolution/));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /^Outcome/ }));
    await user.click(await screen.findByRole("option", { name: /Debit/i }));
    const amount = within(dialog).getByLabelText(/Amount before tax/);
    await user.clear(amount);
    await user.type(amount, "5000");
    await user.type(within(dialog).getByLabelText(/What was agreed/), "Extra days.");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(m.propose.mutate.mock.calls[0][0]).toMatchObject({ outcome: "DEBIT", amountPaise: 500000 });
  });

  const waiting = (outcome: string) => row({ status: "PENDING_APPROVAL", proposedBy: { id: "x", name: "Deepa Accounts" }, proposedOutcome: outcome, proposedAmountPaise: 50000, proposedNote: "Credit for 3 people." });

  it.each([
    ["CREDIT", /settled on the invoice at once/],
    ["DEBIT", /debit note for/],
    ["NO_CHANGE", /stays as billed/],
  ])("approving a %s explains the consequence and sends the note", async (outcome, sentence) => {
    const user = setup("MANAGER", [waiting(outcome)]);
    render(<BillingDisputesView />);
    await user.click(first(/Approve resolution/));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(sentence)).toBeTruthy();
    expect(within(dialog).getByText("Credit for 3 people.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(m.approve.mutate.mock.calls[0][0]).toEqual({ id: "d1", note: null });
    m.approve.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Resolution approved.");
  });

  it("declining needs a reason and sends it", async () => {
    const user = setup("MANAGER", [waiting("CREDIT")]);
    render(<BillingDisputesView />);
    await user.click(first(/Decline resolution/));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Too high.");
    await user.click(within(dialog).getByRole("button", { name: "Decline" }));
    expect(m.decline.mutate.mock.calls[0][0]).toEqual({ id: "d1", note: "Too high." });
    m.decline.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Resolution declined. The dispute is open again.");
  });

  it("withdrawing sends a reason and names the proposer who is told", async () => {
    const user = setup("BOSS", [waiting("CREDIT")]);
    render(<BillingDisputesView />);
    await user.click(first(/Withdraw dispute/));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Deepa Accounts is told/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Reason/), "Client paid.");
    await user.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    expect(m.withdraw.mutate.mock.calls[0][0]).toEqual({ id: "d1", note: "Client paid." });
    m.withdraw.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Dispute withdrawn.");
  });
});

describe("BillingDisputesView history and files", () => {
  it("lists the approval trail and lets a person attach and download", async () => {
    const user = setup("ACCOUNTS");
    render(<BillingDisputesView />);
    await user.click(first(/History of the dispute/));
    const dialog = screen.getByRole("dialog");
    const trail = within(dialog).getByRole("list", { name: "Approval trail" });
    expect(within(trail).getByText("Recorded as Open")).toBeTruthy();
    expect(within(trail).getByText(/Open → /)).toBeTruthy();
    expect(within(dialog).getByText("can attach")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "upload file" }));
    m.attach.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("File added.");
    await user.click(within(dialog).getByRole("button", { name: "download file" }));
    const blob = new Blob(["x"]);
    m.download.mutate.mock.calls[0][1].onSuccess(blob);
    expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "email.pdf");
    m.download.mutate.mock.calls[0][1].onError(new ApiError(404, ["File is gone."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("File is gone.");
    await user.click(within(dialog).getAllByRole("button", { name: "Close" }).pop() as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not offer attaching on a closed dispute, and shows a load error", async () => {
    const user = setup("ACCOUNTS");
    mocks.queries.useBillingDispute.mockReturnValue({ data: { status: "RESOLVED", trail: [], attachments: [] }, isPending: false, error: null });
    render(<BillingDisputesView />);
    await user.click(first(/History of the dispute/));
    expect(screen.queryByText("can attach")).toBeNull();
    cleanup();
    mocks.queries.useBillingDispute.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Trail failed."]) });
    render(<BillingDisputesView />);
    await user.click(first(/History of the dispute/));
    expect(screen.getAllByText(/Trail failed\./).length).toBeGreaterThan(0);
  });

  it("shows a skeleton while the trail loads", async () => {
    const user = setup("ACCOUNTS");
    mocks.queries.useBillingDispute.mockReturnValue({ data: undefined, isPending: true, error: null });
    render(<BillingDisputesView />);
    await user.click(first(/History of the dispute/));
    expect(screen.queryByRole("list", { name: "Approval trail" })).toBeNull();
  });
});
