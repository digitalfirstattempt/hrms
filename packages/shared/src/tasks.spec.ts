import { describe, expect, it } from "vitest";
import { NOTIFICATION_KIND_LABEL, NOTIFICATION_KINDS, TASK_KIND_LABEL, TASK_KINDS, TASK_STATUS_LABEL, TASK_STATUSES } from "./tasks.js";


/** Every list value has a non-empty label and every label belongs to a list value. */
function expectLabelsMatch(values: readonly string[], labels: Record<string, string>): void {
  expect(Object.keys(labels).sort()).toEqual([...values].sort());
  for (const value of values) expect(labels[value]).toBeTruthy();
}

describe("task lists", () => {
  it.each([
    ["task kind", TASK_KINDS, TASK_KIND_LABEL],
    ["task status", TASK_STATUSES, TASK_STATUS_LABEL],
    ["notification kind", NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL],
  ])("labels every %s", (_name, values, labels) => {
    expectLabelsMatch(values, labels);
  });
});
