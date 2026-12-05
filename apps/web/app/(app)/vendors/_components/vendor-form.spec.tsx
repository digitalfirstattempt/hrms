// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Vendor, VendorDraft } from "./queries";
import { VendorForm } from "./vendor-form";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), submitDraft: vi.fn(), saveDraft: vi.fn() }));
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
  for (const fn of [...Object.values(mocks), onSaved, onBack]) fn.mockReset();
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

describe("VendorForm edit (T-2441)", () => {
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
