// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StaffingBulkView } from "./staffing-bulk-view";

type Options = { onSuccess?: (value: unknown) => void };

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  bulk: vi.fn(),
  raise: { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as Error | null },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useStaffingBulk: mocks.bulk, useRaiseStaffingBulk: () => mocks.raise }));
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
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

const row = (over: Record<string, unknown> = {}) => ({ site: null, status: "READY", headcount: 12, totalPaise: 25000050, problem: null, warning: null, invoice: null, ...over });
const client = (over: Record<string, unknown> = {}) => ({ clientId: "c1", clientName: "Deepa Foods", rows: [row()], ...over });
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, ...over });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T10:00:00Z") });
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  mocks.raise.isPending = false;
  mocks.raise.error = null;
  mocks.bulk.mockReturnValue(state(page([client()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("StaffingBulkView", () => {
  it("shows No access to a Manager (who cannot raise) and to a Recruiter, without calling the API", () => {
    mocks.role = "MANAGER";
    render(<StaffingBulkView />);
    expect(screen.getByText("No access")).toBeTruthy();
    cleanup();
    mocks.role = "RECRUITER";
    render(<StaffingBulkView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.bulk).not.toHaveBeenCalled();
  });

  it("previews last month by default, in India time, and a valid ?month overrides it", () => {
    render(<StaffingBulkView />);
    expect(mocks.bulk).toHaveBeenCalledWith({ month: "2026-09", q: undefined, page: 1, pageSize: 20 });
    expect(screen.getByText("September 2026")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("month=2026-07&q=pune");
    render(<StaffingBulkView />);
    expect(mocks.bulk).toHaveBeenLastCalledWith({ month: "2026-07", q: "pune", page: 1, pageSize: 20 });
    cleanup();
    mocks.q = new URLSearchParams("month=bad");
    render(<StaffingBulkView />);
    expect(mocks.bulk).toHaveBeenLastCalledWith(expect.objectContaining({ month: "2026-09" }));
  });

  it("links to the one-client screen for the same month", () => {
    render(<StaffingBulkView />);
    expect(screen.getByRole("link", { name: "One client" }).getAttribute("href")).toBe("/invoices/staffing?month=2026-09");
  });

  it("lists a ready client with people and total in INR, and Nothing ticked at first", () => {
    render(<StaffingBulkView />);
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("₹2,50,000.50")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByText("Nothing ticked.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Raise invoices" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows a problem, a warning and an invoiced row's number; only ready rows can be ticked", () => {
    mocks.bulk.mockReturnValue(
      state(
        page([
          client({
            rows: [
              row({ status: "PROBLEM", problem: "No fee terms.", totalPaise: null, headcount: null }),
              row({ site: "Pune plant", status: "INVOICED", invoice: { number: "INV-S-1" }, warning: "Includes one late joiner." }),
            ],
          }),
        ]),
      ),
    );
    render(<StaffingBulkView />);
    expect(screen.getByText("No fee terms.")).toBeTruthy();
    expect(screen.getByText("Includes one late joiner.")).toBeTruthy();
    expect(screen.getByText("INV-S-1")).toBeTruthy();
    expect(screen.getByText("Problem")).toBeTruthy();
    expect(screen.getByText("Invoiced")).toBeTruthy();
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods (Pune plant)" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Tick every ready invoice on this page" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows the client name once for several sites, and visually-hidden on the others", () => {
    mocks.bulk.mockReturnValue(state(page([client({ rows: [row({ site: "Pune" }), row({ site: "Goa" })] })])));
    render(<StaffingBulkView />);
    expect(screen.getByText("Pune")).toBeTruthy();
    expect(screen.getByText("Goa")).toBeTruthy();
    expect(document.querySelectorAll("span.sr-only").length).toBeGreaterThan(0);
  });

  it("ticks one invoice and the button counts it, singular then plural", async () => {
    const user = userEvent.setup();
    mocks.bulk.mockReturnValue(state(page([client({ rows: [row({ site: "Pune" }), row({ site: "Goa" })] })])));
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods (Pune)" }));
    expect(screen.getByText("1 ticked for September 2026.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Raise 1 invoice" })).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods (Goa)" }));
    expect(screen.getByRole("button", { name: "Raise 2 invoices" })).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods (Goa)" }));
    expect(screen.getByRole("button", { name: "Raise 1 invoice" })).toBeTruthy();
  });

  it("ticks every ready invoice on the page, and unticks them again", async () => {
    const user = userEvent.setup();
    mocks.bulk.mockReturnValue(state(page([client(), client({ clientId: "c2", clientName: "Deepa Retail" })])));
    render(<StaffingBulkView />);
    const all = screen.getByRole("checkbox", { name: "Tick every ready invoice on this page" });
    await user.click(all);
    expect(screen.getByRole("button", { name: "Raise 2 invoices" })).toBeTruthy();
    expect((all as HTMLInputElement).checked).toBe(true);
    await user.click(all);
    expect(screen.getByText("Nothing ticked.")).toBeTruthy();
  });

  it("raises the ticked ones with the month and each client and site, then shows the outcome and toasts", async () => {
    const user = userEvent.setup();
    mocks.bulk.mockReturnValue(state(page([client({ rows: [row({ site: "Pune" }), row({ site: null })] })])));
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("checkbox", { name: "Tick every ready invoice on this page" }));
    await user.click(screen.getByRole("button", { name: "Raise 2 invoices" }));
    expect(mocks.raise.mutate).toHaveBeenCalledWith(
      { month: "2026-09", items: [{ clientId: "c1", site: "Pune" }, { clientId: "c1", site: null }] },
      expect.any(Object),
    );
    (mocks.raise.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({
      raised: 2,
      failed: 0,
      results: [
        { clientId: "c1", site: "Pune", clientName: "Deepa Foods", invoice: { number: "INV-S-1" }, totalPaise: 100000, error: null },
        { clientId: "c1", site: null, clientName: null, invoice: { number: "INV-S-2" }, totalPaise: null, error: null },
      ],
    });
    expect(mocks.toast.success).toHaveBeenCalledWith("2 invoices raised.");
    expect(await screen.findByText("2 raised, 0 not raised for September 2026.")).toBeTruthy();
    expect(screen.getByText("Deepa Foods (Pune): INV-S-1 · ₹1,000")).toBeTruthy();
    expect(screen.getByText("Client: INV-S-2 · ₹0")).toBeTruthy();
    expect(screen.getByText("Nothing ticked.")).toBeTruthy();
  });

  it("says '1 invoice raised.' for a single one", async () => {
    const user = userEvent.setup();
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods" }));
    await user.click(screen.getByRole("button", { name: "Raise 1 invoice" }));
    (mocks.raise.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ raised: 1, failed: 0, results: [] });
    expect(mocks.toast.success).toHaveBeenCalledWith("1 invoice raised.");
  });

  it("reports a partial failure with the failing client in red and an error toast", async () => {
    const user = userEvent.setup();
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods" }));
    await user.click(screen.getByRole("button", { name: "Raise 1 invoice" }));
    (mocks.raise.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({
      raised: 0,
      failed: 1,
      results: [{ clientId: "c1", site: null, clientName: "Deepa Foods", invoice: null, totalPaise: null, error: "Payroll is not approved." }],
    });
    expect(mocks.toast.error).toHaveBeenCalledWith("0 raised, 1 failed. See the list below.");
    const line = await screen.findByText("Deepa Foods: Payroll is not approved.");
    expect(line.className).toContain("text-danger");
  });

  it("shows the API's 403 under the button and a busy label while raising", async () => {
    const user = userEvent.setup();
    mocks.raise.error = new ApiError(403, ["Only Accounts can raise."]);
    mocks.raise.isPending = true;
    render(<StaffingBulkView />);
    expect(screen.getByRole("alert").textContent).toBe("Only Accounts can raise.");
    expect(screen.getByRole("button", { name: "Raising…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
  });

  it("changing the month writes it to the URL and forgets what was ticked and the outcome", async () => {
    const user = userEvent.setup();
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("checkbox", { name: "Raise the invoice for Deepa Foods" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: "2026-08", page: null });
    expect(mocks.raise.reset).toHaveBeenCalled();
    expect(screen.getByText("Nothing ticked.")).toBeTruthy();
  });

  it("writes the search to the URL", async () => {
    const user = userEvent.setup();
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("button", { name: "Search clients" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
  });

  it("shows loading, an error and both empty states", () => {
    mocks.bulk.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<StaffingBulkView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(4);
    view.unmount();
    mocks.bulk.mockReturnValue(state(undefined, { error: new ApiError(500, ["Bulk failed."]) }));
    view = render(<StaffingBulkView />);
    expect(screen.getByText(/Bulk failed/)).toBeTruthy();
    view.unmount();
    mocks.bulk.mockReturnValue(state(page([])));
    view = render(<StaffingBulkView />);
    expect(screen.getByText("No payroll staffing clients")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<StaffingBulkView />);
    expect(screen.getByText("No client matches")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.bulk.mockReturnValue(state(page([client()], { total: 50, page: 2 })));
    render(<StaffingBulkView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
