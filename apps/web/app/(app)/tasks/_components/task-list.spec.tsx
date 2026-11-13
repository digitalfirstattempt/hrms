// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TaskList } from "./task-list";

const q = vi.hoisted(() => ({ useTasks: vi.fn(), useUpdateTask: vi.fn(), useArchiveTask: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-11-13" }));

const task = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  title: "Send three CVs",
  notes: "Before noon",
  status: "TODO",
  dueDate: "2026-11-20",
  assignee: { id: "me", name: "Deepa Me" },
  createdBy: { id: "me", name: "Deepa Me" },
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

let update: { mutateAsync: ReturnType<typeof vi.fn> };
let archive: { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const onParams = vi.fn();
const onEdit = vi.fn();

function show(opts: { role?: Role; result?: unknown; view?: "MINE" | "CREATED" | "ALL"; status?: "DONE"; q?: string } = {}) {
  q.useTasks.mockReturnValue(opts.result ?? page([task()]));
  return render(
    <TaskList me={{ id: "me", role: opts.role ?? "MANAGER" }} view={opts.view ?? "MINE"} status={opts.status} q={opts.q ?? ""} page={1} pageSize={20} onParams={onParams} onEdit={onEdit} />,
  );
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  update = { mutateAsync: vi.fn().mockResolvedValue({}) };
  archive = { mutate: vi.fn(), isPending: false };
  q.useUpdateTask.mockReturnValue(update);
  q.useArchiveTask.mockReturnValue(archive);
});
afterEach(cleanup);

describe("TaskList states", () => {
  it("asks the API for the page, view, status and search it was given", () => {
    show({ view: "CREATED", status: "DONE", q: "cv" });
    expect(q.useTasks).toHaveBeenCalledWith({ kind: "TASK", view: "CREATED", status: "DONE", q: "cv", page: 1, pageSize: 20 });
  });

  it("shows skeletons while loading and the API error on failure", () => {
    const loading = show({ result: { data: undefined, isPending: true, error: null, isFetching: true } });
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    show({ result: { data: undefined, isPending: false, error: new ApiError(500, ["Tasks failed to load."]), isFetching: false } });
    expect(screen.getByText(/Tasks failed to load\./)).toBeTruthy();
  });

  it("says there are no tasks yet, or none match a filter", () => {
    const empty = show({ result: page([]) });
    expect(screen.getByText("No tasks here yet")).toBeTruthy();
    empty.unmount();
    show({ result: page([]), q: "zzz" });
    expect(screen.getByText("No tasks match")).toBeTruthy();
  });

  it("prints rows: You for own tasks, names for others, overdue due dates flagged, done tasks struck", () => {
    show({
      result: page([
        task(),
        task({ id: "t2", title: "Call Deepa Foods", notes: null, dueDate: "2026-11-01", assignee: { id: "u2", name: "Deepa Two" }, createdBy: { id: "u3", name: "Deepa Three" } }),
        task({ id: "t3", title: "Old done", status: "DONE", dueDate: "2026-11-01" }),
        task({ id: "t4", title: "No date", dueDate: null }),
      ]),
    });
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]!).getByText("Send three CVs")).toBeTruthy();
    expect(within(rows[1]!).getAllByText("You")).toHaveLength(2);
    expect(within(rows[1]!).getByText("Before noon")).toBeTruthy();
    expect(within(rows[2]!).getByText("Deepa Two")).toBeTruthy();
    expect(within(rows[2]!).getByText("Deepa Three")).toBeTruthy();
    expect(within(rows[2]!).getByText("(overdue)")).toBeTruthy();
    expect(within(rows[3]!).queryByText("(overdue)")).toBeNull();
    expect(rows[3]!.querySelector("p")?.className).toContain("line-through");
    expect(within(rows[4]!).queryByText("(overdue)")).toBeNull();
  });

  it("shows the pager and sends a page change as the page param, page 1 clears it", async () => {
    const user = userEvent.setup();
    show({ result: page([task()], { total: 45, page: 2 }) });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(onParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(onParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("TaskList filters", () => {
  it("a recruiter has no Everything view, a manager does", async () => {
    const user = userEvent.setup();
    const rec = show({ role: "RECRUITER" });
    await user.click(screen.getByRole("combobox", { name: "Whose tasks" }));
    expect(screen.queryByRole("option", { name: "Everything I can see" })).toBeNull();
    expect(screen.getByRole("option", { name: "Given by me" })).toBeTruthy();
    await user.keyboard("{Escape}");
    rec.unmount();
    show({ role: "MANAGER" });
    await user.click(screen.getByRole("combobox", { name: "Whose tasks" }));
    await user.click(screen.getByRole("option", { name: "Everything I can see" }));
    expect(onParams).toHaveBeenCalledWith({ show: "ALL", page: null });
  });

  it("choosing Assigned to me clears the show param", async () => {
    const user = userEvent.setup();
    show({ view: "CREATED" });
    await user.click(screen.getByRole("combobox", { name: "Whose tasks" }));
    await user.click(screen.getByRole("option", { name: "Assigned to me" }));
    expect(onParams).toHaveBeenCalledWith({ show: null, page: null });
  });

  it("filters by status and clears it with Any status", async () => {
    const user = userEvent.setup();
    show({ status: "DONE" });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "Any status" }));
    expect(onParams).toHaveBeenCalledWith({ status: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "To do" }));
    expect(onParams).toHaveBeenCalledWith({ status: "TODO", page: null });
  });

  it("searches by text and resets to page 1", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole("textbox", { name: "Search tasks" }), "cv{Enter}");
    expect(onParams).toHaveBeenCalledWith({ q: "cv", page: null });
  });
});

