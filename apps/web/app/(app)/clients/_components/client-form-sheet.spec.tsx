// @vitest-environment jsdom
import { CLIENT_BILLING_CYCLE_FIELD, CLIENT_BILLING_CYCLE_LABEL, CLIENT_BILLING_CYCLES, CLIENT_DROP_PAYOUT_RULE_FIELD, CLIENT_DROP_PAYOUT_RULE_LABEL, CLIENT_DROP_PAYOUT_RULE_WHY, CLIENT_DROP_PAYOUT_RULES, GSTIN_CHECKSUM_MESSAGE } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientFormSheet } from "./client-form-sheet";
import type { Client } from "./queries";

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  role: "MANAGER",
  saved: { id: "c1", name: "Deepa Textiles", feePaise: 2500000 },
  bodies: [] as Record<string, unknown>[],
  ids: [] as string[],
  error: null as unknown,
  allowBoth: false,
  fields: [] as unknown[],
  settingsEnabled: [] as boolean[],
}));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: (entity: string) => ({ data: entity === "CLIENT" ? { items: mocks.fields } : undefined }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "m1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("./queries", () => {
  const mutation = () => ({
    mutate: (input: { id: string; body: Record<string, unknown> }, options: { onSuccess: (saved: unknown) => void }) => {
      mocks.ids.push(input.id);
      mocks.bodies.push(input.body);
      if (!mocks.error) options.onSuccess(mocks.saved);
    },
    error: mocks.error,
    isPending: false,
  });
  return {
    useUpdateClient: mutation,
    useClient: () => ({ data: undefined }),
    useManagerOptions: () => ({ data: undefined }),
    useOnboardingOwnerOptions: () => ({ data: undefined }),
  };
});
vi.mock("../../settings/_components/queries", () => ({
  useAppSettings: (enabled: boolean) => {
    mocks.settingsEnabled.push(enabled);
    return { data: enabled ? [{ key: "clients.allowBothServiceType", value: mocks.allowBoth }] : undefined };
  },
}));
vi.mock("./client-contacts", () => ({ ClientContacts: () => <div>Contacts section</div> }));
vi.mock("./client-agreements", () => ({ ClientAgreements: () => <div>Agreements section</div> }));
vi.mock("./client-documents", () => ({ ClientDocuments: () => <div>Documents section</div> }));
vi.mock("./client-approval", () => ({ ClientApproval: () => <div>Approval section</div> }));
vi.mock("./client-commercial-terms", () => ({ ClientCommercialTerms: () => <div>Commercial terms section</div> }));

const field = (id: string, label: string, type: string, options: string[] = []) => ({ id, label, type, options, hint: null, entity: "CLIENT", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false });

const client = (over: Partial<Client>) =>
  ({
    id: "c1",
    name: "Deepa Textiles",
    status: "ON_HOLD",
    approvalStatus: "PENDING",
    serviceType: "RECRUITMENT",
    feeModel: "PER_JOINING",
    feeCtcBasis: null,
    billingCycle: null,
    dropPayoutRule: "PRO_RATA",
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    sourcingFeeCtcBasis: null,
    manager: { id: "m1", name: "Deepa" },
    onboardingOwner: null,
    locations: [],
    archivedAt: null,
    ...over,
  }) as Client;

const open = (c: Client = client({})) => render(<ClientFormSheet client={c} onOpenChange={() => undefined} onSaved={() => undefined} />);
const pick = async (user: ReturnType<typeof userEvent.setup>, label: string | RegExp, option: string) => {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: option }));
};
const options = async (user: ReturnType<typeof userEvent.setup>, label: string | RegExp) => {
  await user.click(screen.getByRole("combobox", { name: label }));
  const names = within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((o) => o.textContent);
  await user.keyboard("{Escape}");
  return names;
};

beforeEach(() => {
  installDomPolyfills();
  mocks.success.mockReset();
  mocks.role = "MANAGER";
  mocks.bodies = [];
  mocks.ids = [];
  mocks.error = null;
  mocks.allowBoth = false;
  mocks.fields = [];
  mocks.settingsEnabled = [];
});
afterEach(cleanup);

