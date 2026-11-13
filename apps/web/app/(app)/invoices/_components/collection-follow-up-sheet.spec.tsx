// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FollowUpSheet } from "./collection-follow-up-sheet";
import type { CollectionRow } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  queries: {
    useCloseCommitment: vi.fn(),
    useCollectionEscalations: vi.fn(),
    useCommitments: vi.fn(),
    useRaiseCollectionEscalation: vi.fn(),
    useRecordCommitment: vi.fn(),
    useResolveCollectionEscalation: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/invoice-email-dialog", () => ({
  InvoiceEmailDialog: ({ invoice }: { invoice: { number: string } | null }) => (invoice ? <p>reminder dialog {invoice.number}</p> : null),
}));

let close: Mutation;
let raise: Mutation;
let record: Mutation;
let resolve: Mutation;

const row = (over: Record<string, unknown> = {}) =>
  ({
    invoiceId: "i1",
    number: "INV-0001",
    clientName: "Deepa Foods",
    dueDate: "2026-10-01",
    standing: "OVERDUE",
    daysOverdue: 43,
    totalPaise: 1000000,
    outstandingPaise: 400000,
    debitOwedPaise: 0,
    disputed: false,
    reminders: { count: 0, lastAt: null },
    commitment: null,
    escalation: null,
    ...over,
  }) as unknown as CollectionRow;

const commitment = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  status: "OPEN",
  missed: false,
  amountPaise: 300000,
  promisedOn: "2026-11-20",
  note: "Payment run Friday.",
  createdBy: { name: "Deepa Accounts" },
  createdAt: "2026-11-01T10:00:00.000Z",
  closedBy: null,
  closedAt: null,
  closeNote: null,
  ...over,
});
const escalation = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  status: "OPEN",
  note: "Two promises broken.",
  raisedBy: { name: "Deepa Accounts" },
  createdAt: "2026-11-02T10:00:00.000Z",
  resolvedBy: null,
  resolvedAt: null,
  resolutionNote: null,
  ...over,
});
const list = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 5, ...extra }, isPending: false, error: null });

function setup(opts: { commitments?: unknown; escalations?: unknown } = {}) {
  close = mut();
  raise = mut();
  record = mut();
  resolve = mut();
  mocks.queries.useCloseCommitment.mockReturnValue(close);
  mocks.queries.useRaiseCollectionEscalation.mockReturnValue(raise);
  mocks.queries.useRecordCommitment.mockReturnValue(record);
  mocks.queries.useResolveCollectionEscalation.mockReturnValue(resolve);
  mocks.queries.useCommitments.mockReturnValue(opts.commitments ?? list([]));
  mocks.queries.useCollectionEscalations.mockReturnValue(opts.escalations ?? list([]));
  return userEvent.setup();
}

const onOpenChange = vi.fn();
const show = (r: CollectionRow | null, canWrite = true, canResolve = true) => render(<FollowUpSheet row={r} canWrite={canWrite} canResolve={canResolve} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T12:00:00.000Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FollowUpSheet header and reminders", () => {
  it("renders nothing without a row", () => {
    setup();
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prints the client, days overdue and what is owed", () => {
    setup();
    show(row());
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText(/43 days overdue/)).toBeTruthy();
    expect(screen.getByText(/Invoice still owed of/)).toBeTruthy();
  });

  it("says one day overdue in the singular and names a non-overdue standing", () => {
    setup();
    const a = show(row({ daysOverdue: 1 }));
    expect(screen.getByText(/1 day overdue/)).toBeTruthy();
    a.unmount();
    show(row({ standing: "PART_PAID" }));
    expect(screen.getByText(/close what is still open/)).toBeTruthy();
  });

  it("adds the debit note owed", () => {
    setup();
    show(row({ debitOwedPaise: 50000 }));
    expect(screen.getByText(/debit note, .* in all\. A promise covers the invoice amount only\./)).toBeTruthy();
  });

  it("describes the reminders sent and sends one", async () => {
    const user = setup();
    show(row({ reminders: { count: 2, lastAt: "2026-11-05T10:00:00.000Z" } }));
    expect(screen.getByText(/2 sent, the last on /)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Send reminder/ }));
    expect(screen.getByText("reminder dialog INV-0001")).toBeTruthy();
  });

  it("says a reminder count with no date, and none yet", () => {
    setup();
    const a = show(row({ reminders: { count: 1, lastAt: null } }));
    expect(screen.getByText("1 sent.")).toBeTruthy();
    a.unmount();
    show(row());
    expect(screen.getByText("No reminder sent yet.")).toBeTruthy();
  });

  it("a disputed invoice pauses reminders and escalation", () => {
    setup();
    show(row({ disputed: true }));
    expect(screen.getByText(/Reminders and escalations are paused/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send reminder/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Escalate/ })).toBeNull();
  });

  it("a reader gets no write buttons", () => {
    setup();
    show(row(), false, false);
    expect(screen.queryByRole("button", { name: /Send reminder|Record commitment|Escalate/ })).toBeNull();
    expect(screen.getByText("No commitments.")).toBeTruthy();
    expect(screen.getByText("Not escalated.")).toBeTruthy();
  });

  it("a part-paid invoice offers no reminder, commitment or escalation", () => {
    setup();
    show(row({ standing: "PART_PAID" }));
    expect(screen.queryByRole("button", { name: /Send reminder|Record commitment|Escalate/ })).toBeNull();
  });
});

