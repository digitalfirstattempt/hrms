// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TasksView } from "./tasks-view";

const mocks = vi.hoisted(() => ({
  role: "MANAGER" as string,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  taskList: vi.fn(),
  meetingList: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }),
  pageParam: (v: string | null) => (v ? Number(v) : 1),
}));
vi.mock("./task-list", () => ({
  TaskList: (props: Record<string, unknown>) => {
    mocks.taskList(props);
    return <button type="button" onClick={() => (props.onEdit as (t: unknown) => void)({ id: "t1" })}>edit task row</button>;
  },
}));
vi.mock("./meeting-list", () => ({
  MeetingList: (props: Record<string, unknown>) => {
    mocks.meetingList(props);
    return <button type="button" onClick={() => (props.onEdit as (t: unknown) => void)({ id: "m1" })}>edit meeting row</button>;
  },
}));
vi.mock("./task-form-sheet", () => ({
  TaskFormSheet: (p: { open: boolean; task?: { id: string }; onOpenChange: (o: boolean) => void }) =>
    p.open ? (
      <div>
        task sheet {p.task?.id ?? "new"}
        <button type="button" onClick={() => p.onOpenChange(false)}>close task sheet</button>
      </div>
    ) : null,
}));
vi.mock("./meeting-form-sheet", () => ({
  MeetingFormSheet: (p: { open: boolean; meeting?: { id: string }; onOpenChange: (o: boolean) => void }) =>
    p.open ? (
      <div>
        meeting sheet {p.meeting?.id ?? "new"}
        <button type="button" onClick={() => p.onOpenChange(false)}>close meeting sheet</button>
      </div>
    ) : null,
}));

const show = (role: Role = "MANAGER", query = "") => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  return render(<TasksView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("TasksView", () => {
  it("opens on the task list for me, with Add task", async () => {
    const user = userEvent.setup();
    show();
    expect(mocks.taskList).toHaveBeenCalledWith(expect.objectContaining({ view: "MINE", status: undefined, q: "", page: 1, pageSize: 20 }));
    await user.click(screen.getByRole("button", { name: /Add task/ }));
    expect(screen.getByText("task sheet new")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close task sheet" }));
    expect(screen.queryByText("task sheet new")).toBeNull();
  });

  it("reads show, status and q from the URL and ignores unknown values", () => {
    show("MANAGER", "show=ALL&status=DONE&q=cv");
    expect(mocks.taskList).toHaveBeenCalledWith(expect.objectContaining({ view: "ALL", status: "DONE", q: "cv" }));
    cleanup();
    mocks.taskList.mockClear();
    show("MANAGER", "show=NOPE&status=NOPE");
    expect(mocks.taskList).toHaveBeenCalledWith(expect.objectContaining({ view: "MINE", status: undefined }));
  });

  it("opens the edit sheet from a task row", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "edit task row" }));
    expect(screen.getByText("task sheet t1")).toBeTruthy();
  });

  it("switches tabs through the view param; Tasks clears it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("tab", { name: "Meetings" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ view: "meetings" });
    cleanup();
    show("MANAGER", "view=meetings");
    await user.click(screen.getByRole("tab", { name: "Tasks" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ view: null });
  });

  it("on the Meetings tab, a manager can schedule and edit; the list gets when and mpage", async () => {
    const user = userEvent.setup();
    show("MANAGER", "view=meetings&when=PAST&mpage=3");
    expect(mocks.meetingList).toHaveBeenCalledWith(expect.objectContaining({ when: "PAST", page: 3 }));
    await user.click(screen.getByRole("button", { name: /Schedule meeting/ }));
    expect(screen.getByText("meeting sheet new")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close meeting sheet" }));
    await user.click(screen.getByRole("button", { name: "edit meeting row" }));
    expect(screen.getByText("meeting sheet m1")).toBeTruthy();
  });

  it("a recruiter cannot schedule meetings", () => {
    show("RECRUITER", "view=meetings");
    expect(screen.queryByRole("button", { name: /Schedule meeting/ })).toBeNull();
    expect(screen.queryByText(/meeting sheet/)).toBeNull();
  });
});
