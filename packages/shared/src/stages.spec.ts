import { describe, expect, it } from "vitest";
import { STAGES, STAGE_LABEL } from "./stages.js";

describe("STAGES", () => {
  it("is the pipeline in order, ending at Dropped", () => {
    expect([...STAGES]).toEqual([
      "INTERESTED",
      "CV_SUBMITTED",
      "SCREENING",
      "INTERVIEW_SCHEDULED",
      "INTERVIEW_COMPLETED",
      "SELECTED",
      "JOINED",
      "DROPPED",
    ]);
  });

  it("has no duplicates", () => {
    expect(new Set(STAGES).size).toBe(STAGES.length);
  });

  it("keeps the order advanceStage relies on, which only moves forward in this list", () => {
    const at = (s: (typeof STAGES)[number]) => STAGES.indexOf(s);
    expect(at("INTERVIEW_SCHEDULED")).toBeLessThan(at("INTERVIEW_COMPLETED"));
    expect(at("INTERVIEW_COMPLETED")).toBeLessThan(at("SELECTED"));
    expect(at("SELECTED")).toBeLessThan(at("JOINED"));
    expect(at("JOINED")).toBeLessThan(at("DROPPED"));
  });

  it("starts at Interested", () => {
    expect(STAGES[0]).toBe("INTERESTED");
  });
});

describe("STAGE_LABEL", () => {
  it("has a label for every stage and nothing else", () => {
    expect(Object.keys(STAGE_LABEL).sort()).toEqual([...STAGES].sort());
  });

  it("has a non-empty, unique label for each stage", () => {
    const labels = STAGES.map((s) => STAGE_LABEL[s]);
    expect(labels.every((l) => l.trim().length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
