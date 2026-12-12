import { describe, expect, it } from "vitest";
import { bulkOutcomeRefusals, bulkOutcomeToast, bulkOutcomeTooMany, candidateCount } from "./bulk-outcome";

const A = { id: "a", name: "Deepa" };
const B = { id: "b", name: "Deepa B" };
const C = { id: "c", name: "Deepa C" };

describe("bulkOutcomeRefusals (T-2458)", () => {
  it("is empty when every candidate was logged", () => {
    expect(
      bulkOutcomeRefusals(
        [A, B],
        [
          { candidateId: "a", error: null },
          { candidateId: "b", error: null },
        ],
      ),
    ).toEqual([]);
  });

  it("names each refused candidate with the API's sentence, in the order ticked", () => {
    expect(
      bulkOutcomeRefusals(
        [A, B, C],
        [
          { candidateId: "c", error: "This candidate was not found." },
          { candidateId: "b", error: null },
          { candidateId: "a", error: "Wait 90 days." },
        ],
      ),
    ).toEqual([
      { item: A, message: "Wait 90 days." },
      { item: C, message: "This candidate was not found." },
    ]);
  });

  it("ignores a result for an id that was not ticked, and counts a missing result as logged", () => {
    expect(bulkOutcomeRefusals([A], [{ candidateId: "z", error: "No." }])).toEqual([]);
    expect(bulkOutcomeRefusals([], [])).toEqual([]);
  });
});

describe("bulk outcome texts (T-2458)", () => {
  it("counts one and many", () => {
    expect(candidateCount(1)).toBe("1 candidate");
    expect(candidateCount(0)).toBe("0 candidates");
    expect(candidateCount(3)).toBe("3 candidates");
  });

  it("toasts with the shared outcome label", () => {
    expect(bulkOutcomeToast(1, "NO_RESPONSE")).toBe("1 candidate logged as No response.");
    expect(bulkOutcomeToast(4, "CONTACTED")).toBe("4 candidates logged as Connected.");
  });

  it("allows up to the cap and asks to untick past it", () => {
    expect(bulkOutcomeTooMany(0)).toBeNull();
    expect(bulkOutcomeTooMany(100)).toBeNull();
    expect(bulkOutcomeTooMany(101)).toBe("Log an outcome for at most 100 candidates at once. Untick 1.");
  });
});
