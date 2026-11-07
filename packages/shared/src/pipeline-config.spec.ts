import { describe, expect, it } from "vitest";
import {
  defaultStageRule,
  isSystemEnteredStage,
  pipelineRulesProblem,
  type PipelineStageRule,
} from "./pipeline-config.js";
import { STAGES } from "./stages.js";

function rules(patch: Partial<Record<(typeof STAGES)[number], Partial<PipelineStageRule>>>): PipelineStageRule[] {
  return STAGES.map((s) => ({ ...defaultStageRule(s), ...patch[s] }));
}

describe("pipelineRulesProblem", () => {
  it("accepts the defaults", () => {
    expect(pipelineRulesProblem(rules({}))).toBeNull();
  });

  it("accepts a chain from the start", () => {
    const r = rules({
      CV_SUBMITTED: { allowedFrom: ["INTERESTED"] },
      SCREENING: { allowedFrom: ["CV_SUBMITTED"] },
    });
    expect(pipelineRulesProblem(r)).toBeNull();
  });

  it("flags a stage reachable only from switched-off stages", () => {
    const r = rules({
      SCREENING: { enabled: false },
      CV_SUBMITTED: { allowedFrom: ["SCREENING"] },
    });
    expect(pipelineRulesProblem(r)).toContain("Allow another stage first");
  });

  it("flags two stages that are only reachable from each other (a cycle)", () => {
    const r = rules({
      CV_SUBMITTED: { allowedFrom: ["SCREENING"] },
      SCREENING: { allowedFrom: ["CV_SUBMITTED"] },
    });
    expect(pipelineRulesProblem(r)).toContain("CV submitted");
  });

  it("accepts a cycle that also has a way in", () => {
    const r = rules({
      CV_SUBMITTED: { allowedFrom: ["SCREENING", "INTERESTED"] },
      SCREENING: { allowedFrom: ["CV_SUBMITTED"] },
    });
    expect(pipelineRulesProblem(r)).toBeNull();
  });

  it("flags a stage whose only source is stranded itself", () => {
    const r = rules({
      CV_SUBMITTED: { allowedFrom: ["SCREENING"] },
      SCREENING: { allowedFrom: ["DROPPED"], enabled: true },
      DROPPED: { allowedFrom: ["CV_SUBMITTED"] },
    });
    expect(pipelineRulesProblem(r)).not.toBeNull();
  });
});

describe("isSystemEnteredStage", () => {
  it("is the four stages the system moves into", () => {
    expect(STAGES.filter(isSystemEnteredStage)).toEqual([
      "INTERVIEW_SCHEDULED",
      "INTERVIEW_COMPLETED",
      "SELECTED",
      "JOINED",
    ]);
  });
});
