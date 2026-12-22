import { describe, expect, it } from "vitest";
import { moveTargetText, stageAndStatus, submittedOn, vendorLabel, lineupStageText } from "./submission-format";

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

describe("moveTargetText (T-2142)", () => {
  const name = (stage: string) => (stage === "DROPPED" ? "Closed out" : stage);

  it("adds the status asked for inside the stage, by the agency's stage name", () => {
    expect(moveTargetText({ toStage: "DROPPED", toStatus: "NOT_INTERESTED" }, name)).toBe("Closed out (Not interested)");
  });

  it("is the stage alone when no status was asked for", () => {
    expect(moveTargetText({ toStage: "SELECTED", toStatus: null }, name)).toBe("SELECTED");
  });
});

describe("lineupStageText (T-2508)", () => {
  it("shows the status with the stage, so a dropped person reads the same as on the board", () => {
    expect(lineupStageText({ stage: "DROPPED", status: "REJECTED", postInterviewStatus: null }, "Dropped")).toBe("Dropped · Rejected");
    expect(lineupStageText({ stage: "DROPPED", status: "NO_SHOW", postInterviewStatus: "SELECTED" }, "Closed")).toBe("Closed · Not attended");
  });

  it("does not say Rejected twice, keeps Not interested, and is the stage alone with no status", () => {
    expect(lineupStageText({ stage: "DROPPED", status: "REJECTED", postInterviewStatus: "REJECTED" }, "Dropped")).toBe("Dropped");
    expect(lineupStageText({ stage: "DROPPED", status: "NOT_INTERESTED", postInterviewStatus: "REJECTED" }, "Dropped")).toBe("Not interested");
    expect(lineupStageText({ stage: "JOINED", status: null, postInterviewStatus: "SELECTED" }, "Joined")).toBe("Joined");
  });
});
