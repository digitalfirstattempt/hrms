// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorAgreement } from "./vendor-agreement";
import { VendorCapsSection } from "./vendor-caps-section";
import { VendorDraftsSheet } from "./vendor-drafts-sheet";
import { VendorPayouts } from "./vendor-payouts";
import { VendorRequirements } from "./vendor-requirements";
import { VendorStatusBadge } from "./vendor-status-badge";
import { VendorVerificationBadge } from "./vendor-verification-badge";
import { VendorsViewSwitch } from "./view-switch";
import { VisibilityRankingSheet } from "./visibility-ranking-sheet";
import type { Vendor } from "./queries";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
  role: "BOSS",
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 5, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}
const vendor = (over: Record<string, unknown> = {}) => ({ id: "v1", name: "Deepa Staffing", agreement: null, ...over }) as unknown as Vendor;

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("badges and the view switch", () => {
  it("print the label of each vendor status and verification stage", () => {
    for (const [status, label] of [["ACTIVE", "Active"], ["ON_HOLD", "On hold"], ["INACTIVE", "Inactive"], ["SUSPENDED", "Suspended"]] as const) {
      const { unmount } = render(<VendorStatusBadge status={status} />);
      expect(screen.getByText(label)).toBeTruthy();
      unmount();
    }
    for (const status of ["PENDING_REVIEW", "IN_VERIFICATION", "APPROVED", "REJECTED"] as const) {
      const { container, unmount } = render(<VendorVerificationBadge status={status} />);
      expect(container.textContent?.length).toBeGreaterThan(0);
      unmount();
    }
  });

  it("links every Vendors screen, with Onboarding only for Owner and Managers", () => {
    render(<VendorsViewSwitch current="list" />);
    expect(screen.getByRole("link", { name: /Onboarding/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Broadcasts/ })).toBeTruthy();
    cleanup();
    mocks.role = "ACCOUNTS";
    render(<VendorsViewSwitch current="statement" />);
    expect(screen.queryByRole("link", { name: /Onboarding/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Statement/ })).toBeTruthy();
  });
});

