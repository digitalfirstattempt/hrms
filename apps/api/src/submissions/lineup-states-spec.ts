// Shared by two specs; the name keeps it out of the build (tsconfig.build.json) and is no spec of its own.
import {
  POST_INTERVIEW_STATUSES,
  STAGES,
  type LineupOutcomeRow,
  type RejectionVendorStatus,
} from '@fa/shared';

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
 * Whether `row` matches `where`, for specs that compare a filter with what a row shows: AND, OR, NOT, relations (`some`,
 * `none`, `isNot: null`, or a nested filter) and the comparisons of `COMPARE`, with SQL's rule that a comparison with null
 * is never true. A NOT of a comparison with null reads true here and not in SQL: put none in a filter. Any other operator throws.
 */
export function matches(where: object, row: object): boolean {
  return test(where, row as Record<string, unknown>);
}

const COMPARE: Record<string, (value: unknown, arg: unknown) => boolean> = {
  equals: (value, arg) => value === arg,
  not: (value, arg) => value !== arg,
  in: (value, arg) => (arg as unknown[]).includes(value),
  notIn: (value, arg) => !(arg as unknown[]).includes(value),
  gt: (value, arg) => Number(value) > Number(arg),
  lte: (value, arg) => Number(value) <= Number(arg),
  startsWith: (value, arg) => String(value).startsWith(String(arg)),
};

function test(where: object, row: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, rule]: [string, unknown]) => {
    if (rule === undefined) return true;
    if (key === 'AND') return (rule as object[]).every((w) => test(w, row));
    if (key === 'OR') return (rule as object[]).some((w) => test(w, row));
    if (key === 'NOT') return !test(rule as object, row);
    const value = row[key] ?? null;
    if (rule === null || typeof rule !== 'object') return value === rule;
    if (rule instanceof Date) return Number(value) === Number(rule);
    if (Array.isArray(value)) {
      const { some, none } = rule as { some?: object; none?: object };
      const hits = (w: object) =>
        value.some((v) => test(w, v as Record<string, unknown>));
      return (!some || hits(some)) && (!none || !hits(none));
    }
    const { isNot } = rule as { isNot?: object | null };
    if (isNot === null) return value !== null;
    if (value !== null && typeof value === 'object' && !(value instanceof Date))
      return test(rule, value as Record<string, unknown>);
    if (key === 'rejectionReason') return false;
    return Object.entries(rule).every(([op, arg]: [string, unknown]) => {
      if (op === 'not' && arg === null) return value !== null;
      const compare = COMPARE[op];
      if (!compare) {
        throw new Error(`matches does not know the operator ${op}.`);
      }
      return value !== null && compare(value, arg);
    });
  });
}
