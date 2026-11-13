// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CostSheetView } from "./cost-sheet-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; variables?: { format: string } };

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  sheet: vi.fn(),
  download: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ useCostSheet: mocks.sheet, useDownloadCostSheet: mocks.download }));
vi.mock("./view-switch", () => ({ CostSheetViewSwitch: ({ current }: { current: string }) => <p>views {current}</p> }));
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
  grossPaise: 10000000,
  benefitsPaise: 250000,
  adjustmentsPaise: 12345,
  employerContributionsPaise: 1200000,
  totalCostPaise: 11462345,
  headcount: 4,
  payslipCount: 4,
  approvedTimesheets: 3,
  ...over,
});
const row = (over: Record<string, unknown> = {}) => ({ clientId: "c1", clientCode: 5, clientName: "Deepa Foods", site: "Pune plant", ...figures(), ...over });
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  totals: figures({ headcount: 9, payslipCount: 8, totalCostPaise: 99999900 }),
  ...over,
});
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });
let download: Mutation;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T19:00:00Z") });
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  download = { mutate: vi.fn(), isPending: false };
  mocks.download.mockReturnValue(download);
  mocks.sheet.mockReturnValue(state(page([row()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CostSheetView", () => {
  it("shows No access to a Recruiter and a Team Lead", () => {
    mocks.role = "RECRUITER";
    render(<CostSheetView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.sheet).not.toHaveBeenCalled();
    cleanup();
    mocks.role = "TL";
    render(<CostSheetView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it.each(["BOSS", "MANAGER", "ACCOUNTS"])("%s sees the cost sheet", (role) => {
    mocks.role = role;
    render(<CostSheetView />);
    expect(screen.getByRole("heading", { name: "Payroll cost sheet" })).toBeTruthy();
  });

  it("asks for this month in India time (the 21st at 00:30 IST is still October) with the page size", () => {
    render(<CostSheetView />);
    expect(mocks.sheet).toHaveBeenCalledWith({ month: "2026-10", q: undefined, page: 1, pageSize: 20 });
    expect(screen.getByText("October 2026")).toBeTruthy();
  });

  it("uses a valid ?month and ?q, and falls back to this month for a bad month", () => {
    mocks.q = new URLSearchParams("month=2026-08&q=pune");
    render(<CostSheetView />);
    expect(mocks.sheet).toHaveBeenCalledWith(expect.objectContaining({ month: "2026-08", q: "pune" }));
    cleanup();
    mocks.q = new URLSearchParams("month=nope");
    render(<CostSheetView />);
    expect(mocks.sheet).toHaveBeenLastCalledWith(expect.objectContaining({ month: "2026-10" }));
  });

  it("prints the totals tiles and the row in INR from paise, without adding anything up", () => {
    render(<CostSheetView />);
    expect(screen.getAllByText("₹9,99,999").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("8 of 9")).toBeTruthy();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("CLI-0005")).toBeTruthy();
    expect(screen.getByText("Pune plant")).toBeTruthy();
    expect(screen.getByText("3 approved sheets")).toBeTruthy();
    expect(screen.getByText("₹1,14,623.45")).toBeTruthy();
    expect(screen.getByText("All 1 client sites")).toBeTruthy();
  });

  it("warns how many people have no payslip", () => {
    mocks.sheet.mockReturnValue(state(page([row({ payslipCount: 1 })])));
    render(<CostSheetView />);
    expect(screen.getByText(/3 without a payslip/)).toBeTruthy();
  });

  it("steps months and clears ?month when it is back to this month", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("month=2026-09");
    render(<CostSheetView />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: "2026-08", page: null });
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: null, page: null });
    await user.click(screen.getByRole("button", { name: "Search the cost sheet" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
  });

  it("exports CSV and Excel for the month and search on screen", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=pune");
    render(<CostSheetView />);
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    expect(download.mutate).toHaveBeenLastCalledWith({ month: "2026-10", q: "pune", format: "CSV" }, expect.any(Object));
    await user.click(screen.getByRole("button", { name: /Export Excel/ }));
    expect(download.mutate).toHaveBeenLastCalledWith({ month: "2026-10", q: "pune", format: "XLSX" }, expect.any(Object));
  });

  it("toasts the API message when an export is refused", async () => {
    const user = userEvent.setup();
    render(<CostSheetView />);
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    const options = download.mutate.mock.calls[0]?.[1] as { onError: (e: unknown) => void };
    options.onError(new ApiError(422, ["Too many rows to export."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Too many rows to export.");
  });

  it("shows Preparing… on the button of the format being built and disables both", () => {
    download.isPending = true;
    download.variables = { format: "XLSX" };
    render(<CostSheetView />);
    expect(screen.getByRole("button", { name: /Preparing/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /Export CSV/ }).hasAttribute("disabled")).toBe(true);
  });

  it("disables the exports while loading and on error", () => {
    mocks.sheet.mockReturnValue(state(undefined, { isPending: true }));
    const view = render(<CostSheetView />);
    expect(screen.getByRole("button", { name: /Export CSV/ }).hasAttribute("disabled")).toBe(true);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    view.unmount();
    mocks.sheet.mockReturnValue(state(undefined, { error: new ApiError(403, ["You cannot read the cost sheet."]) }));
    render(<CostSheetView />);
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(4);
    expect(screen.getByRole("button", { name: /Export Excel/ }).hasAttribute("disabled")).toBe(true);
  });

  it("explains an empty month and an empty search", () => {
    mocks.sheet.mockReturnValue(state(page([])));
    const view = render(<CostSheetView />);
    expect(screen.getByText("Nobody is deployed this month")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    render(<CostSheetView />);
    expect(screen.getByText("No client or site matches this search")).toBeTruthy();
  });

  it("pages through the pager", async () => {
    const user = userEvent.setup();
    mocks.sheet.mockReturnValue(state(page([row()], { total: 45 })));
    render(<CostSheetView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "2" });
  });

  it("goes back to page 1 and drops ?page", async () => {
    const user = userEvent.setup();
    mocks.sheet.mockReturnValue(state({ ...page([row()]), page: 2, total: 60 }));
    render(<CostSheetView />);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
