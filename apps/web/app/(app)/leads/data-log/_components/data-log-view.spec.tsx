// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DataLogView } from "./data-log-view";

const mocks = vi.hoisted(() => ({ role: "TL" as string, params: new URLSearchParams(), setParams: vi.fn(), useDataLog: vi.fn(), archive: { mutate: vi.fn(), isPending: false } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useDataLog: mocks.useDataLog, useArchiveDataLogEntry: () => mocks.archive }));
vi.mock("../../_components/view-switch", () => ({ LeadsViewSwitch: () => null }));
vi.mock("./data-log-form-sheet", () => ({ DataLogFormSheet: (p: { open: boolean; entry: { id: string } | null }) => (p.open ? <div>form {p.entry?.id ?? "new"}</div> : null) }));

const entry = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  name: "Deepa One",
  phone: "9876543210",
  source: "NAUKRI",
  status: "CALLBACK",
  nextFollowUpOn: "2026-11-20",
  remark: "Call after 5",
  owner: { id: "me", name: "Deepa TL" },
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

const show = (role = "TL", query = "", value: unknown = page([entry(), entry({ id: "d2", name: "Deepa Two", remark: null, nextFollowUpOn: null, owner: { id: "x", name: "Deepa Other TL" } })])) => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  mocks.useDataLog.mockReturnValue(value);
  return render(<DataLogView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.archive.isPending = false;
});
afterEach(cleanup);

describe("DataLogView by role", () => {
  it("says No access to a role outside Leads", () => {
    show("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useDataLog).not.toHaveBeenCalled();
  });

  it("a Team Lead can add, edit and archive and does not see a Team Lead column", async () => {
    const user = userEvent.setup();
    show("TL");
    expect(screen.queryByRole("columnheader", { name: "Team Lead" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Add to data log/ }));
    expect(screen.getByText("form new")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit Deepa One" }));
    expect(screen.getByText("form d1")).toBeTruthy();
  });

  it.each(["MANAGER", "BOSS"])("%s reads only: a Team Lead column and no add, edit or archive", (role) => {
    show(role);
    expect(screen.getByRole("columnheader", { name: "Team Lead" })).toBeTruthy();
    expect(screen.getByText("Deepa Other TL")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add to data log/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit|^Archive/ })).toBeNull();
    expect(screen.getByText(/The data logs of the Team Leads in your reporting line/)).toBeTruthy();
  });
});

describe("DataLogView reading", () => {
  it("asks for the filtered page", () => {
    show("TL", "q=dee&source=APNA&status=NEW");
    expect(mocks.useDataLog).toHaveBeenCalledWith({ q: "dee", source: "APNA", status: "NEW", page: 1, pageSize: 20 });
    cleanup();
    show("TL", "source=BAD&status=BAD");
    expect(mocks.useDataLog).toHaveBeenLastCalledWith({ q: undefined, source: undefined, status: undefined, page: 1, pageSize: 20 });
  });

  it("prints the row with its status, India-formatted follow-up date and remark; dashes when empty", () => {
    show();
    const rows = screen.getAllByRole("row");
    const first = within(rows[1]!);
    expect(first.getByText("Naukri")).toBeTruthy();
    expect(first.getByText("Callback")).toBeTruthy();
    expect(first.getByText("20 Nov 2026")).toBeTruthy();
    expect(first.getByText("Call after 5")).toBeTruthy();
    expect(within(rows[2]!).getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it("loading, error and the three empty states", () => {
    const loading = show("TL", "", { data: undefined, isPending: true, error: null, isFetching: true });
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    const err = show("TL", "", { data: undefined, isPending: false, error: new ApiError(500, ["The log failed to load."]), isFetching: false });
    expect(screen.getByText(/The log failed to load/)).toBeTruthy();
    err.unmount();
    const empty = show("TL", "", page([]));
    expect(screen.getByText("No rows yet")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add to data log/ })).toHaveLength(2);
    empty.unmount();
    const filtered = show("TL", "q=x", page([]));
    expect(screen.getByText("No rows match these filters")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add to data log/ })).toHaveLength(1);
    filtered.unmount();
    show("MANAGER", "", page([]));
    expect(screen.getByText(/No Team Lead in your reporting line has logged anyone yet/)).toBeTruthy();
  });

  it("filters, searches and pages through the URL", async () => {
    const user = userEvent.setup();
    show("TL", "source=APNA&status=NEW", page([entry()], { total: 45, page: 2 }));
    await user.type(screen.getByRole("textbox", { name: "Search data log" }), "deepa{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by source" }));
    await user.click(screen.getByRole("option", { name: "LinkedIn" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ source: "LINKEDIN", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "INTERESTED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by source" }));
    await user.click(screen.getByRole("option", { name: "All sources" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ source: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("DataLogView archive", () => {
  it("confirms, archives and toasts; Cancel keeps the row", async () => {
    const user = userEvent.setup();
    show("TL");
    await user.click(screen.getByRole("button", { name: "Archive Deepa One" }));
    expect(screen.getByText("Archive Deepa One?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.archive.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Archive Deepa One" }));
    await user.click(screen.getByRole("button", { name: "Archive row" }));
    expect(mocks.archive.mutate).toHaveBeenCalledWith("d1", expect.any(Object));
    const opts = mocks.archive.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: (e: unknown) => void };
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa One archived.");
    opts.onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
  });
});
