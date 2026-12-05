// @vitest-environment jsdom
import { CLIENT_BILLING_CYCLE_FIELD, CLIENT_DROP_PAYOUT_RULE_FIELD, CLIENT_DROP_PAYOUT_RULE_LABEL, CLIENT_DROP_PAYOUT_RULE_WHY, GSTIN_CHECKSUM_MESSAGE, type Role } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FEE_MESSAGE, SOURCING_PERCENT_MESSAGE } from "./client-body";
import { ClientFormSheet } from "./client-form-sheet";
import { ClientWizardForm } from "./client-wizard-form";

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  role: "MANAGER" as Role,
  saved: { id: "c9", name: "Deepa Textiles", feePaise: 2500000 },
  bodies: [] as Record<string, unknown>[],
  error: null as unknown,
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "m1", name: "Deepa", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("./queries", () => {
  const mutation = () => ({
    mutate: (input: Record<string, unknown>, options: { onSuccess: (saved: unknown) => void; onError?: (error: unknown) => void }) => {
      mocks.bodies.push("body" in input && typeof input.body === "object" && input.body !== null ? (input.body as Record<string, unknown>) : input);
      if (mocks.error) options.onError?.(mocks.error);
      else options.onSuccess(mocks.saved);
    },
    error: mocks.error,
    isPending: false,
  });
  return {
    useCreateClient: mutation,
    useUpdateClient: mutation,
    useClient: () => ({ data: undefined }),
    useManagerOptions: () => ({ data: { items: [{ id: "m2", name: "Deepa Manager" }] } }),
    useOnboardingOwnerOptions: () => ({ data: undefined }),
  };
});
vi.mock("../../settings/_components/queries", () => ({ useAppSettings: () => ({ data: undefined }) }));
vi.mock("./client-contacts", () => ({ ClientContacts: () => null }));
vi.mock("./client-agreements", () => ({ ClientAgreements: () => null }));
vi.mock("./client-documents", () => ({ ClientDocuments: () => null }));
vi.mock("./client-approval", () => ({ ClientApproval: () => null }));
vi.mock("./client-commercial-terms", () => ({ ClientCommercialTerms: () => null }));

type User = ReturnType<typeof userEvent.setup>;
const handlers = { onCancel: vi.fn(), onBack: vi.fn(), onDirty: vi.fn(), onSaved: vi.fn() };

const wizard = () => <ClientWizardForm breadcrumb={[{ label: "Clients", href: "/clients" }]} {...handlers} />;
const open = () => render(wizard());
const stepTab = (label: string) => within(screen.getByRole("list", { name: "Add client steps" })).getByRole("button", { name: new RegExp(label) });
const heading = () => screen.getByRole("heading", { level: 2 }).textContent;
const next = (user: User) => user.click(screen.getByRole("button", { name: /^Continue/ }));
const add = (user: User) => user.click(screen.getByRole("button", { name: "Add client" }));
const pick = async (user: User, label: string | RegExp, option: string) => {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: option }));
};

beforeEach(() => {
  installDomPolyfills();
  mocks.success.mockReset();
  mocks.role = "MANAGER";
  mocks.bodies = [];
  mocks.error = null;
  for (const fn of Object.values(handlers)) fn.mockReset();
});
afterEach(cleanup);

