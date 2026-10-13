import { describe, expect, it } from "vitest";
import { invoiceCode, paymentCode } from "./codes";

describe("invoiceCode and paymentCode", () => {
  it("pad to four digits", () => {
    expect(invoiceCode(1)).toBe("INV-0001");
    expect(invoiceCode(412)).toBe("INV-0412");
    expect(paymentCode(7)).toBe("PMT-0007");
  });

  it("keep longer codes whole", () => {
    expect(invoiceCode(12345)).toBe("INV-12345");
    expect(paymentCode(1234)).toBe("PMT-1234");
  });
});
