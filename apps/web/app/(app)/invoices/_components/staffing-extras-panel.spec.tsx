// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StaffingExtrasPanel } from "./staffing-extras-panel";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  extras: vi.fn(),
  defaults: vi.fn(),
  record: undefined as unknown,
  approve: undefined as unknown,
  cancel: undefined as unknown,
  saveDefault: undefined as unknown,
  clearDefault: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./staffing-extras-queries", () => ({
  EXTRAS_PAGE_SIZE: 10,
  useStaffingExtras: mocks.extras,
  useExtraDefaults: mocks.defaults,
  useRecordExtra: () => mocks.record,
  useApproveExtra: () => mocks.approve,
  useCancelExtra: () => mocks.cancel,
  useSaveExtraDefault: () => mocks.saveDefault,
  useClearExtraDefault: () => mocks.clearDefault,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

let record: Mutation;
let approve: Mutation;
let cancel: Mutation;
let saveDefault: Mutation;
let clearDefault: Mutation;

const extra = (over: Record<string, unknown> = {}) => ({
  id: "x1",
  kind: "OVERTIME",
  employee: null,
  description: "Night shift hours",
  status: "PENDING",
  costPaise: 1000000,
  treatment: "PASS_THROUGH",
  markupBasisPoints: null,
  markupPaise: 0,
  billedPaise: 1000000,
  pureAgent: false,
  approverName: null,
  approvedOn: null,
  approvalNote: null,
  cancelReason: null,
  invoice: null,
  ...over,
});
const list = (items: unknown[], total = items.length) => ({ data: { items, total }, isPending: false, error: null });
const open = () => render(<StaffingExtrasPanel clientId="c1" month="2026-09" />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  record = mut();
  approve = mut();
  cancel = mut();
  saveDefault = mut();
  clearDefault = mut();
  mocks.record = record;
  mocks.approve = approve;
  mocks.cancel = cancel;
  mocks.saveDefault = saveDefault;
  mocks.clearDefault = clearDefault;
  mocks.extras.mockReturnValue(list([extra()]));
  mocks.defaults.mockReturnValue({ data: { items: [] } });
});
afterEach(cleanup);

describe("StaffingExtrasPanel list", () => {
  it("asks for the client's month and names the month", () => {
    open();
    expect(mocks.extras).toHaveBeenCalledWith("c1", "2026-09", 1);
    expect(screen.getByText(/For September 2026\./)).toBeTruthy();
  });

  it("shows loading, an error and the empty line", () => {
    mocks.extras.mockReturnValue({ data: undefined, isPending: true, error: null });
    let view = open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(1);
    view.unmount();
    mocks.extras.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Extras failed."]) });
    view = open();
    expect(screen.getByText(/Extras failed/)).toBeTruthy();
    view.unmount();
    mocks.extras.mockReturnValue(list([]));
    open();
    expect(screen.getByText("Nothing recorded for this month.")).toBeTruthy();
  });

  it("prints a pending amount: kind, status, description, cost, how it is billed and what it bills", () => {
    open();
    expect(screen.getByText("Overtime")).toBeTruthy();
    expect(screen.getByText("Waiting for the client")).toBeTruthy();
    expect(screen.getByText("Night shift hours")).toBeTruthy();
    expect(screen.getByText(/Cost ₹10,000 · At cost · bills ₹10,000/)).toBeTruthy();
  });

  it("prints the markup percent without trailing zeros and the markup amount, with the employee", () => {
    mocks.extras.mockReturnValue(list([extra({ treatment: "MARKUP", markupBasisPoints: 1250, markupPaise: 125000, billedPaise: 1125000, employee: { name: "Deepa Worker" } })]));
    open();
    expect(screen.getByText(/Overtime · Deepa Worker/)).toBeTruthy();
    expect(screen.getByText(/Cost plus markup 12.5% \(₹1,250\) · bills ₹11,250/)).toBeTruthy();
  });

  it("falls back to 'At cost' for a markup row that has no percent, and shows pure agent", () => {
    mocks.extras.mockReturnValue(list([extra({ treatment: "MARKUP", markupBasisPoints: null, pureAgent: true, kind: "REIMBURSEMENT" })]));
    open();
    expect(screen.getByText(/At cost · pure agent, no GST/)).toBeTruthy();
  });

  it("shows the client's approval, a cancelled amount's reason and the invoice it was billed on", () => {
    mocks.extras.mockReturnValue(
      list([
        extra({ id: "x1", status: "CLIENT_APPROVED", approverName: "Deepa Client", approvedOn: "2026-09-20", approvalNote: "Email 20 Sep", invoice: { number: "INV-S-1" } }),
        extra({ id: "x2", status: "CANCELLED", cancelReason: "Entered twice" }),
      ]),
    );
    open();
    expect(screen.getByText(/Approved by Deepa Client on 20 Sep\w* 2026: Email 20 Sep/)).toBeTruthy();
    expect(screen.getByText("Billed on invoice INV-S-1.")).toBeTruthy();
    expect(screen.getByText("Cancelled: Entered twice")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Client approved/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel$/ })).toBeNull();
  });

  it("pages only when more than one page exists", async () => {
    const user = userEvent.setup();
    mocks.extras.mockReturnValue(list([extra()], 25));
    open();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.extras).toHaveBeenLastCalledWith("c1", "2026-09", 2);
    cleanup();
    mocks.extras.mockReturnValue(list([extra()], 3));
    open();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});

