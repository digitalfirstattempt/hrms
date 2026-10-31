import { describe, expect, it } from "vitest";
import { contractEndsLabel } from "./contract-expiry";

describe("contractEndsLabel", () => {
  it.each([
    [0, "Contract ends today"],
    [1, "Contract ends tomorrow"],
    [6, "Contract ends in 6 days"],
    [7, "Contract ends in 7 days"],
  ])("%d days reads %s", (days, text) => {
    expect(contractEndsLabel(days)).toBe(text);
  });
});
