// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Task } from "./queries";
import { TaskList } from "./task-list";

const mocks = vi.hoisted(() => ({ blocked: [] as string[], items: [] as unknown[] }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => !mocks.blocked.includes(`${m}.${a}`) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({
  useTasks: () => ({ data: { items: mocks.items, total: mocks.items.length, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false }),
  useUpdateTask: () => ({ mutateAsync: vi.fn() }),
  useArchiveTask: () => ({ mutate: vi.fn(), isPending: false }),
}));

const ME = { id: "u1", role: "MANAGER" as const };
const task = (over: Partial<Task> = {}) =>
  ({ id: "t1", title: "Call the client", notes: null, dueDate: null, status: "TODO", assignee: { id: "u2", name: "Deepa Recruiter" }, createdBy: { id: "u1", name: "Deepa" }, ...over }) as Task;

const show = () => render(<TaskList me={ME} view="MINE" status={undefined} due={false} q="" page={1} pageSize={20} onParams={vi.fn()} onEdit={vi.fn()} />);
const menuItems = async () => {
  await userEvent.setup().click(screen.getByRole("button", { name: "Actions for Call the client" }));
  return screen.getAllByRole("menuitem").map((i) => i.textContent?.trim());
};

beforeEach(() => {
  installDomPolyfills();
  mocks.blocked = [];
  mocks.items = [task()];
});
afterEach(cleanup);

describe("TaskList row actions follow the person's permissions (T-2136)", () => {
  it("offers status, Edit and Remove to the creator", async () => {
    show();
    expect(await menuItems()).toEqual(["Edit", "Remove"]);
    expect(screen.getAllByRole("menuitemradio").length).toBeGreaterThan(0);
  });

  it("keeps only Remove when edit is blocked", async () => {
    mocks.blocked = ["tasks.edit"];
    show();
    expect(await menuItems()).toEqual(["Remove"]);
    expect(screen.queryByRole("menuitemradio")).toBeNull();
  });

  it("keeps only Edit when delete is blocked, and no menu when both are", async () => {
    mocks.blocked = ["tasks.delete"];
    show();
    expect(await menuItems()).toEqual(["Edit"]);
    cleanup();
    mocks.blocked = ["tasks.edit", "tasks.delete"];
    show();
    expect(screen.queryByRole("button", { name: "Actions for Call the client" })).toBeNull();
  });

  it("lets the assignee move the status only", async () => {
    mocks.items = [task({ assignee: { id: "u1", name: "Deepa" }, createdBy: { id: "u9", name: "Deepa Owner" } } as Partial<Task>)];
    show();
    await userEvent.setup().click(screen.getByRole("button", { name: "Actions for Call the client" }));
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(screen.getAllByRole("menuitemradio").length).toBeGreaterThan(0);
  });

  it("does not tell a person whose create is blocked to add a task, and names the view that leaves out self-given tasks (T-2392c)", async () => {
    mocks.items = [];
    mocks.blocked = ["tasks.create"];
    show();
    expect(screen.queryByText("Add a task for yourself or your team.")).toBeNull();
    await userEvent.setup().click(screen.getByRole("combobox", { name: "Whose tasks" }));
    expect(screen.getByRole("option", { name: "Given to others" })).toBeTruthy();
  });
});
