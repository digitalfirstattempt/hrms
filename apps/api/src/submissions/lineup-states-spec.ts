// Shared by two specs; the name keeps it out of the build (tsconfig.build.json) and is no spec of its own.
import {
  POST_INTERVIEW_STATUSES,
  STAGES,
  type LineupOutcomeRow,
  type RejectionVendorStatus,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** A Lineups row as the outcome filters read it, for specs. */
export type LineupState = LineupOutcomeRow & {
  rejectionReasonId?: string | null;
  rejectionReason?: { vendorStatus: RejectionVendorStatus } | null;
};

/** Every stage with every status that matters to the outcome and every outcome (none included), for specs. */
export function lineupStates(): LineupOutcomeRow[] {
  return STAGES.flatMap((stage) =>
    ([null, 'REJECTED', 'NOT_INTERESTED', 'NO_SHOW'] as const).flatMap(
      (status) =>
        [null, ...POST_INTERVIEW_STATUSES].map((postInterviewStatus) => ({
          stage,
          status,
          postInterviewStatus,
        })),
    ),
  );
}

/**
 * Whether `row` matches `where`, for specs that compare a filter with what a row shows: AND, OR, equality, `not`, `in`,
 * `notIn` and one-to-one relations, with SQL's rule that a comparison with null is never true. Any other operator throws.
 */
export function matches(
  where: Prisma.SubmissionWhereInput,
  row: LineupState,
): boolean {
  return test(where, row as unknown as Record<string, unknown>);
}

function test(where: object, row: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, rule]: [string, unknown]) => {
    if (key === 'AND') return (rule as object[]).every((w) => test(w, row));
    if (key === 'OR') return (rule as object[]).some((w) => test(w, row));
    const value = row[key] ?? null;
    if (rule === null || typeof rule !== 'object') return value === rule;
    if (key === 'rejectionReason') {
      return value !== null && test(rule, value as Record<string, unknown>);
    }
    const [[op, arg]] = Object.entries(rule) as [string, unknown][];
    if (op === 'not' && arg === null) return value !== null;
    if (value === null) return false;
    if (op === 'not') return value !== arg;
    if (op === 'in') return (arg as unknown[]).includes(value);
    if (op === 'notIn') return !(arg as unknown[]).includes(value);
    throw new Error(`matches does not know the operator ${op}.`);
  });
}
