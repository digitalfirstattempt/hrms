// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorFormSheet } from "./vendor-form-sheet";
import type { Vendor, VendorDraft } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const queries = vi.hoisted(() => ({
  useCreateVendor: vi.fn(),
  useUpdateVendor: vi.fn(),
  useSubmitVendorDraft: vi.fn(),
  useSaveVendorDraft: vi.fn(),
  useIssueVendorDraftLink: vi.fn(),
  useRevokeVendorDraftLink: vi.fn(),
  useDiscardVendorDraft: vi.fn(),
  useManagerOptions: vi.fn(),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let submitDraft: Mutation;
let saveDraft: Mutation;
let issue: Mutation;
let revoke: Mutation;
let discard: Mutation;

function wire(role = "BOSS") {
  create = mut();
  update = mut();
  submitDraft = mut();
  saveDraft = mut();
  issue = mut();
  revoke = mut();
  discard = mut();
  queries.useCreateVendor.mockReturnValue(create);
  queries.useUpdateVendor.mockReturnValue(update);
  queries.useSubmitVendorDraft.mockReturnValue(submitDraft);
  queries.useSaveVendorDraft.mockReturnValue(saveDraft);
  queries.useIssueVendorDraftLink.mockReturnValue(issue);
  queries.useRevokeVendorDraftLink.mockReturnValue(revoke);
  queries.useDiscardVendorDraft.mockReturnValue(discard);
  queries.useManagerOptions.mockReturnValue({ data: { items: [{ id: "m1", name: "Deepa Manager" }] } });
  session.useCurrentUser.mockReturnValue({ id: "me", role });
}

const vendor = (over: Record<string, unknown> = {}) =>
  ({
    id: "v1",
    name: "Deepa Staffing",
    city: "Pune",
    contactName: "Deepa",
    contactPhone: "9876543210",
    contactEmail: "d@agency.in",
    gstin: null,
    status: "ACTIVE",
    vendorType: "AGENCY",
    payoutKind: null,
    payoutBasisPoints: null,
    payoutFlatPaise: null,
    payoutDays: null,
    payoutTerms: null,
    replacementDays: null,
    specialties: [],
    preferredCities: ["Pune", "Mumbai"],
    sourcingCapacity: null,
    maxActiveJobs: null,
    maxOpenPerJob: null,
    owner: { id: "me", name: "Deepa Owner" },
    ...over,
  }) as unknown as Vendor;

const draft = (over: Record<string, unknown> = {}) =>
  ({
    id: "d1",
    state: "OPEN",
    step: 1,
    data: { name: "Deepa Draft", city: "Delhi", vendorType: "FREELANCER", status: "ACTIVE", payoutKind: "FLAT", payoutFlat: "5000", payoutDays: "30", preferredCities: "Delhi" },
    owner: { id: "me", name: "Deepa Owner" },
    hasLink: false,
    linkExpiresAt: null,
    expiresAt: "2026-12-01T10:00:00.000Z",
    vendorId: null,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    ...over,
  }) as unknown as VendorDraft;

const onOpenChange = vi.fn();
const onSaved = vi.fn();
const show = (v: Vendor | null = null, d: VendorDraft | null = null) =>
  render(<VendorFormSheet vendor={v} draft={d} open onOpenChange={onOpenChange} onSaved={onSaved} />);

async function fillStepOne(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Agency name/), "Deepa Agency");
  await user.type(screen.getByLabelText(/^City/), "Pune");
  await user.type(screen.getByLabelText(/^Contact person/), "Deepa");
  await user.type(screen.getByLabelText(/^Phone/), "9876543210");
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  wire();
});
afterEach(cleanup);

