// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AuditView } from "./audit-view";

const h = vi.hoisted(() => ({
  user: { id: "u1", role: "BOSS" } as { id: string; role: string },
  list: {} as Record<string, unknown>,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  noNav: false,
  noAccess: false,
  lastQuery: undefined as unknown,
  listCalls: 0,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: h.params, page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./actor-filter", () => ({
  ActorFilter: ({ value, onChange }: { value: string | undefined; onChange: (v: string | undefined) => void }) => (
    <div>
      <span data-testid="actor">{value ?? "none"}</span>
      <button onClick={() => onChange("u7")}>pick actor</button>
      <button onClick={() => onChange(undefined)}>clear actor</button>
    </div>
  ),
}));
vi.mock("./queries", () => ({
  useAuditEvents: (query: unknown) => {
    h.lastQuery = query;
    h.listCalls += 1;
    return h.list;
  },
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const event = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  at: "2026-11-12T19:00:00.000Z",
  actor: { name: "Deepa", role: "MANAGER" },
  area: "ACCESS",
  action: "Signed in",
  subject: "CAND-0001",
  detail: "From a new device",
  ...over,
});
const ready = (items: unknown[], total = items.length) => ({
  data: { items, page: 1, pageSize: 20, total, from: "2026-10-14", to: "2026-11-13" },
  isPending: false,
  error: null,
  isFetching: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "BOSS" };
  h.params = new URLSearchParams();
  h.noNav = false;
  h.noAccess = false;
  h.listCalls = 0;
  h.list = ready([event()]);
});
afterEach(cleanup);

describe("AuditView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<AuditView />);
    expect(container.textContent).toBe("");
  });

  it("tells a role without access so and never asks the API", () => {
    h.noAccess = true;
    h.user = { id: "u2", role: "MANAGER" };
    render(<AuditView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Only the Owner can/)).toBeTruthy();
    expect(h.listCalls).toBe(0);
  });
});

describe("AuditView list", () => {
  it("shows who, role, area, action, record and detail, and the window the API read", () => {
    render(<AuditView />);
    const row = screen.getByRole("row", { name: /Signed in/ });
    expect(within(row).getByText("Deepa")).toBeTruthy();
    expect(within(row).getByText("Manager")).toBeTruthy();
    expect(within(row).getByText("CAND-0001")).toBeTruthy();
    expect(within(row).getByText("From a new device")).toBeTruthy();
    // 19:00 UTC on the 12th is 13 Nov in India.
    expect(within(row).getByText(/13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/Showing .*14 Oct, 2026 to .*13 Nov, 2026\. One search reads at most/)).toBeTruthy();
  });

  it("shows Unknown for a missing actor and dashes for missing record and detail", () => {
    h.list = ready([event({ actor: null, subject: null, detail: null })]);
    render(<AuditView />);
    expect(screen.getByText("Unknown")).toBeTruthy();
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("shows skeletons, then the API's error", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    const first = render(<AuditView />);
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();
    h.list = { data: undefined, isPending: false, error: new ApiError(400, ["The range is too long."]), isFetching: false };
    render(<AuditView />);
    expect(screen.getByText(/The range is too long/)).toBeTruthy();
  });

  it("explains an empty period and an empty filter", () => {
    h.list = ready([]);
    const first = render(<AuditView />);
    expect(screen.getByText("No events in this period")).toBeTruthy();
    first.unmount();
    h.params = new URLSearchParams("q=zzz");
    render(<AuditView />);
    expect(screen.getByText("No events match these filters")).toBeTruthy();
  });

  it("sends the filters from the URL to the API and ignores an unknown area", () => {
    h.params = new URLSearchParams("q=login&area=ACCESS&actor=u7&from=2026-11-01&to=2026-11-10");
    const first = render(<AuditView />);
    expect(h.lastQuery).toEqual({ q: "login", area: "ACCESS", actorId: "u7", from: "2026-11-01", to: "2026-11-10", page: 1, pageSize: 20 });
    first.unmount();
    h.params = new URLSearchParams("area=bogus");
    render(<AuditView />);
    expect(h.lastQuery).toEqual({ q: undefined, area: undefined, actorId: undefined, from: undefined, to: undefined, page: 1, pageSize: 20 });
  });
});

describe("AuditView filters", () => {
  it("searches and pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = ready([event()], 60);
    render(<AuditView />);
    await user.type(screen.getByRole("textbox", { name: "Search audit events" }), "login{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "login", page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("changes and clears the person", async () => {
    const user = userEvent.setup();
    render(<AuditView />);
    await user.click(screen.getByText("pick actor"));
    expect(h.setParams).toHaveBeenCalledWith({ actor: "u7", page: null });
    await user.click(screen.getByText("clear actor"));
    expect(h.setParams).toHaveBeenCalledWith({ actor: null, page: null });
  });

  it("changes the area and goes back to changes and approvals", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("area=ACCESS");
    render(<AuditView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by area" }));
    await user.click(screen.getByRole("option", { name: "Changes and approvals" }));
    expect(h.setParams).toHaveBeenCalledWith({ area: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by area" }));
    const options = screen.getAllByRole("option");
    await user.click(options[options.length - 1]);
    expect(h.setParams).toHaveBeenLastCalledWith({ area: expect.any(String), page: null });
  });

  it("sets and clears the date range", () => {
    render(<AuditView />);
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-11-01" } });
    expect(h.setParams).toHaveBeenCalledWith({ from: "2026-11-01", page: null });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-11-10" } });
    expect(h.setParams).toHaveBeenCalledWith({ to: "2026-11-10", page: null });
  });

  it("clears a date with an empty value", () => {
    h.params = new URLSearchParams("from=2026-11-01&to=2026-11-10");
    render(<AuditView />);
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "" } });
    expect(h.setParams).toHaveBeenCalledWith({ from: null, page: null });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "" } });
    expect(h.setParams).toHaveBeenCalledWith({ to: null, page: null });
  });
});
