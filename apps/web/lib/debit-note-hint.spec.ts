import { describe, expect, it } from "vitest";
import { debitNoteHint } from "./debit-note-hint";

describe("debitNoteHint (T-2508)", () => {
  it("names the debit notes in an owed amount", () => {
    expect(debitNoteHint(59_000)).toBe("incl. ₹590 debit note");
  });

  it("says nothing with none, or before the number is loaded", () => {
    expect(debitNoteHint(0)).toBeUndefined();
    expect(debitNoteHint(undefined)).toBeUndefined();
  });
});
