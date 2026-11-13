import { STAGE_REQUEST_STATUSES } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { STAGE_REQUEST_TONE } from "./format";

describe("STAGE_REQUEST_TONE", () => {
  it("has a tone for every status", () => {
    expect(Object.keys(STAGE_REQUEST_TONE).sort()).toEqual([...STAGE_REQUEST_STATUSES].sort());
  });

  it("warns on pending, praises approved, flags rejected, and keeps the rest neutral", () => {
    expect(STAGE_REQUEST_TONE.PENDING).toBe("warning");
    expect(STAGE_REQUEST_TONE.APPROVED).toBe("success");
    expect(STAGE_REQUEST_TONE.REJECTED).toBe("danger");
    expect(STAGE_REQUEST_TONE.CANCELLED).toBe("neutral");
    expect(STAGE_REQUEST_TONE.OUT_OF_DATE).toBe("neutral");
  });
});
