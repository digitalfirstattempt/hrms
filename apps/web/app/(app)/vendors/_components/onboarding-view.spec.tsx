// @vitest-environment jsdom
import { VENDOR_ONBOARDING_EVENT_LABEL, VENDOR_ONBOARDING_STATE_LABEL } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OnboardingView } from "./onboarding-view";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: Number(mocks.q.get("page") ?? 1), get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) }));
vi.mock("./vendor-form-sheet", () => ({
  VendorFormSheet: ({ draft, open, onSaved, onOpenChange }: { draft: { id: string } | null; open: boolean; onSaved: (v: { id: string }) => void; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div role="dialog" aria-label="Wizard">
        <p>wizard for draft {draft?.id}</p>
        <button type="button" onClick={() => onSaved({ id: "v77" })}>
          finish wizard
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          close wizard
        </button>
      </div>
    ) : null,
}));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const item = (over: Record<string, unknown> = {}) => ({
  kind: "VENDOR",
  id: "v1",
  code: 4,
  name: "Deepa Staffing",
  city: "Pune",
  state: "IN_VERIFICATION",
  vendorStatus: "ACTIVE",
  vendorType: "AGENCY",
  ownerName: "Deepa Manager",
  startedAt: "2026-11-01T10:00:00.000Z",
  waitingOnVendor: 0,
  ...over,
});
const counts = [
  { state: "DRAFT", count: 1 },
  { state: "SUBMITTED", count: 2 },
  { state: "IN_VERIFICATION", count: 3 },
];
const list = (items: unknown[], total = items.length) => ok({ items, total, page: 1, pageSize: 20, counts });

function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? list([])) as never));
}
function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OnboardingView />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  get({});
});
afterEach(cleanup);

