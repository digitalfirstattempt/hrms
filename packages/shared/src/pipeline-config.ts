import type { Role } from "./roles.js";
import { STAGE_LABEL, type Stage } from "./stages.js";

/**
 * What an agency may require before a candidate is moved into a stage (T-836, F-103, D-600). `NOTE` is the move
 * note; the others read the candidate or the submission, so the API can check them from its own data.
 */
export const PIPELINE_CHECKS = ["NOTE", "RESUME", "EXPECTED_CTC", "NOTICE_PERIOD", "INTERVIEW"] as const;
export type PipelineCheck = (typeof PIPELINE_CHECKS)[number];

export const PIPELINE_CHECK_LABEL: Record<PipelineCheck, string> = {
  NOTE: "A note with the move",
  RESUME: "Resume uploaded",
  EXPECTED_CTC: "Expected CTC filled in",
  NOTICE_PERIOD: "Notice period filled in",
  INTERVIEW: "At least one interview scheduled",
};

/** Who changes the pipeline rules: the Owner only, they are the agency's rules (as the rejection reasons). */
export const PIPELINE_CONFIG_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManagePipelineConfig(role: Role): boolean {
  return PIPELINE_CONFIG_ROLES.some((r) => r === role);
}

/**
 * Stages an agency cannot switch off: the start, the stages the interview and joining flows move a candidate
 * to by themselves, and the outcomes that incentives, invoices and vendor payouts read (D-600).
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
 * Why this rule set strands a stage, or null. A stage with a list of allowed sources needs at least one of them
 * switched on, or nobody could ever be moved into it.
 */
export function pipelineRulesProblem(rules: readonly PipelineStageRule[]): string | null {
  const on = new Set(rules.filter((r) => r.enabled).map((r) => r.stage));
  for (const rule of rules) {
    if (!rule.enabled || rule.allowedFrom.length === 0) continue;
    if (!rule.allowedFrom.some((s) => on.has(s))) {
      return `${stageName(rules, rule.stage)} can only be reached from stages that are switched off. Allow another stage first.`;
    }
  }
  return null;
}
