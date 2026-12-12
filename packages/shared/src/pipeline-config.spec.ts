import { describe, expect, it } from "vitest";
import {
  boardColumns,
  CUSTOM_STAGE_LABEL_MAX,
  CUSTOM_STAGES_MAX,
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

describe("boardColumns (T-2456)", () => {
  const custom = (id: string, kind: (typeof STAGES)[number], label: string, position: number, archivedAt: string | null = null) => ({
    id,
    kind,
    label,
    position,
    archivedAt,
  });

  it("gives the fixed stages in order with their names when nothing is configured", () => {
    const cols = boardColumns(undefined, undefined);
    expect(cols.map((c) => c.stage)).toEqual([...STAGES]);
    expect(cols.every((c) => c.customStageId === null)).toBe(true);
    expect(cols[0]?.label).toBe("Interested");
  });

  it("uses the agency's stage name", () => {
    const cols = boardColumns(rules({ SCREENING: { label: "Phone screen" } }), []);
    expect(cols.find((c) => c.stage === "SCREENING")?.label).toBe("Phone screen");
  });

  it("puts each kind's custom stages right after its base column, by position", () => {
    const cols = boardColumns(rules({}), [
      custom("b", "INTERVIEW_SCHEDULED", "Client round 2", 1),
      custom("a", "INTERVIEW_SCHEDULED", "Client round 1", 0),
      custom("c", "CV_SUBMITTED", "Shortlisted", 0),
    ]);
    expect(cols.map((c) => c.customStageId ?? c.stage)).toEqual([
      "INTERESTED",
      "CV_SUBMITTED",
      "c",
      "SCREENING",
      "INTERVIEW_SCHEDULED",
      "a",
      "b",
      "INTERVIEW_COMPLETED",
      "SELECTED",
      "JOINED",
      "DROPPED",
    ]);
    expect(cols.find((c) => c.customStageId === "b")).toEqual({
      stage: "INTERVIEW_SCHEDULED",
      customStageId: "b",
      label: "Client round 2",
    });
  });

  it("orders equal positions by label", () => {
    const cols = boardColumns(undefined, [custom("z", "SCREENING", "Zeta", 0), custom("y", "SCREENING", "Alpha", 0)]);
    expect(cols.filter((c) => c.customStageId).map((c) => c.label)).toEqual(["Alpha", "Zeta"]);
  });

  it("leaves out a switched-off base column and keeps its custom stages", () => {
    const cols = boardColumns(rules({ SCREENING: { enabled: false } }), [custom("s", "SCREENING", "Screen L1", 0)]);
    expect(cols.some((c) => c.stage === "SCREENING" && c.customStageId === null)).toBe(false);
    expect(cols.some((c) => c.customStageId === "s")).toBe(true);
  });

  it("skips archived custom stages", () => {
    const cols = boardColumns(undefined, [custom("x", "SELECTED", "Offer sent", 0, "2026-12-01T00:00:00.000Z")]);
    expect(cols.some((c) => c.customStageId === "x")).toBe(false);
    expect(cols).toHaveLength(STAGES.length);
  });

  it("keeps the limits in step", () => {
    expect(CUSTOM_STAGES_MAX).toBe(30);
    expect(CUSTOM_STAGE_LABEL_MAX).toBe(40);
  });
});
