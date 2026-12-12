import type { Role } from "./roles.js";
import { STAGE_LABEL, STAGES, type Stage } from "./stages.js";

/**
 * What an agency may require before a candidate is moved into a stage (T-836, F-103, D-662). `NOTE` is the move
 * note; the others read the candidate or the submission, so the API can check them from its own data.
 */
export const PIPELINE_CHECKS = ["NOTE", "RESUME", "EXPECTED_CTC", "NOTICE_PERIOD", "INTERVIEW"] as const;
export type PipelineCheck = (typeof PIPELINE_CHECKS)[number];

export const PIPELINE_CHECK_LABEL: Record<PipelineCheck, string> = {
  NOTE: "A note with the move",
  RESUME: "Resume uploaded",
  EXPECTED_CTC: "Expected CTC filled in",
  NOTICE_PERIOD: "Notice period filled in",
  INTERVIEW: "At least one scheduled or completed interview",
};

/** Who changes the pipeline rules: the Owner only, they are the agency's rules (as the rejection reasons). */
export const PIPELINE_CONFIG_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManagePipelineConfig(role: Role): boolean {
  return PIPELINE_CONFIG_ROLES.some((r) => r === role);
}

/**
 * Stages an agency cannot switch off: the start, the stages the interview and joining flows move a candidate
 * to by themselves, and the outcomes that incentives, invoices and vendor payouts read (D-662).
 */
export const PIPELINE_LOCKED_STAGES = [
  "INTERESTED",
  "INTERVIEW_SCHEDULED",
  "INTERVIEW_COMPLETED",
  "SELECTED",
  "JOINED",
  "DROPPED",
] as const satisfies readonly Stage[];

export function canSwitchOffStage(stage: Stage): boolean {
  return !PIPELINE_LOCKED_STAGES.some((s) => s === stage);
}

/** The longest name an agency gives a stage. */
export const PIPELINE_STAGE_LABEL_MAX = 40;

/** One stage's rule as the API sends it. `label` is the agency's name for the stage, null = the default. */
export type PipelineStageRule = {
  stage: Stage;
  label: string | null;
  enabled: boolean;
  /** Stages a candidate may come from; empty = any. */
  allowedFrom: Stage[];
  requiredChecks: PipelineCheck[];
};

/** The rule a stage has until the agency sets one. */
export function defaultStageRule(stage: Stage): PipelineStageRule {
  return { stage, label: null, enabled: true, allowedFrom: [], requiredChecks: [] };
}

/** What the screens print for a stage: the agency's name, else the default (`STAGE_LABEL`). */
export function stageName(rules: readonly Pick<PipelineStageRule, "stage" | "label">[] | undefined, stage: Stage): string {
  return rules?.find((r) => r.stage === stage)?.label ?? STAGE_LABEL[stage];
}

/**
 * Stages the system moves candidates into (interview scheduled or completed, the selection and the joining).
 * An agency's allowed sources and required checks cannot apply there, so they cannot be set (D-662).
 */
export const PIPELINE_SYSTEM_STAGES = [
  "INTERVIEW_SCHEDULED",
  "INTERVIEW_COMPLETED",
  "SELECTED",
  "JOINED",
] as const satisfies readonly Stage[];

export function isSystemEnteredStage(stage: Stage): boolean {
  return PIPELINE_SYSTEM_STAGES.some((s) => s === stage);
}

/**
 * Why this rule set strands a stage, or null. Candidates enter at the start, at the system-entered stages and
 * at every stage with no list of allowed sources; any other stage is reached only through a switched-on stage
 * that is itself reached. A stage left unreached (its sources are off, or they lead back to each other) could
 * never be moved into.
 */
export function pipelineRulesProblem(rules: readonly PipelineStageRule[]): string | null {
  const on = rules.filter((r) => r.enabled);
  const reached = new Set<Stage>(
    on
      .filter((r) => r.stage === "INTERESTED" || isSystemEnteredStage(r.stage) || r.allowedFrom.length === 0)
      .map((r) => r.stage),
  );
  let grew = true;
  while (grew) {
    grew = false;
    for (const rule of on) {
      if (reached.has(rule.stage)) continue;
      if (rule.allowedFrom.some((s) => reached.has(s))) {
        reached.add(rule.stage);
        grew = true;
      }
    }
  }
  const stranded = on.find((r) => !reached.has(r.stage));
  return stranded
    ? `${stageName(rules, stranded.stage)} can only be reached from stages that are switched off or that need it first. Allow another stage first.`
    : null;
}

/** The most live custom stages one agency keeps across every kind (T-2456, D-22456). */
export const CUSTOM_STAGES_MAX = 30;

/** The longest name of a custom stage (the same as a stage's own name). */
export const CUSTOM_STAGE_LABEL_MAX = PIPELINE_STAGE_LABEL_MAX;

/**
 * An agency's own board column inside one fixed stage (T-2456, D-22456). `kind` is the `Stage` it belongs to, so
 * everything that reads a stage (invoices, payouts, incentives, interviews) keeps working; `position` orders the
 * custom stages of one kind. `archivedAt` set = no longer offered.
 */
export type CustomStage = {
  id: string;
  kind: Stage;
  label: string;
  position: number;
  archivedAt?: string | null;
};

/** One board column: a fixed stage's base column (`customStageId` null) or one of its custom stages. */
export type BoardColumn = {
  stage: Stage;
  customStageId: string | null;
  label: string;
};

/**
 * The pipeline board's columns (T-2456, D-22456): the fixed `STAGES` order; each stage's base column unless the
 * agency switched the stage off, then that kind's live custom stages by `position` (ties by label). Archived custom
 * stages are left out.
 */
export function boardColumns(
  rules: readonly Pick<PipelineStageRule, "stage" | "label" | "enabled">[] | undefined,
  customStages: readonly CustomStage[] | undefined,
): BoardColumn[] {
  const live = (customStages ?? [])
    .filter((c) => !c.archivedAt)
    .slice()
    .sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
  return STAGES.flatMap((stage) => {
    const enabled = rules?.find((r) => r.stage === stage)?.enabled ?? true;
    const base: BoardColumn[] = enabled ? [{ stage, customStageId: null, label: stageName(rules, stage) }] : [];
    const custom = live
      .filter((c) => c.kind === stage)
      .map((c): BoardColumn => ({ stage, customStageId: c.id, label: c.label }));
    return [...base, ...custom];
  });
}

/** The 409 `code` of an archive refused while live submissions sit in the custom stage (T-2456). */
export const CUSTOM_STAGE_IN_USE = "CUSTOM_STAGE_IN_USE";

/** The `customStageId` list filter value for a stage's base column (no custom stage), T-2456. */
export const CUSTOM_STAGE_BASE = "none";
