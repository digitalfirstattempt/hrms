import { describe, expect, it } from "vitest";
import { openReplacementCaseText, replacementBilledText } from "./replacement-billing";

describe("replacementBilledText (T-2506)", () => {
  it("names the original candidate and the invoice", () => {
    expect(replacementBilledText({ originalCandidateName: "Deepa K", invoiceNumber: "FA/26-27/0001" })).toBe("Replacement for Deepa K, already billed on FA/26-27/0001");
  });
});

describe("openReplacementCaseText (T-2525)", () => {
  it("names the dropped candidate and says to link the case first", () => {
    expect(openReplacementCaseText({ originalCandidateName: "Deepa K", moreCount: 0 })).toBe(
      "Deepa K has an open replacement case at this client. If this candidate is the replacement, link the case in Joinings before billing.",
    );
  });
  it("counts the other open cases", () => {
    expect(openReplacementCaseText({ originalCandidateName: "Deepa K", moreCount: 2 })).toMatch(/^Deepa K and 2 more have open replacement cases at this client\./);
  });
});
