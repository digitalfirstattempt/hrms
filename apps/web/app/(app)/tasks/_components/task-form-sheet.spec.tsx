// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TaskFormSheet } from "./task-form-sheet";
import type { Task } from "./queries";

const me = { id: "me", name: "Deepa", role: "TL", designation: null };
vi.mock("./queries", () => {
  const write = () => ({ mutate: vi.fn(), error: null, isPending: false, isError: false });
  return {
    // The caller's team is empty now: the list holds only themself.
    useAssignees: () => ({ data: { items: [me], page: 1, pageSize: 100, total: 1 }, isPending: false }),
    useCreateTask: write,
    useUpdateTask: write,
  };
});

const task = (assignee: { id: string; name: string; role: string }) =>
  ({ id: "t1", title: "Send three CVs", notes: null, dueDate: null, assignee }) as unknown as Task;

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("TaskFormSheet assignee", () => {
  it("keeps Assigned to for a task given to someone no longer on the list (T-1677)", () => {
    render(<TaskFormSheet open onOpenChange={() => undefined} meId="me" task={task({ id: "r1", name: "Deepa R", role: "RECRUITER" })} />);
    expect(screen.getByRole("combobox")).toBeTruthy();
  });

  it("hides Assigned to when the only choice is yourself", () => {
    render(<TaskFormSheet open onOpenChange={() => undefined} meId="me" task={task(me)} />);
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
