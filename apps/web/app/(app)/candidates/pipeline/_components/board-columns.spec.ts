import { STAGES, defaultStageRule, type CustomStage, type PipelineStageRule, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { columnFilter, inColumn, moveTargets, placeName, targetKey, visibleColumns } from "./board-columns";

const rules = (patch: Partial<Record<Stage, Partial<PipelineStageRule>>> = {}): PipelineStageRule[] =>
  STAGES.map((stage) => ({ ...defaultStageRule(stage), ...patch[stage] }));

const custom = (id: string, kind: Stage, label: string, position: number, archivedAt: string | null = null): CustomStage => ({ id, kind, label, position, archivedAt });

const ROUND2 = custom("c2", "INTERVIEW_SCHEDULED", "Client round 2", 2);
const ROUND1 = custom("c1", "INTERVIEW_SCHEDULED", "Client round 1", 1);
const HR = custom("c3", "SCREENING", "HR call", 0);
const OLD = custom("c4", "SCREENING", "Old", 1, "2026-12-01T00:00:00Z");
const ALL = [ROUND2, ROUND1, HR, OLD];

const never = () => false;

describe("visibleColumns (T-2456a)", () => {
  it("lists every stage in order with its custom stages after the base column, archived ones left out", () => {
    const cols = visibleColumns(rules(), ALL);
    expect(cols.map((c) => c.customStageId ?? c.stage)).toEqual([
      "INTERESTED",
      "CV_SUBMITTED",
      "SCREENING",
      "c3",
      "INTERVIEW_SCHEDULED",
      "c1",
      "c2",
      "INTERVIEW_COMPLETED",
      "SELECTED",
      "JOINED",
      "DROPPED",
    ]);
  });

  it("is the fixed stages alone with no custom stages or while they are unknown", () => {
    expect(visibleColumns(rules(), []).map((c) => c.stage)).toEqual([...STAGES]);
    expect(visibleColumns(undefined, undefined).map((c) => c.stage)).toEqual([...STAGES]);
  });

  it("keeps a switched-off stage's base column marked off, then its custom columns (T-2456c)", () => {
    const cols = visibleColumns(rules({ SCREENING: { enabled: false } }), ALL);
    expect(cols.filter((c) => c.stage === "SCREENING")).toEqual([
      { stage: "SCREENING", customStageId: null, label: "Screening", off: true },
      { stage: "SCREENING", customStageId: "c3", label: "HR call" },
    ]);
    expect(cols.filter((c) => c.off)).toHaveLength(1);
  });

  it("keeps the base column of a switched-off filtered stage with no custom stage, marked off", () => {
    expect(visibleColumns(rules({ CV_SUBMITTED: { enabled: false } }), ALL, "CV_SUBMITTED")).toEqual([
      { stage: "CV_SUBMITTED", customStageId: null, label: "CV submitted", off: true },
    ]);
  });

  it("uses the agency's stage name on a base column", () => {
    expect(visibleColumns(rules({ SCREENING: { label: "Phone screen" } }), [])[2]).toEqual({ stage: "SCREENING", customStageId: null, label: "Phone screen" });
  });

  it("keeps only the filtered stage's columns for the status filter", () => {
    expect(visibleColumns(rules(), ALL, "INTERVIEW_SCHEDULED").map((c) => c.customStageId)).toEqual([null, "c1", "c2"]);
  });

});

describe("columnFilter, inColumn, placeName, targetKey", () => {
  it("asks a base column for `none` and a custom column for its id", () => {
    expect(columnFilter({ customStageId: null })).toBe("none");
    expect(columnFilter({ customStageId: "c1" })).toBe("c1");
  });

  it("compares stage and custom stage, base = null", () => {
    expect(inColumn({ stage: "SCREENING", customStage: null }, "SCREENING", null)).toBe(true);
    expect(inColumn({ stage: "SCREENING", customStage: null }, "SCREENING", "c3")).toBe(false);
    expect(inColumn({ stage: "SCREENING", customStage: { id: "c3", label: "HR call" } }, "SCREENING", "c3")).toBe(true);
    expect(inColumn({ stage: "SCREENING", customStage: { id: "c3", label: "HR call" } }, "SCREENING", null)).toBe(false);
    expect(inColumn({ stage: "SCREENING", customStage: null }, "INTERESTED", null)).toBe(false);
  });

  it("names a place with its custom stage when it has one", () => {
    expect(placeName("Screening", null)).toBe("Screening");
    expect(placeName("Screening", undefined)).toBe("Screening");
    expect(placeName("Screening", { label: "HR call" })).toBe("Screening · HR call");
  });

  it("keys a base column by stage and a custom one by stage and id", () => {
    expect(targetKey("SCREENING", null)).toBe("SCREENING");
    expect(targetKey("SCREENING", "c3")).toBe("SCREENING:c3");
  });
});

describe("moveTargets (T-2456a)", () => {
  const at = (stage: Stage, customStage: { id: string; label: string } | null = null) => ({ stage, customStage });

  it("lists each other stage's base column then its live custom stages", () => {
    const keys = moveTargets(at("INTERESTED"), rules(), ALL, never).map((t) => t.key);
    expect(keys).toEqual([
      "CV_SUBMITTED",
      "SCREENING",
      "SCREENING:c3",
      "INTERVIEW_SCHEDULED",
      "INTERVIEW_SCHEDULED:c1",
      "INTERVIEW_SCHEDULED:c2",
      "INTERVIEW_COMPLETED",
      "SELECTED",
      "JOINED",
      "DROPPED",
    ]);
  });

  it("labels a custom target with its stage", () => {
    const t = moveTargets(at("INTERESTED"), rules(), ALL, never).find((x) => x.customStageId === "c3");
    expect(t).toEqual({ key: "SCREENING:c3", stage: "SCREENING", customStageId: "c3", label: "Screening · HR call" });
  });

  it("drops a switched-off stage with its custom stages, and a stage whose sources leave this one out", () => {
    const keys = moveTargets(at("INTERESTED"), rules({ SCREENING: { enabled: false }, INTERVIEW_SCHEDULED: { allowedFrom: ["SCREENING"] } }), ALL, never).map((t) => t.key);
    expect(keys.some((k) => k.startsWith("SCREENING"))).toBe(false);
    expect(keys.some((k) => k.startsWith("INTERVIEW_SCHEDULED"))).toBe(false);
  });

  it("keeps a stage whose sources name this one", () => {
    const keys = moveTargets(at("SCREENING"), rules({ INTERVIEW_SCHEDULED: { allowedFrom: ["SCREENING"] } }), ALL, never).map((t) => t.key);
    expect(keys).toContain("INTERVIEW_SCHEDULED:c1");
  });

  it("offers the other columns of the own stage, never the own column when the stage has no statuses", () => {
    const cv = [custom("v1", "CV_SUBMITTED", "Sent to HR", 0), custom("v2", "CV_SUBMITTED", "Sent to panel", 1)];
    const inCustom = moveTargets(at("CV_SUBMITTED", { id: "v1", label: "Sent to HR" }), rules(), cv, never).map((t) => t.key);
    expect(inCustom).toContain("CV_SUBMITTED");
    expect(inCustom).toContain("CV_SUBMITTED:v2");
    expect(inCustom).not.toContain("CV_SUBMITTED:v1");
    const inBase = moveTargets(at("CV_SUBMITTED"), rules(), cv, never).map((t) => t.key);
    expect(inBase).not.toContain("CV_SUBMITTED");
    expect(inBase).toContain("CV_SUBMITTED:v1");
  });

  it("offers the own column when its stage has statuses (a status-only change)", () => {
    const keys = moveTargets(at("SCREENING", { id: "c3", label: "HR call" }), rules(), ALL, never).map((t) => t.key);
    expect(keys).toContain("SCREENING:c3");
    expect(keys).toContain("SCREENING");
  });

  it("offers the own stage's columns even when the stage is switched off (a column change skips the rules)", () => {
    const keys = moveTargets(at("SCREENING"), rules({ SCREENING: { enabled: false } }), ALL, never).map((t) => t.key);
    expect(keys).toContain("SCREENING:c3");
  });

  it("offers only the base column of a stage the move would ask for", () => {
    const keys = moveTargets(at("INTERESTED"), rules(), [...ALL, custom("c9", "SELECTED", "Offer made", 0)], (s) => s === "SELECTED").map((t) => t.key);
    expect(keys).toContain("SELECTED");
    expect(keys).not.toContain("SELECTED:c9");
  });

  it("works before the rules and custom stages load", () => {
    expect(moveTargets(at("INTERESTED"), undefined, undefined, never).map((t) => t.stage)).toEqual(STAGES.filter((s) => s !== "INTERESTED"));
  });
});
