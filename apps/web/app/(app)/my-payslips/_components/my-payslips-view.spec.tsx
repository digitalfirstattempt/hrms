// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyPayslipsView } from "./my-payslips-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; variables?: { id: string } };
const h = vi.hoisted(() => ({
  user: { id: "u1", role: "RECRUITER" } as { id: string; role: string },
  params: new URLSearchParams(),
  setParams: vi.fn(),
  status: {} as Record<string, unknown>,
  list: {} as Record<string, unknown>,
  download: undefined as unknown,
  openCalls: [] as boolean[],
  listQuery: undefined as unknown,
  noNav: false,
  noAccess: false,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: h.params, page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/my-payslips", () => ({
  useMyPayslipsOpen: (enabled: boolean) => {
    h.openCalls.push(enabled);
    return h.status;
  },
}));
vi.mock("./queries", () => ({
  useMyPayslips: (query: unknown) => {
    h.listQuery = query;
    return h.list;
  },
  useDownloadMyPayslip: () => h.download,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const slip = (over: Record<string, unknown> = {}) => ({ id: "p1", code: 12, month: "2026-10", grossPaise: 4500050, ...over });
const ready = (items: unknown[], total = items.length) => ({ data: { items, page: 1, pageSize: 20, total }, isPending: false, error: null, isFetching: false, refetch: vi.fn() });

let download: Mutation;
beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "RECRUITER" };
  h.params = new URLSearchParams();
  h.openCalls = [];
  h.noNav = false;
  h.noAccess = false;
  h.status = { data: { enabled: true }, error: null, refetch: vi.fn() };
  h.list = ready([slip()]);
  download = { mutate: vi.fn(), isPending: false };
  h.download = download;
});
afterEach(cleanup);

describe("MyPayslipsView gates", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<MyPayslipsView />);
    expect(container.textContent).toBe("");
    expect(h.openCalls.at(-1)).toBe(false);
  });

  it("tells a role without access that payslips are in Payroll", () => {
    h.noAccess = true;
    h.user = { id: "u2", role: "ACCOUNTS" };
    render(<MyPayslipsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/reads payslips in Payroll/)).toBeTruthy();
  });

  it("shows the API's error from the status check with a retry", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    h.status = { data: undefined, error: new ApiError(500, ["Status is down."]), refetch };
    render(<MyPayslipsView />);
    expect(screen.getByText(/Status is down/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("waits with a skeleton until the status is known", () => {
    h.status = { data: undefined, error: null, refetch: vi.fn() };
    render(<MyPayslipsView />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Payslips are not open yet")).toBeNull();
  });

  it("says payslips are not open yet while self-service is off", () => {
    h.status = { data: { enabled: false }, error: null, refetch: vi.fn() };
    render(<MyPayslipsView />);
    expect(screen.getByText("Payslips are not open yet")).toBeTruthy();
  });
});

describe("MyPayslipsView list", () => {
  it("shows month, code and gross pay in rupees from paise", () => {
    render(<MyPayslipsView />);
    expect(screen.getByText("October 2026")).toBeTruthy();
    expect(screen.getByText("PAY-0012")).toBeTruthy();
    expect(screen.getByText("₹45,000.50")).toBeTruthy();
  });

  it("downloads a PDF named from the code and month", async () => {
    const user = userEvent.setup();
    render(<MyPayslipsView />);
    await user.click(screen.getByRole("button", { name: /Download payslip PAY-0012, October 2026/ }));
    const call = download.mutate.mock.calls[0];
    expect(call[0].id).toBe("p1");
    expect(call[0].fileName).toMatch(/\.pdf$/);
    call[1].onError(new ApiError(403, ["Payslips are not open."]));
    expect(toast.error).toHaveBeenCalledWith("Payslips are not open.");
  });

  it("disables only the row being downloaded", () => {
    download.isPending = true;
    download.variables = { id: "p1" };
    h.list = ready([slip(), slip({ id: "p2", code: 13 })]);
    render(<MyPayslipsView />);
    const buttons = screen.getAllByRole("button", { name: /Download payslip/ }) as HTMLButtonElement[];
    expect(buttons[0].disabled).toBe(true);
    expect(buttons[1].disabled).toBe(false);
  });

  it("filters by a valid month from the URL and ignores a bad one", () => {
    h.params = new URLSearchParams("month=2026-10");
    const first = render(<MyPayslipsView />);
    expect(h.listQuery).toEqual({ month: "2026-10", page: 1, pageSize: 20 });
    first.unmount();
    h.params = new URLSearchParams("month=bogus");
    render(<MyPayslipsView />);
    expect(h.listQuery).toEqual({ month: undefined, page: 1, pageSize: 20 });
  });

  it("changes the month through the URL", () => {
    render(<MyPayslipsView />);
    fireEvent.change(screen.getByLabelText("Filter by month"), { target: { value: "2026-09" } });
    expect(h.setParams).toHaveBeenCalledWith({ month: "2026-09", page: null });
  });

  it("pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = ready([slip()], 45);
    render(<MyPayslipsView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("shows skeletons while loading", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true, refetch: vi.fn() };
    render(<MyPayslipsView />);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the API's error and retries", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["List is down."]), isFetching: false, refetch };
    render(<MyPayslipsView />);
    expect(screen.getByText(/List is down/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("explains an empty list and an empty month", () => {
    h.list = ready([]);
    const first = render(<MyPayslipsView />);
    expect(screen.getByText("No payslips yet")).toBeTruthy();
    first.unmount();
    h.params = new URLSearchParams("month=2026-10");
    render(<MyPayslipsView />);
    expect(screen.getByText("No payslip for this month")).toBeTruthy();
  });
});
