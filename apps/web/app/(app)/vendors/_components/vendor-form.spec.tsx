// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Vendor, VendorDraft } from "./queries";
import { VendorForm } from "./vendor-form";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), submitDraft: vi.fn(), saveDraft: vi.fn(), fields: [] as unknown[] }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: () => ({ data: { items: mocks.fields } }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: "MANAGER" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./queries", () => {
  const write = (mutate: () => void) => ({ mutate, isPending: false, error: null });
  return {
    useCreateVendor: () => write(mocks.create),
    useUpdateVendor: () => write(mocks.update),
    useSubmitVendorDraft: () => write(mocks.submitDraft),
    useSaveVendorDraft: () => write(mocks.saveDraft),
    useManagerOptions: () => ({ data: { items: [] } }),
    useIssueVendorDraftLink: () => write(vi.fn()),
    useRevokeVendorDraftLink: () => write(vi.fn()),
    useDiscardVendorDraft: () => write(vi.fn()),
  };
});

const FILLED = { name: "Deepa Staffing", city: "Pune", contactName: "Deepa", contactPhone: "9876543210" };

/** An open draft saved on step `step` with `data` typed. */
function draftOf(data: VendorDraft["data"], step = 3): VendorDraft {
  return {
    id: "d1",
    state: "OPEN",
    step,
    data,
    owner: { id: "u1", name: "Deepa" },
    hasLink: false,
    linkExpiresAt: null,
    expiresAt: "2026-12-11T10:00:00.000Z",
    vendorId: null,
    createdAt: "2026-11-27T10:00:00.000Z",
    updatedAt: "2026-11-27T10:00:00.000Z",
  } as VendorDraft;
}

const onSaved = vi.fn();
const onBack = vi.fn();

function setup(draft: VendorDraft | null) {
  render(<VendorForm vendor={null} draft={draft} onCancel={vi.fn()} onClose={vi.fn()} onSaved={onSaved} onBack={onBack} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mocks.fields = [];
  for (const fn of [mocks.create, mocks.update, mocks.submitDraft, mocks.saveDraft, onSaved, onBack]) fn.mockReset();
});
afterEach(cleanup);

