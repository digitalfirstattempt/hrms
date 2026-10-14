import { describe, expect, it } from "vitest";
import { addPendingTask, isUpdatingTask, NO_PENDING_TASKS, removePendingTask, TASK_WRITE_KEYS } from "./task-writes";

describe("TASK_WRITE_KEYS", () => {
  it("covers the Tasks and Follow-ups modules", () => {
    expect(TASK_WRITE_KEYS).toEqual([["tasks"], ["follow-ups"]]);
  });
});

describe("isUpdatingTask", () => {
  it("is false before any update", () => {
    expect(isUpdatingTask(NO_PENDING_TASKS, "t1")).toBe(false);
  });

  it("is true while this task's update is pending, false for another task", () => {
    const pending = addPendingTask(NO_PENDING_TASKS, "t1");
    expect(isUpdatingTask(pending, "t1")).toBe(true);
    expect(isUpdatingTask(pending, "t2")).toBe(false);
  });

  it("keeps both menus disabled while updates on two different tasks are pending", () => {
    const pending = addPendingTask(addPendingTask(NO_PENDING_TASKS, "t1"), "t2");
    expect(isUpdatingTask(pending, "t1")).toBe(true);
    expect(isUpdatingTask(pending, "t2")).toBe(true);
  });

  it("re-enables only the task whose update settled", () => {
    const both = addPendingTask(addPendingTask(NO_PENDING_TASKS, "t1"), "t2");
    const afterSecond = removePendingTask(both, "t2");
    expect(isUpdatingTask(afterSecond, "t1")).toBe(true);
    expect(isUpdatingTask(afterSecond, "t2")).toBe(false);
  });

  it("does not change the set it was given", () => {
    const pending = addPendingTask(NO_PENDING_TASKS, "t1");
    removePendingTask(pending, "t1");
    addPendingTask(pending, "t2");
    expect([...pending]).toEqual(["t1"]);
    expect(NO_PENDING_TASKS.size).toBe(0);
  });
});