describe("FollowUpSheet commitments", () => {
  it("records a commitment with the owed amount as the default", async () => {
    const user = setup();
    show(row());
    expect(screen.getByText(/No commitment yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Record commitment" }));
    const form = screen.getByRole("form", { name: "Record commitment" });
    expect((within(form).getByLabelText(/^Promised amount/) as HTMLInputElement).value).toBe("4000");
    expect((within(form).getByLabelText(/^Promised by/) as HTMLInputElement).value).toBe("2026-11-13");
    await user.type(within(form).getByLabelText("Note"), "Spoke to accounts.");
    await user.click(within(form).getByRole("button", { name: "Record commitment" }));
    const [body, opts] = record.mutate.mock.calls[0];
    expect(body).toEqual({ amountPaise: 400000, promisedOn: "2026-11-13", note: "Spoke to accounts." });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Commitment recorded.");
  });

  it("sends an empty note as null and refuses a zero amount", async () => {
    const user = setup();
    show(row());
    await user.click(screen.getByRole("button", { name: "Record commitment" }));
    const form = screen.getByRole("form", { name: "Record commitment" });
    const amount = within(form).getByLabelText(/^Promised amount/);
    await user.clear(amount);
    await user.type(amount, "0");
    await user.click(within(form).getByRole("button", { name: "Record commitment" }));
    expect(await within(form).findByText("Enter the promised amount in rupees.")).toBeTruthy();
    await user.clear(amount);
    await user.type(amount, "100");
    await user.click(within(form).getByRole("button", { name: "Record commitment" }));
    expect(record.mutate.mock.calls[0][0].note).toBeNull();
  });

  it("cancels the record form and shows the API's refusal", async () => {
    const user = setup();
    record.error = new ApiError(409, ["A commitment is already open."]);
    show(row());
    await user.click(screen.getByRole("button", { name: "Record commitment" }));
    const form = screen.getByRole("form", { name: "Record commitment" });
    expect(within(form).getAllByText("A commitment is already open.").length).toBeGreaterThan(0);
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Record commitment" })).toBeNull();
  });

  it("hides Record commitment while one is open", () => {
    setup();
    show(row({ commitment: { id: "m1" } }));
    expect(screen.queryByRole("button", { name: "Record commitment" })).toBeNull();
  });

  it("lists commitments, with Missed shown over the status", () => {
    setup({ commitments: list([commitment({ missed: true }), commitment({ id: "m2", status: "KEPT", closedBy: { name: "Deepa Owner" }, closedAt: "2026-11-12T10:00:00.000Z", closeNote: "Paid in full." })]) });
    show(row());
    expect(screen.getByText("Missed")).toBeTruthy();
    expect(screen.getByText("Paid in full.")).toBeTruthy();
    expect(screen.getByText(/Closed as kept by Deepa Owner/i)).toBeTruthy();
    expect(screen.getAllByText("Payment run Friday.").length).toBe(2);
  });

  it("closes an open commitment as kept", async () => {
    const user = setup({ commitments: list([commitment()]) });
    show(row());
    await user.click(within(screen.getByRole("region", { name: "Payment commitments" })).getByRole("button", { name: "Close" }));
    const form = screen.getByRole("form", { name: "Close commitment" });
    await user.type(within(form).getByLabelText("Note"), "Paid.");
    await user.click(within(form).getByRole("button", { name: "Close commitment" }));
    const [arg, opts] = close.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "m1", body: { outcome: "KEPT", note: "Paid." } });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Commitment closed.");
  });

  it("a missed promise defaults to broken, and the outcome can be changed", async () => {
    const user = setup({ commitments: list([commitment({ missed: true })]) });
    show(row());
    await user.click(within(screen.getByRole("region", { name: "Payment commitments" })).getByRole("button", { name: "Close" }));
    const form = screen.getByRole("form", { name: "Close commitment" });
    expect(within(form).getByRole("combobox", { name: /Outcome/ }).textContent).toMatch(/Broken/i);
    await user.click(within(form).getByRole("combobox", { name: /Outcome/ }));
    await user.click(await screen.findByRole("option", { name: /Kept/i }));
    await user.click(within(form).getByRole("button", { name: "Close commitment" }));
    expect(close.mutate.mock.calls[0][0].body).toEqual({ outcome: "KEPT", note: null });
  });

  it("cancels the close form", async () => {
    const user = setup({ commitments: list([commitment()]) });
    show(row());
    await user.click(within(screen.getByRole("region", { name: "Payment commitments" })).getByRole("button", { name: "Close" }));
    await user.click(within(screen.getByRole("form", { name: "Close commitment" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Close commitment" })).toBeNull();
  });

  it("a reader sees no Close button", () => {
    setup({ commitments: list([commitment()]) });
    show(row(), false, false);
    expect(within(screen.getByRole("region", { name: "Payment commitments" })).queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("shows loading and error states, and pages past one page", async () => {
    const user = setup({ commitments: { data: undefined, isPending: true, error: null } });
    const a = show(row());
    a.unmount();
    setup({ commitments: { data: undefined, isPending: false, error: new ApiError(500, ["Commitments failed."]) } });
    const b = show(row());
    expect(screen.getByText(/Commitments failed\./)).toBeTruthy();
    b.unmount();
    setup({ commitments: list([commitment()], { total: 12 }) });
    show(row());
    await user.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(mocks.queries.useCommitments).toHaveBeenLastCalledWith("i1", 2);
  });
});

describe("FollowUpSheet escalations", () => {
  it("raises an escalation with a required note", async () => {
    const user = setup();
    show(row());
    expect(screen.getByText(/Not escalated\. Escalate when/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Escalate" }));
    const form = screen.getByRole("form", { name: "Raise escalation" });
    await user.type(within(form).getByLabelText(/^Why this needs attention/), "  Two broken promises.  ");
    await user.click(within(form).getByRole("button", { name: "Escalate" }));
    const [note, opts] = raise.mutate.mock.calls[0];
    expect(note).toBe("Two broken promises.");
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Escalation raised.");
  });

  it("cancels the raise form and shows the API's refusal", async () => {
    const user = setup();
    raise.error = new ApiError(409, ["Already escalated."]);
    show(row());
    await user.click(screen.getByRole("button", { name: "Escalate" }));
    const form = screen.getByRole("form", { name: "Raise escalation" });
    expect(within(form).getAllByText("Already escalated.").length).toBeGreaterThan(0);
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Raise escalation" })).toBeNull();
  });

  it("hides Escalate once one exists", () => {
    setup();
    show(row({ escalation: { id: "e1" } }));
    expect(screen.queryByRole("button", { name: "Escalate" })).toBeNull();
  });

  it("resolves an open escalation with a note", async () => {
    const user = setup({ escalations: list([escalation()]) });
    show(row());
    await user.click(screen.getByRole("button", { name: /Resolve/ }));
    const form = screen.getByRole("form", { name: "Resolve escalation" });
    await user.type(within(form).getByLabelText(/^Resolution note/), "Director released payment.");
    await user.click(within(form).getByRole("button", { name: "Resolve" }));
    const [arg, opts] = resolve.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "e1", note: "Director released payment." });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Escalation resolved.");
  });

  it("only those who may resolve see the button, and a resolved one shows its outcome", () => {
    setup({ escalations: list([escalation(), escalation({ id: "e2", status: "RESOLVED", resolvedBy: { name: "Deepa Owner" }, resolvedAt: "2026-11-10T10:00:00.000Z", resolutionNote: "All settled." })]) });
    show(row(), true, false);
    expect(screen.queryByRole("button", { name: /Resolve/ })).toBeNull();
    expect(screen.getByText("All settled.")).toBeTruthy();
    expect(screen.getByText(/Resolved by Deepa Owner/)).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
  });

  it("cancels the resolve form", async () => {
    const user = setup({ escalations: list([escalation()]) });
    show(row());
    await user.click(screen.getByRole("button", { name: /Resolve/ }));
    await user.click(within(screen.getByRole("form", { name: "Resolve escalation" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Resolve escalation" })).toBeNull();
  });

  it("shows loading, error and paging", async () => {
    const user = setup({ escalations: { data: undefined, isPending: true, error: null } });
    const a = show(row());
    a.unmount();
    setup({ escalations: { data: undefined, isPending: false, error: new ApiError(500, ["Escalations failed."]) } });
    const b = show(row());
    expect(screen.getByText(/Escalations failed\./)).toBeTruthy();
    b.unmount();
    setup({ escalations: list([escalation()], { total: 12 }) });
    show(row());
    await user.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(mocks.queries.useCollectionEscalations).toHaveBeenLastCalledWith("i1", 2);
  });
});
