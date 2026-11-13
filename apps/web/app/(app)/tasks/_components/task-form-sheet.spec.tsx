// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TaskFormSheet } from "./task-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; isError: boolean };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null, isError: false });
const q = vi.hoisted(() => ({ useAssignees: vi.fn(), useCreateTask: vi.fn(), useUpdateTask: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();

const person = (id: string, name: string, role = "RECRUITER") => ({ id, name, role, designation: null });
const people = (items: unknown[], total = items.length) => ({ data: { items, total, page: 1, pageSize: 100 }, isPending: false });
const task = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  title: "Send CVs",
  notes: "Three of them",
  dueDate: "2026-11-20",
  status: "TODO",
  assignee: { id: "u2", name: "Deepa Two", role: "RECRUITER" },
  createdBy: { id: "me", name: "Deepa Me" },
  ...over,
});

function show(t?: unknown, result: unknown = people([person("me", "Deepa Me", "MANAGER"), person("u2", "Deepa Two")])) {
  q.useAssignees.mockReturnValue(result);
  return render(<TaskFormSheet open onOpenChange={onOpenChange} task={t as never} meId="me" />);
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateTask.mockReturnValue(create);
  q.useUpdateTask.mockReturnValue(update);
});
afterEach(cleanup);

describe("TaskFormSheet create", () => {
  it("adds a task for me by default with the exact body, then toasts and closes", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByText("Add task", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    await user.type(screen.getByLabelText(/^Task/), "Call Deepa Foods");
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(create.mutate).toHaveBeenCalledWith({ title: "Call Deepa Foods", notes: null, dueDate: null, assigneeId: "me", kind: "TASK" }, expect.any(Object));
    const onSuccess = (create.mutate.mock.calls[0]![1] as { onSuccess: (t: unknown) => void }).onSuccess;
    onSuccess({ assignee: { id: "me", name: "Deepa Me" } });
    expect(toast.success).toHaveBeenCalledWith("Task saved.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("gives a task to someone else and says they were notified", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Task/), "Prepare JD");
    await user.type(screen.getByLabelText("Notes"), "By Friday");
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-11-21" } });
    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: /Deepa Me \(you\)/ })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: /Deepa Two/ }));
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(create.mutate).toHaveBeenCalledWith({ title: "Prepare JD", notes: "By Friday", dueDate: "2026-11-21", assigneeId: "u2", kind: "TASK" }, expect.any(Object));
    (create.mutate.mock.calls[0]![1] as { onSuccess: (t: unknown) => void }).onSuccess({ assignee: { id: "u2", name: "Deepa Two" } });
    expect(toast.success).toHaveBeenCalledWith("Task saved. Deepa Two has been notified.");
  });

  it("hides the assignee select when I am the only choice", () => {
    show(undefined, people([person("me", "Deepa Me", "RECRUITER")]));
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("offers a people search once the team passes one page, and sends it to the query", () => {
    show(undefined, people([person("me", "Deepa Me"), person("u2", "Deepa Two")], 150));
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "Dee" } });
    expect(q.useAssignees).toHaveBeenLastCalledWith("Dee", 100);
  });

  it("still shows the assignee select while people load", () => {
    show(undefined, { data: undefined, isPending: true });
    expect(screen.getByRole("combobox")).toBeTruthy();
  });

  it("shows the API error and a saving state; Cancel closes", async () => {
    create.error = new ApiError(403, ["You cannot give tasks to that person."]);
    create.isError = true;
    create.isPending = true;
    show();
    expect(screen.getByText("You cannot give tasks to that person.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("TaskFormSheet edit", () => {
  it("fills the form, keeps a hidden current assignee choosable, and sends the update", async () => {
    const user = userEvent.setup();
    show(task());
    expect(screen.getByText("Edit task", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect((screen.getByLabelText(/^Task/) as HTMLInputElement).value).toBe("Send CVs");
    expect((screen.getByLabelText("Due date") as HTMLInputElement).value).toBe("2026-11-20");
    await user.clear(screen.getByLabelText(/^Task/));
    await user.type(screen.getByLabelText(/^Task/), "Send four CVs");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      { id: "t1", body: { title: "Send four CVs", notes: "Three of them", dueDate: "2026-11-20", assigneeId: "u2" } },
      expect.any(Object),
    );
  });

  it("keeps the current assignee on save when the team list now holds only me", async () => {
    const user = userEvent.setup();
    show(task({ assignee: { id: "gone", name: "Deepa Moved", role: "RECRUITER" }, notes: null, dueDate: null }), people([person("me", "Deepa Me")]));
    expect(screen.queryByRole("combobox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate.mock.calls[0]![0]).toMatchObject({ body: { assigneeId: "gone", notes: null, dueDate: null } });
  });

  it("lists the current assignee among the choices when a search hides them", async () => {
    const user = userEvent.setup();
    show(task({ assignee: { id: "gone", name: "Deepa Moved", role: "RECRUITER" } }), people([person("me", "Deepa Me"), person("u2", "Deepa Two")]));
    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: /Deepa Moved/ })).toBeTruthy();
  });
});