describe("VendorAgreement", () => {
  const agreement = { fileName: "agreement.pdf", sizeBytes: 2048, uploadedAt: "2026-11-01T10:00:00.000Z" };

  it("tells a read-only role there is no agreement, without an upload hint or button", () => {
    wrap(<VendorAgreement vendor={vendor()} canWrite={false} />);
    expect(screen.getByText("No signed agreement yet.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers upload to writers and replace once there is one", () => {
    wrap(<VendorAgreement vendor={vendor()} canWrite />);
    expect(screen.getByText(/Upload the signed PDF/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload agreement" })).toBeTruthy();
    cleanup();
    wrap(<VendorAgreement vendor={vendor({ agreement })} canWrite />);
    expect(screen.getByRole("button", { name: "Replace agreement" })).toBeTruthy();
    expect(screen.getByText("agreement.pdf")).toBeTruthy();
  });

  it("uploads a PDF, toasts and sends it as multipart", async () => {
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<VendorAgreement vendor={vendor()} canWrite />);
    await userEvent.setup().upload(screen.getByLabelText("Signed agreement file"), new File(["%PDF"], "a.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(mocks.api.PUT).toHaveBeenCalledWith("/vendors/{id}/agreement", expect.objectContaining({ params: { path: { id: "v1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Agreement for Deepa Staffing saved."));
  });

  it("refuses a non-PDF, an empty file and one over 2 MB before any request", async () => {
    wrap(<VendorAgreement vendor={vendor()} canWrite />);
    const user = userEvent.setup({ applyAccept: false });
    const input = screen.getByLabelText("Signed agreement file");
    await user.upload(input, new File(["x"], "a.docx", { type: "application/msword" }));
    expect(screen.getByRole("alert").textContent).toMatch(/PDF/);
    await user.upload(input, new File([], "a.pdf", { type: "application/pdf" }));
    expect(screen.getByRole("alert").textContent).toMatch(/empty/i);
    await user.upload(input, new File([new Uint8Array(3 * 1024 * 1024)], "a.pdf", { type: "application/pdf" }));
    expect(screen.getByRole("alert").textContent).toMatch(/2 MB/);
    expect(mocks.api.PUT).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the upload is refused", async () => {
    mocks.api.PUT.mockResolvedValue(fail(413, "The agreement is too large."));
    wrap(<VendorAgreement vendor={vendor()} canWrite />);
    await userEvent.setup().upload(screen.getByLabelText("Signed agreement file"), new File(["%PDF"], "a.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("The agreement is too large.")).toBeTruthy();
  });

  it("downloads the agreement under its own name, and toasts when it fails", async () => {
    mocks.api.GET.mockResolvedValue(ok(new Blob(["%PDF"])));
    wrap(<VendorAgreement vendor={vendor({ agreement })} canWrite={false} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Download/ }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "agreement.pdf"));
    mocks.api.GET.mockResolvedValue(fail(404, "No agreement on file."));
    await user.click(screen.getByRole("button", { name: /Download/ }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("No agreement on file."));
  });
});

describe("VendorCapsSection", () => {
  it("shows the active jobs and per-job use against the caps, flagging a reached cap", async () => {
    get({
      "/vendors/{id}/caps": ok({ activeJobs: 3, maxActiveJobs: 3, maxOpenPerJob: 5, jobs: [{ requirementId: "r1", title: "Java developer", openSubmissions: 5 }, { requirementId: "r2", title: "QA tester", openSubmissions: 1 }] }),
    });
    wrap(<VendorCapsSection vendor={vendor()} />);
    expect(await screen.findByText("3 of 3")).toBeTruthy();
    expect(screen.getByText("5 at most")).toBeTruthy();
    expect(screen.getByText("5 of 5").className).toContain("text-danger");
    expect(screen.getByText("1 of 5").className).toContain("text-muted-foreground");
  });

  it("says No limit when the caps are off and hides an empty job list", async () => {
    get({ "/vendors/{id}/caps": ok({ activeJobs: 2, maxActiveJobs: null, maxOpenPerJob: null, jobs: [] }) });
    wrap(<VendorCapsSection vendor={vendor()} />);
    expect(await screen.findByText("No limit")).toBeTruthy();
    expect(screen.getByText("2, no limit")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the API's sentence and retries", async () => {
    get({ "/vendors/{id}/caps": fail(500, "Caps are down.") });
    wrap(<VendorCapsSection vendor={vendor()} />);
    expect(await screen.findByText("Caps are down.")).toBeTruthy();
    get({ "/vendors/{id}/caps": ok({ activeJobs: 0, maxActiveJobs: 2, maxOpenPerJob: null, jobs: [] }) });
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("0 of 2")).toBeTruthy();
  });
});

describe("VendorPayouts", () => {
  const payout = (over: Record<string, unknown> = {}) => ({
    id: "p1",
    code: 3,
    candidate: { name: "Deepa Candidate" },
    status: "DUE",
    amountPaise: 500000,
    adjustmentPaise: 0,
    paidPaise: 0,
    paidOn: null,
    dueOn: "2026-12-01",
    joiningDate: "2026-11-01",
    kind: "FLAT",
    basisPoints: null,
    flatPaise: 500000,
    ctcPaise: null,
    liability: null,
    cancelledReason: null,
    ...over,
  });
  const totals = { duePaise: 500000, paidPaise: 0, dueCount: 1, paidCount: 0 };

  it("prints amount, due day and terms, and the empty and error states", async () => {
    get({ "/vendor-payouts": ok(page([payout()], { totals })) });
    wrap(<VendorPayouts vendorId="v1" />);
    expect(await screen.findByText("Deepa Candidate")).toBeTruthy();
    expect(screen.getAllByText(/Due /).length).toBeGreaterThan(0);
    cleanup();
    get({});
    wrap(<VendorPayouts vendorId="v1" />);
    expect(await screen.findByText(/No payouts yet\./)).toBeTruthy();
    cleanup();
    get({ "/vendor-payouts": fail(500, "Payouts are down.") });
    wrap(<VendorPayouts vendorId="v1" />);
    expect(await screen.findByText("Payouts are down.")).toBeTruthy();
  });

  it("shows adjustments, part payments, CTC for a percent payout, a cancel reason and a paid day", async () => {
    get({
      "/vendor-payouts": ok(
        page(
          [
            payout({ adjustmentPaise: -100000, paidPaise: 100000, kind: "PERCENT_OF_CTC", basisPoints: 833, ctcPaise: 60000000, cancelledReason: "Candidate left." }),
            payout({ id: "p2", code: 4, candidate: { name: "Deepa Paid" }, status: "PAID", paidOn: "2026-12-03", adjustmentPaise: 25000 }),
          ],
          { totals },
        ),
      ),
    });
    wrap(<VendorPayouts vendorId="v1" />);
    await screen.findByText("Deepa Candidate");
    expect(screen.getAllByText(/adjusted/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/paid so far/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\(CTC /).length).toBeGreaterThan(0);
    expect(screen.getByText("Candidate left.")).toBeTruthy();
    expect(screen.getAllByText(/Paid /).length).toBeGreaterThan(0);
  });

  it("pages", async () => {
    get({ "/vendor-payouts": ok({ items: [payout()], total: 12, page: 1, pageSize: 5, totals }) });
    wrap(<VendorPayouts vendorId="v1" />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-payouts", { params: { query: { vendorId: "v1", page: 2, pageSize: 5 } } }));
  });
});

describe("VendorRequirements", () => {
  const shared = (over: Record<string, unknown> = {}) => ({ id: "r1", code: 5, title: "Java developer", client: { name: "Deepa Textiles" }, location: "Pune", status: "OPEN", ...over });

  it("lists shared jobs, marks one that is not open and has no unshare for read-only roles", async () => {
    get({ "/vendors/{id}/requirements": ok(page([shared(), shared({ id: "r2", code: 6, title: "QA tester", location: null, status: "CLOSED" })])) });
    wrap(<VendorRequirements vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText("Java developer")).toBeTruthy();
    expect(screen.getByText("Not open")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Stop sharing|Assign requirement/ })).toBeNull();
  });

  it("shows the empty hint and the API's error", async () => {
    get({});
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    expect(await screen.findByText("No requirements shared yet.")).toBeTruthy();
    cleanup();
    get({ "/vendors/{id}/requirements": fail(403, "Not allowed.") });
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    expect(await screen.findByText(/No access|Not allowed\./)).toBeTruthy();
  });

  it("stops sharing and toasts, or toasts the API's refusal", async () => {
    get({ "/vendors/{id}/requirements": ok(page([shared()])) });
    mocks.api.DELETE.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(fail(404, "Not shared."));
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Stop sharing Java developer" }));
    await waitFor(() => expect(mocks.api.DELETE).toHaveBeenCalledWith("/vendors/{id}/requirements/{requirementId}", { params: { path: { id: "v1", requirementId: "r1" } } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Java developer is no longer shared with Deepa Staffing."));
    await user.click(screen.getByRole("button", { name: "Stop sharing Java developer" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Not shared."));
  });

  it("searches open requirements and shares one", async () => {
    get({ "/vendors/{id}/requirements": ok(page([])), "/requirements": ok(page([shared({ id: "r9", title: "DevOps engineer" })])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Assign requirement" }));
    await user.type(screen.getByLabelText("Search open requirements"), "dev");
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/requirements", { params: { query: { status: "OPEN", q: "dev", page: 1, pageSize: 6 } } }));
    await user.click(await screen.findByRole("button", { name: "Share DevOps engineer" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/requirements", { params: { path: { id: "v1" } }, body: { requirementId: "r9" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("DevOps engineer shared with Deepa Staffing."));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText("Search open requirements")).toBeNull();
  });

  it("shows the API's sentence when sharing is refused, the empty search and a load failure", async () => {
    get({ "/vendors/{id}/requirements": ok(page([])), "/requirements": ok(page([shared({ id: "r9", title: "DevOps engineer" })])) });
    mocks.api.POST.mockResolvedValue(fail(409, "Already shared."));
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Assign requirement" }));
    await user.click(await screen.findByRole("button", { name: "Share DevOps engineer" }));
    expect(await screen.findByText("Already shared.")).toBeTruthy();
    cleanup();
    get({ "/vendors/{id}/requirements": ok(page([])), "/requirements": ok(page([])) });
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Assign requirement" }));
    expect(await screen.findByText("No open requirements found.")).toBeTruthy();
    cleanup();
    get({ "/vendors/{id}/requirements": ok(page([])), "/requirements": fail(500, "x") });
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Assign requirement" }));
    expect(await screen.findByText("Could not load requirements. Try again.")).toBeTruthy();
  });

  it("pages the shared list", async () => {
    get({ "/vendors/{id}/requirements": ok({ items: [shared()], total: 12, page: 1, pageSize: 5 }) });
    wrap(<VendorRequirements vendor={vendor()} canWrite />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{id}/requirements", { params: { path: { id: "v1" }, query: { page: 2, pageSize: 5 } } }));
  });
});

describe("VendorDraftsSheet", () => {
  const draft = (over: Record<string, unknown> = {}) => ({
    id: "d1",
    data: { name: "Deepa Staffing" },
    step: 1,
    updatedAt: "2026-11-10T10:00:00.000Z",
    expiresAt: "2026-12-10T10:00:00.000Z",
    owner: { name: "Deepa Manager" },
    ...over,
  });

  it("does not load drafts while closed", () => {
    get({});
    wrap(<VendorDraftsSheet open={false} onOpenChange={vi.fn()} onResume={vi.fn()} />);
    expect(mocks.api.GET).not.toHaveBeenCalled();
  });

  it("lists drafts with step, owner and expiry, and resumes one", async () => {
    get({ "/vendors/drafts": ok(page([draft(), draft({ id: "d2", data: { name: "  " } })])) });
    const onResume = vi.fn();
    wrap(<VendorDraftsSheet open onOpenChange={vi.fn()} onResume={onResume} />);
    expect(await screen.findByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("Unnamed vendor")).toBeTruthy();
    expect(screen.getAllByText(/Step 2 of 4/).length).toBeGreaterThan(0);
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Resume" })[0] as HTMLElement);
    expect(onResume).toHaveBeenCalledWith(expect.objectContaining({ id: "d1" }));
  });

  it("discards a draft and toasts", async () => {
    get({ "/vendors/drafts": ok(page([draft()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorDraftsSheet open onOpenChange={vi.fn()} onResume={vi.fn()} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/drafts/{id}/discard", { params: { path: { id: "d1" } } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Draft discarded."));
  });

  it("shows the empty state and the API's error with a retry", async () => {
    get({});
    wrap(<VendorDraftsSheet open onOpenChange={vi.fn()} onResume={vi.fn()} />);
    expect(await screen.findByText("No saved drafts")).toBeTruthy();
    cleanup();
    get({ "/vendors/drafts": fail(500, "Drafts are down.") });
    wrap(<VendorDraftsSheet open onOpenChange={vi.fn()} onResume={vi.fn()} />);
    expect(await screen.findByText("Drafts are down.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("VisibilityRankingSheet", () => {
  const row = (over: Record<string, unknown> = {}) => ({ id: "v1", rank: 1, name: "Deepa Staffing", code: 4, placed: 5, supplied: 10, successPercent: 50, tier: "PRIORITY", ...over });
  const rule = (over: Record<string, unknown> = {}) => ({ enabled: true, minSupplied: 10, minSuccessPercent: 40, headStartHours: 24, ...over });

  it("does not load until opened, then lists the ranking with tiers and the rule that is on", async () => {
    get({ "/vendor-visibility/ranking": ok({ items: [row(), row({ id: "v2", rank: 2, name: "Deepa Two", tier: "STANDARD" })], total: 2, page: 1, pageSize: 20, rule: rule() }) });
    wrap(<VisibilityRankingSheet />);
    expect(mocks.api.GET).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole("button", { name: /Priority ranking/ }));
    expect(await screen.findByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText(/On: priority needs 10 or more supplied and a 40% success rate\. Other vendors wait 24 hours\./)).toBeTruthy();
    expect(screen.getAllByText(/5 placed of 10 supplied/).length).toBeGreaterThan(0);
  });

  it("explains that the tiers are a preview while the rule is off, and shows the empty state", async () => {
    get({ "/vendor-visibility/ranking": ok({ items: [], total: 0, page: 1, pageSize: 20, rule: rule({ enabled: false }) }) });
    wrap(<VisibilityRankingSheet />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Priority ranking/ }));
    expect(await screen.findByText(/^Off\. The tiers show what turning it on would do/)).toBeTruthy();
    expect(screen.getByText("No vendors yet.")).toBeTruthy();
  });

  it("shows the API's sentence when the ranking cannot load", async () => {
    get({ "/vendor-visibility/ranking": fail(403, "Only Owner and Managers.") });
    wrap(<VisibilityRankingSheet />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Priority ranking/ }));
    expect(await screen.findByText(/No access|Only Owner and Managers\./)).toBeTruthy();
  });

  it("pages", async () => {
    get({ "/vendor-visibility/ranking": ok({ items: [row()], total: 45, page: 1, pageSize: 20, rule: rule() }) });
    wrap(<VisibilityRankingSheet />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Priority ranking/ }));
    await user.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-visibility/ranking", { params: { query: { page: 2, pageSize: 20 } } }));
  });
});
