// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FundingView } from "./funding-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  list: vi.fn(),
  download: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ usePayrollFunding: mocks.list, useDownloadPayrollFunding: mocks.download }));
vi.mock("./view-switch", () => ({ CostSheetViewSwitch: () => null }));
vi.mock("./funding-promises-dialog", () => ({
  FundingPromisesDialog: ({ client, month, onClose }: { client: { id: string; name: string } | null; month: string; onClose: () => void }) =>
    client ? (
      <div>
        <p>
          promises for {client.name} {client.id} {month}
        </p>
        <button type="button" onClick={onClose}>
          close promises
        </button>
      </div>
    ) : null,
}));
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
  requiredPaise: 10000000,
  advanceBalancePaise: 2000000,
  prefundedPaise: 1000000,
  shortagePaise: 7000000,
  surplusPaise: 0,
  expectedPaise: 0,
  uncoveredPaise: 7000000,
  exposurePaise: 0,
  fundsPaise: 3000000,
  shortClients: 2,
  ...over,
});
const row = (over: Record<string, unknown> = {}) => ({
  clientId: "c1",
  clientCode: 9,
  clientName: "Deepa Foods",
  headcount: 3,
  payslipCount: 3,
  disbursedPaise: 0,
  nextPromiseOn: null,
  ...figures(),
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  totals: figures(),
  payoutOn: "2026-11-05",
  alertDays: 3,
  ...over,
});
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });
let download: { mutate: ReturnType<typeof vi.fn>; isPending: boolean };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T10:00:00Z") });
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  download = { mutate: vi.fn(), isPending: false };
  mocks.download.mockReturnValue(download);
  mocks.list.mockReturnValue(state(page([row()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FundingView", () => {
  it("shows No access to a Team Lead", () => {
    mocks.role = "TL";
    render(<FundingView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("requests this month, not shortage-only, and prints the payout day in India date style", () => {
    render(<FundingView />);
    expect(mocks.list).toHaveBeenCalledWith({ month: "2026-10", q: undefined, shortageOnly: undefined, page: 1, pageSize: 20 });
    expect(screen.getByText(/paid out on 5 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/3 days before it/)).toBeTruthy();
  });

  it("labels the shortage tile with the count of short clients", () => {
    render(<FundingView />);
    expect(screen.getByText("Shortage · 2 clients")).toBeTruthy();
    expect(screen.getByText("Shortage")).toBeTruthy();
  });

  it("shows the shortage in red with the word short, and a dash when nothing is expected", () => {
    render(<FundingView />);
    const cell = screen.getAllByText("short")[0].closest("td");
    expect(cell?.className).toContain("text-destructive");
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.getByText(/3 deployed/)).toBeTruthy();
    expect(screen.getByText("CLI-0009")).toBeTruthy();
  });

  it("shows a surplus with a plus and a covered row as zero", () => {
    mocks.list.mockReturnValue(
      state(
        page([
          row({ shortagePaise: 0, surplusPaise: 250000, uncoveredPaise: 0 }),
          row({ clientId: "c2", clientName: "Deepa Retail", shortagePaise: 0, surplusPaise: 0, uncoveredPaise: 0 }),
        ]),
      ),
    );
    render(<FundingView />);
    expect(screen.getByText("+₹2,500")).toBeTruthy();
    expect(screen.getByText("surplus")).toBeTruthy();
    expect(screen.getByText("covered")).toBeTruthy();
  });

  it("shows expected money with the next promise day, and the paid-out and missing-payslip notes", () => {
    mocks.list.mockReturnValue(state(page([row({ expectedPaise: 500000, nextPromiseOn: "2026-10-30", disbursedPaise: 125000, headcount: 0 })])));
    render(<FundingView />);
    expect(screen.getByText("₹5,000")).toBeTruthy();
    expect(screen.getByText("next 30 Oct 2026")).toBeTruthy();
    expect(screen.getByText(/₹1,250 paid out/)).toBeTruthy();
    expect(screen.getByText(/Nobody deployed/)).toBeTruthy();
    cleanup();
    mocks.list.mockReturnValue(state(page([row({ payslipCount: 1 })])));
    render(<FundingView />);
    expect(screen.getByText(/2 without a payslip/)).toBeTruthy();
  });

  it("paints exposure in red only when there is some", () => {
    mocks.list.mockReturnValue(state(page([row({ exposurePaise: 100000 })])));
    render(<FundingView />);
    expect(screen.getAllByText("₹1,000")[0].className).toContain("text-destructive");
  });

  it("filters to shortages through the checkbox and says the footer still covers everyone", async () => {
    const user = userEvent.setup();
    render(<FundingView />);
    await user.click(screen.getByRole("checkbox", { name: /Only clients with a shortage/ }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ short: "1", page: null });
    cleanup();
    mocks.q = new URLSearchParams("short=1");
    render(<FundingView />);
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ shortageOnly: true }));
    expect(screen.getByText("All clients (not only those shown)")).toBeTruthy();
    await user.click(screen.getByRole("checkbox"));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ short: null, page: null });
  });

  it("opens and closes the promises dialog for the row's client", async () => {
    const user = userEvent.setup();
    render(<FundingView />);
    await user.click(screen.getByRole("button", { name: "Funding promises for Deepa Foods" }));
    expect(screen.getByText("promises for Deepa Foods c1 2026-10")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close promises" }));
    expect(screen.queryByText(/promises for Deepa Foods/)).toBeNull();
  });

  it("exports a CSV with the filters on screen, and toasts a refusal", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=pune&short=1");
    render(<FundingView />);
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    expect(download.mutate).toHaveBeenCalledWith({ month: "2026-10", q: "pune", shortageOnly: true }, expect.any(Object));
    const options = download.mutate.mock.calls[0]?.[1] as { onError: (e: unknown) => void };
    options.onError(new ApiError(403, ["Not allowed."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Not allowed.");
  });

  it("changes month and search through the URL", async () => {
    const user = userEvent.setup();
    render(<FundingView />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: "2026-09", page: null });
    await user.click(screen.getByRole("button", { name: "Search payroll funding" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
  });

  it("shows Preparing… while the file is built", () => {
    download.isPending = true;
    render(<FundingView />);
    expect(screen.getByRole("button", { name: /Preparing/ }).hasAttribute("disabled")).toBe(true);
  });

  it("shows loading, error and empty states, with and without a filter", () => {
    mocks.list.mockReturnValue(state(undefined, { isPending: true }));
    const a = render(<FundingView />);
    expect(screen.getByText("Shortage")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Export CSV/ }).hasAttribute("disabled")).toBe(true);
    a.unmount();
    mocks.list.mockReturnValue(state(undefined, { error: new ApiError(500, ["Boom."]) }));
    const b = render(<FundingView />);
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(5);
    b.unmount();
    mocks.list.mockReturnValue(state(page([])));
    const c = render(<FundingView />);
    expect(screen.getByText("No client has payroll or funds this month")).toBeTruthy();
    c.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<FundingView />);
    expect(screen.getByText("No client matches")).toBeTruthy();
  });

  it("pages through the pager", async () => {
    const user = userEvent.setup();
    mocks.list.mockReturnValue(state(page([row()], { total: 50 })));
    render(<FundingView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "2" });
  });

  it("goes back to page 1 and drops ?page", async () => {
    const user = userEvent.setup();
    mocks.list.mockReturnValue(state({ ...page([row()]), page: 2, total: 60 }));
    render(<FundingView />);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
