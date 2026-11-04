import { describe, expect, it } from "vitest";
import { candidateCode, clientCode, incentiveCode, paymentCode, receiptCode, requirementCode, vendorCode, vendorPayoutCode } from "./codes";

describe("candidateCode", () => {
  it("pads to four digits", () => {
    expect(candidateCode(1)).toBe("CAND-0001");
    expect(candidateCode(12)).toBe("CAND-0012");
  });

  it("never cuts a longer number", () => {
    expect(candidateCode(12345)).toBe("CAND-12345");
  });
});

describe("requirementCode", () => {
  it("pads to four digits", () => {
    expect(requirementCode(1)).toBe("REQ-0001");
    expect(requirementCode(742)).toBe("REQ-0742");
  });

  it("never cuts a longer number", () => {
    expect(requirementCode(10000)).toBe("REQ-10000");
  });
});

describe("paymentCode", () => {
  it("pads to four digits", () => {
    expect(paymentCode(7)).toBe("PMT-0007");
  });

  it("keeps a longer code whole", () => {
    expect(paymentCode(1234)).toBe("PMT-1234");
    expect(paymentCode(12345)).toBe("PMT-12345");
  });
});

describe("vendorCode", () => {
  it("pads to four digits and keeps longer codes whole", () => {
    expect(vendorCode(1)).toBe("VEN-0001");
    expect(vendorCode(12345)).toBe("VEN-12345");
  });
});

describe("vendorPayoutCode", () => {
  it("pads to four digits and never cuts a longer number", () => {
    expect(vendorPayoutCode(3)).toBe("VPY-0003");
    expect(vendorPayoutCode(12345)).toBe("VPY-12345");
  });
});

describe("clientCode", () => {
  it("pads to four digits", () => {
    expect(clientCode(4)).toBe("CLI-0004");
    expect(clientCode(12345)).toBe("CLI-12345");
  });
});

describe("incentiveCode", () => {
  it("pads to four digits", () => {
    expect(incentiveCode(7)).toBe("INC-0007");
    expect(incentiveCode(12345)).toBe("INC-12345");
  });
});

describe("receiptCode", () => {
  it("pads to four digits", () => {
    expect(receiptCode(7)).toBe("RCT-0007");
  });

  it("keeps a longer number whole", () => {
    expect(receiptCode(12345)).toBe("RCT-12345");
  });
});
