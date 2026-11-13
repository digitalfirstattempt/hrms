// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ProfitabilityView } from "./profitability-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; variables?: { format: string } };

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  list: vi.fn(),
  download: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ usePayrollProfitability: mocks.list, useDownloadPayrollProfitability: mocks.download }));
vi.mock("./view-switch", () => ({ CostSheetViewSwitch: () => null }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      {label}
    </button>
  ),
}));

const figures = (over: Record<string, unknown> = {}) => ({
  revenuePaise: 50000000,
  noteAdjustmentPaise: 0,
  expectedFeePaise: 4000000,
  payrollCostPaise: 30000000,
  employerCostPaise: 3000000,
  extrasCostPaise: 0,
  extrasMarkupPaise: 0,
  feeMarginPaise: 6429000,
  marginBasisPoints: 6429,
  outstandingPaise: 1000000,
  headcount: 5,
  payslipCount: 5,
  ...over,
});
const row = (over: Record<string, unknown> = {}) => ({ clientId: "c1", clientCode: 7, clientName: "Deepa Foods", site: "", sites: "2 sites", ...figures(), ...over });
const page = (items: unknown[], totals = figures()) => ({ items, total: items.length, page: 1, pageSize: 20, totals });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });
let download: Mutation;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T10:00:00Z") });
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  download = { mutate: vi.fn(), isPending: false };
  mocks.download.mockReturnValue(download);
  mocks.list.mockReturnValue(state(page([row()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ProfitabilityView", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<ProfitabilityView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("asks by client for this month by default", () => {
    render(<ProfitabilityView />);
    expect(mocks.list).toHaveBeenCalledWith({ month: "2026-10", q: undefined, bySite: undefined, page: 1, pageSize: 20 });
    expect(screen.getByRole("button", { name: "By client" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("prints revenue, the margin with integer basis points and the deployed line", () => {
    render(<ProfitabilityView />);
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("CLI-0007")).toBeTruthy();
    expect(screen.getByText("5 deployed · 2 sites")).toBeTruthy();
    expect(screen.getAllByText("₹5,00,000").length).toBeGreaterThan(0);
    expect(screen.getAllByText("64.29%").length).toBeGreaterThan(0);
    expect(screen.getByText("All 1 clients")).toBeTruthy();
    expect(screen.getByText("₹3,30,000")).toBeTruthy();
  });

  it("shows a dash for a client with no revenue and a minus for a loss", () => {
    mocks.list.mockReturnValue(state(page([row({ marginBasisPoints: null, headcount: 0, payslipCount: 0 }), row({ clientId: "c2", clientName: "Deepa Retail", marginBasisPoints: -1205, feeMarginPaise: -500000 })])));
    render(<ProfitabilityView />);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("-12.05%")).toBeTruthy();
    expect(screen.getByText("Nobody deployed")).toBeTruthy();
    expect(screen.getByText("-₹5,000").className).toContain("text-destructive");
  });

  it("shows note and markup lines only when they are not zero", () => {
    mocks.list.mockReturnValue(state(page([row({ noteAdjustmentPaise: -250000, extrasMarkupPaise: 10000, extrasCostPaise: 90000 })])));
    render(<ProfitabilityView />);
    expect(screen.getByText("Notes -₹2,500")).toBeTruthy();
    expect(screen.getByText("Markup ₹100")).toBeTruthy();
    cleanup();
    mocks.list.mockReturnValue(state(page([row()])));
    render(<ProfitabilityView />);
    expect(screen.queryByText(/^Notes /)).toBeNull();
    expect(screen.queryByText(/^Markup /)).toBeNull();
  });

  it("lists staff without a payslip", () => {
    mocks.list.mockReturnValue(state(page([row({ payslipCount: 2 })])));
    render(<ProfitabilityView />);
    expect(screen.getByText(/3 without a payslip/)).toBeTruthy();
  });

  it("groups by site: sends bySite, words the empty-site row and the deployed count", () => {
    mocks.q = new URLSearchParams("bySite=1");
    mocks.list.mockReturnValue(state(page([row({ site: "" }), row({ clientId: "c1", site: "Pune plant", headcount: 0 })])));
    render(<ProfitabilityView />);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ bySite: true }));
    expect(screen.getByText(/Not site-specific/)).toBeTruthy();
    expect(screen.getByText(/Pune plant · nobody deployed/)).toBeTruthy();
    expect(screen.getByText(/5 deployed/)).toBeTruthy();
    expect(screen.getByText("All 2 client sites")).toBeTruthy();
    expect(screen.getByRole("button", { name: "By site" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("switches grouping and resets the page", async () => {
    const user = userEvent.setup();
    render(<ProfitabilityView />);
    await user.click(screen.getByRole("button", { name: "By site" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ bySite: "1", page: null });
    cleanup();
    mocks.q = new URLSearchParams("bySite=1");
    render(<ProfitabilityView />);
    await user.click(screen.getByRole("button", { name: "By client" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ bySite: null, page: null });
  });

  it("changes month and search through the URL", async () => {
    const user = userEvent.setup();
    render(<ProfitabilityView />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: "2026-09", page: null });
    await user.click(screen.getByRole("button", { name: "Search payroll profitability" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
  });

  it("exports both formats and toasts a refusal", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=deepa");
    render(<ProfitabilityView />);
    await user.click(screen.getByRole("button", { name: /Export Excel/ }));
    expect(download.mutate).toHaveBeenLastCalledWith({ month: "2026-10", q: "deepa", format: "XLSX" }, expect.any(Object));
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    const options = download.mutate.mock.calls[1]?.[1] as { onError: (e: unknown) => void };
    options.onError(new ApiError(400, ["Pick a month."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Pick a month.");
  });

  it("shows Preparing… while a file is built", () => {
    download.isPending = true;
    download.variables = { format: "CSV" };
    render(<ProfitabilityView />);
    expect(screen.getByRole("button", { name: /Preparing/ })).toBeTruthy();
  });

  it("shows loading, error and the two empty states", () => {
    mocks.list.mockReturnValue(state(undefined, { isPending: true }));
    const a = render(<ProfitabilityView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    a.unmount();
    mocks.list.mockReturnValue(state(undefined, { error: new ApiError(500, ["Boom."]) }));
    const b = render(<ProfitabilityView />);
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(4);
    b.unmount();
    mocks.list.mockReturnValue(state(page([])));
    const c = render(<ProfitabilityView />);
    expect(screen.getByText("No client was billed or deployed this month")).toBeTruthy();
    c.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<ProfitabilityView />);
    expect(screen.getByText("No client matches this search")).toBeTruthy();
  });

  it("pages through the pager", async () => {
    const user = userEvent.setup();
    mocks.list.mockReturnValue(state({ ...page([row()]), total: 60 }));
    render(<ProfitabilityView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "2" });
  });

  it("goes back to page 1 and drops ?page", async () => {
    const user = userEvent.setup();
    mocks.list.mockReturnValue(state({ ...page([row()]), page: 2, total: 60 }));
    render(<ProfitabilityView />);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
