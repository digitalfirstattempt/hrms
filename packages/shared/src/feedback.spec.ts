import { describe, expect, it } from "vitest";
import { FEEDBACK_STATUS_LABEL, FEEDBACK_STATUSES } from "./feedback.js";


/** Every list value has a non-empty label and every label belongs to a list value. */
function expectLabelsMatch(values: readonly string[], labels: Record<string, string>): void {
  expect(Object.keys(labels).sort()).toEqual([...values].sort());
  for (const value of values) expect(labels[value]).toBeTruthy();
}

describe("feedback statuses", () => {
  it("labels every status", () => {
    expectLabelsMatch(FEEDBACK_STATUSES, FEEDBACK_STATUS_LABEL);
  });
});