describe("VendorFormSheet add wizard", () => {
  it("refuses Next on an empty first step and shows each missing field", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByText("Add vendor", { selector: "h2, [data-slot=sheet-title]" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Enter the agency name.")).toBeTruthy();
    expect(screen.getByText("Enter the city.")).toBeTruthy();
    expect(screen.getByText("Enter the contact person.")).toBeTruthy();
    expect(screen.getByText("Enter the phone number.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("refuses a phone that is not an Indian mobile", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    await user.clear(screen.getByLabelText(/^Phone/));
    await user.type(screen.getByLabelText(/^Phone/), "123");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText(/^Phone/).getAttribute("aria-invalid")).toBe("true");
  });

  it("walks the four steps, reads the summary back and creates the vendor with Me as manager", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    // step 2: sourcing
    await user.type(screen.getByLabelText(/Preferred hiring cities/), "Pune, Mumbai");
    await user.type(screen.getByLabelText(/Sourcing capacity/), "40");
    await user.click(screen.getByRole("button", { name: "Next" }));
    // step 3: terms, no payout terms
    await user.type(screen.getByLabelText(/^Most active jobs/), "5");
    await user.type(screen.getByLabelText(/^Most open candidates per job/), "3");
    await user.type(screen.getByLabelText(/Replacement period/), "90");
    await user.click(screen.getByRole("button", { name: "Next" }));
    // step 4: review
    expect(screen.getByText("Deepa Agency")).toBeTruthy();
    expect(screen.getByText("40 a month")).toBeTruthy();
    expect(screen.getByText("90 days after joining")).toBeTruthy();
    expect(screen.getByText("Pune, Mumbai")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(create.mutate).toHaveBeenCalledTimes(1);
    const body = create.mutate.mock.calls[0][0];
    expect(body).toMatchObject({
      name: "Deepa Agency",
      city: "Pune",
      contactName: "Deepa",
      contactPhone: "9876543210",
      contactEmail: null,
      gstin: null,
      payoutKind: null,
      payoutDays: null,
      replacementDays: 90,
      sourcingCapacity: 40,
      maxActiveJobs: 5,
      maxOpenPerJob: 3,
      preferredCities: ["Pune", "Mumbai"],
      ownerId: "me",
      vendorType: "AGENCY",
      status: "ACTIVE",
    });
    // success path of the mutation: toast and onSaved
    create.mutate.mock.calls[0][1].onSuccess({ name: "Deepa Agency" });
    expect(toast.success).toHaveBeenCalledWith("Deepa Agency added.");
    expect(onSaved).toHaveBeenCalled();
  });

  it("checks the payout fields on the terms step and sends the percent as basis points", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("combobox", { name: /How the vendor is paid/ }));
    await user.click(await screen.findByRole("option", { name: /Percentage|Percent/i }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Enter the percentage of CTC.")).toBeTruthy();
    expect(screen.getByText("Enter the days after joining.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Percentage of CTC/), "8.33");
    await user.type(screen.getByLabelText(/Due after joining/), "30");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ payoutKind: "PERCENT_OF_CTC", payoutBasisPoints: 833, payoutFlatPaise: null, payoutDays: 30 });
  });

  it("asks for a flat amount and sends it in paise", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("combobox", { name: /How the vendor is paid/ }));
    await user.click(await screen.findByRole("option", { name: /Flat/i }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Enter the flat amount.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Flat amount/), "50000");
    await user.type(screen.getByLabelText(/Due after joining/), "0");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/50,000/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ payoutKind: "FLAT", payoutFlatPaise: 5000000, payoutBasisPoints: null, payoutDays: 0 });
  });

  it("goes back a step with Back", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("sends the wizard back to the step that holds a field the API refused", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    const { onError } = create.mutate.mock.calls[0][1];
    onError(new ApiError(400, ["Enter a valid phone number."], undefined, { contactPhone: ["Enter a valid phone number."] }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).toBeTruthy());
    // a non-API error leaves the step alone
    onError(new Error("network"));
  });

  it("a Manager gets no manager picker and sends no ownerId", async () => {
    wire("MANAGER");
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("combobox", { name: /^Manager/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(create.mutate.mock.calls[0][0]).not.toHaveProperty("ownerId");
  });

  it("the Owner can hand the vendor to another manager", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("combobox", { name: /^Manager/ }));
    await user.click(await screen.findByRole("option", { name: "Deepa Manager" }));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ ownerId: "m1" });
  });

  it("changes vendor type, name label and status", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: /Vendor type/ }));
    await user.click(await screen.findByRole("option", { name: /Freelancer/i }));
    expect(screen.getByLabelText(/^Name/)).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: /Status/ }));
    const options = await screen.findAllByRole("option");
    await user.click(options[options.length - 1]);
  });

  it("ticks a specialty on the sourcing step", async () => {
    const user = userEvent.setup();
    show();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    const boxes = screen.getAllByRole("checkbox");
    await user.click(boxes[0]);
    expect((boxes[0] as HTMLInputElement).checked).toBe(true);
  });

  it("shows a failed save in the form", () => {
    create.error = new ApiError(500, ["Server said no."]);
    show();
    expect(screen.queryAllByText("Server said no.").length).toBeGreaterThan(0);
  });
});

