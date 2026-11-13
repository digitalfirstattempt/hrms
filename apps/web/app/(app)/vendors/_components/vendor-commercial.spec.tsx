// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorCommercial } from "./vendor-commercial";
import type { Vendor } from "./queries";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function versions(items: unknown[], extra: Record<string, unknown> = {}) {
  mocks.api.GET.mockResolvedValue(ok({ items, total: items.length, page: 1, pageSize: 10, ...extra }));
}
const vendor = (over: Record<string, unknown> = {}) =>
  ({ id: "v1", name: "Deepa Staffing", payoutKind: "FLAT", payoutBasisPoints: null, payoutFlatPaise: 5000000, payoutDays: 30, ...over }) as unknown as Vendor;
const version = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  version: 2,
  state: "IN_FORCE",
  canVoid: false,
  payoutKind: "PERCENT_OF_CTC",
  payoutBasisPoints: 833,
  payoutFlatPaise: null,
  payoutDays: 30,
  effectiveFrom: "2026-11-01",
  replacementDays: 90,
  requireClientPaid: true,
  minSeatDays: 30,
  note: "Signed on 1 Nov",
  createdBy: { name: "Deepa Owner" },
  createdAt: "2026-10-30T10:00:00.000Z",
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  pdf: null,
  ...over,
});

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe("VendorCommercial list", () => {
  it("shows the standard terms, each version's terms, replacement, minimum days and note", async () => {
    versions([version()]);
    wrap(<VendorCommercial vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText("Version 2")).toBeTruthy();
    expect(screen.getByText("In force")).toBeTruthy();
    expect(screen.getByText(/replacement period 90 days/)).toBeTruthy();
    expect(screen.getByText(/Payable after the client invoice is paid · minimum 30 days in seat/)).toBeTruthy();
    expect(screen.getByText("Signed on 1 Nov")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add version|Void/ })).toBeNull();
  });

  it("says no payout is raised when there are no standard terms, and words singular days and unlimited periods", async () => {
    versions([version({ state: "UPCOMING", requireClientPaid: false, replacementDays: null, minSeatDays: null, note: null }), version({ id: "a2", version: 1, state: "SUPERSEDED", replacementDays: 1, minSeatDays: 1 })]);
    wrap(<VendorCommercial vendor={vendor({ payoutKind: null })} canWrite={false} />);
    expect(await screen.findByText(/no payout is raised/)).toBeTruthy();
    expect(await screen.findByText(/no replacement period/)).toBeTruthy();
    expect(screen.getByText(/Payable before the client pays · no minimum days in seat/)).toBeTruthy();
    expect(screen.getByText(/replacement period 1 day\b/)).toBeTruthy();
    expect(screen.getByText(/minimum 1 day in seat/)).toBeTruthy();
    expect(screen.getByText("Upcoming")).toBeTruthy();
    expect(screen.getByText("Replaced")).toBeTruthy();
  });

  it("shows empty, error with retry, and pages", async () => {
    versions([]);
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    expect(await screen.findByText("No agreement versions yet.")).toBeTruthy();
    cleanup();
    mocks.api.GET.mockResolvedValue(fail(500, "Versions are down."));
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    expect(await screen.findByText("Versions are down.")).toBeTruthy();
    cleanup();
    versions([version()], { total: 25 });
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{id}/agreements", { params: { path: { id: "v1" }, query: { page: 2, pageSize: 10 } } }));
  });
});