describe("VendorForm wizard", () => {
  it("checks every step before Add vendor and opens the first failing one, even when Review was opened from the tabs (T-2386b)", async () => {
    const user = setup(draftOf({ name: "Deepa Staffing" }));
    expect(screen.getByRole("heading", { level: 2, name: "Review and add" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(mocks.submitDraft).not.toHaveBeenCalled();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Agency details" })).toBeTruthy();
    expect(screen.getByText("Enter the city.")).toBeTruthy();
    expect(screen.getByText("Enter the phone number.")).toBeTruthy();
  });

  it("opens the terms step when only the payout terms are incomplete", async () => {
    const user = setup(draftOf({ ...FILLED, payoutKind: "FLAT" }));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(mocks.submitDraft).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: "Limits and payout" })).toBeTruthy();
    expect(screen.getByText("Enter the flat amount.")).toBeTruthy();
  });

  it("submits a draft whose steps all pass", async () => {
    const user = setup(draftOf(FILLED));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(mocks.submitDraft).toHaveBeenCalledOnce();
    expect(mocks.submitDraft.mock.calls[0]?.[0]).toMatchObject({ id: "d1", body: { name: "Deepa Staffing", city: "Pune", vendorType: "AGENCY" } });
  });

  it("keeps Add vendor and Save draft disabled after the add succeeds, so a second click cannot post twice (T-2386b)", async () => {
    mocks.submitDraft.mockImplementation((_vars: unknown, options: { onSuccess: (vendor: Vendor) => void }) => options.onSuccess({ id: "v1", name: "Deepa Staffing" } as Vendor));
    const user = setup(draftOf(FILLED));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(onSaved).toHaveBeenCalledOnce();
    const saving = screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Save draft/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(saving.closest("form") as HTMLFormElement);
    expect(mocks.submitDraft).toHaveBeenCalledOnce();
  });

  it("sends one submit for two rapid clicks on Add vendor while the first is in flight (T-2386c)", async () => {
    // The mutation never settles here, as a real request is still running when the second click lands.
    setup(draftOf(FILLED));
    const form = (screen.getByRole("button", { name: "Add vendor" }) as HTMLButtonElement).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(mocks.submitDraft).toHaveBeenCalledOnce();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
  });

  it("lets Add vendor try again after the submit fails", async () => {
    mocks.submitDraft.mockImplementation((_vars: unknown, options: { onError: (error: Error) => void }) => options.onError(new Error("Network down")));
    setup(draftOf(FILLED));
    const form = (screen.getByRole("button", { name: "Add vendor" }) as HTMLButtonElement).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(mocks.submitDraft).toHaveBeenCalledTimes(2);
  });

  it("sends the back link and the Vendors breadcrumb through onBack", async () => {
    const user = setup(null);
    await user.click(screen.getByRole("link", { name: /Back to vendors/ }));
    expect(onBack).toHaveBeenLastCalledWith("/vendors");
    await user.click(screen.getByRole("link", { name: "Vendors" }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

const vendorOf = (gstin: string | null) =>
  ({
    id: "v1",
    ...FILLED,
    contactEmail: null,
    gstin,
    status: "ACTIVE",
    vendorType: "AGENCY",
    owner: { id: "u1", name: "Deepa" },
    payoutTerms: null,
    payoutKind: null,
    payoutBasisPoints: null,
    payoutFlatPaise: null,
    payoutDays: null,
    replacementDays: null,
    specialties: [],
    preferredCities: [],
    sourcingCapacity: null,
    maxActiveJobs: null,
    maxOpenPerJob: null,
    alternatePhone: null,
    registeredAddress: null,
    baseState: null,
    basePin: null,
    workingLocations: [],
  }) as unknown as Vendor;

describe("VendorForm edit (T-2441)", () => {
  const save = () => {
    render(<VendorForm vendor={vendorOf("27AAPFU0939F1ZA")} draft={null} onCancel={vi.fn()} onClose={vi.fn()} onSaved={onSaved} onBack={onBack} />);
    return screen.getByLabelText("GSTIN") as HTMLInputElement;
  };
  const sentBody = () => (mocks.update.mock.calls[0]?.[0] as { body: Record<string, unknown> }).body;

  it("leaves an unchanged GSTIN saved before the rule out of the update", () => {
    const input = save();
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(sentBody()).not.toHaveProperty("gstin");
  });

  it("sends a changed GSTIN, and a cleared one as null", () => {
    const input = save();
    fireEvent.change(input, { target: { value: "27AAPFU0939F1ZV" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(sentBody().gstin).toBe("27AAPFU0939F1ZV");
    cleanup();
    mocks.update.mockReset();
    const again = save();
    fireEvent.change(again, { target: { value: "" } });
    fireEvent.submit(again.closest("form") as HTMLFormElement);
    expect(sentBody().gstin).toBeNull();
  });
});

describe("VendorForm custom fields (T-2427)", () => {
  const field = (id: string, label: string, type: string, options: string[] = []) => ({ id, label, type, options, hint: null });
  const FIELDS = [field("f1", "Grade", "SELECT", ["A", "B"]), field("f2", "Team size", "NUMBER"), field("f3", "Remote", "BOOLEAN"), field("f4", "Skills", "MULTISELECT", ["Sales", "IT"])];
  beforeEach(() => {
    mocks.fields = FIELDS;
  });
  const edit = (customFields: Record<string, unknown>) => {
    render(<VendorForm vendor={{ ...vendorOf(null), customFields } as Vendor} draft={null} onCancel={vi.fn()} onClose={vi.fn()} onSaved={onSaved} onBack={onBack} />);
    return () => fireEvent.submit(screen.getByLabelText("Grade").closest("form") as HTMLFormElement);
  };
  const edited = () => (mocks.update.mock.calls[0]?.[0] as { body: Record<string, unknown> }).body;
  const added = () => (mocks.submitDraft.mock.calls[0]?.[0] as { body: Record<string, unknown> }).body;

  it("shows no section when the agency has no field, and sends no key", async () => {
    mocks.fields = [];
    const user = setup(draftOf(FILLED));
    expect(screen.queryByText("Additional details")).toBeNull();
    expect(screen.queryByText(/Save draft does not keep/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(added()).not.toHaveProperty("customFields");
  });

  it("adds the filled fields only, and prints them in the review", async () => {
    const user = setup(draftOf(FILLED, 0));
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Remote"), { target: { value: "no" } });
    fireEvent.change(screen.getByLabelText("Grade"), { target: { value: "A" } });
    fireEvent.change(screen.getByLabelText("Grade"), { target: { value: "" } });
    fireEvent.click(screen.getByLabelText("IT", { selector: 'input[name="custom-f4-IT"]' }));
    for (const name of ["Continue", "Continue", "Continue to review"]) await user.click(screen.getByRole("button", { name }));
    const cards = document.body.textContent ?? "";
    expect(cards).toContain("Team size");
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(added().customFields).toEqual({ f2: 0, f3: false, f4: ["IT"] });
  });

  it("holds the first step while a number is not a number, and clears the error as it is typed again", async () => {
    const user = setup(draftOf(FILLED, 0));
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "many" } });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { level: 2, name: "Agency details" })).toBeTruthy();
    expect(screen.getByText("Enter a number for Team size.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Team size"));
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "12" } });
    expect(screen.queryByText("Enter a number for Team size.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { level: 2, name: "Specialization and geography" })).toBeTruthy();
  });

  it("goes back to the step of a custom field the API refuses", async () => {
    mocks.submitDraft.mockImplementation((_vars: unknown, options: { onError: (error: Error) => void }) =>
      options.onError(new ApiError(400, ["Choose one of the listed options for Grade."], undefined, { "customFields.f1": ["Choose one of the listed options for Grade."] })),
    );
    const user = setup(draftOf(FILLED));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(screen.getByRole("heading", { level: 2, name: "Agency details" })).toBeTruthy();
  });

  it("says that a draft does not keep them", () => {
    setup(null);
    expect(screen.getByText(/Save draft does not keep the additional details/)).toBeTruthy();
  });

  it("shows the stored values on edit and sends none when nothing changed", () => {
    const submit = edit({ f1: "Old grade", f2: 5, f3: true, f4: ["IT"], gone: "x" });
    expect((screen.getByLabelText("Grade") as HTMLSelectElement).value).toBe("Old grade");
    expect((screen.getByLabelText("Team size") as HTMLInputElement).value).toBe("5");
    expect((screen.getByLabelText("Remote") as HTMLSelectElement).value).toBe("yes");
    submit();
    expect(edited().customFields).toEqual({});
  });

  it("sends only the changed fields on edit, null for a cleared one", () => {
    const submit = edit({ f1: "Old grade", f2: 5, f3: true, f4: ["IT"] });
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Remote"), { target: { value: "no" } });
    submit();
    expect(edited().customFields).toEqual({ f2: null, f3: false });
  });

  it("does not save an edit with a text that is not a number", () => {
    const submit = edit({});
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "x" } });
    submit();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a number for Team size.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Team size"), { target: { value: "7" } });
    expect(screen.queryByText("Enter a number for Team size.")).toBeNull();
    submit();
    expect(edited().customFields).toEqual({ f2: 7 });
  });

  describe("a required field (T-2425a)", () => {
    beforeEach(() => {
      mocks.fields = [{ ...FIELDS[0], required: true }, FIELDS[1]];
    });

    it("is marked and holds the wizard's first step until it is filled", async () => {
      const user = setup(draftOf(FILLED, 0));
      expect(screen.getByText("Grade").textContent).toBe("Grade*");
      await user.click(screen.getByRole("button", { name: "Continue" }));
      expect(screen.getByRole("heading", { level: 2, name: "Agency details" })).toBeTruthy();
      expect(screen.getByText("Fill in Grade.")).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/^Grade/), { target: { value: "A" } });
      expect(screen.queryByText("Fill in Grade.")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Continue" }));
      expect(screen.getByRole("heading", { level: 2, name: "Specialization and geography" })).toBeTruthy();
    });

    it("never stops Save draft", async () => {
      const user = setup(draftOf(FILLED, 0));
      await user.click(screen.getByRole("button", { name: "Save draft" }));
      expect(screen.queryByText("Fill in Grade.")).toBeNull();
    });

    it("stops an edit while neither a stored nor a typed value is there", () => {
      render(<VendorForm vendor={{ ...vendorOf(null), customFields: {} } as Vendor} draft={null} onCancel={vi.fn()} onClose={vi.fn()} onSaved={onSaved} onBack={onBack} />);
      const form = screen.getByLabelText(/^Grade/).closest("form") as HTMLFormElement;
      fireEvent.submit(form);
      expect(mocks.update).not.toHaveBeenCalled();
      expect(screen.getByText("Fill in Grade.")).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/^Grade/), { target: { value: "B" } });
      fireEvent.submit(form);
      expect(edited().customFields).toEqual({ f1: "B" });
    });

    it("lets an edit through when the value is stored", () => {
      render(<VendorForm vendor={{ ...vendorOf(null), customFields: { f1: "Old grade" } } as Vendor} draft={null} onCancel={vi.fn()} onClose={vi.fn()} onSaved={onSaved} onBack={onBack} />);
      fireEvent.submit(screen.getByLabelText(/^Grade/).closest("form") as HTMLFormElement);
      expect(edited().customFields).toEqual({});
    });
  });
});