describe("ClientWizardForm steps", () => {
  it("walks a recruitment client through the sheet's create tabs, then Review", async () => {
    const user = userEvent.setup();
    open();
    expect(screen.getByRole("heading", { level: 1, name: "Add client" })).toBeTruthy();
    expect(heading()).toBe("Company details");
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Textiles");
    await next(user);
    expect(heading()).toBe("Recruitment commercials");
    await next(user);
    expect(heading()).toBe("Replacement policy");
    await next(user);
    expect(heading()).toBe("Payment terms");
    expect(screen.getByRole("button", { name: "Continue to review" })).toBeTruthy();
    await next(user);
    expect(heading()).toBe("Review and add");
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(heading()).toBe("Payment terms");
  });

  it("follows the client type: payroll staffing has its own steps", async () => {
    const user = userEvent.setup();
    open();
    await pick(user, "Client type", "Payroll Staffing");
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Staffing");
    await next(user);
    expect(heading()).toBe("Payroll commercials");
    expect(screen.queryByLabelText("Fee (₹)")).toBeNull();
    await next(user);
    expect(heading()).toBe("Billing & payment terms");
    await next(user);
    expect(heading()).toBe("Review and add");
  });

  it("step 1: refuses an empty name and a mistyped GSTIN, clears each error once fixed (T-2441)", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText("GSTIN"), "27aapfu0939f1za");
    await next(user);
    expect(heading()).toBe("Company details");
    expect(screen.getByText("Enter the client name.")).toBeTruthy();
    expect(screen.getByText(GSTIN_CHECKSUM_MESSAGE)).toBeTruthy();
    expect(mocks.bodies).toEqual([]);
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    expect(screen.queryByText("Enter the client name.")).toBeNull();
    expect(screen.getByText(GSTIN_CHECKSUM_MESSAGE)).toBeTruthy();
    await user.clear(screen.getByLabelText("GSTIN"));
    await user.type(screen.getByLabelText("GSTIN"), "27aapfu0939f1zv");
    expect(screen.queryByText(GSTIN_CHECKSUM_MESSAGE)).toBeNull();
    await next(user);
    expect(heading()).toBe("Recruitment commercials");
  });

  it("step 2: refuses a fee that is not rupees and a sourcing percent above 100", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await user.type(screen.getByLabelText("Fee (₹)"), "abc");
    await pick(user, "Sourcing fee as", "Percent of salary");
    await user.type(screen.getByLabelText("One-time sourcing fee (%)"), "101");
    await next(user);
    expect(heading()).toBe("Recruitment commercials");
    expect(screen.getByText(FEE_MESSAGE)).toBeTruthy();
    expect(screen.getByText(SOURCING_PERCENT_MESSAGE)).toBeTruthy();
    await user.clear(screen.getByLabelText("Fee (₹)"));
    await user.type(screen.getByLabelText("Fee (₹)"), "25000");
    await user.clear(screen.getByLabelText("One-time sourcing fee (%)"));
    await user.type(screen.getByLabelText("One-time sourcing fee (%)"), "8.33");
    await next(user);
    expect(heading()).toBe("Replacement policy");
  });

  it("step 2: refuses a target joinings count below zero with the input's own limit", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await user.type(screen.getByLabelText("Target joinings"), "-1");
    await next(user);
    expect(heading()).toBe("Recruitment commercials");
    expect(screen.getByText("Enter 0 or more.")).toBeTruthy();
  });

  it("step 2 for the Owner: refuses starting terms with no fee, with the shared rule's sentence", async () => {
    mocks.role = "BOSS";
    const user = userEvent.setup();
    open();
    await pick(user, "Client type", "Payroll Staffing");
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Staffing");
    await next(user);
    await user.click(screen.getByRole("checkbox", { name: "Set the commercial terms now" }));
    await next(user);
    expect(heading()).toBe("Payroll commercials");
    expect(screen.getByRole("alert").textContent).toMatch(/\S/);
    await user.type(screen.getByLabelText(/^Monthly fee per head/), "1500");
    await next(user);
    expect(heading()).toBe("Billing & payment terms");
  });

  it("step 3: refuses a replacement deadline of 0 days and keeps the T-2440 why copy", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await next(user);
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_FIELD.hint}. ${CLIENT_DROP_PAYOUT_RULE_FIELD.why}`)).toBeTruthy();
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_LABEL.PRO_RATA}: ${CLIENT_DROP_PAYOUT_RULE_WHY.PRO_RATA}`)).toBeTruthy();
    await pick(user, CLIENT_DROP_PAYOUT_RULE_FIELD.label, CLIENT_DROP_PAYOUT_RULE_LABEL.FULL);
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_LABEL.FULL}: ${CLIENT_DROP_PAYOUT_RULE_WHY.FULL}`)).toBeTruthy();
    await user.type(screen.getByLabelText("Replacement deadline days"), "0");
    await next(user);
    expect(heading()).toBe("Replacement policy");
    expect(screen.getByText("Enter 1 or more.")).toBeTruthy();
  });

  it("step 4: refuses billing days above the input's limit", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await next(user);
    await next(user);
    await user.type(screen.getByLabelText("Billing days"), "4000");
    await next(user);
    expect(heading()).toBe("Payment terms");
    expect(screen.getByText("Enter 3650 or less.")).toBeTruthy();
  });

  it("tells the page the form is dirty on typing and on a select change", async () => {
    const user = userEvent.setup();
    open();
    expect(handlers.onDirty).not.toHaveBeenCalled();
    await pick(user, "Client type", "Payroll Staffing");
    expect(handlers.onDirty).toHaveBeenLastCalledWith(true);
    handlers.onDirty.mockReset();
    await user.type(screen.getByLabelText("Industry"), "B");
    expect(handlers.onDirty).toHaveBeenLastCalledWith(true);
  });

  it("hands Cancel and the back link to the page", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(handlers.onCancel).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("link", { name: /Back to clients/ }));
    expect(handlers.onBack).toHaveBeenCalledWith("/clients");
  });
});

describe("ClientWizardForm review and save", () => {
  async function fillRecruitment(user: User) {
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Textiles");
    await user.type(screen.getByLabelText("Industry"), "BFSI");
    await user.type(screen.getByLabelText("Billing city"), "Pune");
    await user.type(screen.getByLabelText("City 1"), "Nashik");
    await user.type(screen.getByLabelText("GSTIN"), "27aapfu0939f1zv");
  }

  it("shows the entered values on Review, with Edit back to a step, then adds the client and hands it to the page", async () => {
    const user = userEvent.setup();
    open();
    await fillRecruitment(user);
    await next(user);
    await user.type(screen.getByLabelText("Fee (₹)"), "25000");
    await pick(user, CLIENT_BILLING_CYCLE_FIELD.label, "Quarterly");
    await next(user);
    await next(user);
    await user.type(screen.getByLabelText("Billing days"), "45");
    await next(user);
    const company = screen.getByRole("region", { name: "Company details" });
    expect(within(company).getByText("Deepa Textiles")).toBeTruthy();
    expect(within(company).getByText("BFSI")).toBeTruthy();
    expect(within(company).getByText("Nashik")).toBeTruthy();
    expect(within(company).getByText("27AAPFU0939F1ZV")).toBeTruthy();
    const commercials = screen.getByRole("region", { name: "Recruitment commercials" });
    expect(within(commercials).getByText("₹25,000")).toBeTruthy();
    expect(within(commercials).getByText("Quarterly")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Payment terms" })).getByText("45 days")).toBeTruthy();
    expect(screen.getByText("All required information has been completed.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit Recruitment commercials" }));
    expect(heading()).toBe("Recruitment commercials");
    await user.click(stepTab("Review and add"));
    await add(user);
    expect(mocks.bodies).toHaveLength(1);
    expect(mocks.bodies[0]).toMatchObject({ name: "Deepa Textiles", status: "ON_HOLD", feePaise: 2500000, billingCycle: "QUARTERLY", billingDays: 45, gstin: "27AAPFU0939F1ZV" });
    expect(mocks.success).toHaveBeenCalledWith("Deepa Textiles added.");
    expect(handlers.onDirty).toHaveBeenLastCalledWith(false);
    expect(handlers.onSaved).toHaveBeenCalledWith(mocks.saved);
  });

  it("sends the same body as the add sheet for the same input (T-2447)", async () => {
    mocks.role = "BOSS";
    const user = userEvent.setup();
    const fillShared = async () => {
      await user.type(screen.getByLabelText(/^Client name/), "Deepa Textiles");
      await user.type(screen.getByLabelText("Industry"), "BFSI");
      await user.type(screen.getByLabelText("Billing city"), "Pune");
      await user.type(screen.getByLabelText("Billing state"), "Maharashtra");
      await user.type(screen.getByLabelText("City 1"), "Nashik");
      await user.type(screen.getByLabelText("GSTIN"), "27aapfu0939f1zv");
      await pick(user, "Manager", "Deepa Manager");
    };
    const fillCommercials = async () => {
      await user.type(screen.getByLabelText("Fee (₹)"), "25000.5");
      await pick(user, "Fee earned", "Per selection");
      await user.type(screen.getByLabelText("Target joinings"), "20");
      await user.type(screen.getByLabelText("One-time sourcing fee (₹)"), "10000");
      await pick(user, CLIENT_BILLING_CYCLE_FIELD.label, "Quarterly");
      await user.type(screen.getByLabelText(/^Payment days/), "30");
    };
    const fillReplacement = async () => {
      await user.type(screen.getByLabelText("Replacement deadline days"), "15");
      await user.type(screen.getByLabelText("Replacement conditions"), "Once per placement");
      await pick(user, CLIENT_DROP_PAYOUT_RULE_FIELD.label, CLIENT_DROP_PAYOUT_RULE_LABEL.ZERO);
    };

    render(<ClientFormSheet client={null} open onOpenChange={() => undefined} onSaved={() => undefined} />);
    await fillShared();
    await user.click(screen.getByRole("tab", { name: "Recruitment commercials" }));
    await fillCommercials();
    await user.click(screen.getByRole("tab", { name: "Replacement policy" }));
    await fillReplacement();
    await user.click(screen.getByRole("tab", { name: "Payment terms" }));
    await user.type(screen.getByLabelText("Billing days"), "45");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    const sheetBody = mocks.bodies[0];
    cleanup();

    open();
    await fillShared();
    await next(user);
    await fillCommercials();
    await next(user);
    await fillReplacement();
    await next(user);
    await user.type(screen.getByLabelText("Billing days"), "45");
    await next(user);
    await add(user);
    expect(mocks.bodies).toHaveLength(2);
    expect(sheetBody).toMatchObject({ managerId: "m2", feeModel: "PER_SELECTION", dropPayoutRule: "ZERO", sourcingFeePaise: 1000000 });
    expect(mocks.bodies[1]).toEqual(sheetBody);
  });

  it("checks every step before it sends when Review was opened from the tabs", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await next(user);
    await next(user);
    await next(user);
    await user.click(stepTab("Company details"));
    await user.clear(screen.getByLabelText(/^Client name/));
    await user.click(stepTab("Review and add"));
    expect(screen.getByText(/Still missing: Company details: Enter the client name\./)).toBeTruthy();
    await add(user);
    expect(mocks.bodies).toEqual([]);
    expect(heading()).toBe("Company details");
    expect(screen.getByText("Enter the client name.")).toBeTruthy();
  });

  it("goes back to the step of a field the API refused and shows its sentence there", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await next(user);
    await next(user);
    await next(user);
    mocks.error = new ApiError(400, ["Billing days must not be greater than 3650."], undefined, { billingDays: ["Billing days must not be greater than 3650."] });
    await add(user);
    expect(heading()).toBe("Payment terms");
    expect(screen.getByText("Billing days must not be greater than 3650.")).toBeTruthy();
    expect(handlers.onSaved).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("shows an error with no field on Review, stays there and can try again", async () => {
    const user = userEvent.setup();
    const { rerender } = open();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa");
    await next(user);
    await next(user);
    await next(user);
    await next(user);
    mocks.error = new ApiError(409, ["A client with this name already exists."]);
    await add(user);
    // The mocked mutation does not re-render on its own the way TanStack Query does when its error changes.
    rerender(wizard());
    expect(heading()).toBe("Review and add");
    expect(screen.getByText("A client with this name already exists.")).toBeTruthy();
    expect(handlers.onSaved).not.toHaveBeenCalled();
    mocks.error = null;
    await add(user);
    expect(mocks.bodies).toHaveLength(2);
    expect(handlers.onSaved).toHaveBeenCalledOnce();
  });
});
