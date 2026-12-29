// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { REQUIREMENT_FEE_FIELD } from "@fa/shared";
import { ApiError } from "@/lib/api/errors";
import type { Requirement } from "./queries";
import { RequirementWizardForm } from "./requirement-wizard-form";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  ask: vi.fn(),
  upload: vi.fn(),
  draft: vi.fn(),
}));
const picked = vi.hoisted(() => ({ feeCtcBasis: undefined as "MONTHLY_CTC" | "TAKE_HOME" | null | undefined }));
// What the caller may do beyond the role: the permissions the "Send to" part reads (T-2454).
const perms = vi.hoisted(() => ({ assignRequirements: true, assignVendors: true }));
vi.mock("@/lib/permissions", async () => {
  const byRole = await import("@/lib/testing/permissions");
  return {
    useCan: (module: PermissionModule, action: PermissionAction) =>
      module === "client_submission_fields" ? byRole.useCan(module, action) : module === "vendors" ? perms.assignVendors : perms.assignRequirements,
  };
});
// The chooser has its own spec; here it is two buttons that tick one person and one vendor.
vi.mock("./requirement-recipients", () => ({
  toggled: (chosen: Map<string, string>, id: string, label: string) => {
    const next = new Map(chosen);
    if (next.has(id)) next.delete(id);
    else next.set(id, label);
    return next;
  },
  RecipientChooser: ({ showPeople, canShareVendors, onPerson, onVendor }: { showPeople?: boolean; canShareVendors: boolean; onPerson: (id: string, label: string) => void; onVendor: (id: string, label: string) => void }) => (
    <div data-testid="chooser">
      {showPeople && (
        <button type="button" onClick={() => onPerson("u9", "Deepa Nine")}>
          Tick person
        </button>
      )}
      {canShareVendors && (
        <button type="button" onClick={() => onVendor("v9", "Deepa Staffing")}>
          Tick vendor
        </button>
      )}
    </div>
  ),
}));
const session = vi.hoisted(() => ({ role: "BOSS" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: session.role }) }));
// The chosen client's questions (T-2460): read for the Owner and Managers only, and added through the shared dialog.
const questions = vi.hoisted(() => ({ items: [] as unknown[], reads: [] as { clientId: string; enabled: boolean }[], create: vi.fn() }));
vi.mock("@/components/patterns/client-custom-field-queries", () => ({
  useClientCustomFields: (clientId: string, enabled: boolean) => {
    questions.reads.push({ clientId, enabled });
    return { data: { items: questions.items }, error: null, isPending: false, refetch: vi.fn() };
  },
  useCreateClientCustomField: (clientId: string) => ({ mutate: (body: unknown, opts: unknown) => questions.create(clientId, body, opts), isPending: false, error: null }),
  useUpdateClientCustomField: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
vi.mock("@/components/patterns/client-picker", () => ({
  ClientPicker: ({ onSelect }: { onSelect: (option: { id: string; title: string; detail: string; feeCtcBasis?: "MONTHLY_CTC" | "TAKE_HOME" | null }) => void }) => (
    <button type="button" onClick={() => onSelect({ id: "c1", title: "Deepa Mills", detail: "Active client", feeCtcBasis: picked.feeCtcBasis })}>
      Pick client
    </button>
  ),
}));
vi.mock("./queries", () => {
  const write = (mutate: () => void) => ({ mutate, mutateAsync: mutate, isPending: false, error: null });
  return {
    useCreateRequirement: () => write(mocks.create),
    useUpdateRequirement: () => write(mocks.update),
    useAskStatus: () => write(mocks.ask),
    useUploadJdFile: () => write(mocks.upload),
    useJobDescriptionStatus: () => ({ data: { enabled: false } }),
    useDraftJobDescription: () => write(mocks.draft),
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The live job fields (T-2426); none unless a test says so.
const custom = vi.hoisted(() => ({ items: undefined as unknown[] | undefined, entities: new Set<string>() }));
vi.mock("@/lib/custom-field-list", () => ({
  useCustomFields: (entity: string) => {
    custom.entities.add(entity);
    return { data: custom.items && { items: custom.items } };
  },
}));

const REQUIREMENT = {
  id: "r1",
  title: "Customer support executive",
  client: { id: "c1", name: "Deepa Mills" },
  status: "OPEN",
  priority: "MEDIUM",
  filledRule: "OFF",
  autoReopen: true,
  publishedOnWebsite: false,
  gender: "ANY",
  salaryBasis: "MONTHLY_CTC",
  showClientName: true,
  feeCtcBasis: null,
  feeSlabs: [],
  description: "",
  openings: 2,
  feePaise: null,
  feePercentBp: null,
  experienceMinYears: null,
  experienceMaxYears: null,
  salaryMinPaise: null,
  salaryMaxPaise: null,
  qualification: null,
  ageMin: null,
  ageMax: null,
  industry: null,
  location: null,
  replacementDays: null,
  paymentTermsDays: null,
} as unknown as Requirement;

const onSaved = vi.fn();
const onBack = vi.fn();
const onDirty = vi.fn();

function setup(requirement: Requirement | null = REQUIREMENT) {
  render(<RequirementWizardForm requirement={requirement} onCancel={vi.fn()} onSaved={onSaved} onBack={onBack} onDirty={onDirty} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  for (const fn of [...Object.values(mocks), onSaved, onBack, onDirty]) fn.mockReset();
  perms.assignRequirements = true;
  perms.assignVendors = true;
  session.role = "BOSS";
  questions.items = [];
  custom.items = undefined;
  custom.entities.clear();
  questions.reads = [];
  questions.create.mockReset();
});
afterEach(cleanup);

const withClientBasis = (feeCtcBasis: "MONTHLY_CTC" | "TAKE_HOME" | null | undefined) =>
  ({ ...REQUIREMENT, client: { ...REQUIREMENT.client, feeCtcBasis } }) as unknown as Requirement;

describe("RequirementWizardForm fee copy (T-2437, CH-25)", () => {
  beforeEach(() => {
    picked.feeCtcBasis = undefined;
  });

  it("shows both fee hint lines and no placeholder on the fee input", () => {
    setup();
    expect(screen.getByText(REQUIREMENT_FEE_FIELD.hint)).toBeTruthy();
    expect(screen.getByText(REQUIREMENT_FEE_FIELD.note)).toBeTruthy();
    expect(screen.getByLabelText(REQUIREMENT_FEE_FIELD.label).getAttribute("placeholder")).toBeNull();
  });

  it.each([
    ["MONTHLY_CTC", "Same as client (monthly CTC)"],
    ["TAKE_HOME", "Same as client (monthly take-home)"],
    [null, "Same as client"],
    [undefined, "Same as client"],
  ] as const)("edit: the follow-the-client fee basis reads from the client's basis %s", (basis, label) => {
    setup(withClientBasis(basis));
    expect(screen.getByRole("combobox", { name: "Fee basis", hidden: true }).textContent).toBe(label);
  });

  it.each([
    ["MONTHLY_CTC", "Same as client (monthly CTC)"],
    [null, "Same as client"],
    [undefined, "Same as client"],
  ] as const)("add: the picked client's basis %s gives the label", async (basis, label) => {
    picked.feeCtcBasis = basis;
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.getByRole("combobox", { name: "Fee basis", hidden: true }).textContent).toBe(label);
  });

  it("add: before a client is picked the label is plain", () => {
    setup(null);
    expect(screen.getByRole("combobox", { name: "Fee basis", hidden: true }).textContent).toBe("Same as client");
  });
});

describe("RequirementWizardForm in edit mode", () => {
  it("offers Save changes on a field step besides Continue, and it saves from there (T-2386b)", async () => {
    const user = setup();
    expect(screen.getByRole("button", { name: /^Continue/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update).toHaveBeenCalledOnce();
    // Nothing was edited, so nothing is written back (T-2507).
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({ id: "r1", body: {} });
  });

  it("sends only the edited field, and keeps the server's link and status when they moved behind the open form (T-2507)", async () => {
    const { rerender } = render(<RequirementWizardForm requirement={REQUIREMENT} onCancel={vi.fn()} onSaved={onSaved} />);
    rerender(<RequirementWizardForm requirement={{ ...REQUIREMENT, publishedOnWebsite: true, status: "CLOSED" }} onCancel={vi.fn()} onSaved={onSaved} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Location/), "Pune");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({ id: "r1", body: { location: "Pune" } });
  });

  it("saves on Enter in a field instead of moving to the next step", async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/Job title/), " lead{Enter}");
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { level: 2, name: "Client & role" })).toBeTruthy();
  });

  it("moves on with Continue without saving", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Candidate profile" })).toBeTruthy();
  });

  // jsdom runs the click's default action before React's re-render, so the browser-only submit itself is pinned by
  // the T-2405 case in wizard-layout.spec.tsx; this one pins the form's flow.
  it("opens Review from 'Continue to review' with the current values and saves only from Review (T-2405)", async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/Job title/), " lead");
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.click(screen.getByRole("button", { name: /^Continue to review/ }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Review" })).toBeTruthy();
    expect(screen.getAllByText("Customer support executive lead").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({ id: "r1", body: { title: "Customer support executive lead" } });
  });

  it("opens the first failing step instead of saving when a field is wrong", async () => {
    const user = setup();
    await user.clear(screen.getByLabelText(/Job title/));
    // The tabs move without checks; Save changes on another step checks every step.
    await user.click(screen.getByRole("button", { name: /Commercials/ }));
    expect(screen.getByRole("heading", { level: 2, name: /Commercials/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Client & role" })).toBeTruthy();
    expect(screen.getByText("Enter the job title.")).toBeTruthy();
  });

  it("keeps the save buttons disabled after a save succeeds, so a second click cannot post twice (T-2386b)", async () => {
    mocks.update.mockImplementation((_vars: unknown, options: { onSuccess: (saved: Requirement) => void }) => options.onSuccess(REQUIREMENT));
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSaved).toHaveBeenCalledWith(REQUIREMENT);
    const saving = screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
    fireEvent.submit(saving.closest("form") as HTMLFormElement);
    expect(mocks.update).toHaveBeenCalledOnce();
  });

  it("sends one save for two rapid submits while the first is in flight (T-2386c)", () => {
    // The mutation never settles here, as a real request is still running when the second click lands.
    setup();
    const form = (screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(mocks.update).toHaveBeenCalledOnce();
  });

  it("lets Save changes try again after the save fails", () => {
    mocks.update.mockImplementation((_vars: unknown, options: { onError: (error: Error) => void }) => options.onError(new Error("Network down")));
    setup();
    const form = (screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(mocks.update).toHaveBeenCalledTimes(2);
  });

  it("clears the range error once the maximum is corrected, and when only the minimum changes (T-2386c)", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.type(screen.getByLabelText("Experience from (years)"), "5");
    await user.type(screen.getByLabelText("Experience up to (years)"), "2");
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(screen.getByText("The maximum experience cannot be below the minimum.")).toBeTruthy();
    await user.type(screen.getByLabelText("Experience up to (years)"), "0");
    expect(screen.queryByText("The maximum experience cannot be below the minimum.")).toBeNull();
    // Its pair: changing the minimum clears the maximum's error too.
    await user.clear(screen.getByLabelText("Experience up to (years)"));
    await user.type(screen.getByLabelText("Experience up to (years)"), "1");
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(screen.getByText("The maximum experience cannot be below the minimum.")).toBeTruthy();
    await user.clear(screen.getByLabelText("Experience from (years)"));
    expect(screen.queryByText("The maximum experience cannot be below the minimum.")).toBeNull();
  });

  it("keeps an error on another field when one field changes", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.type(screen.getByLabelText("Experience from (years)"), "5");
    await user.type(screen.getByLabelText("Experience up to (years)"), "2");
    await user.type(screen.getByLabelText(/Salary from/), "abc");
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(screen.getByText("Enter rupees, like 25000.")).toBeTruthy();
    await user.type(screen.getByLabelText("Experience up to (years)"), "0");
    expect(screen.getByText("Enter rupees, like 25000.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Salary from/), "1");
    expect(screen.queryByText("Enter rupees, like 25000.")).toBeNull();
  });

  it("says a template filled the description when AI is off, and the AI draft when it wrote it (T-2386c)", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    mocks.draft.mockImplementation((_body: unknown, options: { onSuccess: (r: { description: string; source: "AI" | "RULES" }) => void }) =>
      options.onSuccess({ description: "About the role:", source: "RULES" }),
    );
    await user.click(screen.getByRole("button", { name: "Fill from template" }));
    await user.click(screen.getByRole("button", { name: "Fill template" }));
    expect(screen.getByText("The template replaced an empty description.")).toBeTruthy();
    expect(screen.queryByText(/The AI draft/)).toBeNull();
    mocks.draft.mockImplementation((_body: unknown, options: { onSuccess: (r: { description: string; source: "AI" | "RULES" }) => void }) =>
      options.onSuccess({ description: "Written by AI", source: "AI" }),
    );
    await user.click(screen.getByRole("button", { name: "Fill from template" }));
    await user.click(screen.getByRole("button", { name: "Fill template" }));
    expect(screen.getByText("The AI draft replaced your text.")).toBeTruthy();
  });

  it("points the back link and the breadcrumb at the list with this requirement open, through onBack", async () => {
    const user = setup();
    const back = screen.getByRole("link", { name: /Back to requirements/ });
    expect(back.getAttribute("href")).toBe("/requirements?open=r1");
    expect(screen.getByRole("link", { name: "Requirements" }).getAttribute("href")).toBe("/requirements?open=r1");
    await user.click(back);
    expect(onBack).toHaveBeenCalledWith("/requirements?open=r1");
  });

  it("tells the page once something is typed", async () => {
    const user = setup();
    expect(onDirty).not.toHaveBeenCalledWith(true);
    await user.type(screen.getByLabelText(/Job title/), "s");
    expect(onDirty).toHaveBeenCalledWith(true);
  });
});

describe("RequirementWizardForm in add mode", () => {
  it("keeps Continue as the only forward action and Enter moves on (no Save changes)", async () => {
    const user = setup(null);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(onDirty).toHaveBeenCalledWith(true);
    await user.type(screen.getByLabelText(/Job title/), "Support executive");
    await user.type(screen.getByLabelText(/Openings/), "2{Enter}");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Candidate profile" })).toBeTruthy();
  });

  it("points the back link and breadcrumb at the plain list", () => {
    setup(null);
    expect(screen.getByRole("link", { name: /Back to requirements/ }).getAttribute("href")).toBe("/requirements");
    expect(screen.getByRole("link", { name: "Requirements" }).getAttribute("href")).toBe("/requirements");
  });

  it("sends one create for two rapid submits on Review while the first is in flight (T-2386c)", async () => {
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/Job title/), "Support executive");
    await user.type(screen.getByLabelText(/Openings/), "2");
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: /^Continue/ }));
    const form = (screen.getByRole("button", { name: "Add requirement" }) as HTMLButtonElement).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("disables Add requirement after the create succeeds until the page leaves", async () => {
    mocks.create.mockImplementation((_vars: unknown, options: { onSuccess: (saved: Requirement) => void }) => options.onSuccess(REQUIREMENT));
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/Job title/), "Support executive");
    await user.type(screen.getByLabelText(/Openings/), "2");
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(screen.getByRole("heading", { level: 2, name: "Review" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const saving = screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
    fireEvent.submit(saving.closest("form") as HTMLFormElement);
    expect(mocks.create).toHaveBeenCalledOnce();
  });
});

describe("RequirementWizardForm Send to (T-2454, D-22454)", () => {
  /** Adds a requirement up to the Commercials step: client, title, openings, then Continue twice. */
  async function toCommercials() {
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/Job title/), "Support executive");
    await user.type(screen.getByLabelText(/Openings/), "2");
    for (let i = 0; i < 2; i += 1) await user.click(screen.getByRole("button", { name: /^Continue/ }));
    return user;
  }

  it("offers people and vendors to send it to when adding", async () => {
    await toCommercials();
    expect(screen.getByRole("heading", { name: "Send to" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tick person" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tick vendor" })).toBeTruthy();
  });

  it("sends the ticked people and vendors with the create, once each", async () => {
    const user = await toCommercials();
    await user.click(screen.getByRole("button", { name: "Tick person" }));
    await user.click(screen.getByRole("button", { name: "Tick vendor" }));
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(screen.getByText("Deepa Nine")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ clientId: "c1", title: "Support executive", userIds: ["u9"], vendorIds: ["v9"] });
  });

  it("a second tick of the same person takes them off again", async () => {
    const user = await toCommercials();
    await user.click(screen.getByRole("button", { name: "Tick person" }));
    await user.click(screen.getByRole("button", { name: "Tick person" }));
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty("userIds");
  });

  it("sends neither list when nobody is ticked", async () => {
    const user = await toCommercials();
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty("userIds");
    expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty("vendorIds");
  });

  it("without the vendors assign permission shows only people, and sends no vendors", async () => {
    perms.assignVendors = false;
    await toCommercials();
    expect(screen.getByRole("button", { name: "Tick person" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tick vendor" })).toBeNull();
  });

  it("without the requirements assign permission shows only vendors", async () => {
    perms.assignRequirements = false;
    await toCommercials();
    expect(screen.queryByRole("button", { name: "Tick person" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tick vendor" })).toBeTruthy();
  });

  it("without either permission shows no Send to part at all", async () => {
    perms.assignRequirements = false;
    perms.assignVendors = false;
    await toCommercials();
    expect(screen.queryByRole("heading", { name: "Send to" })).toBeNull();
    expect(screen.queryByTestId("chooser")).toBeNull();
  });

  it("an edit has no Send to part", () => {
    setup();
    expect(screen.queryByTestId("chooser")).toBeNull();
  });
});

describe("RequirementWizardForm client questions (T-2460)", () => {
  const shift = { id: "f1", label: "Shift", type: "CHOICE", options: ["Day", "Night"], required: true, position: 0 };

  it("shows no questions before a client is chosen, and reads none", () => {
    setup(null);
    expect(screen.queryByRole("region", { name: "Client questions" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
    expect(questions.reads.every((r) => !r.enabled)).toBe(true);
  });

  it.each(["BOSS", "MANAGER"])("lists the chosen client's questions read-only with Add question for %s", async (role) => {
    session.role = role;
    questions.items = [shift];
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    const region = screen.getByRole("region", { name: "Client questions" });
    expect(region.textContent).toContain("Shift");
    expect(region.textContent).toContain("Choice");
    expect(region.textContent).toContain("Required");
    expect(screen.getByRole("button", { name: /Add question/ })).toBeTruthy();
    expect(questions.reads.at(-1)).toEqual({ clientId: "c1", enabled: true });
  });

  it("says when the chosen client has no questions yet", async () => {
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.getByText("No client questions yet")).toBeTruthy();
  });

  it("shows no questions to a role that may not read them", async () => {
    session.role = "TL";
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.queryByRole("region", { name: "Client questions" })).toBeNull();
    expect(questions.reads.every((r) => !r.enabled)).toBe(true);
  });

  it("shows no questions list when editing (the client is fixed)", () => {
    setup(REQUIREMENT);
    expect(screen.queryByRole("region", { name: "Client questions" })).toBeNull();
  });

  it("adding a question stays in the dialog and puts nothing into the requirement body", async () => {
    questions.create.mockImplementation((_clientId: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) =>
      opts.onSuccess({ id: "f9", label: "Night shifts", type: "TEXT", options: [], required: false, position: 1 }),
    );
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts{Enter}");
    expect(questions.create).toHaveBeenCalledOnce();
    expect(questions.create.mock.calls[0]?.[0]).toBe("c1");
    // Enter in the dialog neither moves the wizard on nor saves it.
    expect(screen.getByRole("heading", { level: 2, name: "Client & role" })).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Job title/), "Support executive");
    await user.type(screen.getByLabelText(/Openings/), "2");
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(mocks.create).toHaveBeenCalledOnce();
    const body = JSON.stringify(mocks.create.mock.calls[0]?.[0]);
    expect(body).not.toContain("Night shifts");
    expect(body).not.toMatch(/customSubmission|clientFields|question/i);
  });
});

describe("RequirementWizardForm custom fields (T-2426)", () => {
  const def = (id: string, label: string, type: string) => ({ id, label, type, options: [], hint: null });
  const TEAM = def("f1", "Team size", "NUMBER");
  const SHIFT = def("f2", "Shift", "TEXT");
  const withValues = (customFields: Record<string, unknown>) => ({ ...REQUIREMENT, customFields }) as unknown as Requirement;

  it("shows no Additional details while the fields load or when there are none", () => {
    setup();
    expect(screen.queryByText("Additional details")).toBeNull();
    expect([...custom.entities]).toEqual(["REQUIREMENT"]);
  });

  it("edit: starts from the saved values, even when the fields load after the form opens, and sends only the changed one", async () => {
    const requirement = withValues({ f1: 5, f2: "Night" });
    const props = { requirement, onCancel: vi.fn(), onSaved, onDirty };
    const { rerender } = render(<RequirementWizardForm {...props} />);
    custom.items = [TEAM, SHIFT];
    rerender(<RequirementWizardForm {...props} />);
    const team = screen.getByLabelText("Team size") as HTMLInputElement;
    expect(team.value).toBe("5");
    fireEvent.change(team, { target: { value: "8" } });
    expect(onDirty).toHaveBeenCalledWith(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({ id: "r1", body: { customFields: { f1: 8 } } });
  });

  it("edit: emptying a value clears it with null", async () => {
    custom.items = [SHIFT];
    const user = setup(withValues({ f2: "Night" }));
    fireEvent.change(screen.getByLabelText("Shift"), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({ id: "r1", body: { customFields: { f2: null } } });
  });

  it("a wrong number stops the save on the Candidate profile step, and typing clears its message", async () => {
    custom.items = [TEAM];
    const user = setup(withValues({}));
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "many" } });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Candidate profile" })).toBeTruthy();
    expect(screen.getByText("Enter a number for Team size.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Team size/), { target: { value: "4" } });
    expect(screen.queryByText("Enter a number for Team size.")).toBeNull();
  });

  it("a value the API refuses opens the step that shows it", async () => {
    custom.items = [SHIFT];
    mocks.update.mockImplementation((_vars: unknown, options: { onError: (error: Error) => void }) =>
      options.onError(new ApiError(400, ["Keep Shift to 500 characters."], undefined, { "customFields.f2": ["Keep Shift to 500 characters."] })),
    );
    const user = setup(withValues({}));
    fireEvent.change(screen.getByLabelText("Shift"), { target: { value: "x" } });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("heading", { level: 2, name: "Candidate profile" })).toBeTruthy();
  });

  it("add: the review shows the value and the create sends it", async () => {
    custom.items = [TEAM, SHIFT];
    const user = setup(null);
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/Job title/), "Telecaller");
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "12" } });
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    await user.click(screen.getByRole("button", { name: /^Continue to review/ }));
    const card = screen.getByRole("region", { name: "Candidate profile" });
    expect(card.textContent).toContain("Team size12");
    expect(card.textContent).toContain("ShiftNot stated");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ clientId: "c1", title: "Telecaller", customFields: { f1: 12 } });
  });
});
