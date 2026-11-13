// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorDocuments } from "./vendor-documents";
import { VendorVerification } from "./vendor-verification";
import type { Vendor } from "./queries";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 10, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}
const vendor = () => ({ id: "v1", name: "Deepa Staffing" }) as unknown as Vendor;

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe("VendorDocuments", () => {
  const doc = (over: Record<string, unknown> = {}) => ({
    id: "d1",
    kind: "PAN",
    state: "CURRENT",
    dueOn: "2027-01-10",
    expiresOn: null,
    reviewIntervalDays: 180,
    changeReportedOn: null,
    lastVerifiedAt: null,
    verifiedBy: null,
    ...over,
  });

  it("shows each document's state with the API's days, interval and who verified it", async () => {
    get({
      "/vendors/{id}/documents": ok([
        doc({ lastVerifiedAt: "2026-11-01T10:00:00.000Z", verifiedBy: { name: "Deepa Manager" }, expiresOn: "2027-06-01" }),
        doc({ id: "d2", kind: "GST", state: "DUE", changeReportedOn: "2026-11-05" }),
        doc({ id: "d3", kind: "BANK", state: "EXPIRED" }),
      ]),
    });
    wrap(<VendorDocuments vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText(/Verified by Deepa Manager/)).toBeTruthy();
    expect(screen.getByText(/Expires /)).toBeTruthy();
    expect(screen.getByText(/Change reported /)).toBeTruthy();
    expect(screen.getAllByText(/Not verified yet/).length).toBe(2);
    expect(screen.getAllByText(/was due/).length).toBe(2);
    expect(screen.queryByRole("button", { name: /Mark re-verified/ })).toBeNull();
  });

  it("shows loading text and an error sentence", async () => {
    get({ "/vendors/{id}/documents": fail(500, "x") });
    wrap(<VendorDocuments vendor={vendor()} canWrite />);
    expect(await screen.findByText("Documents could not be loaded.")).toBeTruthy();
  });

  it("lists the document event log", async () => {
    get({
      "/vendors/{id}/documents": ok([doc()]),
      "/vendors/{id}/documents/events": ok(page([{ id: "e1", documentKind: "PAN", kind: "VERIFIED", note: "Checked", createdAt: "2026-11-01T10:00:00.000Z", changedBy: { name: "Deepa Manager" } }])),
    });
    wrap(<VendorDocuments vendor={vendor()} canWrite />);
    expect(await screen.findByText("PAN: Re-verified")).toBeTruthy();
    expect(screen.getByText("Checked")).toBeTruthy();
  });

  it("marks a document re-verified with a trimmed note", async () => {
    get({ "/vendors/{id}/documents": ok([doc()]) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorDocuments vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Mark re-verified/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Note"), "  Checked the card ");
    await user.click(within(dialog).getByRole("button", { name: "Mark re-verified" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/documents/{kind}/verify", { params: { path: { id: "v1", kind: "PAN" } }, body: { note: "Checked the card" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("PAN marked re-verified."));
  });

  it("reports a change with no note as null, and shows the API's refusal", async () => {
    get({ "/vendors/{id}/documents": ok([doc()]) });
    mocks.api.POST.mockResolvedValueOnce(fail(409, "Already due.")).mockResolvedValueOnce(ok({}));
    wrap(<VendorDocuments vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Report change/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Report change" }));
    expect(await within(dialog).findByText("Already due.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Report change" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendors/{id}/documents/{kind}/change", { params: { path: { id: "v1", kind: "PAN" } }, body: { note: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("PAN is due for review today."));
  });

  it("sets the schedule, or clears the expiry, and cancels", async () => {
    get({ "/vendors/{id}/documents": ok([doc({ expiresOn: "2027-06-01" })]) });
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<VendorDocuments vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Schedule/ }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: /Schedule/ }));
    dialog = await screen.findByRole("dialog");
    const days = within(dialog).getByLabelText(/^Review every/) as HTMLInputElement;
    expect(days.value).toBe("180");
    await user.clear(days);
    await user.type(days, "90");
    await user.clear(within(dialog).getByLabelText("Expiry date"));
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    await waitFor(() =>
      expect(mocks.api.PUT).toHaveBeenCalledWith("/vendors/{id}/documents/{kind}/schedule", { params: { path: { id: "v1", kind: "PAN" } }, body: { reviewIntervalDays: 90, expiresOn: null } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("PAN schedule saved."));
  });

  it("shows the API's sentence for a bad interval", async () => {
    get({ "/vendors/{id}/documents": ok([doc()]) });
    mocks.api.PUT.mockResolvedValue(fail(400, "Interval must be between 1 and 730."));
    wrap(<VendorDocuments vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Schedule/ }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/^Review every/));
    await user.type(within(dialog).getByLabelText(/^Review every/), "abc");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(await within(dialog).findByText("Interval must be between 1 and 730.")).toBeTruthy();
    expect(mocks.api.PUT).toHaveBeenCalledTimes(1);
  });
});

describe("VendorVerification", () => {
  const review = (over: Record<string, unknown> = {}) => ({
    status: "IN_VERIFICATION",
    vendorType: "AGENCY",
    registrationSource: "STAFF",
    canApprove: false,
    steps: [
      { step: "IDENTITY", status: "VERIFIED", missing: [], note: null, decidedBy: { name: "Deepa Manager" }, decidedAt: "2026-11-02T10:00:00.000Z" },
      { step: "TAX", status: "PENDING", missing: ["PAN"], note: "Photo is blurred", decidedBy: null, decidedAt: null },
      { step: "BANK", status: "FAILED", missing: [], note: null, decidedBy: null, decidedAt: null },
    ],
    ...over,
  });

  it("shows the stage, each step's result, what is still missing and the step note", async () => {
    get({ "/vendors/{id}/verification": ok(review()) });
    wrap(<VendorVerification vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText(/Not approved yet: this vendor cannot be given jobs/)).toBeTruthy();
    expect(screen.getByText(/Still to add:/)).toBeTruthy();
    expect(screen.getByText("Photo is blurred")).toBeTruthy();
    expect(screen.getByText(/Deepa Manager ·/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Verify|Approve|Reject|Reopen/ })).toBeNull();
  });

  it("explains approved and rejected stages and offers Reopen to writers", async () => {
    get({ "/vendors/{id}/verification": ok(review({ status: "APPROVED" })) });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    expect(await screen.findByText(/Approved vendors can be given jobs/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reopen review/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve vendor/ })).toBeNull();
    cleanup();
    get({ "/vendors/{id}/verification": ok(review({ status: "REJECTED" })) });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    expect(await screen.findByText(/Rejected\. Reopen the review/)).toBeTruthy();
  });

  it("shows the API's sentence and retries", async () => {
    get({ "/vendors/{id}/verification": fail(500, "Review is down.") });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    expect(await screen.findByText("Review is down.")).toBeTruthy();
    get({ "/vendors/{id}/verification": ok(review()) });
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Not approved yet/)).toBeTruthy();
  });

  it("disables Verify for a verified step or one with details missing, and Fail for a failed one", async () => {
    get({ "/vendors/{id}/verification": ok(review()) });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    await screen.findByText(/Still to add/);
    expect((screen.getByRole("button", { name: "Verify Identity" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Verify Tax details" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Verify Bank details" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Fail Bank details" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Approve vendor/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("verifies a step and toasts, or toasts the API's refusal", async () => {
    get({ "/vendors/{id}/verification": ok(review()) });
    mocks.api.POST.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(fail(409, "Details are missing."));
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Verify Bank details" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/verification/steps", { params: { path: { id: "v1" } }, body: { step: "BANK", result: "VERIFIED" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Bank details verified."));
    await user.click(screen.getByRole("button", { name: "Verify Bank details" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Details are missing."));
  });

  it("fails a step only with a note", async () => {
    get({ "/vendors/{id}/verification": ok(review()) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Fail Tax details" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Fail step" }));
    expect(await within(dialog).findByText("Enter a note.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Note/), " Name does not match ");
    await user.click(within(dialog).getByRole("button", { name: "Fail step" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/verification/steps", { params: { path: { id: "v1" } }, body: { step: "TAX", result: "FAILED", note: "Name does not match" } }));
  });

  it("approves with an optional note, or none", async () => {
    get({ "/vendors/{id}/verification": ok(review({ canApprove: true })) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Approve vendor/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/verification/approve", { params: { path: { id: "v1" } }, body: { note: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Approve vendor: done."));
  });

  it("rejects and reopens with a required reason, and shows the API's sentence", async () => {
    get({ "/vendors/{id}/verification": ok(review()) });
    mocks.api.POST.mockResolvedValueOnce(fail(409, "Already decided.")).mockResolvedValue(ok({}));
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Reject$/ }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Fake PAN");
    await user.click(within(dialog).getByRole("button", { name: "Reject vendor" }));
    expect(await within(dialog).findByText("Already decided.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Reject vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendors/{id}/verification/reject", { params: { path: { id: "v1" } }, body: { reason: "Fake PAN" } }));
    cleanup();
    get({ "/vendors/{id}/verification": ok(review({ status: "REJECTED" })) });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    await user.click(await screen.findByRole("button", { name: /Reopen review/ }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "New papers");
    await user.click(within(dialog).getByRole("button", { name: "Reopen review" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendors/{id}/verification/reopen", { params: { path: { id: "v1" } }, body: { reason: "New papers" } }));
  });

  it("cancels the dialog", async () => {
    get({ "/vendors/{id}/verification": ok(review()) });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Reject$/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("prints the review log with step names and status changes, and pages it", async () => {
    get({
      "/vendors/{id}/verification": ok(review()),
      "/vendors/{id}/verification/events": ok({
        items: [
          { id: "e1", kind: "STEP_VERIFIED", step: "IDENTITY", fromStatus: null, toStatus: null, reason: null, createdAt: "2026-11-02T10:00:00.000Z", actor: { name: "Deepa Manager" } },
          { id: "e2", kind: "APPROVED", step: null, fromStatus: "IN_VERIFICATION", toStatus: "APPROVED", reason: "All clear", createdAt: "2026-11-03T10:00:00.000Z", actor: { name: "Deepa Owner" } },
        ],
        total: 25,
        page: 1,
        pageSize: 10,
      }),
    });
    wrap(<VendorVerification vendor={vendor()} canWrite />);
    expect(await screen.findByText("Step verified: Identity")).toBeTruthy();
    expect(screen.getByText(/Approved \(.* to .*\)/)).toBeTruthy();
    expect(screen.getByText("All clear")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{id}/verification/events", { params: { path: { id: "v1" }, query: { page: 2, pageSize: 10 } } }));
  });
});
