import { describe, expect, it } from "vitest";

import { normalizePhone, PHONE_PATTERN } from "./phone.js";

describe("normalizePhone", () => {
  it.each([
    ["9876543210", "9876543210"],
    ["+91 98765 43210", "9876543210"],
    ["+91-98765-43210", "9876543210"],
    ["919876543210", "9876543210"],
    ["09876543210", "9876543210"],
    ["(98765) 43210", "9876543210"],
    [" 6000000000 ", "6000000000"],
    // A 10-digit number that starts with 91 is the number itself, not a country code.
    ["9198765432", "9198765432"],
  ])("%s is stored as %s", (input, stored) => {
    expect(normalizePhone(input)).toBe(stored);
    expect(stored).toMatch(PHONE_PATTERN);
  });

  it.each([
    "",
    "12345",
    "5876543210",
    "98765432101",
    "+1 415 555 0100",
    "+92 98765 43210",
    "call me",
    "98765 4321O",
  ])("%j is not a mobile number", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});
