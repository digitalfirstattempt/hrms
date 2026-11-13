// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ChannelsView } from "./channels-view";

const mocks = vi.hoisted(() => ({ role: "MANAGER" as string, params: new URLSearchParams(), setParams: vi.fn(), useLeadChannels: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("./queries", () => ({ useLeadChannels: mocks.useLeadChannels }));
vi.mock("./view-switch", () => ({ LeadsViewSwitch: () => null }));

const totals = (over: Record<string, unknown> = {}) => ({ leads: 10, candidates: 6, submissions: 4, joinings: 2, successPercent: 50, ...over });
const result = (over: Record<string, unknown> = {}) => ({
  data: {
    from: "2026-11-01",
    to: "2026-11-13",
    items: [
      { source: "NAUKRI", leads: 7, candidates: 4, submissions: 3, joinings: 2, successPercent: 66.7 },
      { source: "LINKEDIN", leads: 3, candidates: 2, submissions: 0, joinings: 0, successPercent: null },
    ],
    totals: totals(),
    ...over,
  },
  isPending: false,
  error: null,
  isFetching: false,
});

const show = (role = "MANAGER", query = "", value: unknown = result()) => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  mocks.useLeadChannels.mockReturnValue(value);
  return render(<ChannelsView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("ChannelsView", () => {
  it("says No access to a role outside Leads and never calls the API", () => {
    show("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useLeadChannels).not.toHaveBeenCalled();
  });

  it("asks for this month by default and for the URL window when there is one", () => {
    show();
    expect(mocks.useLeadChannels).toHaveBeenCalledWith({ from: undefined, to: undefined });
    cleanup();
    show("MANAGER", "from=2026-10-01&to=2026-10-31");
    expect(mocks.useLeadChannels).toHaveBeenLastCalledWith({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("prints a row per channel linking to the leads list, a dash for no rate, and totals", () => {
    show();
    const rows = screen.getAllByRole("row");
    const naukri = within(rows[1]!);
    expect(naukri.getByRole("link", { name: "Naukri" }).getAttribute("href")).toBe("/leads?source=NAUKRI");
    expect(naukri.getByText("66.7%")).toBeTruthy();
    expect(within(rows[2]!).getByText("—")).toBeTruthy();
    const total = within(rows[3]!);
    expect(total.getByText("Total")).toBeTruthy();
    expect(total.getByText("50.0%")).toBeTruthy();
  });

  it("shows the API window in the date filter and sends a changed date to the URL", () => {
    show();
    expect((screen.getByLabelText("From date") as HTMLInputElement).value).toBe("2026-11-01");
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-10-15" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ from: "2026-10-15" });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-11-10" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ to: "2026-11-10" });
  });

  it("falls back to empty date fields while loading", () => {
    show("MANAGER", "", { data: undefined, isPending: true, error: null, isFetching: true });
    expect((screen.getByLabelText("From date") as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the API error", () => {
    show("MANAGER", "", { data: undefined, isPending: false, error: new ApiError(500, ["Channels failed."]), isFetching: false });
    expect(screen.getByText(/Channels failed\./)).toBeTruthy();
  });

  it("shows the empty state only when leads, submissions and joinings are all zero", () => {
    show("MANAGER", "", result({ items: [], totals: totals({ leads: 0, submissions: 0, joinings: 0, candidates: 0 }) }));
    expect(screen.getByText("Nothing in these dates")).toBeTruthy();
    cleanup();
    show("MANAGER", "", result({ totals: totals({ leads: 0, submissions: 0, joinings: 1 }) }));
    expect(screen.queryByText("Nothing in these dates")).toBeNull();
  });
});
