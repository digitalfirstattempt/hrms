import { BadRequestException } from '@nestjs/common';
import {
  PIPELINE_CHECK_LABEL,
  STAGES,
  defaultStageRule,
  isSystemEnteredStage,
  stageName,
  type InterviewStatus,
  type PipelineCheck,
  type PipelineStageRule,
  type Stage,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** Every stage's rule, defaults filled in, in `STAGES` order (a stage with no row has the defaults). */
export async function loadPipelineRules(
  db: Pick<Prisma.TransactionClient, 'pipelineStageRule'>,
  agencyId: string,
): Promise<PipelineStageRule[]> {
  const rows = await db.pipelineStageRule.findMany({
    where: { agencyId },
    take: STAGES.length,
  });
  const byStage = new Map(rows.map((row) => [row.stage, row]));
  return STAGES.map((stage) => {
    const row = byStage.get(stage);
    return row
      ? {
          stage,
          label: row.label,
          enabled: row.enabled,
          allowedFrom: STAGES.filter((s) => row.allowedFrom.includes(s)),
          requiredChecks: row.requiredChecks,
        }
      : defaultStageRule(stage);
  });
}

/** The agency's name of a stage, for a sentence the API writes: a notice, an error or a log note (T-2508, PF3, D-906). */
export type StageNamer = (stage: Stage) => string;

/** Reads the agency's stage names once (`stageName`, the default name for a stage it did not rename). */
export async function loadStageNames(
  db: Pick<Prisma.TransactionClient, 'pipelineStageRule'>,
  agencyId: string,
): Promise<StageNamer> {
  const rules = await loadPipelineRules(db, agencyId);
  return (stage) => stageName(rules, stage);
}

/** An interview that took place or is still to come; a cancelled or no-show one does not count (D-662). */
const COUNTED_INTERVIEW_STATUSES: InterviewStatus[] = [
  'SCHEDULED',
  'COMPLETED',
];

type MoveFacts = {
  note: string | null | undefined;
  hasResume: boolean;
  hasExpectedCtc: boolean;
  hasNoticePeriod: boolean;
  hasInterview: boolean;
};

/** The checks a move to `rule.stage` still misses, in `PIPELINE_CHECKS` order. */
export function missingChecks(
  rule: PipelineStageRule,
  facts: MoveFacts,
): PipelineCheck[] {
  const have: Record<PipelineCheck, boolean> = {
    NOTE: !!facts.note?.trim(),
    RESUME: facts.hasResume,
    EXPECTED_CTC: facts.hasExpectedCtc,
    NOTICE_PERIOD: facts.hasNoticePeriod,
    INTERVIEW: facts.hasInterview,
  };
  return rule.requiredChecks.filter((check) => !have[check]);
}

/**
 * Why a person-made move from `from` to `to` is refused by the agency's rules (T-836, D-662), or null.
 * Moves the system makes (an interview scheduled or completed) do not come through here.
 */
export function moveProblem(
  rules: readonly PipelineStageRule[],
  from: Stage,
  to: Stage,
  facts: MoveFacts,
): string | null {
  const rule = rules.find((r) => r.stage === to) ?? defaultStageRule(to);
  const name = stageName(rules, to);
  if (!rule.enabled) return `${name} is switched off for this agency.`;
  // The system moves candidates into these, so an agency's sources and checks do not apply (D-662).
  if (isSystemEnteredStage(to)) return null;
  if (rule.allowedFrom.length > 0 && !rule.allowedFrom.includes(from)) {
    const sources = rule.allowedFrom.map((s) => stageName(rules, s)).join(', ');
    return `A candidate can move to ${name} only from ${sources}.`;
  }
  const missing = missingChecks(rule, facts);
  if (missing.length > 0) {
    const what = missing.map((c) => PIPELINE_CHECK_LABEL[c].toLowerCase());
    return `Before moving to ${name}: ${what.join(', ')}.`;
  }
  return null;
}

/** Throws a 400 with the sentence from `moveProblem` for a move a person makes (move and stage-change request). */
export async function assertMoveAllowed(
  db: Prisma.TransactionClient,
  move: {
    submissionId: string;
    from: Stage;
    to: Stage;
    note: string | null | undefined;
  },
): Promise<void> {
  // The rules are the agency's own: the submission's candidate names it, never the request.
  const submission = await db.submission.findUniqueOrThrow({
    where: { id: move.submissionId },
    select: {
      candidate: {
        select: {
          agencyId: true,
          resumeKey: true,
          expectedCtcPaise: true,
          noticePeriodDays: true,
        },
      },
      _count: {
        select: {
          interviews: {
            where: { status: { in: COUNTED_INTERVIEW_STATUSES } },
          },
        },
      },
    },
  });
  const rules = await loadPipelineRules(db, submission.candidate.agencyId);
  const problem = moveProblem(rules, move.from, move.to, {
    note: move.note,
    hasResume: submission.candidate.resumeKey !== null,
    hasExpectedCtc: submission.candidate.expectedCtcPaise !== null,
    hasNoticePeriod: submission.candidate.noticePeriodDays !== null,
    hasInterview: submission._count.interviews > 0,
  });
  if (problem) throw new BadRequestException(problem);
}