describe("ClientFormSheet", () => {
  it("shows the sourcing fee kind with the short percent wording and aligned labels (T-2323)", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("tab", { name: "Recruitment commercials" }));
    expect(screen.getByText("Sourcing fee as")).toBeTruthy();
    expect(screen.getByText("Fee worked out on")).toBeTruthy();
    expect(screen.queryByText(/Percent of monthly take-hom/)).toBeNull();
  });

  it("is titled Edit client, saves to the client's id and says it was updated (T-2447b)", async () => {
    const user = userEvent.setup();
    open(client({ feePaise: 2500000 }));
    expect(screen.getByRole("heading", { name: "Edit client" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add client" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.ids).toEqual(["c1"]);
    expect(mocks.success).toHaveBeenCalledWith("Deepa Textiles updated.");
  });

  it.each([
    ["MANAGER", "Deepa Textiles updated. The new fee is waiting for approval."],
    ["BOSS", "Deepa Textiles updated."],
  ])("says a %s's new fee waits only when the API did not apply it (T-1677)", async (role, message) => {
    mocks.role = role;
    const user = userEvent.setup();
    open(client({ feePaise: 2500000 }));
    await user.click(screen.getByRole("tab", { name: "Recruitment commercials" }));
    await user.clear(screen.getByLabelText("Fee (₹)"));
    await user.type(screen.getByLabelText("Fee (₹)"), "30000");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.feePaise).toBe(3000000);
    expect(mocks.success).toHaveBeenCalledWith(message);
  });

  it("clears the recruitment-only values when an edit moves a client to payroll staffing (D-22344)", async () => {
    const user = userEvent.setup();
    open(client({ replacementDeadlineDays: 30, targetJoinings: 5, feeModel: "PER_SELECTION" }));
    await pick(user, "Client type", "Payroll Staffing");
    expect(screen.getByText(/clears the target joinings and the replacement terms/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]).toMatchObject({ targetJoinings: null, replacementDeadlineDays: null, replacementConditions: null, feeModel: "PER_SELECTION" });
  });

  it("offers the billing cycles from @fa/shared in Recruitment commercials and sends the chosen one (T-2347)", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("tab", { name: "Recruitment commercials" }));
    expect(await options(user, CLIENT_BILLING_CYCLE_FIELD.label)).toEqual(["Not set", ...CLIENT_BILLING_CYCLES.map((c) => CLIENT_BILLING_CYCLE_LABEL[c])]);
    await pick(user, CLIENT_BILLING_CYCLE_FIELD.label, CLIENT_BILLING_CYCLE_LABEL.QUARTERLY);
    expect(screen.getByLabelText(/^Payment days/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.billingCycle).toBe("QUARTERLY");
  });

  it("offers the drop payout rules in Replacement policy, starts at Pro rata and sends the chosen one (T-2367)", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("tab", { name: "Replacement policy" }));
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_FIELD.hint}. ${CLIENT_DROP_PAYOUT_RULE_FIELD.why}`)).toBeTruthy();
    expect(await options(user, CLIENT_DROP_PAYOUT_RULE_FIELD.label)).toEqual(CLIENT_DROP_PAYOUT_RULES.map((r) => CLIENT_DROP_PAYOUT_RULE_LABEL[r]));
    await pick(user, CLIENT_DROP_PAYOUT_RULE_FIELD.label, CLIENT_DROP_PAYOUT_RULE_LABEL.ZERO);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.dropPayoutRule).toBe("ZERO");
  });

  it("says why for the field and for the chosen rule, and the reason follows the pick (T-2440)", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("tab", { name: "Replacement policy" }));
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_FIELD.hint}. ${CLIENT_DROP_PAYOUT_RULE_FIELD.why}`)).toBeTruthy();
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_LABEL.PRO_RATA}: ${CLIENT_DROP_PAYOUT_RULE_WHY.PRO_RATA}`)).toBeTruthy();
    await pick(user, CLIENT_DROP_PAYOUT_RULE_FIELD.label, CLIENT_DROP_PAYOUT_RULE_LABEL.FULL);
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_LABEL.FULL}: ${CLIENT_DROP_PAYOUT_RULE_WHY.FULL}`)).toBeTruthy();
    expect(screen.queryByText(`${CLIENT_DROP_PAYOUT_RULE_LABEL.PRO_RATA}: ${CLIENT_DROP_PAYOUT_RULE_WHY.PRO_RATA}`)).toBeNull();
  });

  it.each(["ZERO", "PRO_RATA", "FULL"] as const)("shows the saved %s rule's reason on edit (T-2440)", async (rule) => {
    const user = userEvent.setup();
    open(client({ dropPayoutRule: rule }));
    await user.click(screen.getByRole("tab", { name: "Replacement policy" }));
    expect(screen.getByText(`${CLIENT_DROP_PAYOUT_RULE_LABEL[rule]}: ${CLIENT_DROP_PAYOUT_RULE_WHY[rule]}`)).toBeTruthy();
  });

  it("refuses a mistyped GSTIN by the field and sends nothing; a lower-case valid one goes upper-case (T-2441)", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText("GSTIN"), "27aapfu0939f1za");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText(GSTIN_CHECKSUM_MESSAGE)).toBeTruthy();
    expect(mocks.bodies).toEqual([]);
    await user.clear(screen.getByLabelText("GSTIN"));
    await user.type(screen.getByLabelText("GSTIN"), "27aapfu0939f1zv");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByText(GSTIN_CHECKSUM_MESSAGE)).toBeNull();
    expect(mocks.bodies[0]?.gstin).toBe("27AAPFU0939F1ZV");
  });

  it("leaves an unchanged saved GSTIN out of an edit, so one saved before the rule never blocks the save (T-2441)", async () => {
    const user = userEvent.setup();
    open(client({ gstin: "27AAPFU0939F1ZA" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]).not.toHaveProperty("gstin");
    expect(screen.queryByText(GSTIN_CHECKSUM_MESSAGE)).toBeNull();
  });

  it("keeps the saved drop payout rule on an edit that does not touch it (T-2367)", async () => {
    const user = userEvent.setup();
    open(client({ dropPayoutRule: "FULL" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.dropPayoutRule).toBe("FULL");
  });

  it.each([
    ["RECRUITMENT", "Recruitment", "Recruitment commercials"],
    ["PAYROLL_STAFFING", "Payroll Staffing", "Billing & payment terms"],
    ["BOTH", "Both services", "Recruitment commercials"],
  ] as const)("labels the billing cycle one way on a %s client, with its hint (T-2347a)", async (serviceType, _label, tab) => {
    const user = userEvent.setup();
    open(client({ serviceType }));
    await user.click(screen.getByRole("tab", { name: tab }));
    expect(screen.getByRole("combobox", { name: "Billing cycle" })).toBeTruthy();
    expect(screen.getByText("How often the client is invoiced")).toBeTruthy();
    expect(screen.queryByText(/Payment cycle/)).toBeNull();
  });

  it("offers Both services only while the Owner's setting is on (T-2347a)", async () => {
    mocks.role = "BOSS";
    const user = userEvent.setup();
    open();
    expect(await options(user, "Client type")).toEqual(["Recruitment", "Payroll Staffing"]);
    cleanup();
    mocks.allowBoth = true;
    open();
    expect(await options(user, "Client type")).toEqual(["Recruitment", "Payroll Staffing", "Both services"]);
  });

  it("keeps Both services for a client already Both, and never asks for the Owner-only settings as a Manager (T-2347a)", async () => {
    const user = userEvent.setup();
    open();
    expect(await options(user, "Client type")).toEqual(["Recruitment", "Payroll Staffing"]);
    expect(mocks.settingsEnabled.every((enabled) => !enabled)).toBe(true);
    cleanup();
    open(client({ serviceType: "BOTH" }));
    expect(await options(user, "Client type")).toEqual(["Recruitment", "Payroll Staffing", "Both services"]);
  });

  it("gives a Both client no Billing & payment terms tab and no pointer sentence (T-2347a)", () => {
    open(client({ serviceType: "BOTH" }));
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).not.toContain("Billing & payment terms");
    expect(tabs).toContain("Payment terms");
    expect(screen.queryByText(/shared by both services/)).toBeNull();
  });

  it("hides Active while the client is not approved and offers it once approved, with CLOSED as Inactive", async () => {
    const user = userEvent.setup();
    open(client({ approvalStatus: "PENDING" }));
    await user.click(screen.getByRole("tab", { name: "Approval & status" }));
    expect(await options(user, "Status")).toEqual(["On hold", "Inactive"]);
    expect(screen.getByText("Approval section")).toBeTruthy();
    cleanup();
    open(client({ approvalStatus: "APPROVED", status: "CLOSED" }));
    await user.click(screen.getByRole("tab", { name: "Approval & status" }));
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toBe("Inactive");
    expect(await options(user, "Status")).toEqual(["Active", "On hold", "Inactive"]);
  });

  it("puts an error dot on the tab of a field the API refused", () => {
    mocks.error = new ApiError(400, ["Payment days must not be greater than 180."], undefined, { creditDays: ["Payment days must not be greater than 180."] });
    open();
    expect(screen.getByRole("tab", { name: /^Recruitment commercials.*has errors/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Company details" })).toBeTruthy();
  });

  it("embeds the client's own sections in Contact & HR, Agreement & documents and the commercials tab", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("tab", { name: "Contact & HR" }));
    expect(screen.getByText("Contacts section")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Agreement & documents" }));
    expect(screen.getByText("Agreements section")).toBeTruthy();
    expect(screen.getByText("Documents section")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Recruitment commercials" }));
    expect(screen.getByText("Commercial terms section")).toBeTruthy();
  });
});

describe("ClientFormSheet custom fields (T-2425)", () => {
  it("shows no Additional details while the Owner has defined none", () => {
    open();
    expect(screen.queryByText("Additional details")).toBeNull();
  });

  it("starts from the stored values and sends only the changed one", async () => {
    mocks.fields = [field("tier", "Tier", "SELECT", ["Gold", "Silver"]), field("area", "Region", "TEXT"), field("zones", "Zones", "MULTISELECT", ["N", "S"])];
    const user = userEvent.setup();
    open(client({ customFields: { tier: "Gold", area: "North", zones: ["N"] } }));
    expect((screen.getByLabelText("Tier") as HTMLSelectElement).value).toBe("Gold");
    expect((screen.getByLabelText("N") as HTMLInputElement).checked).toBe(true);
    await user.clear(screen.getByLabelText("Region"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.customFields).toEqual({ area: null });
  });

  it("refuses text in a number field on its tab, sends nothing, and drops the error once it is edited", async () => {
    mocks.fields = [field("seats", "Seats", "NUMBER")];
    const user = userEvent.setup();
    open(client({ customFields: {} }));
    await user.type(screen.getByLabelText("Seats"), "many");
    await user.click(screen.getByRole("tab", { name: "Payment terms" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies).toEqual([]);
    expect(screen.getByRole("tab", { name: /^Company details.*has errors/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Enter a number for Seats.")).toBeTruthy();
    await user.clear(screen.getByLabelText("Seats"));
    expect(screen.queryByText("Enter a number for Seats.")).toBeNull();
    await user.type(screen.getByLabelText("Seats"), "12");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.customFields).toEqual({ seats: 12 });
  });

  it("shows the API's sentence by the field it refused", () => {
    mocks.fields = [field("site", "Site", "URL")];
    mocks.error = new ApiError(400, ["Enter a web link for Site."], undefined, { "customFields.site": ["Enter a web link for Site."] });
    open(client({ customFields: {} }));
    expect(screen.getByText("Enter a web link for Site.")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^Company details.*has errors/ })).toBeTruthy();
  });

  it("marks a required field, holds the save on its tab while it is empty and saves once it is filled (T-2425a)", async () => {
    mocks.fields = [{ ...field("area", "Region", "TEXT"), required: true }];
    const user = userEvent.setup();
    open(client({ customFields: {} }));
    expect(screen.getByText("Region").textContent).toBe("Region*");
    await user.click(screen.getByRole("tab", { name: "Payment terms" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies).toEqual([]);
    expect(screen.getByText("Fill in Region.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Region/), "West");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.bodies[0]?.customFields).toEqual({ area: "West" });
  });
});
