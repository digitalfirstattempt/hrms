// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyBroadcasts } from "./my-broadcasts";
import { MyJobOpenNotices } from "./my-job-open-notices";
import { MyPayouts } from "./my-payouts";
import { MyProfile } from "./my-profile";
import { MySeats } from "./my-seats";
import { MyVerification } from "./my-verification";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/list-params", async () => {
  const actual = await vi.importActual<typeof import("@/lib/list-params")>("@/lib/list-params");
  return { ...actual, useListParams: () => ({ searchParams: mocks.q, page: 1, get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) };
});

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
});
afterEach(cleanup);

describe("MyJobOpenNotices", () => {
  const notice = { id: "n1", jobTitle: "Java developer", openedAt: "2026-11-10T10:00:00.000Z" };

  it("renders nothing when there are no unseen notices", async () => {
    get({ "/vendor-portal/job-open-notices": ok(page([])) });
    const { container } = wrap(<MyJobOpenNotices />);
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("lists each notice with the count and marks one seen", async () => {
    get({ "/vendor-portal/job-open-notices": ok(page([notice])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MyJobOpenNotices />);
    expect(await screen.findByText("1 new")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Mark Java developer as seen" }));
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/job-open-notices/{id}/seen", { params: { path: { id: "n1" } } });
  });

  it("toasts the API's sentence when marking fails", async () => {
    get({ "/vendor-portal/job-open-notices": ok(page([notice])) });
    mocks.api.POST.mockResolvedValue(fail(404, "That notice is gone."));
    wrap(<MyJobOpenNotices />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Mark Java developer as seen" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("That notice is gone."));
  });
});

describe("MyBroadcasts", () => {
  const broadcast = (over: Record<string, unknown> = {}) => ({
    id: "b1",
    jobTitle: "Java developer",
    kind: "JOB_NEW",
    message: "Please send profiles by Friday.",
    sentAt: "2026-11-10T10:00:00.000Z",
    seenAt: null,
    requirementId: "r1",
    ...over,
  });

  it("shows the unread count, the message and marks a notice seen", async () => {
    get({ "/vendor-portal/broadcasts": ok(page([broadcast()], { unread: 2 })) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MyBroadcasts />);
    expect(await screen.findByText("2 new")).toBeTruthy();
    expect(screen.getByText("Please send profiles by Friday.")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Mark notice about Java developer as seen" }));
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/broadcasts/{id}/seen", { params: { path: { id: "b1" } } });
  });

  it("shows a seen notice without a button, and says when a job is no longer open", async () => {
    get({
      "/vendor-portal/broadcasts": ok(
        page([broadcast({ seenAt: "2026-11-11T10:00:00.000Z", message: null, requirementId: null }), broadcast({ id: "b2", kind: "JOB_CLOSED", requirementId: null, seenAt: "2026-11-11T10:00:00.000Z" })], { unread: 0 }),
      ),
    });
    wrap(<MyBroadcasts />);
    await screen.findAllByText(/Seen /);
    expect(screen.queryByRole("button", { name: /Mark notice/ })).toBeNull();
    expect(screen.getAllByText(/This job is no longer open to you\./)).toHaveLength(1);
    expect(screen.queryByText(/new$/)).toBeNull();
  });

  it("toasts when marking a notice seen fails", async () => {
    get({ "/vendor-portal/broadcasts": ok(page([broadcast()], { unread: 1 })) });
    mocks.api.POST.mockResolvedValue(fail(500, "Try later."));
    wrap(<MyBroadcasts />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Mark notice about Java developer as seen" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Try later."));
  });

  it("shows the empty state, an error and pages through the URL", async () => {
    get({});
    wrap(<MyBroadcasts />);
    expect(await screen.findByText("No notices yet")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/broadcasts": fail(500, "Notices are down.") });
    wrap(<MyBroadcasts />);
    expect(await screen.findByText("Notices are down.")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/broadcasts": ok({ items: [broadcast()], total: 45, page: 1, pageSize: 20, unread: 0 }) });
    wrap(<MyBroadcasts />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ bpage: "2" });
  });
});

describe("MyPayouts", () => {
  const payout = (over: Record<string, unknown> = {}) => ({
    id: "p1",
    code: 3,
    candidateName: "Deepa Candidate",
    status: "DUE",
    amountPaise: 500000,
    adjustmentPaise: 0,
    paidPaise: 0,
    tdsPaise: 0,
    paidOn: null,
    dueOn: "2026-12-01",
    joiningDate: "2026-11-01",
    kind: "FLAT",
    basisPoints: null,
    flatPaise: 500000,
    method: null,
    reference: null,
    vendorInvoiceNo: null,
    agreementVersion: null,
    hasAgreementPdf: false,
    liability: null,
    ...over,
  });
  const totals = { duePaise: 500000, paidPaise: 0, dueCount: 1, paidCount: 0 };

  it("prints the API's amount, due day and terms for a due payout", async () => {
    get({ "/vendor-portal/payouts": ok(page([payout()], { totals })) });
    wrap(<MyPayouts />);
    const row = await screen.findByRole("article", { name: "Payout for Deepa Candidate" });
    expect(within(row).getAllByText(/₹5,000/).length).toBeGreaterThan(0);
    expect(within(row).getByText(/Due /)).toBeTruthy();
    expect(within(row).getByText(/Joined /)).toBeTruthy();
  });

  it("shows adjustments and part payments, and a paid payout's method, reference, TDS and invoice", async () => {
    get({
      "/vendor-portal/payouts": ok(
        page(
          [
            payout({ adjustmentPaise: -100000, paidPaise: 100000 }),
            payout({ id: "p2", code: 4, candidateName: "Deepa Joined", adjustmentPaise: 50000, status: "PAID", paidOn: "2026-12-02", method: "UPI", reference: "UTR123", tdsPaise: 5000, vendorInvoiceNo: "INV-9" }),
          ],
          { totals },
        ),
      ),
    });
    wrap(<MyPayouts />);
    const due = await screen.findByRole("article", { name: "Payout for Deepa Candidate" });
    expect(within(due).getByText(/adjusted/)).toBeTruthy();
    expect(within(due).getByText(/paid so far/)).toBeTruthy();
    const paid = screen.getByRole("article", { name: "Payout for Deepa Joined" });
    expect(within(paid).getByText(/Paid /)).toBeTruthy();
    expect(within(paid).getByText(/UTR123/)).toBeTruthy();
    expect(within(paid).getByText(/Your invoice INV-9/)).toBeTruthy();
    expect(within(paid).getByText(/TDS/)).toBeTruthy();
  });

  it("downloads the signed agreement PDF, and toasts when it cannot", async () => {
    get({ "/vendor-portal/payouts": ok(page([payout({ agreementVersion: 2, hasAgreementPdf: true })], { totals })) });
    mocks.api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/vendor-portal/payouts" ? ok(page([payout({ agreementVersion: 2, hasAgreementPdf: true })], { totals })) : ok(new Blob(["%PDF"]))),
    );
    wrap(<MyPayouts />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Download signed agreement, version 2/ }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "agreement-v2.pdf"));
    mocks.api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/vendor-portal/payouts" ? ok(page([payout({ agreementVersion: 2, hasAgreementPdf: true })], { totals })) : fail(404, "No agreement PDF.")),
    );
    await user.click(screen.getByRole("button", { name: /Download signed agreement/ }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("No agreement PDF."));
  });

  it("shows the agreement version without a button when there is no PDF", async () => {
    get({ "/vendor-portal/payouts": ok(page([payout({ agreementVersion: 1 })], { totals })) });
    wrap(<MyPayouts />);
    expect(await screen.findByText("Agreement version 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Download signed agreement/ })).toBeNull();
  });

  it("shows an approved liability as a note under the amount", async () => {
    get({
      "/vendor-portal/payouts": ok(
        page(
          [payout({ liability: { state: "APPROVED", amountPaise: 100000, reason: "Candidate left in 20 days", incurredOn: "2026-12-05", heldBackPaise: 100000, toRefundPaise: 0, refundedPaise: 0 } })],
          { totals },
        ),
      ),
    });
    wrap(<MyPayouts />);
    expect(await screen.findByRole("note", { name: "Liability on this payout" })).toBeTruthy();
  });

  it("shows the empty state, the API's error and pages through ?ppage", async () => {
    get({});
    wrap(<MyPayouts />);
    expect(await screen.findByText("No payouts yet")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/payouts": fail(500, "Payouts are down.") });
    wrap(<MyPayouts />);
    expect(await screen.findByText("Payouts are down.")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/payouts": ok({ items: [payout()], total: 45, page: 1, pageSize: 20, totals }) });
    wrap(<MyPayouts />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ ppage: "2" });
  });
});

describe("MyProfile", () => {
  it("prints specialties, cities and capacity as First Attempt has them", async () => {
    get({ "/vendor-portal/profile": ok({ specialties: ["IT"], preferredCities: ["Pune"], sourcingCapacity: 1 }) });
    wrap(<MyProfile />);
    expect(await screen.findByText("Pune")).toBeTruthy();
    expect(screen.getByText("1 candidate a month")).toBeTruthy();
  });

  it("says Not stated for anything empty and pluralises capacity", async () => {
    get({ "/vendor-portal/profile": ok({ specialties: [], preferredCities: [], sourcingCapacity: null }) });
    wrap(<MyProfile />);
    expect(await screen.findAllByText("Not stated")).toHaveLength(3);
    cleanup();
    get({ "/vendor-portal/profile": ok({ specialties: [], preferredCities: [], sourcingCapacity: 20 }) });
    wrap(<MyProfile />);
    expect(await screen.findByText("20 candidates a month")).toBeTruthy();
  });

  it("shows the API's sentence when it cannot load (a seat gets 403)", async () => {
    get({ "/vendor-portal/profile": fail(403, "Only the main login can read this.") });
    wrap(<MyProfile />);
    expect(await screen.findByText(/No access|Only the main login can read this\./)).toBeTruthy();
  });
});

describe("MyVerification", () => {
  const steps = [
    { step: "IDENTITY", status: "VERIFIED" },
    { step: "TAX", status: "PENDING" },
    { step: "BANK", status: "FAILED" },
  ];

  it.each([
    ["SUBMITTED", /received and are waiting for review/],
    ["IN_VERIFICATION", /is checking your details/],
    ["CORRECTION", /needs a corrected document/],
    ["APPROVED", /You are approved/],
    ["REJECTED", /was not approved/],
  ])("tells the vendor what %s means, with each step's result", async (state, text) => {
    get({ "/vendor-portal/verification": ok({ onboardingState: state, vendorType: "COMPANY", steps }) });
    wrap(<MyVerification />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("shows an error from the API", async () => {
    get({ "/vendor-portal/verification": fail(500, "Verification is down.") });
    wrap(<MyVerification />);
    expect(await screen.findByText("Verification is down.")).toBeTruthy();
  });
});

describe("MySeats", () => {
  const seat = (over: Record<string, unknown> = {}) => ({
    id: "s1",
    name: "Deepa Recruiter",
    email: "deepa@agency.example",
    disabled: false,
    submissionsCount: 1,
    openSubmissions: 1,
    maxOpenSubmissions: 5,
    createdAt: "2026-11-01T10:00:00.000Z",
    ...over,
  });

  it("lists seats with their counts and limits", async () => {
    get({ "/vendor-portal/seats": ok(page([seat(), seat({ id: "s2", name: "Deepa Two", disabled: true, submissionsCount: 3, openSubmissions: 0, maxOpenSubmissions: null })])) });
    wrap(<MySeats />);
    const one = await screen.findByRole("article", { name: "Seat Deepa Recruiter" });
    expect(within(one).getByText("Active")).toBeTruthy();
    expect(within(one).getByText(/1 candidate · 1 open of 5/)).toBeTruthy();
    const two = screen.getByRole("article", { name: "Seat Deepa Two" });
    expect(within(two).getByText("Off")).toBeTruthy();
    expect(within(two).getByText(/3 candidates · 0 open \(no limit\)/)).toBeTruthy();
  });

  it("shows the empty state for no seats and for no search match, and the API's error", async () => {
    get({});
    wrap(<MySeats />);
    expect(await screen.findByText("No recruiter seats yet")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("sq=zzz");
    wrap(<MySeats />);
    expect(await screen.findByText("No recruiter matches this search")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-portal/seats", { params: { query: { q: "zzz", page: 1, pageSize: 20 } } });
    cleanup();
    mocks.q = new URLSearchParams();
    get({ "/vendor-portal/seats": fail(403, "Only the main login can manage seats.") });
    wrap(<MySeats />);
    expect(await screen.findByText(/No access|Only the main login can manage seats\./)).toBeTruthy();
  });

  it("puts a search into the URL and pages", async () => {
    get({ "/vendor-portal/seats": ok({ items: [seat()], total: 45, page: 1, pageSize: 20 }) });
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Search recruiters"), "deepa{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ sq: "deepa", spage: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ spage: "2" });
  });

  it("adds a recruiter with the exact body, including an optional limit", async () => {
    get({ "/vendor-portal/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Add recruiter/ }));
    const form = await screen.findByRole("form", { name: "Add recruiter" });
    await user.type(within(form).getByLabelText(/^Name/), "Deepa New");
    await user.type(within(form).getByLabelText(/^Email/), "new@agency.example");
    await user.type(within(form).getByLabelText(/^Password/), "long-enough-pw");
    await user.type(within(form).getByLabelText(/^Open submission limit/), "10");
    await user.click(within(form).getByRole("button", { name: "Add recruiter" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats", { body: { name: "Deepa New", email: "new@agency.example", password: "long-enough-pw", maxOpenSubmissions: 10 } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Recruiter added."));
  });

  it("leaves the limit out when empty, and shows the API's 409 for a taken email", async () => {
    get({ "/vendor-portal/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValue(fail(409, "That email already has a sign-in."));
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Add recruiter/ }));
    const form = await screen.findByRole("form", { name: "Add recruiter" });
    await user.type(within(form).getByLabelText(/^Name/), "Deepa New");
    await user.type(within(form).getByLabelText(/^Email/), "new@agency.example");
    await user.type(within(form).getByLabelText(/^Password/), "long-enough-pw");
    await user.click(within(form).getByRole("button", { name: "Add recruiter" }));
    expect(await screen.findByText("That email already has a sign-in.")).toBeTruthy();
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats", { body: { name: "Deepa New", email: "new@agency.example", password: "long-enough-pw" } });
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Add recruiter" })).toBeNull());
  });

  it("resets a password and cancels", async () => {
    get({ "/vendor-portal/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Reset password for Deepa Recruiter" }));
    const form = await screen.findByRole("form", { name: "Reset password" });
    await user.type(within(form).getByLabelText(/^New password/), "another-long-pw");
    await user.click(within(form).getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/password", { params: { path: { id: "s1" } }, body: { password: "another-long-pw" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Password changed."));
    await user.click(await screen.findByRole("button", { name: "Reset password for Deepa Recruiter" }));
    await user.click(within(await screen.findByRole("form", { name: "Reset password" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Reset password" })).toBeNull());
  });

  it("sets and removes a submission limit", async () => {
    get({ "/vendor-portal/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Set submission limit for Deepa Recruiter" }));
    let form = await screen.findByRole("form", { name: "Submission limit" });
    const input = within(form).getByLabelText(/^Open submissions/) as HTMLInputElement;
    expect(input.value).toBe("5");
    await user.clear(input);
    await user.type(input, "8");
    await user.click(within(form).getByRole("button", { name: "Save limit" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/cap", { params: { path: { id: "s1" } }, body: { maxOpenSubmissions: 8 } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Limit saved."));
    await user.click(await screen.findByRole("button", { name: "Set submission limit for Deepa Recruiter" }));
    form = await screen.findByRole("form", { name: "Submission limit" });
    await user.clear(within(form).getByLabelText(/^Open submissions/));
    await user.click(within(form).getByRole("button", { name: "Save limit" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/cap", { params: { path: { id: "s1" } }, body: { maxOpenSubmissions: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Limit removed."));
  });

  it("shows the API's refusal in the limit form and cancels", async () => {
    get({ "/vendor-portal/seats": ok(page([seat({ maxOpenSubmissions: null })])) });
    mocks.api.POST.mockResolvedValue(fail(400, "Limit must be at least 1."));
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Set submission limit for Deepa Recruiter" }));
    const form = await screen.findByRole("form", { name: "Submission limit" });
    await user.type(within(form).getByLabelText(/^Open submissions/), "3");
    await user.click(within(form).getByRole("button", { name: "Save limit" }));
    expect(await screen.findByText("Limit must be at least 1.")).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Submission limit" })).toBeNull());
  });

  it("switches a seat off and on and toasts each", async () => {
    get({ "/vendor-portal/seats": ok(page([seat(), seat({ id: "s2", name: "Deepa Two", disabled: true })])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MySeats />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Switch off Deepa Recruiter" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Seat switched off."));
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/disable", { params: { path: { id: "s1" } } });
    await user.click(screen.getByRole("button", { name: "Switch on Deepa Two" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Seat switched on."));
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/enable", { params: { path: { id: "s2" } } });
  });
});