describe("OnboardingView list", () => {
  it.each(["TL", "ACCOUNTS", "RECRUITER"])("shows No access to %s", (role) => {
    mocks.role = role;
    renderView();
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.api.GET).not.toHaveBeenCalled();
  });

  it("shows a chip per state with the API's count and the total on All", async () => {
    get({ "/vendor-onboarding": list([item()]) });
    renderView();
    await screen.findByText("Deepa Staffing");
    const group = screen.getByRole("group", { name: "Filter by onboarding state" });
    expect(within(group).getByRole("button", { name: /^All\s*6$/ })).toBeTruthy();
    expect(within(group).getByRole("button", { name: new RegExp(`^${VENDOR_ONBOARDING_STATE_LABEL.SUBMITTED}\\s*2$`) })).toBeTruthy();
    expect(within(group).getByRole("button", { name: new RegExp(`^${VENDOR_ONBOARDING_STATE_LABEL.APPROVED}\\s*0$`) })).toBeTruthy();
  });

  it("marks the chip of the state in the URL as pressed and sends the filters", async () => {
    mocks.q = new URLSearchParams("state=SUBMITTED&q=deepa");
    get({ "/vendor-onboarding": list([item({ state: "SUBMITTED" })]) });
    renderView();
    await screen.findByText("Deepa Staffing");
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-onboarding", { params: { query: { q: "deepa", state: "SUBMITTED", page: 1, pageSize: 20 } } });
    expect(screen.getByRole("button", { name: new RegExp(`^${VENDOR_ONBOARDING_STATE_LABEL.SUBMITTED}`) }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^All/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("puts a clicked state, a search and a page into the URL", async () => {
    get({ "/vendor-onboarding": list([item()], 45) });
    renderView();
    const user = userEvent.setup();
    await screen.findByText("Deepa Staffing");
    await user.click(screen.getByRole("button", { name: new RegExp(`^${VENDOR_ONBOARDING_STATE_LABEL.SUBMITTED}`) }));
    expect(mocks.setParams).toHaveBeenCalledWith({ state: "SUBMITTED", page: null });
    await user.click(screen.getByRole("button", { name: /^All/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ state: null, page: null });
    await user.type(screen.getByLabelText("Search vendor onboarding"), "pune{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "pune", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("shows dashes in the chips while loading, then empty, filtered-empty and error states", async () => {
    mocks.api.GET.mockReturnValue(new Promise(() => undefined));
    renderView();
    expect(screen.getAllByText("–").length).toBeGreaterThan(0);
    cleanup();
    get({});
    renderView();
    expect(await screen.findByText("No vendors in onboarding yet")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("q=zzz");
    renderView();
    expect(await screen.findByText("No vendors match these filters")).toBeTruthy();
    cleanup();
    get({ "/vendor-onboarding": fail(500, "Tracker is down.") });
    renderView();
    expect(await screen.findByText("Tracker is down.")).toBeTruthy();
  });

  it("prints the state, vendor status, waiting documents, type and a draft with no code", async () => {
    get({
      "/vendor-onboarding": list([
        item({ vendorStatus: "SUSPENDED", waitingOnVendor: 1 }),
        item({ id: "v2", name: "Deepa Two", code: 5, waitingOnVendor: 3, vendorType: null, city: null }),
        item({ kind: "DRAFT", id: "d1", name: "Deepa Draft", code: null, vendorStatus: null, vendorType: null, state: "DRAFT" }),
      ]),
    });
    renderView();
    expect(await screen.findByText("1 document waiting on the vendor")).toBeTruthy();
    expect(screen.getByText("3 documents waiting on the vendor")).toBeTruthy();
    expect(screen.getByText(/Not a vendor yet/)).toBeTruthy();
    expect(screen.getByText("Suspended")).toBeTruthy();
  });

  it("opens a vendor's progress through the URL", async () => {
    get({ "/vendor-onboarding": list([item()]) });
    renderView();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Open onboarding of Deepa Staffing" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "v1" });
  });
});

describe("resuming a draft", () => {
  const draftRow = item({ kind: "DRAFT", id: "d1", name: "Deepa Draft", code: null, vendorStatus: null, vendorType: null, state: "DRAFT" });

  it("opens the draft in the wizard, and after finishing opens the new vendor", async () => {
    get({ "/vendor-onboarding": list([draftRow]), "/vendors/drafts/{id}": ok({ id: "d1", data: {}, step: 1 }) });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Resume the draft of Deepa Draft" }));
    expect(await screen.findByText("wizard for draft d1")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/drafts/{id}", { params: { path: { id: "d1" } } });
    await user.click(screen.getByRole("button", { name: "finish wizard" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "v77" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Wizard" })).toBeNull());
  });

  it("closes the wizard without saving", async () => {
    get({ "/vendor-onboarding": list([draftRow]), "/vendors/drafts/{id}": ok({ id: "d1", data: {}, step: 0 }) });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Resume the draft of Deepa Draft" }));
    await user.click(await screen.findByRole("button", { name: "close wizard" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Wizard" })).toBeNull());
  });

  it("toasts the API's sentence when another Manager's draft is refused", async () => {
    get({ "/vendor-onboarding": list([draftRow]), "/vendors/drafts/{id}": fail(403, "That draft belongs to another manager.") });
    renderView();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Resume the draft of Deepa Draft" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("That draft belongs to another manager."));
  });
});

describe("OnboardingProgress sheet", () => {
  const detail = (over: Record<string, unknown> = {}) => ({
    code: 4,
    name: "Deepa Staffing",
    city: "Pune",
    state: "IN_VERIFICATION",
    vendorStatus: "ACTIVE",
    vendorType: "AGENCY",
    ownerName: "Deepa Manager",
    startedAt: "2026-11-01T10:00:00.000Z",
    submittedAt: "2026-11-02T10:00:00.000Z",
    decidedAt: null,
    archived: false,
    steps: [
      { step: "IDENTITY", status: "VERIFIED" },
      { step: "TAX", status: "FAILED" },
      { step: "BANK", status: "PENDING" },
    ],
    openRequests: { requested: 1, submitted: 2, correctionNeeded: 3 },
    ...over,
  });
  const eventKind = Object.keys(VENDOR_ONBOARDING_EVENT_LABEL)[0] as keyof typeof VENDOR_ONBOARDING_EVENT_LABEL;
  const timeline = (items: unknown[], total = items.length) => ok({ items, total, page: 1, pageSize: 10 });

  async function open(routes: Record<string, unknown> = {}) {
    mocks.q = new URLSearchParams("open=v1");
    get({ "/vendor-onboarding": list([item()]), "/vendor-onboarding/{vendorId}": ok(detail()), "/vendor-onboarding/{vendorId}/timeline": timeline([]), ...routes });
    renderView();
    return await screen.findByRole("dialog");
  }

  it("shows the state, the checks, open requests and the rule", async () => {
    const sheet = await open();
    expect(await within(sheet).findByText("VEN-0004")).toBeTruthy();
    expect(within(sheet).getByRole("region", { name: "Checks" })).toBeTruthy();
    expect(within(sheet).getByText("1 asked for · 2 waiting for review · 3 waiting for a correction")).toBeTruthy();
    expect(within(sheet).getByRole("list", { name: "Onboarding progress" })).toBeTruthy();
    expect(await within(sheet).findByText("Nothing is logged for this vendor yet.")).toBeTruthy();
  });

  it("names the decision step after the outcome and shows when it was decided, plus a status badge and the archived note", async () => {
    const sheet = await open({
      "/vendor-onboarding/{vendorId}": ok(detail({ state: "REJECTED", decidedAt: "2026-11-05T10:00:00.000Z", vendorStatus: "SUSPENDED", archived: true })),
    });
    expect(await within(sheet).findByText("This vendor is archived. Its history stays here.")).toBeTruthy();
    expect(within(sheet).getAllByText(VENDOR_ONBOARDING_STATE_LABEL.REJECTED).length).toBeGreaterThan(0);
    expect(within(sheet).getByText("Suspended")).toBeTruthy();
  });

  it.each(["DRAFT", "SUBMITTED", "CORRECTION", "APPROVED"])("renders the %s state's track", async (state) => {
    const sheet = await open({ "/vendor-onboarding/{vendorId}": ok(detail({ state })) });
    expect(await within(sheet).findByRole("list", { name: "Onboarding progress" })).toBeTruthy();
  });

  it("prints the timeline with subject, note and who did it ('Vendor' when no staff name), and pages it", async () => {
    const sheet = await open({
      "/vendor-onboarding/{vendorId}/timeline": timeline(
        [
          { source: "REVIEW", id: "e1", kind: eventKind, subject: "PAN card", note: "Looks fine", actorName: "Deepa Manager", at: "2026-11-02T10:00:00.000Z" },
          { source: "DOC", id: "e2", kind: eventKind, subject: null, note: null, actorName: null, at: "2026-11-03T10:00:00.000Z" },
        ],
        25,
      ),
    });
    expect(await within(sheet).findByText(/PAN card/)).toBeTruthy();
    expect(within(sheet).getByText("Looks fine")).toBeTruthy();
    expect(within(sheet).getByText(/^Vendor ·/)).toBeTruthy();
    await userEvent.setup().click(within(sheet).getByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-onboarding/{vendorId}/timeline", { params: { path: { vendorId: "v1" }, query: { page: 2, pageSize: 10 } } }));
  });

  it("shows the API's sentence when the detail or the timeline cannot load", async () => {
    const sheet = await open({ "/vendor-onboarding/{vendorId}/timeline": fail(500, "Timeline is down.") });
    expect(await within(sheet).findByText("Timeline is down.")).toBeTruthy();
    cleanup();
    const failed = await open({ "/vendor-onboarding/{vendorId}": fail(404, "Vendor not found.") });
    expect(await within(failed).findByText("Vendor not found.")).toBeTruthy();
  });

  it("clears ?open when the sheet is closed", async () => {
    const sheet = await open();
    await within(sheet).findByText("VEN-0004");
    await userEvent.setup().keyboard("{Escape}");
    expect(mocks.setParams).toHaveBeenCalledWith({ open: null });
  });
});
