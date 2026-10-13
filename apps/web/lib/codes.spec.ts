import { describe, expect, it } from "vitest";
import { candidateCode, requirementCode } from "./codes";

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
