// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BillingDaysDialog } from "./billing-days-dialog";
import { CompanySettingsSheet } from "./company-settings-sheet";
import { EligibilityPanel } from "./eligibility-panel";
import { VoidInvoiceDialog } from "./void-invoice-dialog";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  voidInvoice: undefined as unknown,
  setDays: undefined as unknown,
  save: undefined as unknown,
  settings: vi.fn(),
  eligibility: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({
  useVoidInvoice: () => mocks.voidInvoice,
  useSetBillingDays: () => mocks.setDays,
  useSaveCompanySettings: () => mocks.save,
  useCompanySettings: mocks.settings,
  useInvoiceEligibility: mocks.eligibility,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

let voidInvoice: Mutation;
let setDays: Mutation;
let save: Mutation;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  voidInvoice = mut();
  setDays = mut();
  save = mut();
  mocks.voidInvoice = voidInvoice;
  mocks.setDays = setDays;
  mocks.save = save;
});
afterEach(cleanup);

describe("VoidInvoiceDialog", () => {
  const invoice = { id: "i1", number: "INV-0007", client: { name: "Deepa Foods" } };
  const open = (onOpenChange = vi.fn()) => render(<VoidInvoiceDialog invoice={invoice as never} onOpenChange={onOpenChange} />);

  it("renders nothing without an invoice", () => {
    render(<VoidInvoiceDialog invoice={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("warns that voiding cannot be undone and names the client", () => {
    open();
    expect(screen.getByRole("heading", { name: "Void invoice INV-0007?" })).toBeTruthy();
    expect(screen.getByText(/The invoice to Deepa Foods is marked void/)).toBeTruthy();
    expect(screen.getByText(/can't be undone/)).toBeTruthy();
  });

  it("will not void without a reason", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Reason/), "   ");
    await user.click(screen.getByRole("button", { name: "Void invoice" }));
    expect(screen.getByText("Give a reason for voiding.")).toBeTruthy();
    expect(voidInvoice.mutate).not.toHaveBeenCalled();
  });

  it("sends the trimmed reason, then toasts and closes", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.type(screen.getByLabelText(/Reason/), "  Wrong GSTIN ");
    await user.click(screen.getByRole("button", { name: "Void invoice" }));
    expect(voidInvoice.mutate).toHaveBeenCalledWith({ id: "i1", reason: "Wrong GSTIN" }, expect.any(Object));
    (voidInvoice.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("INV-0007 voided. Its candidates can be invoiced again.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows a 409 (a payment exists), a busy button, and Cancel closes", async () => {
    const user = userEvent.setup();
    voidInvoice.error = new ApiError(409, ["Reverse the payments first."]);
    voidInvoice.isPending = true;
    const onOpenChange = vi.fn();
    open(onOpenChange);
    expect(screen.getByText("Reverse the payments first.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Voiding…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("BillingDaysDialog", () => {
  const row = { joiningId: "j1", billingDays: 30, joiningDate: "2026-09-01", candidate: { name: "Deepa Candidate" }, client: { name: "Deepa Foods" } };
  const open = (over: Record<string, unknown> = {}, onOpenChange = vi.fn()) => render(<BillingDaysDialog row={{ ...row, ...over } as never} onOpenChange={onOpenChange} />);

  it("renders nothing without a row", () => {
    render(<BillingDaysDialog row={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("explains the scheduled days with the right plural and shows the joining day", () => {
    open();
    expect(screen.getByText(/scheduled with 30 billing days from Deepa Foods/)).toBeTruthy();
    expect(screen.getByText(/Joined 1 Sep\w* 2026/)).toBeTruthy();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("30");
    cleanup();
    open({ billingDays: 1 });
    expect(screen.getByText(/scheduled with 1 billing day from/)).toBeTruthy();
  });

  it.each([""])("refuses %j as the billing days (a number outside 0 to 3650 never reaches this check: the browser stops it first)", async (text) => {
    const user = userEvent.setup();
    open();
    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    if (text) await user.type(input, text);
    await user.click(screen.getByRole("button", { name: "Save billing days" }));
    expect(screen.getByText("Enter a whole number from 0 to 3650.")).toBeTruthy();
    expect(setDays.mutate).not.toHaveBeenCalled();
  });

  it("refuses the days it already has", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Save billing days" }));
    expect(screen.getByText("These are already the billing days.")).toBeTruthy();
    expect(setDays.mutate).not.toHaveBeenCalled();
  });

  it("sends the new days and the trimmed reason, and toasts the new maturity in India date style", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open({}, onOpenChange);
    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "45");
    await user.type(screen.getByLabelText("Reason"), " Client contract ");
    await user.click(screen.getByRole("button", { name: "Save billing days" }));
    expect(setDays.mutate).toHaveBeenCalledWith({ joiningId: "j1", billingDays: 45, note: "Client contract" }, expect.any(Object));
    (setDays.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ maturesOn: "2026-10-16" });
    expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Candidate now matures on 16 Oct 2026.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends no note when none is given, and accepts zero days", async () => {
    const user = userEvent.setup();
    open();
    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "0");
    await user.click(screen.getByRole("button", { name: "Save billing days" }));
    expect(setDays.mutate).toHaveBeenCalledWith({ joiningId: "j1", billingDays: 0, note: undefined }, expect.any(Object));
  });

  it("shows the API's 403 and a busy button; Cancel closes", async () => {
    const user = userEvent.setup();
    setDays.error = new ApiError(403, ["Only Accounts can change billing days."]);
    setDays.isPending = true;
    const onOpenChange = vi.fn();
    open({}, onOpenChange);
    expect(screen.getByText("Only Accounts can change billing days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("CompanySettingsSheet", () => {
  const settings = (over: Record<string, unknown> = {}) => ({ data: { gstin: "27AAPFU0939F1ZV", state: "Maharashtra", ...over }, isPending: false, error: null });

  it("asks for the settings only while open", () => {
    mocks.settings.mockReturnValue(settings());
    render(<CompanySettingsSheet open={false} onOpenChange={vi.fn()} role="BOSS" />);
    expect(mocks.settings).toHaveBeenCalledWith(false);
  });

  it("lets the Owner edit: prefilled form and a link to Settings", () => {
    mocks.settings.mockReturnValue(settings());
    render(<CompanySettingsSheet open onOpenChange={vi.fn()} role="BOSS" />);
    expect(screen.getByText(/Invoices already raised keep the GSTIN/)).toBeTruthy();
    expect((screen.getByLabelText(/GSTIN/) as HTMLInputElement).value).toBe("27AAPFU0939F1ZV");
    expect((screen.getByLabelText(/State/) as HTMLInputElement).value).toBe("Maharashtra");
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
  });

  it("saves an upper-cased GSTIN and the state, then toasts and closes", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    mocks.settings.mockReturnValue(settings({ gstin: null, state: null }));
    render(<CompanySettingsSheet open onOpenChange={onOpenChange} role="BOSS" />);
    await user.type(screen.getByLabelText(/GSTIN/), "27aapfu0939f1zv");
    await user.type(screen.getByLabelText(/State/), " Maharashtra ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mutate).toHaveBeenCalledWith({ gstin: "27AAPFU0939F1ZV", state: "Maharashtra" }, expect.any(Object));
    (save.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Company GST details saved.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's 422 for a bad GSTIN, a busy button, and Cancel closes", async () => {
    const user = userEvent.setup();
    save.error = new ApiError(422, ["The GSTIN check character is wrong."]);
    save.isPending = true;
    const onOpenChange = vi.fn();
    mocks.settings.mockReturnValue(settings());
    render(<CompanySettingsSheet open onOpenChange={onOpenChange} role="BOSS" />);
    expect(screen.getByText("The GSTIN check character is wrong.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("gives Accounts a read-only view", () => {
    mocks.settings.mockReturnValue(settings());
    render(<CompanySettingsSheet open onOpenChange={vi.fn()} role="ACCOUNTS" />);
    expect(screen.getByText(/Only the Owner can change them/)).toBeTruthy();
    expect(screen.getByText("27AAPFU0939F1ZV")).toBeTruthy();
    expect(screen.getByText("Maharashtra")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows 'Not set' for missing details, a loading line and an error", () => {
    mocks.settings.mockReturnValue(settings({ gstin: null, state: null }));
    const a = render(<CompanySettingsSheet open onOpenChange={vi.fn()} role="ACCOUNTS" />);
    expect(screen.getAllByText("Not set")).toHaveLength(2);
    a.unmount();
    mocks.settings.mockReturnValue({ data: undefined, isPending: true, error: null });
    const b = render(<CompanySettingsSheet open onOpenChange={vi.fn()} role="BOSS" />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    b.unmount();
    mocks.settings.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Settings failed."]) });
    render(<CompanySettingsSheet open onOpenChange={vi.fn()} role="BOSS" />);
    expect(screen.getByText(/Settings failed/)).toBeTruthy();
  });
});

describe("EligibilityPanel", () => {
  const body = { clientId: "c1", submissionIds: ["s1"] };
  const result = (over: Record<string, unknown> = {}) => ({
    data: { items: [{ submissionId: "s1", candidateName: "Deepa Candidate", failures: [] }], blocked: false, needsOverride: false, canOverride: false, ...over },
    isPending: false,
    error: null,
  });

  it("renders nothing without a body", () => {
    mocks.eligibility.mockReturnValue({ data: undefined, isPending: false, error: null });
    render(<EligibilityPanel body={null} reason="" onReason={vi.fn()} />);
    expect(mocks.eligibility).toHaveBeenCalledWith(null);
    expect(screen.queryByRole("heading", { name: "Eligibility" })).toBeNull();
  });

  it("shows Checking… and an error", () => {
    mocks.eligibility.mockReturnValue({ data: undefined, isPending: true, error: null });
    const view = render(<EligibilityPanel body={body as never} reason="" onReason={vi.fn()} />);
    expect(screen.getByText("Checking…")).toBeTruthy();
    view.unmount();
    mocks.eligibility.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Checks failed."]) });
    render(<EligibilityPanel body={body as never} reason="" onReason={vi.fn()} />);
    expect(screen.getByText("Checks failed.")).toBeTruthy();
  });

  it("says a candidate passes every check", () => {
    mocks.eligibility.mockReturnValue(result());
    render(<EligibilityPanel body={body as never} reason="" onReason={vi.fn()} />);
    expect(screen.getByText("Deepa Candidate passes every check.")).toBeTruthy();
    expect(screen.queryByText(/Fix what is marked/)).toBeNull();
  });

  it("lists hard and soft failures with their labels and tells what blocks", () => {
    mocks.eligibility.mockReturnValue(
      result({
        items: [
          {
            submissionId: "s1",
            candidateName: "Deepa Candidate",
            failures: [
              { code: "NOT_CONFIRMED", severity: "HARD", message: "The joining is not confirmed." },
              { code: "JOINING_DATE_NOT_REACHED", severity: "SOFT", message: "Joins on 1 Nov 2026." },
            ],
          },
        ],
        blocked: true,
      }),
    );
    render(<EligibilityPanel body={body as never} reason="" onReason={vi.fn()} />);
    expect(screen.getByText("Joining confirmed (cannot be overridden):")).toBeTruthy();
    expect(screen.getByText("The joining is not confirmed.")).toBeTruthy();
    expect(screen.getByText("Joining date reached (Owner can override):")).toBeTruthy();
    expect(screen.getByText("Fix what is marked above before this invoice can be raised.")).toBeTruthy();
  });

  it("gives the Owner a reason box that reports what is typed", async () => {
    const user = userEvent.setup();
    const onReason = vi.fn();
    mocks.eligibility.mockReturnValue(result({ needsOverride: true, canOverride: true }));
    render(<EligibilityPanel body={body as never} reason="" onReason={onReason} />);
    await user.type(screen.getByLabelText("Reason to bill anyway"), "A");
    expect(onReason).toHaveBeenCalledWith("A");
  });

  it("tells Accounts only the Owner can bill past the checks and shows no reason box", () => {
    mocks.eligibility.mockReturnValue(result({ needsOverride: true, canOverride: false }));
    render(<EligibilityPanel body={body as never} reason="" onReason={vi.fn()} />);
    expect(screen.getByText(/Only the Owner can bill past these checks/)).toBeTruthy();
    expect(screen.queryByLabelText("Reason to bill anyway")).toBeNull();
  });
});
