import { describe, expect, it } from "vitest";
import { lineupTerms } from "./lineup-counts";

const COUNTS = { fresh: 2, rescheduled: 1, total: 3 };

describe("lineupTerms", () => {
  it("is the line-up report's own three terms without a list (the candidate sheet)", () => {
    expect(lineupTerms(COUNTS)).toEqual([
      ["Fresh", 2],
      ["Rescheduled", 1],
      ["Total", 3],
    ]);
  });

  it("shows the list's total as Total above a list, and names the two line-up kinds (T-2395)", () => {
    expect(lineupTerms({ fresh: 0, rescheduled: 0, total: 0 }, 1)).toEqual([
      ["Fresh line-ups", 0],
      ["Rescheduled line-ups", 0],
      ["Total", 1],
    ]);
  });

  it("keeps a list total of zero as 0, not the report's total", () => {
    expect(lineupTerms(COUNTS, 0)).toEqual([
      ["Fresh line-ups", 2],
      ["Rescheduled line-ups", 1],
      ["Total", 0],
    ]);
  });
});
