import type { DeploymentStatus } from '@fa/shared';
import { fromDbDate } from '../common/date-only.js';
import type { DayRules } from '../leave-policy/working-days.js';
import { daysPaidAgain } from './settled-pay.js';
import { workingDaysIn } from './unpaid-leave.js';

/** The days a monthly payslip pays when a final settlement already paid the start of its month (D-1110). */
export interface PartMonth {
  /** First and last day paid, `YYYY-MM-DD`. */
  from: string;
  to: string;
  paidDays: number;
  /** Working days of the whole month. */
  workingDays: number;
}

/** A deployment with its status log, to read it as it stood when a payslip was written. */
export interface LoggedDeployment {
  startsOn: Date;
  endsOn: Date | null;
  status: DeploymentStatus;
  /** Oldest first. */
  changes: readonly { toStatus: DeploymentStatus; createdAt: Date }[];
}

/**
 * The deployments a run at `at` read: the ones it knew, not on hold. One ended after the payslip was written was still open then,
 * so its later end does not shorten what the payslip paid.
 */
function deploymentsAt(
  deployments: readonly LoggedDeployment[],
  at: Date,
): { startsOn: Date; endsOn: Date | null }[] {
  return deployments.flatMap(({ startsOn, endsOn, status, changes }) => {
    const known = changes.filter((c) => c.createdAt <= at);
    if (changes.length > 0 && known.length === 0) return [];
    const then = known.at(-1)?.toStatus ?? status;
    if (then === 'ON_HOLD') return [];
    const endedLater = status === 'ENDED' && then !== 'ENDED';
    return [{ startsOn, endsOn: endedLater ? null : endsOn }];
  });
}

/**
 * The part of the month a payslip pays, by the run's own rule (`daysPaidAgain`): the days after the last settled one on which the
 * person was deployed or employed again. Null when it pays the whole month. `lastSettledOn` is the last day an approved settlement
 * of the month that no payslip covers paid, or null.
 */
export function partMonthOf(input: {
  lastSettledOn: string | null;
  writtenAt: Date;
  joiningDate: Date | null;
  deployments: readonly LoggedDeployment[];
  rules: DayRules;
  monthStart: string;
  monthEnd: string;
}): PartMonth | null {
  if (!input.lastSettledOn) return null;
  const ranges = daysPaidAgain(
    input.lastSettledOn,
    deploymentsAt(input.deployments, input.writtenAt),
    input.joiningDate,
  );
  const first = ranges.at(0);
  const last = ranges.at(-1);
  if (!first || !last) return null;
  return {
    from: first.first,
    to: last.last,
    paidDays: ranges.reduce(
      (days, r) => days + workingDaysIn(r.first, r.last, input.rules),
      0,
    ),
    workingDays: workingDaysIn(input.monthStart, input.monthEnd, input.rules),
  };
}

/** `userId` and month of a payslip or settlement, as one key. */
export const personMonth = (userId: string, month: Date): string =>
  `${userId}|${fromDbDate(month)}`;
