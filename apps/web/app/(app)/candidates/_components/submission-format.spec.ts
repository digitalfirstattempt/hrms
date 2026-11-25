import { describe, expect, it } from "vitest";
import { stageAndStatus, submittedOn, vendorLabel } from "./submission-format";

describe("vendorLabel", () => {
  it("names the vendor with its code", () => {
    expect(vendorLabel({ code: 4, name: "Deepa Staffing" })).toBe("Deepa Staffing (VEN-0004)");
  });

  it("pads small codes and keeps big ones", () => {
    expect(vendorLabel({ code: 1, name: "Deepa" })).toBe("Deepa (VEN-0001)");
    expect(vendorLabel({ code: 12345, name: "Deepa" })).toBe("Deepa (VEN-12345)");
  });

  it("prints a dash for a staff-sourced row", () => {
    expect(vendorLabel(null)).toBe("—");
  });
});

describe("submittedOn", () => {
  it("prints the India day, not the UTC one (19:00 UTC is the next morning in India)", () => {
    expect(submittedOn("2026-11-26T19:00:00Z")).toBe("27 Nov 2026");
  });

  it("keeps the same day before 18:30 UTC", () => {
    expect(submittedOn("2026-11-26T18:29:00Z")).toBe("26 Nov 2026");
  });

  it("rolls over the month and the year end", () => {
    expect(submittedOn("2026-11-30T19:00:00Z")).toBe("1 Dec 2026");
    expect(submittedOn("2026-12-31T20:00:00Z")).toBe("1 Jan 2027");
  });
});

describe("stageAndStatus", () => {
  it("prints the stage alone when there is no status", () => {
    expect(stageAndStatus("Interested", null)).toBe("Interested");
  });

  it("adds the status inside the stage", () => {
    expect(stageAndStatus("Screening", "TELEPHONIC_DONE")).toBe("Screening · Telephonic done");
    expect(stageAndStatus("Dropped", "NOT_INTERESTED")).toBe("Dropped · Not interested");
  });
});