describe("VendorFormSheet closing", () => {
  it("closes at once while nothing was typed", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("asks before throwing away typing, and keeps the form on Cancel", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Agency name/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("Discard this vendor?")).toBeTruthy();
    const dialog = screen.getByRole("dialog", { name: "Discard this vendor?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Discard this vendor?")).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("closes after Discard is confirmed", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Agency name/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("VendorFormSheet edit", () => {
  it("fills the fields, fixes the vendor type and shows every section at once", () => {
    show(vendor({ vendorType: "FREELANCER", gstin: "27AAPFU0939F1ZV" }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Deepa Staffing");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("d@agency.in");
    expect((screen.getByLabelText("Preferred hiring cities") as HTMLInputElement).value).toBe("Pune, Mumbai");
    expect(screen.getByText("Fixed once the vendor is added.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  });

  it("sends only the changed vendor through update with the status", async () => {
    const user = userEvent.setup();
    show(vendor({ payoutKind: "PERCENT_OF_CTC", payoutBasisPoints: 833, payoutDays: 30 }));
    expect((screen.getByLabelText(/Percentage of CTC/) as HTMLInputElement).value).toBe("8.33");
    await user.clear(screen.getByLabelText(/^City/));
    await user.type(screen.getByLabelText(/^City/), "Nashik");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledTimes(1);
    const [arg, opts] = update.mutate.mock.calls[0];
    expect(arg).toMatchObject({ id: "v1", body: { city: "Nashik", status: "ACTIVE", payoutBasisPoints: 833, payoutDays: 30 } });
    opts.onSuccess({ name: "Deepa Staffing" });
    expect(toast.success).toHaveBeenCalledWith("Deepa Staffing updated.");
  });

  it("shows a flat payout in rupees", () => {
    show(vendor({ payoutKind: "FLAT", payoutFlatPaise: 5000000, payoutDays: 10 }));
    expect((screen.getByLabelText(/Flat amount/) as HTMLInputElement).value).toBe("50000");
  });

  it("a suspended vendor has no status field and sends no status", async () => {
    const user = userEvent.setup();
    show(vendor({ status: "SUSPENDED" }));
    expect(screen.queryByRole("combobox", { name: /^Status/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate.mock.calls[0][0].body).not.toHaveProperty("status");
  });

  it("keeps a former manager choosable for the Owner", () => {
    show(vendor({ owner: { id: "gone", name: "Deepa Former" } }));
    expect(screen.getByRole("combobox", { name: /^Manager/ }).textContent).toContain("Deepa Former");
  });
});

describe("VendorFormSheet drafts", () => {
  it("opens on the saved step with the saved text and the draft bar", () => {
    show(null, draft());
    expect(screen.getByRole("group", { name: "Saved draft" })).toBeTruthy();
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Deepa Draft");
    expect((screen.getByLabelText("Preferred hiring cities") as HTMLInputElement).value).toBe("Delhi");
  });

  it("saves a draft without checking anything", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Agency name/), "Deepa Half");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(saveDraft.mutate).toHaveBeenCalledTimes(1);
    const [arg, opts] = saveDraft.mutate.mock.calls[0];
    expect(arg.id).toBeNull();
    expect(arg.body).toMatchObject({ step: 0, data: { name: "Deepa Half", vendorType: "AGENCY" } });
    opts.onSuccess(draft());
    expect(toast.success).toHaveBeenCalledWith("Draft saved.");
    expect(await screen.findByRole("group", { name: "Saved draft" })).toBeTruthy();
  });

  it("submits a saved draft through the draft route", async () => {
    const user = userEvent.setup();
    show(null, draft({ step: 3 }));
    await user.click(screen.getByRole("button", { name: "Add vendor" }));
    expect(submitDraft.mutate.mock.calls[0][0]).toMatchObject({ id: "d1", body: { vendorType: "FREELANCER" } });
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("shows the link expiry and turns the resume link off", async () => {
    const user = userEvent.setup();
    show(null, draft({ hasLink: true, linkExpiresAt: "2026-11-20T10:00:00.000Z" }));
    expect(screen.getByText(/Resume link works until/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Turn off link" }));
    expect(revoke.mutate).toHaveBeenCalledWith("d1", expect.anything());
    revoke.mutate.mock.calls[0][1].onSuccess(draft());
    expect(toast.success).toHaveBeenCalledWith("Resume link turned off.");
  });

  it("copies a new resume link and shows it in a box", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show(null, draft());
    await user.click(screen.getByRole("button", { name: "Copy resume link" }));
    expect(issue.mutate).toHaveBeenCalledWith("d1", expect.anything());
    await issue.mutate.mock.calls[0][1].onSuccess({ draft: draft({ hasLink: true }), token: "tok123" });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/vendors#resume=tok123"));
    expect(toast.success).toHaveBeenCalledWith("Resume link copied.");
    expect((await screen.findByLabelText("Resume link") as HTMLInputElement).value).toContain("tok123");
  });

  it("tells the person to copy by hand when the clipboard refuses", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    show(null, draft({ hasLink: true }));
    await user.click(screen.getByRole("button", { name: "New resume link" }));
    await issue.mutate.mock.calls[0][1].onSuccess({ draft: draft({ hasLink: true }), token: "t2" });
    expect(toast.message).toHaveBeenCalledWith("Copy the resume link from the box.");
  });

  it("discards a draft after a confirm and closes the sheet", async () => {
    const user = userEvent.setup();
    show(null, draft());
    await user.click(screen.getByRole("button", { name: /Discard draft/ }));
    const confirm = screen.getAllByRole("button", { name: "Discard draft" }).pop();
    if (!confirm) throw new Error("no confirm button");
    await user.click(confirm);
    expect(discard.mutate).toHaveBeenCalledWith("d1", expect.anything());
    discard.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Draft discarded.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
