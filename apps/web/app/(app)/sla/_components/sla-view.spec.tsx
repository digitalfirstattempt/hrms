// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SlaView } from "./sla-view";

const h = vi.hoisted(() => ({
  user: { id: "u1", role: "MANAGER" } as { id: string; role: string },
  params: new URLSearchParams(),
  setParams: vi.fn(),
  list: {} as Record<string, unknown>,
  calls: [] as unknown[],
  noNav: false,
  noAccess: false,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", async (orig) => {
  const real = await orig<typeof import("@/lib/list-params")>();
  return { ...real, useListParams: () => ({ searchParams: h.params, page: 1, setParams: h.setParams }) };
});
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./queries", () => ({
  useSla: (query: unknown) => {
    h.calls.push(query);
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

const row = (over: Record<string, unknown> = {}) => ({
  interviewId: "i1",
  submissionId: "s1",
  round: 2,
  candidate: { id: "c1", code: 5, name: "Deepa" },
  requirement: { code: 9, title: "Java developer" },
  client: { name: "Acme" },
  owner: { name: "Asha" },
  startedAt: "2026-11-12T19:00:00.000Z",
  dueAt: "2026-11-14T19:00:00.000Z",
  state: "ON_TRACK",
  elapsedHours: 5,
  overdueHours: 0,
  ...over,
});
const counts = [
  { clock: "FEEDBACK", targetHours: 24, running: 3, breached: 2 },
  { clock: "SHORTLIST", targetHours: 72, running: 1, breached: 0 },
  { clock: "JOINING", targetHours: 48, running: 0, breached: 0 },
];
const ready = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, page: 1, pageSize: 20, total: items.length, counts, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "MANAGER" };
  h.params = new URLSearchParams();
  h.calls = [];
  h.noNav = false;
  h.noAccess = false;
  h.list = ready([row()]);
});
afterEach(cleanup);

describe("SlaView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<SlaView />);
    expect(container.textContent).toBe("");
  });

  it("tells a role without access so and never asks the API", () => {
    h.noAccess = true;
    h.user = { id: "u2", role: "RECRUITER" };
    render(<SlaView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(h.calls).toHaveLength(0);
  });
});

describe("SlaView list", () => {
  it("shows the candidate, job, recruiter, start in India time and the clock", () => {
    render(<SlaView />);
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "Deepa" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(within(table).getByText("CAND-0005")).toBeTruthy();
    expect(within(table).getAllByText(/Java developer/).length).toBeGreaterThan(0);
    expect(within(table).getAllByText(/, round 2/).length).toBeGreaterThan(0);
    expect(within(table).getByText("Asha")).toBeTruthy();
    expect(within(table).getByText(/^13 Nov/)).toBeTruthy();
    expect(within(table).getByText("On track")).toBeTruthy();
    expect(within(table).getByText(/5h elapsed · due 15 Nov/)).toBeTruthy();
  });

  it("shows hours as days from two days on and flags a breach", () => {
    h.list = ready([row({ state: "BREACHED", overdueHours: 72, elapsedHours: 96, round: null })]);
    render(<SlaView />);
    expect(screen.getByText("3d over")).toBeTruthy();
    expect(screen.getByText(/4d elapsed/)).toBeTruthy();
    expect(screen.queryByText(/, round \d/)).toBeNull();
  });

  it("shows a breach under two days in hours, and keys a row without an interview by its submission", () => {
    h.list = ready([row({ interviewId: null, state: "BREACHED", overdueHours: 12 })]);
    render(<SlaView />);
    expect(screen.getByText("12h over")).toBeTruthy();
  });

  it("states the target and counts for the clock in view", () => {
    render(<SlaView />);
    expect(screen.getByText(/Target 24h\. 3 running, 2 breached, waiting for/)).toBeTruthy();
  });

  it("labels each clock tab and adds the breached count", () => {
    render(<SlaView />);
    const nav = screen.getByRole("navigation", { name: "SLA clocks" });
    expect(within(nav).getByText(/\(2 breached\)/)).toBeTruthy();
    const links = within(nav).getAllByRole("link");
    expect(links[0].getAttribute("href")).toBe("/sla");
    expect(links[1].getAttribute("href")).toContain("clock=SHORTLIST");
  });

  it("reads the clock and state from the URL, and falls back for unknown ones", () => {
    h.params = new URLSearchParams("clock=JOINING&state=BREACHED&q=deepa");
    const first = render(<SlaView />);
    expect(h.calls.at(-1)).toEqual({ clock: "JOINING", state: "BREACHED", q: "deepa", page: 1, pageSize: 20 });
    first.unmount();
    h.params = new URLSearchParams("clock=bogus&state=bogus");
    render(<SlaView />);
    expect(h.calls.at(-1)).toEqual({ clock: "FEEDBACK", state: undefined, q: undefined, page: 1, pageSize: 20 });
  });

  it("skips the counts line when the clock has none, and uses plain tab labels before data loads", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    render(<SlaView />);
    expect(screen.queryByText(/Target/)).toBeNull();
    expect(screen.queryByText(/breached\)/)).toBeNull();
  });

  it("shows the API's error", () => {
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["Server is down."]), isFetching: false };
    render(<SlaView />);
    expect(screen.getByText(/Server is down/)).toBeTruthy();
  });

  it("explains an empty clock and an empty filter", () => {
    h.list = ready([]);
    const first = render(<SlaView />);
    expect(screen.getByText(/clocks running/)).toBeTruthy();
    first.unmount();
    h.params = new URLSearchParams("q=zzz");
    render(<SlaView />);
    expect(screen.getByText("No clocks match these filters")).toBeTruthy();
  });

  it("searches and pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = ready([row()], { total: 45 });
    render(<SlaView />);
    await user.type(screen.getByRole("textbox", { name: "Search SLA clocks" }), "deepa{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("filters by state and clears it", async () => {
    const user = userEvent.setup();
    render(<SlaView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by state" }));
    const options = screen.getAllByRole("option");
    await user.click(options[options.length - 1]);
    expect(h.setParams).toHaveBeenCalledWith({ state: expect.any(String), page: null });
  });

  it("clears the state filter with All running", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("state=BREACHED");
    render(<SlaView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by state" }));
    await user.click(screen.getByRole("option", { name: "All running" }));
    expect(h.setParams).toHaveBeenCalledWith({ state: null, page: null });
  });
});
