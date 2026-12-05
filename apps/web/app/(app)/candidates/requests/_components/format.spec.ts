import { STAGE_REQUEST_STATUSES } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { STAGE_REQUEST_TONE } from "./format";

describe("STAGE_REQUEST_TONE", () => {
  it("has a tone for every request status and no other key", () => {
    expect(Object.keys(STAGE_REQUEST_TONE).sort()).toEqual([...STAGE_REQUEST_STATUSES].sort());
  });

  it.each([
    ["PENDING", "warning"],
    ["APPROVED", "success"],
    ["REJECTED", "danger"],
    ["CANCELLED", "neutral"],
    ["OUT_OF_DATE", "neutral"],
  ] as const)("shows %s as %s", (status, tone) => {
    expect(STAGE_REQUEST_TONE[status]).toBe(tone);
  });
});