describe("TaskList row actions", () => {
  const openMenu = async (user: ReturnType<typeof userEvent.setup>, title = "Send three CVs") => user.click(screen.getByRole("button", { name: `Actions for ${title}` }));

  it("lets the creator change status, edit and remove", async () => {
    const user = userEvent.setup();
    show();
    await openMenu(user);
    expect(screen.getByRole("menuitem", { name: /Edit/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Remove/ })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
  });

  it("lets an assignee who is not the creator change status only", async () => {
    const user = userEvent.setup();
    show({ role: "RECRUITER", result: page([task({ createdBy: { id: "boss", name: "Deepa Boss" } })]) });
    await openMenu(user);
    expect(screen.getAllByRole("menuitemradio").length).toBeGreaterThan(0);
    expect(screen.queryByRole("menuitem", { name: /Remove/ })).toBeNull();
  });

  it("gives the Owner the menu on someone else's task and nobody else", () => {
    const other = task({ assignee: { id: "u2", name: "Deepa Two" }, createdBy: { id: "u3", name: "Deepa Three" } });
    const owner = show({ role: "BOSS", result: page([other]) });
    expect(screen.getByRole("button", { name: "Actions for Send three CVs" })).toBeTruthy();
    owner.unmount();
    show({ role: "MANAGER", result: page([other]) });
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
  });

  it("marks a task done and toasts", async () => {
    const user = userEvent.setup();
    show();
    await openMenu(user);
    await user.click(screen.getByRole("menuitemradio", { name: "Done" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Marked done."));
    expect(update.mutateAsync).toHaveBeenCalledWith({ id: "t1", body: { status: "DONE" } });
  });

  it("does nothing when the same status is picked again", async () => {
    const user = userEvent.setup();
    show();
    await openMenu(user);
    await user.click(screen.getByRole("menuitemradio", { name: "To do" }));
    expect(update.mutateAsync).not.toHaveBeenCalled();
  });

  it("toasts the API sentence when a status change is refused", async () => {
    const user = userEvent.setup();
    update.mutateAsync.mockRejectedValue(new ApiError(403, ["You cannot move this task."]));
    show();
    await openMenu(user);
    await user.click(screen.getByRole("menuitemradio", { name: "Done" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You cannot move this task."));
  });

  it("ignores a second status change while the first is still running", async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    update.mutateAsync.mockReturnValue(new Promise<void>((r) => (release = r)));
    show();
    await openMenu(user);
    await user.click(screen.getByRole("menuitemradio", { name: "Done" }));
    await openMenu(user);
    expect(screen.getByRole("menuitemradio", { name: "In progress" }).getAttribute("aria-disabled")).toBe("true");
    release();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("confirms before removing, keeps the task on Keep it, and removes on confirm", async () => {
    const user = userEvent.setup();
    show();
    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: /Remove/ }));
    expect(screen.getByText("Remove this task?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(archive.mutate).not.toHaveBeenCalled();
    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: /Remove/ }));
    await user.click(screen.getByRole("button", { name: "Remove task" }));
    expect(archive.mutate).toHaveBeenCalledWith("t1", expect.any(Object));
    const opts = archive.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: (e: unknown) => void };
    opts.onError(new ApiError(409, ["Already removed."]));
    expect(toast.error).toHaveBeenCalledWith("Already removed.");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Task removed.");
  });

  it("shows Working while the removal runs", async () => {
    const user = userEvent.setup();
    archive.isPending = true;
    show();
    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: /Remove/ }));
    expect(screen.getByRole("button", { name: "Working…" }).hasAttribute("disabled")).toBe(true);
  });
});
