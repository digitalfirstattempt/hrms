import { describe, expect, it } from "vitest";
import { isUpdatingTask, TASK_WRITE_KEYS } from "./task-writes";

describe("TASK_WRITE_KEYS", () => {
  it("covers the Tasks and Follow-ups modules", () => {
    expect(TASK_WRITE_KEYS).toEqual([["tasks"], ["follow-ups"]]);
  });
});

describe("isUpdatingTask", () => {
  it("is true while this task's update is pending", () => {
    expect(isUpdatingTask({ isPending: true, variables: { id: "t1" } }, "t1")).toBe(true);
  });

  it("is false for another task's pending update", () => {
    expect(isUpdatingTask({ isPending: true, variables: { id: "t2" } }, "t1")).toBe(false);
  });

  it("is false once the update has settled", () => {
    expect(isUpdatingTask({ isPending: false, variables: { id: "t1" } }, "t1")).toBe(false);
  });

  it("is false before any update", () => {
    expect(isUpdatingTask({ isPending: false }, "t1")).toBe(false);
  });
});
