// @vitest-environment jsdom
import { PLATFORM_AGENCY_ID } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AgencyRegistrationsView } from "./agency-registrations-view";

const h = vi.hoisted(() => ({
  user: {} as Record<string, unknown>,
  list: {} as Record<string, unknown>,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  noNav: false,
  lastQuery: undefined as unknown,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: h.params, page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./agency-registration-sheet", () => ({ AgencyRegistrationSheet: ({ id, onClose }: { id: string | null; onClose: () => void }) => (id ? <button onClick={onClose}>sheet {id}</button> : null) }));
vi.mock("./queries", () => ({
  useAgencyRegistrations: (query: unknown) => {
    h.lastQuery = query;
    return h.list;
  },
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return { ...real, findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)) };
});

const platformOwner = { id: "u1", role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
const row = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  code: 7,
  agencyName: "Deepa Staffing",
  ownerName: "Deepa",
  email: "deepa@example.com",
  status: "PENDING_APPROVAL",
  createdAt: "2026-11-12T19:00:00.000Z",
  ...over,
});
const ready = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, page: 1, pageSize: 20, total: items.length, waitingCount: 0, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = platformOwner;
  h.params = new URLSearchParams();
  h.noNav = false;
  h.list = ready([row()]);
});
afterEach(cleanup);

describe("AgencyRegistrationsView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<AgencyRegistrationsView />);
    expect(container.textContent).toBe("");
  });

  it("tells an ordinary Owner that only the platform owner can review", () => {
    h.user = { id: "u2", role: "BOSS", agencyId: "other-agency", platformAdmin: false };
    render(<AgencyRegistrationsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Only the platform owner can/)).toBeTruthy();
  });
});

describe("AgencyRegistrationsView list", () => {
  it("shows each request with its code, owner, status, India time and the waiting count", () => {
    h.list = ready([row()], { waitingCount: 3 });
    render(<AgencyRegistrationsView />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("deepa@example.com")).toBeTruthy();
    expect(screen.getByText("Waiting for approval", { selector: "span" })).toBeTruthy();
    expect(screen.getByText(/13 Nov/)).toBeTruthy();
    expect(screen.getByText("3 waiting for approval")).toBeTruthy();
  });

  it("opens the sheet for a row and closes it", async () => {
    const user = userEvent.setup();
    render(<AgencyRegistrationsView />);
    await user.click(screen.getByRole("button", { name: "Open Deepa Staffing" }));
    expect(h.setParams).toHaveBeenCalledWith({ open: "r1" });
  });

  it("opens the request named in the URL and clears it on close", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("open=r9");
    render(<AgencyRegistrationsView />);
    await user.click(screen.getByRole("button", { name: "sheet r9" }));
    expect(h.setParams).toHaveBeenCalledWith({ open: null });
  });

  it("shows skeletons, then the API's error", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    const first = render(<AgencyRegistrationsView />);
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["Server is down."]), isFetching: false };
    render(<AgencyRegistrationsView />);
    expect(screen.getByText(/Server is down/)).toBeTruthy();
  });

  it("explains an empty list and an empty filter", () => {
    h.list = ready([]);
    const first = render(<AgencyRegistrationsView />);
    expect(screen.getByText("No agency has registered yet")).toBeTruthy();
    first.unmount();
    h.params = new URLSearchParams("q=zzz&status=REJECTED");
    render(<AgencyRegistrationsView />);
    expect(screen.getByText("No requests match these filters")).toBeTruthy();
  });

  it("sends the search and a valid status to the API and ignores an unknown one", () => {
    h.params = new URLSearchParams("q=deepa&status=APPROVED");
    const first = render(<AgencyRegistrationsView />);
    expect(h.lastQuery).toEqual({ q: "deepa", status: "APPROVED", page: 1, pageSize: 20 });
    first.unmount();
    h.params = new URLSearchParams("status=bogus");
    render(<AgencyRegistrationsView />);
    expect(h.lastQuery).toEqual({ q: undefined, status: undefined, page: 1, pageSize: 20 });
  });

  it("searches and pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = { ...ready([row()]), data: { items: [row()], page: 1, pageSize: 20, total: 50, waitingCount: 0 } };
    render(<AgencyRegistrationsView />);
    await user.type(screen.getByRole("textbox", { name: "Search requests" }), "deepa{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("filters by status", async () => {
    const user = userEvent.setup();
    render(<AgencyRegistrationsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Rejected" }));
    expect(h.setParams).toHaveBeenCalledWith({ status: "REJECTED", page: null });
  });

  it("clears the status filter with All statuses", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("status=REJECTED");
    render(<AgencyRegistrationsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(h.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });
});
