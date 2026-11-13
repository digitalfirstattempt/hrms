// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import Page from "../page";
import { TimesheetsView } from "./timesheets-view";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/timesheets",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
const session = vi.hoisted(() => ({ role: "BOSS" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: session.role }) }));
const q = vi.hoisted(() => ({ useTimesheets: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("./timesheet-sheet", () => ({
  TimesheetSheet: ({ id, mayWrite, onOpenChange }: { id: string | null; mayWrite: boolean; onOpenChange: (o: boolean) => void }) => (
    <div data-testid="sheet" data-may-write={String(mayWrite)}>
      {id ?? "none"}
      <button onClick={() => onOpenChange(false)}>close sheet</button>
      <button onClick={() => onOpenChange(true)}>keep sheet</button>
    </div>
  ),
}));
vi.mock("./new-timesheet-sheet", () => ({
  NewTimesheetSheet: ({ open, month, onCreated, onOpenChange }: { open: boolean; month: string; onCreated: (id: string) => void; onOpenChange: (o: boolean) => void }) => (
    <div data-testid="new-sheet">
      {open ? `new for ${month}` : "new closed"}
      <button onClick={() => onCreated("t77")}>created</button>
      <button onClick={() => onOpenChange(false)}>dismiss new</button>
    </div>
  ),
}));
vi.mock("./missing-timesheets", () => ({
  MissingTimesheets: (props: { month: string; q: string; page: number; onSearch: (q: string) => void; onPage: (p: number) => void; onOpen: (id: string) => void }) => (
    <div data-testid="missing">
      {props.month}|{props.q}|{props.page}
      <button onClick={() => props.onSearch("Goa")}>search missing</button>
      <button onClick={() => props.onPage(3)}>page 3</button>
      <button onClick={() => props.onPage(1)}>page 1</button>
      <button onClick={() => props.onOpen("t5")}>open missing</button>
    </div>
  ),
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  status: "VERIFIED",
  employee: { name: "Deepa" },
  client: { name: "Deepa Textiles", code: 12 },
  deployment: { site: "Pune plant" },
  summary: { present: 18, halfDays: 2, absent: 1, leave: 2, missing: 0, workedMinutes: 9990 },
  ...over,
});
const data = (items: unknown[], over: Record<string, unknown> = {}) =>
  q.useTimesheets.mockReturnValue({ data: { items, page: 1, pageSize: 20, total: items.length, ...over }, isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T19:00:00Z"));
  nav.params = new URLSearchParams();
  session.role = "BOSS";
  data([row()]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: () => undefined });

describe("TimesheetsView access", () => {
  it.each(["TL", "RECRUITER"])("shows No access to a %s and never asks for data", (role) => {
    session.role = role;
    render(<TimesheetsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(q.useTimesheets).not.toHaveBeenCalled();
  });

  it("lets Accounts read but not write", () => {
    session.role = "ACCOUNTS";
    render(<TimesheetsView />);
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New timesheet/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Timesheet view" })).toBeNull();
    expect(screen.queryByTestId("new-sheet")).toBeNull();
    expect(screen.getByTestId("sheet").getAttribute("data-may-write")).toBe("false");
  });

  it("gives the Owner and a Manager the write controls", () => {
    render(<TimesheetsView />);
    expect(screen.getByRole("button", { name: /New timesheet/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Timesheet view" })).toBeTruthy();
    expect(screen.getByTestId("sheet").getAttribute("data-may-write")).toBe("true");
  });

  it("will not show the missing worklist to Accounts even through the URL", () => {
    session.role = "ACCOUNTS";
    nav.params = new URLSearchParams("view=missing");
    render(<TimesheetsView />);
    expect(screen.queryByTestId("missing")).toBeNull();
    expect(q.useTimesheets).toHaveBeenCalledWith(expect.anything(), true);
  });

  it("renders from the page inside Suspense", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: "Timesheets" })).toBeTruthy();
  });
});

describe("TimesheetsView list", () => {
  it("asks for this month in India, one page of 20", () => {
    render(<TimesheetsView />);
    expect(q.useTimesheets).toHaveBeenCalledWith({ month: "2026-11", status: undefined, q: undefined, page: 1, pageSize: 20 }, true);
    expect(screen.getByRole("heading", { name: "November 2026" })).toBeTruthy();
  });

  it("reads month, status and search from the URL, falling back on bad values", () => {
    nav.params = new URLSearchParams("month=2026-09&status=VERIFIED&q=Pune&page=2");
    const { unmount } = render(<TimesheetsView />);
    expect(q.useTimesheets).toHaveBeenCalledWith({ month: "2026-09", status: "VERIFIED", q: "Pune", page: 2, pageSize: 20 }, true);
    unmount();
    nav.params = new URLSearchParams("month=banana&status=NOPE");
    render(<TimesheetsView />);
    expect(q.useTimesheets).toHaveBeenLastCalledWith({ month: "2026-11", status: undefined, q: undefined, page: 1, pageSize: 20 }, true);
  });

  it("prints each row: employee, client with code, site, day counts, worked time and status", () => {
    data([row(), row({ id: "t2", status: "CLIENT_APPROVED", employee: { name: "Deepa Rao" }, summary: { present: 10, halfDays: 0, absent: 0, leave: 0, missing: 4, workedMinutes: 4800 } })]);
    render(<TimesheetsView />);
    expect(screen.getByText("20 worked · 1 absent · 2 leave")).toBeTruthy();
    expect(screen.getByText("166h 30m")).toBeTruthy();
    expect(screen.getByText("· 4 to record")).toBeTruthy();
    expect(screen.getAllByText("CLI-0012").length).toBe(2);
    expect(screen.getByText("Verified")).toBeTruthy();
    expect(screen.getByText("Client approved")).toBeTruthy();
  });

  it("opens a timesheet from its employee name and closes it", async () => {
    const user = setup();
    render(<TimesheetsView />);
    await user.click(screen.getByRole("button", { name: "Deepa" }));
    expect(screen.getByTestId("sheet").textContent).toContain("t1");
    await user.click(screen.getByRole("button", { name: "keep sheet" }));
    expect(screen.getByTestId("sheet").textContent).toContain("t1");
    await user.click(screen.getByRole("button", { name: "close sheet" }));
    expect(screen.getByTestId("sheet").textContent).toContain("none");
  });

  it("changes the month through the URL, clearing it for this month", async () => {
    const user = setup();
    render(<TimesheetsView />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(nav.replace).toHaveBeenCalledWith("/timesheets?month=2026-10", { scroll: false });
    nav.params = new URLSearchParams("month=2026-10");
    cleanup();
    render(<TimesheetsView />);
    await user.click(screen.getByRole("button", { name: "This month" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/timesheets", { scroll: false });
  });

  it("searches and filters by status, resetting the page", async () => {
    const user = setup();
    render(<TimesheetsView />);
    await user.type(screen.getByRole("textbox", { name: "Search timesheets" }), "Pune{Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/timesheets?q=Pune", { scroll: false });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Verified" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/timesheets?status=VERIFIED", { scroll: false });
  });

  it("clears the status filter with All statuses", async () => {
    nav.params = new URLSearchParams("status=VERIFIED");
    const user = setup();
    render(<TimesheetsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/timesheets", { scroll: false });
  });

  it("explains an empty month for a writer, a reader and a filtered search", () => {
    data([]);
    const { unmount } = render(<TimesheetsView />);
    expect(screen.getByText("No timesheets this month")).toBeTruthy();
    expect(screen.getByText("Start one for an employee deployed at a client.")).toBeTruthy();
    unmount();
    session.role = "ACCOUNTS";
    const second = render(<TimesheetsView />);
    expect(screen.getByText("Nothing has been recorded for this month.")).toBeTruthy();
    second.unmount();
    nav.params = new URLSearchParams("status=DRAFT");
    render(<TimesheetsView />);
    expect(screen.getByText("No timesheets match these filters")).toBeTruthy();
    expect(screen.getByText("Try another status or search.")).toBeTruthy();
  });

  it("shows skeletons while loading and the API's sentence when the list fails", () => {
    q.useTimesheets.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { unmount } = render(<TimesheetsView />);
    expect(document.querySelectorAll("[data-slot=skeleton]").length).toBe(5);
    unmount();
    q.useTimesheets.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["List failed."]), isFetching: false });
    render(<TimesheetsView />);
    expect(screen.getByText("List failed.")).toBeTruthy();
  });

  it("pages forward and clamps a page past the end", async () => {
    q.useTimesheets.mockReturnValue({ data: { items: [row()], page: 1, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    const user = setup();
    const { unmount } = render(<TimesheetsView />);
    await user.click(screen.getByRole("button", { name: /^next( page)?$/i }));
    expect(nav.replace).toHaveBeenCalledWith("/timesheets?page=2", { scroll: false });
    unmount();
    q.useTimesheets.mockReturnValue({ data: { items: [], page: 8, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    render(<TimesheetsView />);
    expect(nav.replace).toHaveBeenCalledWith("/timesheets?page=3", { scroll: false });
  });
});

describe("TimesheetsView new timesheet and missing worklist", () => {
  it("opens New timesheet for the month on screen and opens what was created", async () => {
    const user = setup();
    render(<TimesheetsView />);
    expect(screen.getByTestId("new-sheet").textContent).toContain("new closed");
    await user.click(screen.getByRole("button", { name: /New timesheet/ }));
    expect(screen.getByTestId("new-sheet").textContent).toContain("new for 2026-11");
    await user.click(screen.getByRole("button", { name: "created" }));
    expect(screen.getByTestId("sheet").textContent).toContain("t77");
    await user.click(screen.getByRole("button", { name: "dismiss new" }));
    expect(screen.getByTestId("new-sheet").textContent).toContain("new closed");
  });

  it("switches to Missing approval through the URL and back, resetting search, page and status", async () => {
    const user = setup();
    render(<TimesheetsView />);
    expect(screen.getByRole("button", { name: "All timesheets" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Missing approval" }));
    expect(nav.replace).toHaveBeenCalledWith("/timesheets?view=missing", { scroll: false });
    nav.params = new URLSearchParams("view=missing&q=x&page=2");
    cleanup();
    render(<TimesheetsView />);
    await user.click(screen.getByRole("button", { name: "All timesheets" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/timesheets", { scroll: false });
  });

  it("shows the missing worklist instead of the table and does not load the list", async () => {
    nav.params = new URLSearchParams("view=missing&q=Pune&page=2");
    const user = setup();
    render(<TimesheetsView />);
    expect(screen.getByTestId("missing").textContent).toContain("2026-11|Pune|2");
    expect(screen.queryByRole("textbox", { name: "Search timesheets" })).toBeNull();
    expect(q.useTimesheets.mock.calls[0][1]).toBe(false);
    await user.click(screen.getByRole("button", { name: "search missing" }));
    expect(nav.replace).toHaveBeenCalledWith("/timesheets?view=missing&q=Goa", { scroll: false });
    await user.click(screen.getByRole("button", { name: "page 3" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/timesheets?view=missing&q=Pune&page=3", { scroll: false });
    await user.click(screen.getByRole("button", { name: "page 1" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/timesheets?view=missing&q=Pune", { scroll: false });
    await user.click(screen.getByRole("button", { name: "open missing" }));
    expect(screen.getByTestId("sheet").textContent).toContain("t5");
  });
});
