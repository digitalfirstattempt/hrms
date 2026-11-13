// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RaiseInvoiceSheet } from "./raise-invoice-sheet";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  joinings: vi.fn(),
  eligibility: vi.fn(),
  raise: undefined as unknown,
  draft: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({
  useBillableJoinings: mocks.joinings,
  useInvoiceEligibility: mocks.eligibility,
  useRaiseInvoice: () => mocks.raise,
  useCreateInvoiceDraft: () => mocks.draft,
}));
vi.mock("./eligibility-panel", () => ({
  EligibilityPanel: ({ body, reason, onReason }: { body: unknown; reason: string; onReason: (r: string) => void }) =>
    body ? (
      <div>
        <p>eligibility body {JSON.stringify(body)}</p>
        <input aria-label="override reason" value={reason} onChange={(e) => onReason(e.target.value)} />
      </div>
    ) : null,
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

let raise: Mutation;
let draft: Mutation;

const joining = (over: Record<string, unknown> = {}) => ({
  submissionId: "s1",
  joiningId: "j1",
  candidate: { name: "Deepa One" },
  requirement: { title: "Cook" },
  client: { id: "c1", name: "Deepa Foods", billingDays: 30, creditDays: null },
  feeModel: "PER_JOINING",
  feePaise: 8350000,
  selectedOn: null,
  joiningDate: "2026-09-01",
  billableFrom: "2026-10-01",
  blockedReason: null,
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 8, gstRatePercent: 18, defaultDueDays: 15, ...over }, isPending: false, error: null });
const eligible = (over: Record<string, unknown> = {}) => ({ data: { blocked: false, needsOverride: false, canOverride: false, ...over } });

const open = (props: Partial<{ settingsMissing: boolean; onRaised: (i: unknown) => void; onOpenChange: (o: boolean) => void }> = {}) =>
  render(<RaiseInvoiceSheet open settingsMissing={props.settingsMissing ?? false} onOpenChange={props.onOpenChange ?? vi.fn()} onRaised={(props.onRaised ?? vi.fn()) as never} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  raise = mut();
  draft = mut();
  mocks.raise = raise;
  mocks.draft = draft;
  mocks.joinings.mockReturnValue(page([joining(), joining({ submissionId: "s2", joiningId: "j2", candidate: { name: "Deepa Two" }, feePaise: 1650000 })]));
  mocks.eligibility.mockReturnValue(eligible());
});
afterEach(cleanup);

describe("RaiseInvoiceSheet list", () => {
  it("renders nothing while closed", () => {
    render(<RaiseInvoiceSheet open={false} settingsMissing={false} onOpenChange={vi.fn()} onRaised={vi.fn()} />);
    expect(screen.queryByText("Ready to invoice")).toBeNull();
  });

  it("lists joinings with job, client, joined day, billable-from day and fee in INR", () => {
    open();
    expect(screen.getByText("Deepa One")).toBeTruthy();
    expect(screen.getAllByText("Cook · Deepa Foods")).toHaveLength(2);
    expect(screen.getAllByText(/Joined 1 Sep\w* 2026, billable from 1 Oct 2026/)).toHaveLength(2);
    expect(screen.getByText("₹83,500")).toBeTruthy();
    expect(mocks.joinings).toHaveBeenCalledWith({ q: undefined, clientId: undefined, page: 1, pageSize: 8 }, true);
  });

  it("words a per-selection candidate as Selected on the selection day and leaves out billable-from without billing days", () => {
    mocks.joinings.mockReturnValue(page([joining({ feeModel: "PER_SELECTION", selectedOn: "2026-09-05", client: { id: "c1", name: "Deepa Foods", billingDays: 0, creditDays: null } })]));
    open();
    expect(screen.getByText(/Selected 5 Sep\w* 2026/)).toBeTruthy();
    expect(screen.queryByText(/billable from/)).toBeNull();
  });

  it("shows why a candidate cannot be billed and disables it; one without a fee shows no amount", () => {
    mocks.joinings.mockReturnValue(page([joining({ blockedReason: "Fee terms are not agreed.", feePaise: null })]));
    open();
    expect(screen.getByText("Fee terms are not agreed.")).toBeTruthy();
    expect(screen.getByRole("checkbox").hasAttribute("disabled")).toBe(true);
  });

  it("shows loading, an error, and the empty text for no data and for a search with no match", async () => {
    const user = userEvent.setup();
    mocks.joinings.mockReturnValue({ data: undefined, isPending: true, error: null });
    let view = open();
    expect(screen.getByText("Loading…")).toBeTruthy();
    view.unmount();
    mocks.joinings.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Joinings failed."]) });
    view = open();
    expect(screen.getByText("Joinings failed.")).toBeTruthy();
    view.unmount();
    mocks.joinings.mockReturnValue(page([]));
    view = open();
    expect(screen.getByText(/Nothing to invoice\./)).toBeTruthy();
    await user.type(screen.getByLabelText("Search candidates to bill"), "zzz");
    expect(await screen.findByText(/Nothing to invoice for this search\./)).toBeTruthy();
  });

  it("pages the list", async () => {
    const user = userEvent.setup();
    mocks.joinings.mockReturnValue(page([joining()], { total: 20 }));
    open();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.joinings).toHaveBeenLastCalledWith({ q: undefined, clientId: undefined, page: 2, pageSize: 8 }, true);
  });

  it("warns that the GST details are missing and keeps Raise off", () => {
    open({ settingsMissing: true });
    expect(screen.getByText(/GSTIN and state are not set yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
  });
});

describe("RaiseInvoiceSheet choosing and raising", () => {
  it("starts with nothing chosen and both buttons off", () => {
    open();
    expect(screen.getByText(/0 candidates chosen · subtotal/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /Save as draft/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Leave the due date empty for 15 days/)).toBeTruthy();
  });

  it("adds up the fees of the ticked candidates and narrows the list to their client", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByText(/1 candidate chosen · subtotal/)).toBeTruthy();
    expect(screen.getAllByText("₹83,500").length).toBeGreaterThan(0);
    expect(screen.getByText("Showing Deepa Foods only. Clear the selection to bill another client.")).toBeTruthy();
    expect(screen.getByLabelText("Search candidates to bill").getAttribute("placeholder")).toBe("Search Deepa Foods");
    expect(mocks.joinings).toHaveBeenLastCalledWith({ q: undefined, clientId: "c1", page: 1, pageSize: 8 }, true);
    await user.click(screen.getAllByRole("checkbox")[1]);
    expect(screen.getByText(/2 candidates chosen · subtotal/)).toBeTruthy();
    expect(screen.getByText("₹1,00,000")).toBeTruthy();
    expect(screen.getByText("18% GST is added when you raise it: CGST + SGST in the same state as First Attempt, IGST otherwise.")).toBeTruthy();
  });

  it("unticking removes it, and Clear selection empties the choice", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByText(/0 candidates chosen/)).toBeTruthy();
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.getByText(/0 candidates chosen/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
  });

  it("uses the client's credit days in the due-date hint", async () => {
    const user = userEvent.setup();
    mocks.joinings.mockReturnValue(page([joining({ client: { id: "c1", name: "Deepa Foods", billingDays: 30, creditDays: 45 } })]));
    open();
    await user.click(screen.getByRole("checkbox"));
    expect(screen.getByText(/Leave the due date empty for 45 days after the invoice date \(Deepa Foods's credit days\)/)).toBeTruthy();
  });

  it("falls back to 'the default number of' days while the page is loading", () => {
    mocks.joinings.mockReturnValue({ data: undefined, isPending: true, error: null });
    open();
    expect(screen.getByText(/the default number of days/)).toBeTruthy();
    expect(screen.getByText("GST is added when you raise it: CGST + SGST in the same state as First Attempt, IGST otherwise.")).toBeTruthy();
  });

  it("asks the eligibility check for joining ids of a per-joining client, and submission ids for a per-selection one", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(mocks.eligibility).toHaveBeenLastCalledWith({ clientId: "c1", joiningIds: ["j1"] });
    cleanup();
    mocks.joinings.mockReturnValue(page([joining({ feeModel: "PER_SELECTION", joiningId: null })]));
    open();
    await user.click(screen.getByRole("checkbox"));
    expect(mocks.eligibility).toHaveBeenLastCalledWith({ clientId: "c1", submissionIds: ["s1"] });
  });

  it("raises with the exact body, then toasts, reports the invoice and closes", async () => {
    const user = userEvent.setup();
    const onRaised = vi.fn();
    const onOpenChange = vi.fn();
    open({ onRaised, onOpenChange });
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.type(screen.getByLabelText("Due date"), "2026-11-20");
    await user.type(screen.getByLabelText("Notes on the invoice"), "PO 77");
    await user.click(screen.getByRole("button", { name: /Raise invoice/ }));
    expect(raise.mutate).toHaveBeenCalledWith(
      { clientId: "c1", joiningIds: ["j1"], overrideReason: null, invoiceDate: "2026-10-12", dueDate: "2026-11-20", notes: "PO 77" },
      expect.any(Object),
    );
    const invoice = { id: "i1", number: "INV/26-27/0004", client: { name: "Deepa Foods" } };
    (raise.mutate.mock.calls[0]?.[1] as Options).onSuccess?.(invoice);
    expect(mocks.toast.success).toHaveBeenCalledWith("INV/26-27/0004 raised for Deepa Foods.");
    expect(onRaised).toHaveBeenCalledWith(invoice);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends null for an empty due date and notes", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.click(screen.getByRole("button", { name: /Raise invoice/ }));
    expect(raise.mutate).toHaveBeenCalledWith(expect.objectContaining({ dueDate: null, notes: null }), expect.any(Object));
  });

  it("saves a draft instead, with the dates and notes and no override, and tells where to submit it", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open({ onOpenChange });
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.type(screen.getByLabelText("Notes on the invoice"), "Draft note");
    await user.click(screen.getByRole("button", { name: /Save as draft/ }));
    expect(raise.mutate).not.toHaveBeenCalled();
    expect(draft.mutate).toHaveBeenCalledWith({ clientId: "c1", joiningIds: ["j1"], invoiceDate: "2026-10-12", dueDate: null, notes: "Draft note" }, expect.any(Object));
    (draft.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Draft saved for Deepa Foods. Submit it from Drafts.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps Raise off while the eligibility result is missing or blocked", async () => {
    const user = userEvent.setup();
    mocks.eligibility.mockReturnValue({ data: undefined });
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
    cleanup();
    mocks.eligibility.mockReturnValue(eligible({ blocked: true }));
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
  });

  it("the Owner must give a reason before raising past a soft failure, and it is sent", async () => {
    const user = userEvent.setup();
    mocks.eligibility.mockReturnValue(eligible({ needsOverride: true, canOverride: true }));
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("override reason"), "   ");
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("override reason"), " Client insisted ");
    await user.click(screen.getByRole("button", { name: /Raise invoice/ }));
    expect(raise.mutate).toHaveBeenCalledWith(expect.objectContaining({ overrideReason: "Client insisted" }), expect.any(Object));
  });

  it("Accounts cannot raise past a soft failure at all", async () => {
    const user = userEvent.setup();
    mocks.eligibility.mockReturnValue(eligible({ needsOverride: true, canOverride: false }));
    open();
    await user.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByRole("button", { name: /Raise invoice/ }).hasAttribute("disabled")).toBe(true);
  });

  it("shows the API's 409 for a raise and for a draft, and busy labels", async () => {
    const user = userEvent.setup();
    raise.error = new ApiError(409, ["Approval is required first."]);
    raise.isPending = true;
    open();
    expect(screen.getByText("Approval is required first.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Raising…/ })).toBeTruthy();
    cleanup();
    raise.error = null;
    raise.isPending = false;
    draft.error = new ApiError(422, ["Nothing to draft."]);
    draft.isPending = true;
    open();
    expect(screen.getByText("Nothing to draft.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Saving…/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
  });

  it("Cancel closes the sheet", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open({ onOpenChange });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
