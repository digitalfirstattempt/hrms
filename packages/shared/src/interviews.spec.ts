import { describe, expect, it } from "vitest";
import { INTERVIEW_STATUS_LABEL, INTERVIEW_STATUSES } from "./interviews.js";


/** Every list value has a non-empty label and every label belongs to a list value. */
function expectLabelsMatch(values: readonly string[], labels: Record<string, string>): void {
  expect(Object.keys(labels).sort()).toEqual([...values].sort());
  for (const value of values) expect(labels[value]).toBeTruthy();
}

describe("interview statuses", () => {
  it("labels every status", () => {
    expectLabelsMatch(INTERVIEW_STATUSES, INTERVIEW_STATUS_LABEL);
  });
});