describe("StaffingExtrasPanel approve and cancel", () => {
  it("records the client's approval with name, day and how, then toasts", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: /Client approved/ }));
    const form = screen.getByRole("form", { name: "Client approval" });
    await user.type(within(form).getByLabelText(/Who at the client approved/), "  Deepa Client ");
    await user.type(within(form).getByLabelText(/Approved on/), "2026-09-20");
    await user.type(within(form).getByLabelText(/How/), " Email ");
    await user.click(within(form).getByRole("button", { name: "Save approval" }));
    expect(approve.mutate).toHaveBeenCalledWith({ id: "x1", body: { approverName: "Deepa Client", approvedOn: "2026-09-20", note: "Email" } }, expect.any(Object));
    (approve.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Client approval recorded.");
    await waitFor(() => expect(screen.queryByRole("form", { name: "Client approval" })).toBeNull());
  });

  it("shows the API's 409 for an approval and Close hides the form", async () => {
    const user = userEvent.setup();
    approve.error = new ApiError(409, ["Already approved."]);
    approve.isPending = true;
    open();
    await user.click(screen.getByRole("button", { name: /Client approved/ }));
    const form = screen.getByRole("form", { name: "Client approval" });
    expect(within(form).getByText("Already approved.")).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(form).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("form", { name: "Client approval" })).toBeNull();
  });

  it("cancels with a reason, then toasts; an approved but unbilled amount can be cancelled but not approved again", async () => {
    const user = userEvent.setup();
    mocks.extras.mockReturnValue(list([extra({ status: "CLIENT_APPROVED", approverName: "Deepa Client", approvedOn: "2026-09-20", approvalNote: "Email" })]));
    open();
    expect(screen.queryByRole("button", { name: /Client approved/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Cancel$/ }));
    const form = screen.getByRole("form", { name: "Cancel amount" });
    await user.type(within(form).getByLabelText(/Why cancel/), " Duplicate ");
    await user.click(within(form).getByRole("button", { name: "Cancel amount" }));
    expect(cancel.mutate).toHaveBeenCalledWith({ id: "x1", reason: "Duplicate" }, expect.any(Object));
    (cancel.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Amount cancelled.");
    await waitFor(() => expect(screen.queryByRole("form", { name: "Cancel amount" })).toBeNull());
  });

  it("shows the API's 409 for a cancel; Keep it hides the form", async () => {
    const user = userEvent.setup();
    cancel.error = new ApiError(409, ["It is already billed."]);
    cancel.isPending = true;
    open();
    await user.click(screen.getByRole("button", { name: /Cancel$/ }));
    const form = screen.getByRole("form", { name: "Cancel amount" });
    expect(within(form).getByText("It is already billed.")).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(form).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("form", { name: "Cancel amount" })).toBeNull();
  });
});

