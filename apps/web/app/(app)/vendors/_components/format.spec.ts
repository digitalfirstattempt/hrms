import { describe, expect, it } from "vitest";
import { vendorCode } from "./format";

describe("vendorCode", () => {
  it("pads the number to four digits", () => {
    expect(vendorCode(1)).toBe("VEN-0001");
    expect(vendorCode(42)).toBe("VEN-0042");
  });

  it("keeps a longer number whole", () => {
    expect(vendorCode(12345)).toBe("VEN-12345");
  });
});
