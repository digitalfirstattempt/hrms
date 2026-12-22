import { describe, expect, it } from "vitest";
import { replacementBilledText } from "./replacement-billing";

describe("replacementBilledText (T-2506)", () => {
  it("names the original candidate and the invoice", () => {
    expect(replacementBilledText({ originalCandidateName: "Deepa K", invoiceNumber: "FA/26-27/0001" })).toBe("Replacement for Deepa K, already billed on FA/26-27/0001");
  });
});
