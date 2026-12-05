import { fromDbDate } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  replacementPeriodEnd,
  replacementPeriodOver,
} from '../common/replacement-period.js';
import type { Prisma } from '../generated/prisma/client.js';
import { commercialFor, type RateSnapshot } from '../invoices/rate-snapshot.js';

/** Most live Joined submissions of one candidate read for the lock; more than a handful never happens. */
const JOINED_ROWS_MAX = 50;

/** One live Joined submission as the lock reads it. */
export type JoinedRow = {
  joining: ({ joiningDate: Date } & RateSnapshot) | null;
  requirement: {
    approvalStatus: string;
    feePaise: number | null;
    feePercentBp: number | null;
    replacementDays: number | null;
  };
};

/** Where every live Joined submission of a candidate is; `joinedLockStands` decides which still lock. */
export function joinedWhere(candidateId: string): Prisma.SubmissionWhereInput {
  return { candidateId, stage: 'JOINED', ...LIVE_SUBMISSION };
}

/**
 * Whether one Joined submission still locks its candidate on `today` (India `YYYY-MM-DD`, T-2055, D-2122): until the
 * replacement period is over (`replacementPeriodOver`, T-2439, D-22439), so the last locked day is joining date +
 * replacement days, the same end as the
 * expected invoice's `replacementEndsOn`. The days are the joining's snapshot (`commercialFor`), else the approved
 * JD's. No joining row or no replacement days known keeps the lock, as before (D-1704).
 */
export function stillLocks(row: JoinedRow, today: string): boolean {
  if (!row.joining) return true;
  const { replacementDays, jdApproved } = commercialFor(
    row.joining,
    row.requirement,
  );
  if (!jdApproved || replacementDays === null) return true;
  const endsOn = replacementPeriodEnd(
    fromDbDate(row.joining.joiningDate),
    replacementDays,
  );
  return !replacementPeriodOver(endsOn, today);
}

/** True when any live Joined submission of the candidate still locks it today. Pass the caller's transaction as `db`. */
export async function joinedLockStands(
  db: Pick<Prisma.TransactionClient, 'submission'>,
  candidateId: string,
  today: string,
): Promise<boolean> {
  const rows = await db.submission.findMany({
    where: joinedWhere(candidateId),
    select: {
      joining: {
        select: {
          joiningDate: true,
          rateSnapshotAt: true,
          rateFeePaise: true,
          rateFeePercentBp: true,
          rateReplacementDays: true,
        },
      },
      requirement: {
        select: {
          approvalStatus: true,
          feePaise: true,
          feePercentBp: true,
          replacementDays: true,
        },
      },
    },
    take: JOINED_ROWS_MAX,
  });
  return rows.some((row) => stillLocks(row, today));
}
