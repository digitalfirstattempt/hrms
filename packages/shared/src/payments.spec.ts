import { describe, expect, it } from "vitest";
import { PAYMENT_METHOD_LABEL, PAYMENT_METHODS } from "./payments.js";


/** Every list value has a non-empty label and every label belongs to a list value. */
function expectLabelsMatch(values: readonly string[], labels: Record<string, string>): void {
  expect(Object.keys(labels).sort()).toEqual([...values].sort());
  for (const value of values) expect(labels[value]).toBeTruthy();
}

describe("payment methods", () => {
  it("labels every method", () => {
    expectLabelsMatch(PAYMENT_METHODS, PAYMENT_METHOD_LABEL);
  });
});