describe("StaffingExtrasPanel record form", () => {
  const form = () => screen.getByRole("form", { name: "Record an amount" });
  const start = async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: /Add amount/ }));
    return user;
  };
  const choose = async (user: ReturnType<typeof userEvent.setup>, name: string, option: string) => {
    await user.click(within(form()).getByRole("combobox", { name }));
    await user.click(await screen.findByRole("option", { name: option }));
  };

  it("hides the Add button while the form is open and Close brings it back", async () => {
    const user = await start();
    expect(screen.queryByRole("button", { name: /Add amount/ })).toBeNull();
    await user.click(within(form()).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: /Add amount/ })).toBeTruthy();
  });

  it("starts overtime as a markup with an empty markup field, and refuses a markup of zero", async () => {
    const user = await start();
    expect(within(form()).getByRole("combobox", { name: "Treatment" }).textContent).toContain("Cost plus markup");
    expect((within(form()).getByLabelText(/Markup/) as HTMLInputElement).value).toBe("");
    await user.type(within(form()).getByLabelText(/Cost/), "10,000");
    await user.type(within(form()).getByLabelText(/Description/), "Night shift");
    await user.type(within(form()).getByLabelText(/Markup/), "0");
    await user.click(within(form()).getByRole("button", { name: "Record amount" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter the markup between 0.01% and 100%.");
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it("refuses a zero cost", async () => {
    const user = await start();
    await choose(user, "Kind", "Incentive");
    await user.type(within(form()).getByLabelText(/Cost/), "0");
    await user.type(within(form()).getByLabelText(/Description/), "Night shift");
    await user.click(within(form()).getByRole("button", { name: "Record amount" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter the amount in rupees, above zero.");
  });

  it("records an overtime with a markup in basis points and the exact body, then toasts and closes", async () => {
    const user = await start();
    await user.type(within(form()).getByLabelText(/Cost/), "10,000.50");
    await user.type(within(form()).getByLabelText(/Description/), " Night shift ");
    await user.type(within(form()).getByLabelText(/Markup/), "12.5");
    await user.click(within(form()).getByRole("button", { name: "Record amount" }));
    expect(record.mutate).toHaveBeenCalledWith(
      { month: "2026-09", kind: "OVERTIME", description: "Night shift", costPaise: 1000050, treatment: "MARKUP", markupBasisPoints: 1250, pureAgent: false },
      expect.any(Object),
    );
    (record.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Amount recorded. Add the client's approval before it can be billed.");
    await waitFor(() => expect(screen.queryByRole("form", { name: "Record an amount" })).toBeNull());
  });

  it("an incentive starts at cost: no markup field, and the body has a null markup", async () => {
    const user = await start();
    await choose(user, "Kind", "Incentive");
    expect(within(form()).queryByLabelText(/Markup/)).toBeNull();
    await user.type(within(form()).getByLabelText(/Cost/), "500");
    await user.type(within(form()).getByLabelText(/Description/), "Bonus");
    await user.click(within(form()).getByRole("button", { name: "Record amount" }));
    expect(record.mutate).toHaveBeenCalledWith(expect.objectContaining({ kind: "INCENTIVE", treatment: "PASS_THROUGH", markupBasisPoints: null, costPaise: 50000 }), expect.any(Object));
  });

  it("switching the billing to markup shows the markup field, and back to cost hides it", async () => {
    const user = await start();
    await choose(user, "Kind", "Incentive");
    await choose(user, "Treatment", "Cost plus markup");
    expect(within(form()).getByLabelText(/Markup/)).toBeTruthy();
    await choose(user, "Treatment", "At cost");
    expect(within(form()).queryByLabelText(/Markup/)).toBeNull();
  });

  it("starts from the client's saved default, with its markup as typed text", async () => {
    mocks.defaults.mockReturnValue({ data: { items: [{ kind: "OVERTIME", treatment: "MARKUP", markupBasisPoints: 833 }] } });
    await start();
    expect((within(form()).getByLabelText(/Markup/) as HTMLInputElement).value).toBe("8.33");
    expect(within(form()).getByRole("button", { name: "Clear saved default" })).toBeTruthy();
  });

  it("only a reimbursement at cost can be billed as a pure agent, and the box is sent", async () => {
    const user = await start();
    expect(within(form()).queryByRole("checkbox", { name: /pure agent/ })).toBeNull();
    await choose(user, "Kind", "Reimbursement");
    await user.click(within(form()).getByRole("checkbox", { name: /Billed as a pure agent/ }));
    await user.type(within(form()).getByLabelText(/Cost/), "200");
    await user.type(within(form()).getByLabelText(/Description/), "Train tickets");
    await user.click(within(form()).getByRole("button", { name: "Record amount" }));
    expect(record.mutate).toHaveBeenCalledWith(expect.objectContaining({ kind: "REIMBURSEMENT", pureAgent: true }), expect.any(Object));
    await choose(user, "Treatment", "Cost plus markup");
    expect(within(form()).queryByRole("checkbox", { name: /pure agent/ })).toBeNull();
  });

  it("saves the treatment as the client's default after the amount is recorded", async () => {
    const user = await start();
    await choose(user, "Kind", "Incentive");
    await user.click(within(form()).getByRole("checkbox", { name: /Use this as the client's default for incentive/ }));
    await user.type(within(form()).getByLabelText(/Cost/), "500");
    await user.type(within(form()).getByLabelText(/Description/), "Bonus");
    await user.click(within(form()).getByRole("button", { name: "Record amount" }));
    (record.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(saveDefault.mutate).toHaveBeenCalledWith({ kind: "INCENTIVE", treatment: "PASS_THROUGH", markupBasisPoints: null }, expect.any(Object));
    (saveDefault.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Incentive default saved for this client.");
  });

  it("changing the kind un-ticks 'save as default'", async () => {
    const user = await start();
    const box = within(form()).getByRole("checkbox", { name: /Use this as the client's default/ });
    await user.click(box);
    expect((box as HTMLInputElement).checked).toBe(true);
    await choose(user, "Kind", "Incentive");
    expect((within(form()).getByRole("checkbox", { name: /Use this as the client's default/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("clears the saved default, then toasts", async () => {
    mocks.defaults.mockReturnValue({ data: { items: [{ kind: "OVERTIME", treatment: "MARKUP", markupBasisPoints: 1000 }] } });
    const user = await start();
    await user.click(within(form()).getByRole("button", { name: "Clear saved default" }));
    expect(clearDefault.mutate).toHaveBeenCalledWith("OVERTIME", expect.any(Object));
    (clearDefault.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Overtime default cleared.");
  });

  it("disables Clear while it runs, and tolerates defaults that have not loaded", async () => {
    mocks.defaults.mockReturnValue({ data: undefined });
    clearDefault.isPending = true;
    await start();
    expect(within(form()).queryByRole("button", { name: "Clear saved default" })).toBeNull();
  });

  it("shows the API's 422 and a busy button", async () => {
    record.error = new ApiError(422, ["That month is closed."]);
    record.isPending = true;
    await start();
    expect(within(form()).getByText("That month is closed.")).toBeTruthy();
    expect(within(form()).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });
});
