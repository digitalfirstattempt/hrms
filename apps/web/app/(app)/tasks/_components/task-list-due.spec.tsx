// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskList } from "./task-list";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
const useTasks = vi.hoisted(() => vi.fn());
vi.mock("./queries", async (load) => ({ ...(await load<object>()), useTasks, useUpdateTask: () => ({ mutate: vi.fn(), isPending: false }), useArchiveTask: () => ({ mutate: vi.fn(), isPending: false }) }));

beforeEach(() => {
  useTasks.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TaskList: the dashboard's Tasks due link (T-2507)", () => {
  const props = { me: { id: "u1", role: "RECRUITER" as const }, pageSize: 20, view: "MINE", status: undefined, q: "", page: 1, onEdit: vi.fn() } as const;

  it("asks for tasks due today or overdue, says so, and clears", async () => {
    const onParams = vi.fn();
    render(<TaskList {...props} due onParams={onParams} />);
    expect(useTasks.mock.lastCall?.[0]).toMatchObject({ kind: "TASK", view: "MINE", due: "DUE" });
    await userEvent.click(screen.getByRole("button", { name: /Due today or overdue filter/ }));
    expect(onParams).toHaveBeenCalledWith({ due: null, page: null });
  });

  it("asks for no due window without it", () => {
    render(<TaskList {...props} due={false} onParams={vi.fn()} />);
    expect(useTasks.mock.lastCall?.[0].due).toBeUndefined();
    expect(screen.queryByText("Showing")).toBeNull();
  });
});
