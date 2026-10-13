import { describe, expect, it } from "vitest";
import { invoiceCode } from "./format";

describe("invoiceCode", () => {
  it("pads to four digits and keeps longer codes whole", () => {
    expect(invoiceCode(1)).toBe("INV-0001");
    expect(invoiceCode(412)).toBe("INV-0412");
    expect(invoiceCode(12345)).toBe("INV-12345");
  });
});
