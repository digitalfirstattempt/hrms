// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ExpectedIncentives } from "./expected-incentives";

const mocks = vi.hoisted(() => ({
  search: "",
  clampPage: vi.fn(),
  read: vi.fn(),
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
}));
vi.mock("@/lib/list-params", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/list-params")>()),
  useListParams: () => ({ searchParams: new URLSearchParams(mocks.search) }),
}));
vi.mock("@/lib/pagination", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/pagination")>()), useClampPage: mocks.clampPage }));
vi.mock("./queries", () => ({
  useExpectedIncentives: (params: unknown) => {
    mocks.read(params);
    return mocks.query;
  },
}));

const line = (over: Record<string, unknown> = {}) => ({
  recipient: { id: "u1", name: "Deepa R", role: "RECRUITER" },
  ruleName: "Flat rule",
  state: "EXPECTED",
  amountPaise: 100_000,
  dueOn: "2027-01-05",
  dueInDays: 20,
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, ...over });
const item = (lines: unknown[]) => ({ joiningId: "j1", candidate: { id: "c1", code: 7, name: "Deepa" }, joiningDate: "2026-12-16", lines });

describe("ExpectedIncentives (T-2514)", () => {
  const setParams = vi.fn();
  beforeEach(() => {
    installDomPolyfills();
    mocks.search = "";
    mocks.query = { data: page([]), isPending: false, error: null, isFetching: false };
    vi.clearAllMocks();
  });
  afterEach(cleanup);
  const show = () => render(<ExpectedIncentives setParams={setParams} />);

  it("lists who gets how much and when, and says it is in no total", () => {
    mocks.query.data = page([item([line(), line({ recipient: { id: "u2", name: "Deepa Lead", role: "TL" }, state: "WAITS_FOR_CLIENT", dueOn: null, dueInDays: null })])]);
    show();
    expect(screen.getByRole("heading", { name: "Expected, not raised yet" })).toBeTruthy();
    expect(screen.getByText(/Not in the pending, approved or paid totals/)).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    for (const text of ["Deepa", "CAND-0007", "16 Dec 2026", "Deepa R", "Flat rule", "Expected ₹1,000", "Due in 20 days", "5 Jan 2027"]) {
      expect(within(rows[0]).getByText(text)).toBeTruthy();
    }
    expect(within(rows[1]).getByText("Once the client pays")).toBeTruthy();
  });

  it("pages under its own key and searches with the list's search", async () => {
    mocks.search = "q=deepa&page=4&epage=2";
    mocks.query.data = page([item([line()])], { page: 2, total: DEFAULT_PAGE_SIZE * 3 });
    show();
    expect(mocks.read).toHaveBeenCalledWith({ q: "deepa", page: 2, pageSize: DEFAULT_PAGE_SIZE });
    expect(mocks.clampPage).toHaveBeenCalledWith(mocks.query.data, expect.any(Function));
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(setParams).toHaveBeenLastCalledWith({ epage: "3" });
    await userEvent.click(screen.getByRole("button", { name: /previous/i }));
    expect(setParams).toHaveBeenLastCalledWith({ epage: null });
  });

  it("says why it is empty, with and without a search", () => {
    show();
    expect(screen.getByText(/Nothing expected right now/)).toBeTruthy();
    cleanup();
    mocks.search = "q=x";
    show();
    expect(screen.getByText("No expected incentive matches this search.")).toBeTruthy();
  });

  it("shows no table while loading, and the API's sentence on an error", () => {
    mocks.query = { data: undefined, isPending: true, error: null, isFetching: true };
    show();
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    mocks.query = { data: undefined, isPending: false, error: new ApiError(500, ["Try again later."]), isFetching: false };
    show();
    expect(screen.getByText("Try again later.")).toBeTruthy();
  });
});