describe("voiding a version", () => {
  it("shows Void only where the API says canVoid, asks for a reason, then voids", async () => {
    versions([version({ state: "UPCOMING", canVoid: true })]);
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Void" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Void version" }));
    expect(await within(dialog).findByText("Give a reason.")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Reason/), "  Wrong terms ");
    await user.click(within(dialog).getByRole("button", { name: "Void version" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/agreements/{agreementId}/void", { params: { path: { id: "v1", agreementId: "a1" } }, body: { reason: "Wrong terms" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Version 2 voided."));
  });

  it("does not offer Void on a version that cannot be voided or to a read-only role", async () => {
    versions([version({ canVoid: false })]);
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    await screen.findByText("Version 2");
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
    cleanup();
    versions([version({ canVoid: true })]);
    wrap(<VendorCommercial vendor={vendor()} canWrite={false} />);
    await screen.findByText("Version 2");
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("shows the API's 409 and cancels", async () => {
    versions([version({ canVoid: true })]);
    mocks.api.POST.mockResolvedValue(fail(409, "That version has started."));
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Void" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "x");
    await user.click(within(dialog).getByRole("button", { name: "Void version" }));
    expect(await within(dialog).findByText("That version has started.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows who voided a version and why, and no PDF controls on it", async () => {
    versions([version({ state: "VOIDED", voidedAt: "2026-11-02T10:00:00.000Z", voidedBy: { name: "Deepa Manager" }, voidReason: "Wrong terms" })]);
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    expect(await screen.findByText(/Voided by Deepa Manager/)).toBeTruthy();
    expect(screen.getByText(/Wrong terms/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Attach PDF|Replace PDF/ })).toBeNull();
  });
});

describe("a version's signed PDF", () => {
  const pdf = { fileName: "v2.pdf", sizeBytes: 4096 };

  it("shows no PDF row to a reader when none is attached, and the file to a reader when it is", async () => {
    versions([version()]);
    wrap(<VendorCommercial vendor={vendor()} canWrite={false} />);
    await screen.findByText("Version 2");
    expect(screen.queryByText("No signed PDF yet.")).toBeNull();
    cleanup();
    versions([version({ pdf })]);
    wrap(<VendorCommercial vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText("v2.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Attach PDF|Replace PDF/ })).toBeNull();
  });

  it("attaches a PDF, and says Replace once there is one", async () => {
    versions([version()]);
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    expect(await screen.findByText("No signed PDF yet.")).toBeTruthy();
    await userEvent.setup().upload(screen.getByLabelText("Signed PDF for version 2"), new File(["%PDF"], "signed.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(mocks.api.PUT).toHaveBeenCalledWith("/vendors/{id}/agreements/{agreementId}/file", expect.objectContaining({ params: { path: { id: "v1", agreementId: "a1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Signed PDF saved on version 2."));
    cleanup();
    versions([version({ pdf })]);
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    expect(await screen.findByRole("button", { name: "Replace PDF" })).toBeTruthy();
  });

  it("refuses a non-PDF and a file over 2 MB, and shows the API's refusal", async () => {
    versions([version()]);
    mocks.api.PUT.mockResolvedValue(fail(413, "The PDF is too large."));
    wrap(<VendorCommercial vendor={vendor()} canWrite />);
    const strict = userEvent.setup({ applyAccept: false });
    const input = await screen.findByLabelText("Signed PDF for version 2");
    await strict.upload(input, new File(["x"], "signed.png", { type: "image/png" }));
    expect(screen.getAllByText(/PDF/).length).toBeGreaterThan(0);
    await strict.upload(input, new File([new Uint8Array(3 * 1024 * 1024)], "signed.pdf", { type: "application/pdf" }));
    expect(mocks.api.PUT).not.toHaveBeenCalled();
    await strict.upload(input, new File(["%PDF"], "signed.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("The PDF is too large.")).toBeTruthy();
  });

  it("downloads the PDF under its own name, and toasts when it fails", async () => {
    mocks.api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/vendors/{id}/agreements" ? ok({ items: [version({ pdf })], total: 1, page: 1, pageSize: 10 }) : ok(new Blob(["%PDF"]))),
    );
    wrap(<VendorCommercial vendor={vendor()} canWrite={false} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Download signed PDF of version 2" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "v2.pdf"));
    mocks.api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/vendors/{id}/agreements" ? ok({ items: [version({ pdf })], total: 1, page: 1, pageSize: 10 }) : fail(404, "No PDF.")),
    );
    await user.click(screen.getByRole("button", { name: "Download signed PDF of version 2" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("No PDF."));
  });
});

describe("adding a version", () => {
  async function open(over: Record<string, unknown> = {}) {
    versions([]);
    wrap(<VendorCommercial vendor={vendor(over)} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Add version/ }));
    return { user, dialog: await screen.findByRole("dialog") };
  }

  it("says what is missing instead of failing every rule", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("button", { name: "Add version" }));
    expect(await within(dialog).findByText("Enter the day the version starts.")).toBeTruthy();
    expect(within(dialog).getByText("Enter the days after joining the payout falls due.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("sends a flat version with only the flat amount, days, nulls for empty optional fields", async () => {
    mocks.api.POST.mockResolvedValue(ok({ version: 3 }));
    const { user, dialog } = await open();
    fireEvent.change(within(dialog).getByLabelText(/^Starts on/), { target: { value: "2026-12-01" } });
    await user.type(within(dialog).getByLabelText(/^Flat amount/), "50000");
    await user.type(within(dialog).getByLabelText(/^Due after joining/), "30");
    await user.click(within(dialog).getByRole("button", { name: "Add version" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/agreements", {
        params: { path: { id: "v1" } },
        body: { effectiveFrom: "2026-12-01", payoutKind: "FLAT", payoutBasisPoints: null, payoutFlatPaise: 5000000, payoutDays: 30, replacementDays: null, requireClientPaid: true, minSeatDays: null, note: null },
      }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Version 3 added for Deepa Staffing."));
  });

  it("sends a percentage version with every optional field and the client-paid box unticked", async () => {
    mocks.api.POST.mockResolvedValue(ok({ version: 3 }));
    const { user, dialog } = await open({ payoutKind: null });
    expect(within(dialog).getByLabelText(/^Percentage of CTC/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/^Starts on/), { target: { value: "2026-12-01" } });
    await user.type(within(dialog).getByLabelText(/^Percentage of CTC/), "8.33");
    await user.type(within(dialog).getByLabelText(/^Due after joining/), "0");
    await user.type(within(dialog).getByLabelText(/^Replacement period/), "90");
    await user.type(within(dialog).getByLabelText(/^Minimum days in seat/), "45");
    await user.click(within(dialog).getByRole("checkbox"));
    await user.type(within(dialog).getByLabelText("Note"), "  Signed 1 Dec ");
    await user.click(within(dialog).getByRole("button", { name: "Add version" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/agreements", {
        params: { path: { id: "v1" } },
        body: { effectiveFrom: "2026-12-01", payoutKind: "PERCENT_OF_CTC", payoutBasisPoints: 833, payoutFlatPaise: null, payoutDays: 0, replacementDays: 90, requireClientPaid: false, minSeatDays: 45, note: "Signed 1 Dec" },
      }),
    );
  });

  it("swaps the amount field when the kind changes", async () => {
    const { user, dialog } = await open({ payoutKind: null });
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Flat amount" }));
    expect(within(dialog).getByLabelText(/^Flat amount/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/^Percentage of CTC/)).toBeNull();
  });

  it("shows the API's sentence by the field and cancels", async () => {
    mocks.api.POST.mockResolvedValue({ data: undefined, error: { message: "Validation failed", fields: { effectiveFrom: ["Must be after 2026-11-01."] } }, response: { ok: false, status: 400 } });
    const { user, dialog } = await open();
    fireEvent.change(within(dialog).getByLabelText(/^Starts on/), { target: { value: "2026-10-01" } });
    await user.type(within(dialog).getByLabelText(/^Flat amount/), "50000");
    await user.type(within(dialog).getByLabelText(/^Due after joining/), "30");
    await user.click(within(dialog).getByRole("button", { name: "Add version" }));
    expect(await within(dialog).findByText("Must be after 2026-11-01.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
