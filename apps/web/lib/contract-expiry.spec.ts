import { describe, expect, it } from "vitest";
import { contractEndsLabel } from "./contract-expiry";

describe("contractEndsLabel", () => {
  it.each([
    [-3, "Contract ended 3 days ago"],
    [-1, "Contract ended yesterday"],
    [0, "Contract ends today"],
    [1, "Contract ends tomorrow"],
    [6, "Contract ends in 6 days"],
  ])("%d days reads %s", (days, text) => {
    expect(contractEndsLabel(days)).toBe(text);
  });

  it("names the agreement when that is what ends", () => {
    expect(contractEndsLabel(4, "AGREEMENT")).toBe("Agreement ends in 4 days");
    expect(contractEndsLabel(-1, "AGREEMENT")).toBe("Agreement ended yesterday");
  });
});
