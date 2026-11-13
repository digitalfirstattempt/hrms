// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MissingTimesheets } from "./missing-timesheets";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const q = vi.hoisted(() => ({ useMissingTimesheets: vi.fn(), useCreateTimesheet: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));

let create: Mutation;
const onSearch = vi.fn();
const onPage = vi.fn();
const onOpen = vi.fn();

const row = (over: Record<string, unknown> = {}) => ({
  employee: { name: "Deepa" },
  client: { name: "Deepa Textiles", code: 12 },
  deployment: { id: "d1", site: "Pune plant" },
  state: "NONE",
  timesheetId: null,
  ...over,
});
const data = (items: unknown[], over: Record<string, unknown> = {}) =>
  q.useMissingTimesheets.mockReturnValue({ data: { items, page: 1, pageSize: 20, total: items.length, ...over }, isPending: false, error: null, isFetching: false });
const show = (props: { q?: string; page?: number } = {}) =>
  render(<MissingTimesheets month="2026-11" q={props.q ?? ""} page={props.page ?? 1} onSearch={onSearch} onPage={onPage} onOpen={onOpen} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = { mutate: vi.fn(), isPending: false };
  q.useCreateTimesheet.mockReturnValue(create);
});
afterEach(cleanup);

describe("MissingTimesheets", () => {
  it("asks for the month's worklist with the search and page", () => {
    data([]);
    show({ q: "Pune", page: 2 });
    expect(q.useMissingTimesheets).toHaveBeenCalledWith({ month: "2026-11", q: "Pune", page: 2, pageSize: 20 });
  });

  it("leaves an empty search out of the query", () => {
    data([]);
    show();
    expect(q.useMissingTimesheets).toHaveBeenCalledWith({ month: "2026-11", q: undefined, page: 1, pageSize: 20 });
  });

  it("lists staff with client code, site and a Start button when there is no timesheet yet", () => {
    data([row()]);
    show();
    expect(screen.getByText("No timesheet")).toBeTruthy();
    expect(screen.getByText("CLI-0012")).toBeTruthy();
    expect(screen.getAllByText(/Pune plant/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Start" })).toBeTruthy();
  });

  it("starts the timesheet and opens it with a toast naming the person and month", async () => {
    data([row()]);
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Start" }));
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({ deploymentId: "d1", month: "2026-11" });
    opts.onSuccess({ id: "t9" });
    expect(toast.success).toHaveBeenCalledWith("Timesheet for Deepa, November 2026 started.");
    expect(onOpen).toHaveBeenCalledWith("t9");
  });

  it("opens an existing draft or verified timesheet and shows its state", async () => {
    data([row({ state: "DRAFT", timesheetId: "t1" }), row({ employee: { name: "Deepa Rao" }, deployment: { id: "d2", site: "Goa" }, state: "VERIFIED", timesheetId: "t2" })]);
    const user = userEvent.setup();
    show();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Verified")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Open" })[1]);
    expect(onOpen).toHaveBeenCalledWith("t2");
  });

  it("disables Start while a timesheet is being created", () => {
    data([row()]);
    create.isPending = true;
    show();
    expect(screen.getByRole("button", { name: "Start" })).toHaveProperty("disabled", true);
  });

  it("passes the search up", async () => {
    data([row()]);
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole("textbox", { name: "Search missing timesheets" }), "Goa{Enter}");
    expect(onSearch).toHaveBeenCalledWith("Goa");
  });

  it("explains an empty worklist with and without a search", () => {
    data([]);
    const { unmount } = show();
    expect(screen.getByText("Nothing missing")).toBeTruthy();
    expect(screen.getByText("Every deployed employee has an approved timesheet for November 2026.")).toBeTruthy();
    unmount();
    show({ q: "zzz" });
    expect(screen.getByText("No one matches this search")).toBeTruthy();
  });

  it("shows skeletons while loading and the API's sentence on failure", () => {
    q.useMissingTimesheets.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { container, unmount } = show();
    expect(container.querySelectorAll("[data-slot=skeleton]").length).toBe(3);
    unmount();
    q.useMissingTimesheets.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Worklist failed."]), isFetching: false });
    show();
    expect(screen.getByText("Worklist failed.")).toBeTruthy();
  });

  it("pages and clamps a page past the end", async () => {
    q.useMissingTimesheets.mockReturnValue({ data: { items: [row()], page: 1, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    const user = userEvent.setup();
    const { unmount } = show();
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(onPage).toHaveBeenCalledWith(2);
    unmount();
    onPage.mockClear();
    q.useMissingTimesheets.mockReturnValue({ data: { items: [], page: 8, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    show();
    expect(onPage).toHaveBeenCalledWith(3);
  });
});
